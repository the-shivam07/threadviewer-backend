
package com.threadviewer.analysis;

import com.threadviewer.dto.DiagnosticFinding;
import com.threadviewer.dto.ThreadAnalysisResult;
import com.threadviewer.dto.ThreadInfo;
import com.threadviewer.parser.SourceLocationExtractor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

@Component
public class DiagnosticEngine {

    private final SourceLocationExtractor sourceLocationExtractor;

    // Spring Boot constructor injection
    @org.springframework.beans.factory.annotation.Autowired
    public DiagnosticEngine(SourceLocationExtractor sourceLocationExtractor) {
        this.sourceLocationExtractor = sourceLocationExtractor;
    }

    // Backward compatibility for existing new DiagnosticEngine() calls
    public DiagnosticEngine() {
        this(new SourceLocationExtractor());
    }

    public List<DiagnosticFinding> analyzeThreadDump(ThreadAnalysisResult result) {

        List<DiagnosticFinding> findings = new ArrayList<>();

        if (result == null) {
            return findings;
        }

        List<ThreadInfo> threads = result.getAllThreads() == null
                ? List.of()
                : result.getAllThreads();

        // 1. DEADLOCK DETECTION
        if (Boolean.TRUE.equals(result.isDeadlockDetected())) {

            List<List<String>> cycles = result.getDeadlockCycles();

            String evidence = cycles != null && !cycles.isEmpty()
                    ? cycles.stream()
                    .map(c -> String.join(" -> ", c))
                    .collect(Collectors.joining("; "))
                    : "Deadlock detector reported a cycle; cycle details are unavailable.";

            List<String> deadlockedNames = result.getDeadlockedThreads();

            List<ThreadInfo> deadlockedThreads = deadlockedNames == null
                    || deadlockedNames.isEmpty()
                    ? threads
                    : threads.stream()
                    .filter(t -> deadlockedNames.contains(t.getName()))
                    .toList();

            DiagnosticFinding deadlockFinding = finding(
                    "Deadlock detected",
                    "CRITICAL",
                    "A circular lock dependency was detected between threads.",
                    evidence,
                    deadlockedNames == null || deadlockedNames.isEmpty()
                            ? "Thread subsystem"
                            : String.join(", ", deadlockedNames),
                    "Use a consistent lock acquisition order, reduce synchronized scope, and review the involved locks.",
                    "HIGH",
                    "CONFIRMED"
            );

            setSourceLocation(deadlockFinding, deadlockedThreads);
            findings.add(deadlockFinding);
        }

        if (threads.isEmpty()) {
            return findings;
        }

        // 2. DATABASE CONNECTION WAITING
        List<ThreadInfo> dbWaiters = matching(
                threads,
                "hikaripool\\.getconnection|datasource\\.getconnection|concurrentbag\\.borrow|connection pool"
        );

        if (!dbWaiters.isEmpty()) {

            int waitingCount = dbWaiters.size();

            boolean hikariDetected = dbWaiters.stream()
                    .anyMatch(t -> text(t).contains("hikaripool")
                            || text(t).contains("concurrentbag"));

            String component = hikariDetected
                    ? "HikariCP"
                    : "Database connection pool";

            DiagnosticFinding dbFinding = finding(
                    "Database connection pool pressure",
                    waitingCount >= 7 ? "CRITICAL" : "WARNING",
                    waitingCount + " threads are waiting to acquire database connections. "
                            + "Requests handled by these threads may experience delays. "
                            + "A single dump cannot confirm pool exhaustion.",
                    threadEvidence(
                            dbWaiters,
                            "Threads waiting for database connections"
                    ),
                    component,
                    "Check active, idle, maximum and pending connection metrics. "
                            + "Investigate connection leaks, long-running transactions "
                            + "and slow queries before changing pool size.",
                    "MEDIUM",
                    "SUSPECTED"
            );

            setSourceLocation(dbFinding, dbWaiters);
            findings.add(dbFinding);
        }
        // 3. BLOCKED THREADS
        List<ThreadInfo> blocked = threads.stream()
                .filter(t -> stateIs(t, "BLOCKED"))
                .toList();

        if (!blocked.isEmpty()) {

            DiagnosticFinding blockedFinding = finding(
                    "Monitor lock contention",
                    "WARNING",
                    "One or more threads are BLOCKED while attempting to enter a synchronized section.",
                    threadEvidence(blocked, "Thread state BLOCKED"),
                    "Java monitor / synchronized code",
                    "Inspect the lock owner and blocked stack frames; shorten synchronized sections and avoid I/O while holding a monitor.",
                    "HIGH",
                    "OBSERVED"
            );

            setSourceLocation(blockedFinding, blocked);
            findings.add(blockedFinding);
        }

        // 4. LOGGING LOCK CONTENTION
        List<ThreadInfo> logging = matching(
                threads,
                "org\\.apache\\.log4j|ch\\.qos\\.logback|java\\.util\\.logging|writerappender|callappenders"
        );

        List<ThreadInfo> loggingBlocked = logging.stream()
                .filter(t -> stateIs(t, "BLOCKED"))
                .toList();

        if (!loggingBlocked.isEmpty()) {

            DiagnosticFinding loggingFinding = finding(
                    "Logging lock contention",
                    "WARNING",
                    "A logging-related thread is blocked in logging framework code; another thread may be holding the appender or logger lock.",
                    threadEvidence(loggingBlocked, "BLOCKED in logging framework"),
                    "Logging subsystem",
                    "Review synchronous appenders and slow disk/network logging; consider asynchronous logging and keep logging calls outside shared locks.",
                    "MEDIUM",
                    "SUSPECTED"
            );

            setSourceLocation(loggingFinding, loggingBlocked);
            findings.add(loggingFinding);
        }

        // 5. REGEX PROCESSING
        List<ThreadInfo> regex = matching(
                threads,
                "java\\.util\\.regex\\.(pattern|matcher)|pattern\\$|matcher\\."
        );

        if (!regex.isEmpty()) {

            DiagnosticFinding regexFinding = finding(
                    "Potentially expensive regular-expression processing",
                    "WARNING",
                    "Captured stack traces show threads spending the snapshot in Java regex matching. Catastrophic backtracking cannot be established from one snapshot.",
                    threadEvidence(regex, "java.util.regex matching frames"),
                    "Potentially expensive regular-expression processing",
                    "Review the expression for nested ambiguous quantifiers, add input length limits, and benchmark representative inputs.",
                    "MEDIUM",
                    "SUSPECTED"
            );

            setSourceLocation(regexFinding, regex);
            findings.add(regexFinding);
        }

        // 6. NETWORK / EXTERNAL I/O
        List<ThreadInfo> externalIo = matching(
                threads,
                "socketinputstream|socketdispatcher|httpurlconnection|getresponsecode|httpclient|okhttp|resttemplate"
        );

        if (!externalIo.isEmpty()) {

            DiagnosticFinding ioFinding = finding(
                    "Network / External I/O observed",
                    "WARNING",
                    "Captured stacks include socket or HTTP client operations. The dump does not establish whether the remote service is slow.",
                    threadEvidence(externalIo, "Socket / HTTP client frames"),
                    "External service / network I/O",
                    "Set connection and read timeouts, inspect downstream latency and retry behavior, and avoid blocking request threads for long periods.",
                    "MEDIUM",
                    "SUSPECTED"
            );

            setSourceLocation(ioFinding, externalIo);
            findings.add(ioFinding);
        }

        // 7. COLLECTION PROCESSING
        List<ThreadInfo> collection = matching(
                threads,
                "java\\.util\\.(hashmap|concurrenthashmap|arraylist|hashset)|invoiceaggregator|\\.merge\\("
        );

        if (!collection.isEmpty()) {

            DiagnosticFinding collectionFinding = finding(
                    "Collection processing hotspot",
                    "WARNING",
                    "Captured stacks show application threads processing Java collections. This is a code hotspot candidate, not proof of excessive CPU or an infinite loop.",
                    threadEvidence(collection, "Java collection operation frames"),
                    "Application collection-processing code",
                    "Profile the identified methods, check collection size and algorithmic complexity, and compare repeated thread dumps to establish sustained activity.",
                    "LOW",
                    "SUSPECTED"
            );

            setSourceLocation(collectionFinding, collection);
            findings.add(collectionFinding);
        }

        // 8. DATABASE QUERY ACTIVITY
        List<ThreadInfo> dbQueries = matching(
                threads,
                "preparedstatement\\.execute(query|update)|queryexecutorimpl\\.processresults|jdbc.*execute"
        );

        if (!dbQueries.isEmpty()) {

            DiagnosticFinding queryFinding = finding(
                    "Database query or socket activity observed",
                    "WARNING",
                    "Captured stacks show JDBC query execution or PostgreSQL socket reads. A single snapshot cannot determine query duration.",
                    threadEvidence(dbQueries, "JDBC / PostgreSQL query frames"),
                    "Database query execution",
                    "Correlate with database slow-query logs and query plans; review indexes, query volume and transaction duration.",
                    "MEDIUM",
                    "SUSPECTED"
            );

            setSourceLocation(queryFinding, dbQueries);
            findings.add(queryFinding);
        }

        // 9. PER-THREAD CPU TIME
        List<ThreadInfo> cpuReported = threads.stream()
                .filter(t -> t.getCpuTimeMillis() != null
                        && t.getCpuTimeMillis() > 0)
                .toList();

        if (!cpuReported.isEmpty()) {

            DiagnosticFinding cpuFinding = finding(
                    "Per-thread Cumulative CPU Time Observed",
                    "WARNING",
                    "The dump parser supplied cumulative per-thread CPU-time values. These values alone do not establish current CPU saturation or a runaway thread.",
                    cpuReported.stream()
                            .sorted((a, b) -> Double.compare(
                                    b.getCpuTimeMillis(),
                                    a.getCpuTimeMillis()
                            ))
                            .limit(5)
                            .map(t -> safeName(t) + "=" +
                                    String.format(
                                            Locale.ROOT,
                                            "%.2f ms",
                                            t.getCpuTimeMillis()
                                    ))
                            .collect(Collectors.joining("; ")),
                    "JVM thread CPU telemetry",
                    "Compare CPU-time deltas across repeated samples and correlate with process CPU usage before identifying a runaway thread.",
                    "LOW",
                    "OBSERVED_NOT_TRENDED"
            );

            setSourceLocation(cpuFinding, cpuReported);
            findings.add(cpuFinding);
        }

        return findings;
    }

    // SOURCE LOCATION EXTRACTION

    // SOURCE LOCATION EXTRACTION
    private String extractSourceLocation(List<ThreadInfo> threads) {

        if (threads == null || threads.isEmpty()) {
            return "";
        }

        return threads.stream()
                .filter(t -> t.getStackTrace() != null)
                .flatMap(t -> sourceLocationExtractor
                        .extractApplicationLocations(t.getStackTrace())
                        .stream())
                .findFirst()
                .map(location -> {
                    String className = location.className();

                    String simpleClassName = className.substring(
                            className.lastIndexOf('.') + 1
                    );

                    return simpleClassName + "." + location.methodName()
                            + " (" + location.getDisplayLocation() + ")";
                })
                .orElse("");
    }


    private void setSourceLocation(
            DiagnosticFinding finding,
            List<ThreadInfo> threads) {

        String location = extractSourceLocation(threads);

        finding.setSourceLocation(
                location.isBlank()
                        ? "Not available in uploaded dump"
                        : location
        );
    }

    // MATCHING THREADS
    private List<ThreadInfo> matching(
            List<ThreadInfo> threads,
            String regex) {

        return threads.stream()
                .filter(t -> text(t).matches("(?s).*?(" + regex + ").*"))
                .toList();
    }

    private String text(ThreadInfo thread) {

        return ((thread.getName() == null ? "" : thread.getName())
                + "\n"
                + (thread.getStackTrace() == null
                ? ""
                : thread.getStackTrace()))
                .toLowerCase(Locale.ROOT);
    }

    private boolean stateIs(ThreadInfo t, String state) {

        return state.equalsIgnoreCase(
                t.getState() == null ? "" : t.getState().trim()
        );
    }

    private String threadEvidence(
            List<ThreadInfo> threads,
            String reason) {

        return reason + ": "
                + threads.stream()
                .limit(8)
                .map(this::safeName)
                .collect(Collectors.joining(", "))
                + (threads.size() > 8
                ? " (and " + (threads.size() - 8) + " more)"
                : "");
    }

    private String safeName(ThreadInfo t) {

        return t.getName() == null || t.getName().isBlank()
                ? "Unnamed thread"
                : t.getName();
    }

    // FINDING CREATION
    private DiagnosticFinding finding(
            String title,
            String severity,
            String rootCause,
            String evidence,
            String component,
            String fix,
            String confidence,
            String status) {

        DiagnosticFinding f = new DiagnosticFinding();

        f.setTitle(title);
        f.setSeverity(severity);
        f.setRootCause(rootCause);
        f.setEvidence(evidence);
        f.setAffectedComponent(component);
        f.setRecommendedFix(fix);
        f.setConfidence(confidence);
        f.setStatus(status);

        return f;
    }
}
