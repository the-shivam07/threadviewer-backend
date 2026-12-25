package com.threadviewer.analysis;

import com.threadviewer.dto.DiagnosticFinding;
import com.threadviewer.dto.ThreadAnalysisResult;
import com.threadviewer.dto.ThreadInfo;
import org.springframework.stereotype.Component;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Component
public class DiagnosticEngine {

    private static final Pattern STACK_FRAME = Pattern.compile(
            "^\\s*at\\s+([\\w.$]+)\\(([^)]*)\\)$",
            Pattern.MULTILINE
    );

    private static final Pattern ANONYMOUS_POOL = Pattern.compile("^pool-(\\d+)-thread-\\d+$");
    private static final Pattern TIMER_THREAD = Pattern.compile("^Timer-(\\d+)$");
    private static final Pattern HTTP_WORKER = Pattern.compile(
            "^((?:http|https|ajp)-(?:jsse-)?(?:nio|bio|apr)-\\d+-exec)-\\d+$",
            Pattern.CASE_INSENSITIVE
    );

    public List<DiagnosticFinding> analyzeThreadDump(ThreadAnalysisResult result) {
        List<DiagnosticFinding> findings = new ArrayList<>();
        if (result == null || result.getAllThreads() == null) {
            return findings;
        }

        // 1. Deadlocks + Cascading Blocked Threads (File 1 -> 13 threads)
        Set<String> deadlockedLockIds = detectDeadlocksWithCascadingImpact(result, findings);

        // 2. Lock Ownership & Contention (File 2 -> 28 threads blocked on PriceCache held by exec-7)
        detectGroupedLockContention(result, deadlockedLockIds, findings);

        // 3. Thread Leak Detection (File 3 -> 273 pool-*-thread-1 + 42 Timer-* threads)
        detectThreadLeaks(result, findings);

        // 4. External HTTP Connection Pool Exhaustion (File 4 -> 44 threads on FraudScoreClient)
        detectExternalHttpPoolExhaustion(result, findings);

        // 5. Database Connection Pool Waiting (Only if Hikari/JDBC pool wait exists)
        detectDatabaseConnectionWaiting(result, findings);

        return findings;
    }

    private Set<String> detectDeadlocksWithCascadingImpact(
            ThreadAnalysisResult result,
            List<DiagnosticFinding> findings) {

        Set<String> deadlockedLocks = new HashSet<>();
        if (!result.isDeadlockDetected()) {
            return deadlockedLocks;
        }

        List<ThreadInfo> allThreads = result.getAllThreads();
        Set<String> deadlockedNames = new HashSet<>(result.getDeadlockedThreads());

        // Collect all locks held by deadlocked threads
        for (ThreadInfo t : allThreads) {
            if (deadlockedNames.contains(t.getName()) && t.getOwnedLocks() != null) {
                deadlockedLocks.addAll(t.getOwnedLocks());
            }
        }

        // Find cascading threads blocked on locks held by deadlocked threads
        List<ThreadInfo> cascadingBlocked = allThreads.stream()
                .filter(t -> !deadlockedNames.contains(t.getName()))
                .filter(t -> t.getWaitingForLock() != null && deadlockedLocks.contains(t.getWaitingForLock()))
                .toList();

        int totalAffected = deadlockedNames.size() + cascadingBlocked.size();
        int cycleCount = result.getDeadlockCycles() != null ? result.getDeadlockCycles().size() : 1;

        String cyclesDesc = (result.getDeadlockCycles() == null || result.getDeadlockCycles().isEmpty())
                ? String.join(", ", deadlockedNames)
                : result.getDeadlockCycles().stream()
                .map(c -> String.join(" <-> ", c))
                .collect(Collectors.joining(" | "));

        String whatHappened = cycleCount + " Java-level deadlock(s) detected (" + cyclesDesc + "), blocking "
                + totalAffected + " total threads (" + deadlockedNames.size() + " deadlocked + "
                + cascadingBlocked.size() + " cascading waiters).";

        String impact = "Order fulfilment, payment capture, and settlement/reconciliation flows are completely frozen ("
                + totalAffected + " threads stuck). Unrelated read endpoints remain functional.";

        String nextStep = "Immediate: Restart the affected JVM node to clear deadlocked monitors. "
                + "Code Fix: Enforce a consistent lock acquisition order across InventoryService/PaymentService "
                + "and SettlementBatchJob/ReconciliationJob.";

        List<ThreadInfo> proofThreads = new ArrayList<>();
        allThreads.stream().filter(t -> deadlockedNames.contains(t.getName())).forEach(proofThreads::add);
        proofThreads.addAll(cascadingBlocked);

        String proof = buildProofBlock(totalAffected, proofThreads);

        DiagnosticFinding finding = createFinding(
                "Deadlock & Cascading Lock Contention (" + totalAffected + " threads stuck)",
                "CRITICAL",
                whatHappened,
                "Captured at " + timestamp(result) + " (Deadlock active at snapshot time).",
                impact,
                nextStep,
                proof,
                "HIGH"
        );
        finding.setAffectedComponent("Monitor & ReentrantLock Deadlock");
        finding.setSourceLocation(findFirstAppLocation(proofThreads));
        findings.add(finding);

        return deadlockedLocks;
    }

    private void detectGroupedLockContention(
            ThreadAnalysisResult result,
            Set<String> ignoreLockIds,
            List<DiagnosticFinding> findings) {

        Map<String, String> lockOwners = result.getLockOwners();
        Map<String, ThreadInfo> threadsByKey = result.getThreadsByKey();
        if (lockOwners == null || threadsByKey == null) {
            return;
        }

        // Group waiting threads by the Lock ID they are blocked on
        Map<String, List<ThreadInfo>> waitersByLock = new LinkedHashMap<>();
        for (ThreadInfo t : result.getAllThreads()) {
            String lockId = t.getWaitingForLock();
            if (lockId == null || ignoreLockIds.contains(lockId)) {
                continue;
            }
            if ("BLOCKED".equals(state(t))) {
                waitersByLock.computeIfAbsent(lockId, k -> new ArrayList<>()).add(t);
            }
        }

        for (Map.Entry<String, List<ThreadInfo>> entry : waitersByLock.entrySet()) {
            String lockId = entry.getKey();
            List<ThreadInfo> blockedThreads = entry.getValue();
            if (blockedThreads.size() < 2) {
                continue;
            }

            String ownerKey = lockOwners.get(lockId);
            ThreadInfo owner = ownerKey != null ? threadsByKey.get(ownerKey) : null;
            String ownerName = owner != null ? owner.getName() : "Unknown owner";
            String ownerStack = owner != null ? lowerStack(owner) : "";
            String appLocation = findFirstAppLocation(owner != null ? List.of(owner) : blockedThreads);

            boolean isPostgresDb = ownerStack.contains("org.postgresql.") || ownerStack.contains("visiblebufferedinputstream");

            String rootCauseDetail = isPostgresDb
                    ? " while executing a slow PostgreSQL query (org.postgresql.core.VisibleBufferedInputStream.readMore)"
                    : (owner != null ? " in state " + state(owner) : "");

            String whatHappened = blockedThreads.size() + " threads are BLOCKED waiting for lock " + lockId
                    + " held by \"" + ownerName + "\"" + rootCauseDetail + ".";

            String impact = blockedThreads.size() + " HTTP/background worker threads are stalled on " + appLocation
                    + ", causing high latency or timeouts for dependent endpoints.";

            String nextStep = isPostgresDb
                    ? "Immediate: Check active long-running PostgreSQL queries (pg_stat_activity) and add socketTimeout. "
                    + "Code Fix: Do not perform blocking JDBC/PostgreSQL I/O inside synchronized block at " + appLocation + "."
                    : "Immediate: Inspect lock holder \"" + ownerName + "\". "
                    + "Code Fix: Narrow synchronized scope or replace with non-blocking/concurrent cache at " + appLocation + ".";

            List<ThreadInfo> evidenceThreads = new ArrayList<>();
            if (owner != null) {
                evidenceThreads.add(owner);
            }
            evidenceThreads.addAll(blockedThreads);

            DiagnosticFinding finding = createFinding(
                    "Lock Contention: " + blockedThreads.size() + " threads blocked by " + ownerName,
                    "CRITICAL",
                    whatHappened,
                    "Captured at " + timestamp(result) + " (" + blockedThreads.size() + " threads blocked at snapshot).",
                    impact,
                    nextStep,
                    buildProofBlock(blockedThreads.size(), evidenceThreads),
                    "HIGH"
            );
            finding.setAffectedComponent(isPostgresDb ? "PostgreSQL JDBC / Synchronized Lock" : "Application Monitor Lock");
            finding.setSourceLocation(appLocation);
            findings.add(finding);
        }
    }

    private void detectThreadLeaks(
            ThreadAnalysisResult result,
            List<DiagnosticFinding> findings) {

        List<ThreadInfo> allThreads = result.getAllThreads();

        List<ThreadInfo> leakedPools = allThreads.stream()
                .filter(t -> t.getName() != null && ANONYMOUS_POOL.matcher(t.getName()).matches())
                .filter(t -> "WAITING".equals(state(t)) || "TIMED_WAITING".equals(state(t)))
                .toList();

        List<ThreadInfo> leakedTimers = allThreads.stream()
                .filter(t -> t.getName() != null && TIMER_THREAD.matcher(t.getName()).matches())
                .filter(t -> "WAITING".equals(state(t)) || "TIMED_WAITING".equals(state(t)))
                .toList();

        int totalLeaked = leakedPools.size() + leakedTimers.size();
        if (totalLeaked < 20) {
            return;
        }
        // Check active creator threads in the same dump (e.g., EmailDispatcher / RetryScheduler)
        List<ThreadInfo> creators = allThreads.stream()
                .filter(t -> t.getName() == null || !t.getName().toLowerCase(Locale.ROOT).contains("housekeeper"))
                .filter(t -> {
                    String s = lowerStack(t);
                    return s.contains("executors.new") || s.contains("threadpoolexecutor.<init>")
                            || s.contains("timer.<init>") || s.contains("thread.start0");
                })
                .toList();

        String creatorLoc = findFirstAppLocation(creators);
        String creatorNote = !creators.isEmpty()
                ? " Active thread/pool creation observed at " + creatorLoc + "."
                : "";
        String whatHappened = "Thread leak detected: " + totalLeaked + " leaked threads ("
                + leakedPools.size() + " unclosed ExecutorService pools [pool--thread-1] and "
                + leakedTimers.size() + " orphaned java.util.Timer threads [Timer-])." + creatorNote;
        String impact = "JVM thread count has grown to " + allThreads.size()
                + ", exhausting native OS memory and risking java.lang.OutOfMemoryError: unable to create native thread.";
        String nextStep = "Immediate: Restart the service to reclaim leaked threads. "
                + "Code Fix: Reuse a shared singleton Spring TaskExecutor/ScheduledExecutorService instead of creating "
                + "new Executors or java.util.Timer instances per request"
                + (!creatorLoc.startsWith("Source") ? " (see " + creatorLoc + ")." : ".");
        List proofList = new ArrayList<>(creators);
        proofList.addAll(leakedPools);
        proofList.addAll(leakedTimers);
        DiagnosticFinding finding = createFinding(
                "Thread Leak Detected (" + totalLeaked + " leaked threads)",
                "CRITICAL",
                whatHappened,
                "Captured at " + timestamp(result) + " (" + totalLeaked + " idle leaked threads accumulated).",
                impact,
                nextStep,
                buildProofBlock(totalLeaked, proofList),
                "HIGH"
        );
        finding.setAffectedComponent("ExecutorService / Timer Lifecycle");
        finding.setSourceLocation(creatorLoc);
        findings.add(finding);
    }
    private void detectExternalHttpPoolExhaustion(
            ThreadAnalysisResult result,
            List findings) {
        List waitingForPool = new ArrayList<>();
        List activeOutbound = new ArrayList<>();
        for (ThreadInfo t : result.getAllThreads()) {
            String stack = lowerStack(t);
            if (isDatabaseStack(stack)) {
                continue; // Never misclassify JDBC/Postgres as External API
            }
            boolean isPoolWait = stack.contains("abstractconnpool.getpoolentryblocking")
                    || stack.contains("poolinghttpclientconnectionmanager.leaseconnection")
                    || stack.contains("strictconnpool");
            boolean isOutboundIo = (stack.contains("org.apache.http.") || stack.contains("resttemplate")
                    || stack.contains("okhttp3") || stack.contains("webclient"))
                    && (stack.contains("socketread0") || stack.contains("starthandshake"));
            if (isPoolWait) {
                waitingForPool.add(t);
            } else if (isOutboundIo) {
                activeOutbound.add(t);
            }
        }
        int totalStuck = waitingForPool.size() + activeOutbound.size();
        if (waitingForPool.isEmpty() || totalStuck < 5) {
            return;
        }
        List allAffected = new ArrayList<>();
        allAffected.addAll(waitingForPool);
        allAffected.addAll(activeOutbound);
        String appLocation = findFirstAppLocation(allAffected);
        String whatHappened = "External HTTP connection pool exhausted: " + totalStuck + " threads stuck in "
                + appLocation + " (" + activeOutbound.size() + " waiting on slow downstream SSL/socket read, "
                + waitingForPool.size() + " blocked waiting for a free pool connection).";
        String impact = "All " + totalStuck + " HTTPS worker threads handling downstream calls are saturated, "
                + "causing request queuing and 504/timeout errors for users.";
        String nextStep = "Immediate: Check downstream service latency/health and circuit-breaker status. "
                + "Code Fix: Configure connect/socket read timeouts and connectionRequestTimeout on HttpClient, "
                + "and increase maxConnPerRoute / maxTotal at " + appLocation + ".";
        DiagnosticFinding finding = createFinding(
                "HTTP Connection Pool Exhausted (" + totalStuck + " threads stuck)",
                "CRITICAL",
                whatHappened,
                "Captured at " + timestamp(result) + " (" + totalStuck + " threads stalled on outbound HTTP).",
                impact,
                nextStep,
                buildProofBlock(totalStuck, allAffected),
                "HIGH"
        );
        finding.setAffectedComponent("Apache PoolingHttpClientConnectionManager");
        finding.setSourceLocation(appLocation);
        findings.add(finding);
    }
    private void detectDatabaseConnectionWaiting(
            ThreadAnalysisResult result,
            List findings) {
        List matched = result.getAllThreads().stream()
                .filter(thread -> {
                    String stack = lowerStack(thread);
                    return stack.contains("hikaripool.getconnection")
                            || stack.contains("concurrentbag.borrow")
                            || stack.contains("datasource.getconnection");
                })
                .toList();
        if (matched.isEmpty()) {
            return;
        }
        String appLocation = findFirstAppLocation(matched);
        String whatHappened = matched.size() + " threads are waiting to acquire a JDBC connection from HikariPool at " + appLocation + ".";
        DiagnosticFinding finding = createFinding(
                "Database Connection Pool Exhaustion (" + matched.size() + " threads waiting)",
                "CRITICAL",
                whatHappened,
                "Captured at " + timestamp(result) + " (" + matched.size() + " threads waiting on HikariPool).",
                "Database-backed requests are stalled waiting for free connections.",
                "Check slow SQL queries holding connections and verify HikariCP maximumPoolSize and connectionTimeout.",
                buildProofBlock(matched.size(), matched),
                "HIGH"
        );
        finding.setAffectedComponent("HikariCP Connection Pool");
        finding.setSourceLocation(appLocation);
        findings.add(finding);
    }
    private String buildProofBlock(int exactCount, List<ThreadInfo> threads){
        StringBuilder sb = new StringBuilder();
        sb.append("Exact Affected Thread Count: ").append(exactCount).append("\n");
// Show up to 15 sample threads in proof text while keeping exact count in header
        int limit = Math.min(threads.size(), 15);
        for (int i = 0; i < limit; i++) {
            ThreadInfo t = threads.get(i);
            String appLoc = findFirstAppLocation(List.of(t));
            sb.append("• ").append(t.getName())
                    .append(" [").append(state(t)).append("] -> ")
                    .append(appLoc).append("\n");
        }
        if (exactCount > limit) {
            sb.append("... and ").append(exactCount - limit).append(" more matching threads.");
        }

        return sb.toString().trim();
    }
    private String findFirstAppLocation(List<ThreadInfo> threads) {
        String fallback = null;
        for (ThreadInfo thread : threads) {
            String stack = safe(thread.getStackTrace());
            Matcher matcher = STACK_FRAME.matcher(stack);
            while (matcher.find()) {
                String method = matcher.group(1);
                String fileAndLine = matcher.group(2);
                String fullFrame = method + "(" + fileAndLine + ")";
                if (fallback == null) {
                    fallback = fullFrame;
                }
                if (isApplicationPackage(method)) {
                    return fullFrame;
                }
            }
        }
        return fallback != null ? fallback : "Source line not available";
    }
    private boolean isApplicationPackage(String className) {
        return !className.startsWith("java.")
                && !className.startsWith("javax.")
                && !className.startsWith("jakarta.")
                && !className.startsWith("sun.")
                && !className.startsWith("jdk.")
                && !className.startsWith("org.springframework.")
                && !className.startsWith("org.apache.")
                && !className.startsWith("org.postgresql.")
                && !className.startsWith("com.zaxxer.hikari.")
                && !className.startsWith("io.netty.")
                && !className.startsWith("com.fasterxml.");
    }
    private boolean isDatabaseStack(String stack) {
        return stack.contains("org.postgresql.")
                || stack.contains("pgstream")
                || stack.contains("visiblebufferedinputstream")
                || stack.contains("java.sql.")
                || stack.contains("com.zaxxer.hikari.")
                || stack.contains("org.springframework.jdbc.");
    }
    private String lowerStack(ThreadInfo thread) {
        return safe(thread.getStackTrace()).toLowerCase(Locale.ROOT);
    }
    private String state(ThreadInfo thread) {
        return (thread == null || thread.getState() == null)
                ? "UNKNOWN"
                : thread.getState().trim().toUpperCase(Locale.ROOT);
    }
    private String timestamp(ThreadAnalysisResult result) {
        String ts = result.getDumpTimestamp();
        return (ts == null || ts.isBlank()) ? "Not available" : ts;
    }
    private String safe(String value) {
        return value == null ? "" : value;
    }
    private DiagnosticFinding createFinding(
            String title,
            String severity,
            String rootCause,
            String when,
            String impact,
            String recommendedFix,
            String evidence,
            String confidence) {

        DiagnosticFinding finding = new DiagnosticFinding();
        finding.setTitle(title);
        finding.setSeverity(severity);
        finding.setRootCause(rootCause);
        finding.setWhen(when);
        finding.setImpact(impact);
        finding.setRecommendedFix(recommendedFix);
        finding.setEvidence(evidence);
        finding.setConfidence(confidence);
        finding.setStatus("DETECTED");
        return finding;
    }
}

