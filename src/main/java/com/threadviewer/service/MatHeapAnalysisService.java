package com.threadviewer.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@Service
public class MatHeapAnalysisService {

    private static final Logger log = LoggerFactory.getLogger(MatHeapAnalysisService.class);

    // Reports the frontend fetches unconditionally after status == COMPLETED.
    // (suspects is wrapped in try/catch in App.jsx and dominator is only shown in an iframe.)
    private static final List<String> REQUIRED_REPORTS =
            List.of("overview", "components", "histogram");

    private static final List<String> ALL_REPORTS =
            List.of("overview", "suspects", "components", "histogram", "dominator");

    // MAT result tables are rendered as <table class="result"> ... </table>
    private static final Pattern RESULT_TABLE = Pattern.compile(
            "<table\\b[^>]*\\bclass\\s*=\\s*\"result\"[^>]*>(.*?)</table>",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL);

    private static final Pattern TABLE_HEADER = Pattern.compile(
            "<th\\b[^>]*>(.*?)</th>",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL);

    private static final Pattern HTML_TAG = Pattern.compile("<[^>]+>");

    private static final Pattern IMPORTANT_DIV = Pattern.compile(
            "<div\\b[^>]*\\bclass\\s*=\\s*\"important\"",
            Pattern.CASE_INSENSITIVE);

    // The table App.jsx parses for Components Analysis (fetchHeapComponentsData).
    private static final String[] HISTOGRAM_HEADERS =
            {"class name", "objects", "shallow heap", "retained heap"};

    private final Path workRoot;
    private final String matExecutable;
    private final String javaOptions;
    private final long maxUploadBytes;

    private final Map<String, Job> jobs = new ConcurrentHashMap<>();

    public MatHeapAnalysisService(
            @Value("${threadviewer.mat.work-dir:./heap-analysis-work}") String workDir,
            @Value("${threadviewer.mat.executable:}") String executable,
            @Value("${threadviewer.mat.jvm-options:-Xmx4g}") String javaOptions,
            @Value("${threadviewer.mat.max-upload-bytes:524288000}") long maxUploadBytes) {

        this.workRoot = Paths.get(workDir).toAbsolutePath().normalize();
        this.matExecutable = executable;
        this.javaOptions = javaOptions;
        this.maxUploadBytes = maxUploadBytes;
        // Optional Render diagnostics
        CompletableFuture.runAsync(this::logMatDiagnostics);
    }

    // Upload heap dump and create analysis job
    public Map<String, Object> submit(MultipartFile upload) throws IOException {

        if (upload == null || upload.isEmpty()) {
            throw new IllegalArgumentException("Please select a non-empty .hprof file.");
        }

        String original = Optional.ofNullable(upload.getOriginalFilename())
                .orElse("heap-dump.hprof");

        if (!original.toLowerCase(Locale.ROOT).endsWith(".hprof")) {
            throw new IllegalArgumentException("Only .hprof files are supported.");
        }

        if (upload.getSize() > maxUploadBytes) {
            throw new IllegalArgumentException("Heap dump exceeds the configured upload limit.");
        }

        String id = UUID.randomUUID().toString();
        Path jobDir = workRoot.resolve(id).normalize();

        if (!jobDir.startsWith(workRoot)) {
            throw new IllegalStateException("Invalid analysis path.");
        }

        Files.createDirectories(jobDir);

        String safeName = Paths.get(original)
                .getFileName()
                .toString()
                .replaceAll("[^A-Za-z0-9._-]", "_");

        Path dump = jobDir.resolve(safeName);

        try (InputStream in = upload.getInputStream()) {
            Files.copy(in, dump, StandardCopyOption.REPLACE_EXISTING);
        }

        Job job = new Job(
                id,
                safeName,
                "QUEUED",
                "Heap dump queued for MAT analysis.",
                Instant.now().toString(),
                jobDir
        );

        jobs.put(id, job);
        CompletableFuture.runAsync(() -> runMat(job, dump));

        return status(job);
    }

    // Get analysis job status
    public Map<String, Object> getStatus(String id) {

        Job job = jobs.get(id);

        if (job == null) {
            throw new NoSuchElementException(
                    "Heap analysis job was not found or has expired."
            );
        }

        return status(job);
    }

    // Get the main HTML page for a report
    public Path reportIndex(String id, String report) {
        return reportFile(id, report, null);
    }

    /*
     * Resolve the report's main HTML page or one of its supporting files.
     * Every report uses the same directory mapping here and in findReportPage().
     * Files are served ONLY from inside the report's own directory.
     */
    public Path reportFile(String id, String report, String relativePath) {

        Job job = jobs.get(id);

        if (job == null) {
            throw new NoSuchElementException("Heap analysis job was not found.");
        }

        if (!isAllowedReport(report)) {
            throw new IllegalArgumentException("Unknown report section.");
        }

        Path reportDir = reportDirectory(job, report);
        Path requested;

        if (relativePath == null || relativePath.isBlank()) {
            requested = findReportPage(job, report);
        } else {
            Path relative = Paths.get(relativePath);

            if (relative.isAbsolute()) {
                throw new IllegalArgumentException("Invalid report resource path.");
            }

            requested = reportDir.resolve(relative).normalize();

            if (!requested.startsWith(reportDir)) {
                throw new IllegalArgumentException("Invalid report resource path.");
            }
        }

        if (requested == null
                || !requested.startsWith(reportDir)
                || !Files.isRegularFile(requested)) {
            throw new NoSuchElementException(
                    "MAT report resource was not found: " + relativePath
            );
        }

        return requested;
    }

    private Path reportDirectory(Job job, String report) {

        return switch (report) {
            case "suspects" ->
                    job.dir.resolve("Leak_Suspects_Report");

            case "overview" ->
                    job.dir.resolve("Overview_Report");

            case "components" ->
                    job.dir.resolve("Top_Components_Report");

            case "histogram" ->
                    job.dir.resolve(job.baseName() + "_Histogram_Query");

            case "dominator" ->
                    job.dir.resolve(job.baseName() + "_Dominator_Tree_Query");

            default -> throw new IllegalArgumentException("Unknown report section.");
        };
    }

    private boolean isAllowedReport(String report) {
        return ALL_REPORTS.contains(report);
    }

    /*
     * Find the HTML page that contains the data the frontend parses.
     * A report is only "found" when the page it needs really exists; there is
     * no fallback to an arbitrary index.html that merely looks like a report.
     *
     *  overview   -> table.result with "Used heap dump" / "Number of objects"
     *  suspects   -> div.important
     *  components -> table.result with a "Retained Heap, %" column
     *  histogram  -> table.result with Class Name / Objects / Shallow Heap / Retained Heap
     *  dominator  -> table.result with Class Name / Retained Heap
     */
    private Path findReportPage(Job job, String report) {

        Path reportDir = reportDirectory(job, report);

        if (!Files.isDirectory(reportDir)) {
            throw new NoSuchElementException(
                    "MAT report directory was not generated: " + reportDir.getFileName()
            );
        }

        try {
            Optional<Path> page = switch (report) {
                case "overview" -> findHtmlPage(reportDir, html ->
                        RESULT_TABLE.matcher(html).find()
                                && containsText(html, "used heap dump")
                                && containsText(html, "number of objects"));

                case "suspects" -> findHtmlPage(reportDir,
                        html -> IMPORTANT_DIV.matcher(html).find());

                case "components" -> findHtmlPage(reportDir,
                        html -> hasResultTableWithHeaders(html, "retained heap, %"));

                case "histogram" -> findHtmlPage(reportDir,
                        html -> hasResultTableWithHeaders(html, HISTOGRAM_HEADERS));

                case "dominator" -> findHtmlPage(reportDir,
                        html -> hasResultTableWithHeaders(html, "class name", "retained heap"));

                default -> Optional.empty();
            };

            return page.orElseThrow(() -> new NoSuchElementException(
                    "MAT generated the '" + report
                            + "' report but the expected data table was not found in it."));

        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    // Search the report's HTML pages in a deterministic order (shallowest first,
    // then by file name, so index.html wins over pages/*.html) and return the
    // first page accepted by the predicate.
    private Optional<Path> findHtmlPage(Path reportDir, Predicate<String> accepts)
            throws IOException {

        try (var paths = Files.walk(reportDir, 8)) {
            return paths
                    .filter(Files::isRegularFile)
                    .filter(path -> path.getFileName().toString()
                            .toLowerCase(Locale.ROOT).endsWith(".html"))
                    .sorted(Comparator
                            .comparingInt((Path path) ->
                                    reportDir.relativize(path).getNameCount())
                            .thenComparing(path -> path.getFileName().toString(),
                                    String.CASE_INSENSITIVE_ORDER))
                    .filter(path -> pageMatches(path, accepts))
                    .findFirst();
        }
    }

    private boolean pageMatches(Path page, Predicate<String> accepts) {
        try {
            return accepts.test(
                    new String(Files.readAllBytes(page), StandardCharsets.UTF_8));
        } catch (IOException e) {
            return false;
        }
    }

    // Same logic as the frontend: some table.result must contain ALL headers.
    private boolean hasResultTableWithHeaders(String html, String... requiredHeaders) {

        Matcher table = RESULT_TABLE.matcher(html);

        while (table.find()) {
            Set<String> headers = new HashSet<>();
            Matcher th = TABLE_HEADER.matcher(table.group(1));

            while (th.find()) {
                headers.add(plainText(th.group(1)));
            }

            if (headers.containsAll(Arrays.asList(requiredHeaders))) {
                return true;
            }
        }
        return false;
    }

    private boolean containsText(String html, String text) {
        return plainText(html).contains(text);
    }

    private String plainText(String html) {
        return HTML_TAG.matcher(html).replaceAll(" ")
                .replace("&nbsp;", " ")
                .replace("&#160;", " ")
                .replace("&amp;", "&")
                .replace("&gt;", ">")
                .replace("&lt;", "<")
                .replace('\u00a0', ' ')
                .replaceAll("\\s+", " ")
                .trim()
                .toLowerCase(Locale.ROOT);
    }

    private long lastModified(Path path) {
        try {
            return Files.getLastModifiedTime(path).toMillis();
        } catch (IOException e) {
            return 0;
        }
    }

    // Execute Eclipse MAT
    private void runMat(Job job, Path dump) {

        job.state = "RUNNING";
        job.message = "MAT is parsing the HPROF file and building the dominator tree.";

        try {

            if (matExecutable == null || matExecutable.isBlank()) {
                throw new IllegalStateException("MAT executable is not configured.");
            }

            Path executable = Paths.get(matExecutable)
                    .toAbsolutePath()
                    .normalize();

            if (!Files.isRegularFile(executable)) {
                throw new IllegalStateException(
                        "MAT executable was not found: " + executable
                );
            }

            List<String> command = new ArrayList<>();

            if (isWindows()
                    && executable.toString().toLowerCase(Locale.ROOT).endsWith(".bat")) {
                command.add("cmd.exe");
                command.add("/c");
            }

            command.add(executable.toString());
            command.add(dump.toString());
            command.add("org.eclipse.mat.api:suspects");
            command.add("org.eclipse.mat.api:overview");
            command.add("org.eclipse.mat.api:top_components");
            command.add("-vmargs");
            command.add("-" + javaOptions.replaceFirst("^-", ""));

            ProcessBuilder pb = new ProcessBuilder(command)
                    .directory(job.dir.toFile())
                    .redirectErrorStream(true);

            pb.environment().put(
                    "MAT_MAX_HEAP",
                    javaOptions.replaceFirst("^-Xmx", "")
            );

            Path matLog = job.dir.resolve("mat-analysis.log");
            pb.redirectOutput(ProcessBuilder.Redirect.appendTo(matLog.toFile()));

            Process process = pb.start();

            boolean finished = process.waitFor(12, TimeUnit.HOURS);

            if (!finished) {
                process.destroyForcibly();
                throw new IllegalStateException(
                        "MAT analysis timed out after 12 hours."
                );
            }

            if (process.exitValue() != 0) {

                log.error("MAT process failed for Job {} with exit code {}",
                        job.id, process.exitValue());


                if (Files.exists(matLog)) {
                    try {
                        List<String> lines = Files.readAllLines(matLog);

                        int start = Math.max(0, lines.size() - 80);

                        log.error("===== MAT ANALYSIS LOG (LAST 80 LINES) =====");

                        lines.subList(start, lines.size())
                                .forEach(log::error);

                        log.error("===== END MAT ANALYSIS LOG =====");

                    } catch (IOException e) {
                        log.error("Could not read MAT log file", e);
                    }
                }

                throw new IllegalStateException(
                        "MAT analysis failed. Check Render application logs."
                );
            }

            // Extract the three main MAT reports into separate directories.
            extractGeneratedArchives(job);

            // Run optional queries independently so their ZIPs cannot
            // re-extract or overwrite the main report folders.
            runOptionalQuery(job, dump, "histogram", "Histogram_Query");
            runOptionalQuery(job, dump, "dominator_tree", "Dominator_Tree_Query");

            // The plain "histogram" query has no Retained Heap column, but the
            // frontend's Components Analysis table requires one. MAT's own
            // "Class Histogram" page (System Overview report) has it.
            ensureHistogramPageWithRetainedHeap(job);

            // A report is advertised only if the page the frontend needs exists.
            List<String> available = new ArrayList<>();

            for (String report : ALL_REPORTS) {
                try {
                    findReportPage(job, report);
                    available.add(report);
                } catch (RuntimeException e) {
                    log.warn("Job {}: report '{}' is not available: {}",
                            job.id, report, e.getMessage());
                }
            }

            job.reports = List.copyOf(available);

            List<String> missingRequired = REQUIRED_REPORTS.stream()
                    .filter(report -> !available.contains(report))
                    .toList();

            if (!missingRequired.isEmpty()) {
                job.state = "FAILED";
                job.message = "MAT finished, but the data required for "
                        + missingRequired + " was not found. Check mat-analysis.log "
                        + "and the application log.";
                log.error("Job {}: {}", job.id, job.message);
                return;
            }

            job.state = "COMPLETED";
            job.message = "MAT analysis completed successfully.";

        } catch (Exception e) {
            log.error("Job {}: MAT analysis failed", job.id, e);
            job.state = "FAILED";
            job.message = Optional.ofNullable(e.getMessage())
                    .orElse("MAT analysis failed.");
        }
    }

    // Extract the main MAT ZIP files without allowing their index/pages/assets
    // to overwrite one another.
    private void extractGeneratedArchives(Job job) throws IOException {

        List<Path> archives;

        try (var paths = Files.list(job.dir)) {
            archives = paths
                    .filter(Files::isRegularFile)
                    .filter(path -> path.getFileName().toString()
                            .toLowerCase(Locale.ROOT).endsWith(".zip"))
                    .toList();
        }

        for (Path archive : archives) {

            String archiveName = archive.getFileName()
                    .toString()
                    .toLowerCase(Locale.ROOT);

            Path destination;

            if (archiveName.contains("leak_suspects")) {
                destination = job.dir.resolve("Leak_Suspects_Report");

            } else if (archiveName.contains("system_overview")) {
                destination = job.dir.resolve("Overview_Report");

            } else if (archiveName.contains("top_components")) {
                destination = job.dir.resolve("Top_Components_Report");

            } else {
                // Unknown ZIPs are not extracted into the shared job root.
                // Optional query ZIPs are handled by runOptionalQuery().
                log.debug("Job {}: ignoring unrecognised archive {}", job.id, archiveName);
                continue;
            }

            if (Files.exists(destination)) {
                deleteTree(destination);
            }

            Files.createDirectories(destination);
            extractZipSafely(archive, destination);
        }
    }

    // Execute an optional MAT query and isolate the ZIP generated by that query.
    // MAT versions may use different ZIP names, so do not assume *_Query.zip.
    private void runOptionalQuery(
            Job job,
            Path dump,
            String query,
            String outputFolder) {

        Path targetDir = job.dir.resolve(job.baseName() + "_" + outputFolder);
        Path tempDir = job.dir.resolve("_mat_" + outputFolder + "_temp");
        long queryStartedAt = System.currentTimeMillis();

        try {
            if (Files.exists(targetDir)) {
                deleteTree(targetDir);
            }
            if (Files.exists(tempDir)) {
                deleteTree(tempDir);
            }

            // Record existing ZIP timestamps so we can identify the ZIP
            // created or replaced by this exact query.
            Map<Path, Long> zipTimestampsBefore = new HashMap<>();
            try (var paths = Files.list(job.dir)) {
                paths.filter(Files::isRegularFile)
                        .filter(path -> path.getFileName().toString()
                                .toLowerCase(Locale.ROOT).endsWith(".zip"))
                        .forEach(path -> zipTimestampsBefore.put(
                                path, lastModified(path)));
            }

            List<String> command = new ArrayList<>();
            Path executable = Paths.get(matExecutable)
                    .toAbsolutePath()
                    .normalize();

            if (isWindows()
                    && executable.toString().toLowerCase(Locale.ROOT).endsWith(".bat")) {
                command.add("cmd.exe");
                command.add("/c");
            }

            command.add(executable.toString());
            command.add(dump.toString());
            command.add("-command=" + query);
            command.add("org.eclipse.mat.api:query");
            command.add("-format=html");
            command.add("-vmargs");
            command.add("-" + javaOptions.replaceFirst("^-", ""));

            Path matLog = job.dir.resolve("mat-analysis.log");
            Process process = new ProcessBuilder(command)
                    .directory(job.dir.toFile())
                    .redirectErrorStream(true)
                    .redirectOutput(ProcessBuilder.Redirect.appendTo(matLog.toFile()))
                    .start();

            boolean finished = process.waitFor(12, TimeUnit.HOURS);
            if (!finished) {
                process.destroyForcibly();
                log.warn("Job {}: MAT query '{}' timed out.", job.id, query);
                return;
            }
            if (process.exitValue() != 0) {
                log.warn("Job {}: MAT query '{}' exited with code {}. See mat-analysis.log.",
                        job.id, query, process.exitValue());
                return;
            }

            // Find the ZIP produced by this query, regardless of MAT's
            // version-specific output filename.
            Path queryZip;
            try (var paths = Files.list(job.dir)) {
                queryZip = paths
                        .filter(Files::isRegularFile)
                        .filter(path -> path.getFileName().toString()
                                .toLowerCase(Locale.ROOT).endsWith(".zip"))
                        .filter(path -> {
                            String name = path.getFileName().toString()
                                    .toLowerCase(Locale.ROOT);

                            // Never mistake one of the three main reports
                            // for the output of an optional query.
                            if (name.contains("leak_suspects")
                                    || name.contains("system_overview")
                                    || name.contains("top_components")) {
                                return false;
                            }

                            long currentModified = lastModified(path);
                            long previousModified = zipTimestampsBefore
                                    .getOrDefault(path, -1L);

                            return currentModified >= queryStartedAt
                                    || currentModified > previousModified;
                        })
                        .max(Comparator.comparingLong(this::lastModified))
                        .orElse(null);
            }

            if (queryZip == null) {
                log.warn("Job {}: MAT query '{}' finished but produced no ZIP.",
                        job.id, query);
                return;
            }

            Files.createDirectories(tempDir);
            extractZipSafely(queryZip, tempDir);

            // MAT can package the HTML report either directly at ZIP root
            // or inside a single wrapper directory.
            Path reportContent = findExtractedReportRoot(tempDir);

            if (reportContent == null) {
                log.warn("Job {}: MAT query '{}' ZIP {} had no report entry page.",
                        job.id, query, queryZip.getFileName());
                return;
            }

            if (Files.exists(targetDir)) {
                deleteTree(targetDir);
            }

            Files.move(reportContent, targetDir, StandardCopyOption.REPLACE_EXISTING);

            Files.deleteIfExists(queryZip);

        } catch (Exception e) {
            // Optional query failure must not invalidate the main MAT reports,
            // but it must never be silent.
            log.warn("Job {}: MAT query '{}' failed: {}", job.id, query, e.toString(), e);
        } finally {
            try {
                if (Files.exists(tempDir)) {
                    deleteTree(tempDir);
                }
            } catch (IOException e) {
                log.debug("Job {}: could not remove temp dir {}", job.id, tempDir, e);
            }
        }
    }

    /*
     * Components Analysis (App.jsx fetchHeapComponentsData) requests
     * /reports/histogram and needs a table.result with the headers
     * Class Name / Objects / Shallow Heap / Retained Heap.
     *
     * The raw "histogram" query only has Class Name / Objects / Shallow Heap,
     * so if the histogram folder has no such page, copy MAT's own "Class
     * Histogram" page (which does have Retained Heap) from one of the other
     * reports into the histogram folder, together with any missing static
     * assets (CSS, JS, icons) the page references. The query's own
     * index.html is left untouched.
     */
    private void ensureHistogramPageWithRetainedHeap(Job job) {

        Path histogramDir = reportDirectory(job, "histogram");

        try {
            if (Files.isDirectory(histogramDir)
                    && findHtmlPage(histogramDir,
                    html -> hasResultTableWithHeaders(html, HISTOGRAM_HEADERS)).isPresent()) {
                return;
            }

            for (String donor : List.of("overview", "suspects", "components")) {

                Path donorDir = reportDirectory(job, donor);

                if (!Files.isDirectory(donorDir)) {
                    continue;
                }

                Optional<Path> page = findHtmlPage(donorDir,
                        html -> hasResultTableWithHeaders(html, HISTOGRAM_HEADERS));

                if (page.isEmpty()) {
                    continue;
                }

                Files.createDirectories(histogramDir);

                Path pageTarget = histogramDir
                        .resolve(donorDir.relativize(page.get()).toString())
                        .normalize();

                if (!pageTarget.startsWith(histogramDir)) {
                    throw new IOException("Unsafe histogram page path.");
                }

                Files.createDirectories(pageTarget.getParent());
                Files.copy(page.get(), pageTarget, StandardCopyOption.REPLACE_EXISTING);

                copyMissingStaticAssets(donorDir, histogramDir);

                log.info("Job {}: histogram report now includes {} (from {}).",
                        job.id, histogramDir.relativize(pageTarget), donor);
                return;
            }

            log.warn("Job {}: no page with Class Name/Objects/Shallow Heap/Retained Heap "
                    + "was found in any generated MAT report.", job.id);

        } catch (IOException e) {
            log.warn("Job {}: could not prepare the histogram report: {}",
                    job.id, e.toString(), e);
        }
    }

    // Copy donor files that the target lacks, except the donor's HTML pages
    // (index.html, pages/**), so the target's own entry page is never replaced.
    private void copyMissingStaticAssets(Path donorDir, Path targetDir) throws IOException {

        List<Path> files;

        try (var paths = Files.walk(donorDir, 4)) {
            files = paths.filter(Files::isRegularFile).toList();
        }

        for (Path file : files) {

            Path relative = donorDir.relativize(file);
            String name = file.getFileName().toString().toLowerCase(Locale.ROOT);

            if (name.endsWith(".html")
                    || (relative.getNameCount() > 1
                    && "pages".equals(relative.getName(0).toString()))) {
                continue;
            }

            Path target = targetDir.resolve(relative.toString()).normalize();

            if (!target.startsWith(targetDir) || Files.exists(target)) {
                continue;
            }

            Files.createDirectories(target.getParent());
            Files.copy(file, target);
        }
    }

    // Locate the directory containing the report entry point after ZIP extraction.
    private Path findExtractedReportRoot(Path extractedDir) throws IOException {

        Path rootIndex = extractedDir.resolve("index.html");
        if (Files.isRegularFile(rootIndex)) {
            return extractedDir;
        }

        Path rootPages = extractedDir.resolve("pages");
        if (Files.isDirectory(rootPages)) {
            return extractedDir;
        }

        try (var paths = Files.walk(extractedDir, 4)) {
            return paths
                    .filter(Files::isDirectory)
                    .filter(directory -> !directory.equals(extractedDir))
                    .filter(directory ->
                            Files.isRegularFile(directory.resolve("index.html"))
                                    || Files.isDirectory(directory.resolve("pages")))
                    .min(Comparator.comparingInt(Path::getNameCount))
                    .orElse(null);
        }
    }

    private void deleteTree(Path directory) throws IOException {

        if (!Files.exists(directory)) {
            return;
        }

        try (var paths = Files.walk(directory)) {
            for (Path path : paths
                    .sorted(Comparator.reverseOrder())
                    .toList()) {
                Files.deleteIfExists(path);
            }
        }
    }

    // Safe ZIP extraction - prevents Zip Slip
    private void extractZipSafely(
            Path zip,
            Path destination) throws IOException {

        Path safeDestination = destination.toAbsolutePath().normalize();

        Files.createDirectories(safeDestination);

        try (ZipInputStream zis = new ZipInputStream(Files.newInputStream(zip))) {

            ZipEntry entry;

            while ((entry = zis.getNextEntry()) != null) {

                Path target = safeDestination
                        .resolve(entry.getName())
                        .normalize();

                if (!target.startsWith(safeDestination)) {
                    throw new IOException("Unsafe path in MAT report archive.");
                }

                if (entry.isDirectory()) {
                    Files.createDirectories(target);

                } else {
                    Files.createDirectories(target.getParent());

                    try (OutputStream out = Files.newOutputStream(
                            target,
                            StandardOpenOption.CREATE,
                            StandardOpenOption.TRUNCATE_EXISTING)) {
                        zis.transferTo(out);
                    }
                }

                zis.closeEntry();
            }
        }
    }

    // Build job status response
    private Map<String, Object> status(Job job) {

        Map<String, Object> response = new LinkedHashMap<>();

        response.put("jobId", job.id);
        response.put("fileName", job.fileName);
        response.put("status", job.state);
        response.put("message", job.message);
        response.put("createdAt", job.createdAt);
        response.put("reports", job.reports);

        return response;
    }


    // ===== Optional diagnostics for Render =====
    // Enabled only when THREADVIEWER_MAT_DIAG is set.
    private void logMatDiagnostics() {

        String mode = System.getenv("THREADVIEWER_MAT_DIAG");

        if (mode == null || mode.isBlank() || isWindows()) {
            return;
        }

        try {
            log.info("MAT-DIAG begin mode={} executable={} jvmOptions={} workRoot={}",
                    mode, matExecutable, javaOptions, workRoot);

            Files.createDirectories(workRoot);

            Path exec = Paths.get(matExecutable).toAbsolutePath().normalize();

            log.info("MAT-DIAG launcher exists={} regularFile={} executable={}",
                    Files.exists(exec), Files.isRegularFile(exec), Files.isExecutable(exec));

            String matDir = null;

            if (Files.isRegularFile(exec) && Files.size(exec) < 4096) {
                String script = Files.readString(exec);
                log.info("MAT-DIAG launcher script:\n{}", script);

                for (String line : script.split("\\R")) {
                    if (line.startsWith("cd \"") && line.lastIndexOf('"') > 3) {
                        matDir = line.substring(4, line.lastIndexOf('"'));
                    }
                }
            }

            log.info("MAT-DIAG spring heap max={} MB, cpus={}, work dir free={} MB",
                    Runtime.getRuntime().maxMemory() / 1048576,
                    Runtime.getRuntime().availableProcessors(),
                    Files.getFileStore(workRoot).getUsableSpace() / 1048576);

            for (String file : List.of(
                    "/sys/fs/cgroup/memory.max",
                    "/sys/fs/cgroup/memory.current",
                    "/sys/fs/cgroup/memory/memory.limit_in_bytes")) {

                Path cgroup = Paths.get(file);

                if (Files.isReadable(cgroup)) {
                    log.info("MAT-DIAG {} = {}", file, Files.readString(cgroup).trim());
                }
            }

            diagRun("java -version", List.of("java", "-version"));

            if (matDir != null) {
                diagRun("ls MAT dir", List.of("ls", "-l", matDir));
            }

            diagRun("MAT launcher without dump",
                    List.of(exec.toString(), "-vmargs",
                            "-" + javaOptions.replaceFirst("^-", "")));

            if ("selfdump".equalsIgnoreCase(mode)) {

                String id = "diag-" + UUID.randomUUID();
                Path dir = workRoot.resolve(id).normalize();

                Files.createDirectories(dir);

                Path dump = dir.resolve("diag.hprof");

                java.lang.management.ManagementFactory
                        .getPlatformMXBean(
                                com.sun.management.HotSpotDiagnosticMXBean.class)
                        .dumpHeap(dump.toString(), true);

                log.info("MAT-DIAG self heap dump created: {} MB",
                        Files.size(dump) / 1048576);

                Job diagJob = new Job(
                        id,
                        "diag.hprof",
                        "QUEUED",
                        "diagnostic",
                        Instant.now().toString(),
                        dir
                );

                runMat(diagJob, dump);

                log.info("MAT-DIAG selfdump result: state={} message={} reports={}",
                        diagJob.state, diagJob.message, diagJob.reports);

                deleteTree(dir);
            }

            log.info("MAT-DIAG end");

        } catch (Throwable t) {
            log.error("MAT-DIAG failed", t);
        }
    }

    // Runs a diagnostic command and logs its output.
    private void diagRun(String label, List<String> command) {

        try {
            Path out = Files.createTempFile("mat-diag", ".txt");

            Process process = new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .redirectOutput(out.toFile())
                    .start();

            boolean finished = process.waitFor(3, TimeUnit.MINUTES);

            if (!finished) {
                process.destroyForcibly();
            }

            log.info("MAT-DIAG [{}] finished={} exit={}",
                    label,
                    finished,
                    finished ? process.exitValue() : "timeout");

            String[] lines = new String(
                    Files.readAllBytes(out),
                    java.nio.charset.StandardCharsets.UTF_8
            ).split("\\R");

            for (int i = 0; i < Math.min(lines.length, 80); i++) {
                log.info("MAT-DIAG [{}] {}", label, lines[i]);
            }

            Files.deleteIfExists(out);

        } catch (Exception e) {
            log.error("MAT-DIAG [{}] could not be started", label, e);
        }
    }


    private boolean isWindows() {
        return System.getProperty("os.name")
                .toLowerCase(Locale.ROOT)
                .contains("win");
    }

    private static class Job {

        final String id;
        final String fileName;
        final String createdAt;
        final Path dir;

        volatile String state;
        volatile String message;
        volatile List<String> reports = List.of();

        Job(
                String id,
                String fileName,
                String state,
                String message,
                String createdAt,
                Path dir) {

            this.id = id;
            this.fileName = fileName;
            this.state = state;
            this.message = message;
            this.createdAt = createdAt;
            this.dir = dir;
        }

        String baseName() {
            return fileName.replaceFirst("(?i)\\.hprof$", "");
        }
    }
}
