package com.threadviewer.controller;

import com.threadviewer.dto.DashboardResponse;
import com.threadviewer.dto.ThreadAnalysisResult;
import com.threadviewer.dto.ThreadDumpData;
import com.threadviewer.parser.ThreadDumpParser;
import com.threadviewer.service.RuntimeMetricsService;
import com.threadviewer.service.ThreadAnalysisService;
import org.springframework.http.HttpStatus;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;

@RestController
@RequestMapping("/api/v1/thread")
public class ThreadAnalysisController {

    private final ThreadAnalysisService analysisService;
    private final ThreadDumpParser parser;
    private final RuntimeMetricsService runtimeMetricsService;

    public ThreadAnalysisController(
            ThreadAnalysisService analysisService,
            ThreadDumpParser parser,
            RuntimeMetricsService runtimeMetricsService) {
        this.analysisService = analysisService;
        this.parser = parser;
        this.runtimeMetricsService = runtimeMetricsService;
    }

    @PostMapping("/analyze")
    public ThreadAnalysisResult analyze(@RequestBody ThreadDumpData dump) {
        return analysisService.analyze(dump);
    }

    // Existing endpoint retained for compatibility with older frontend versions.
    @PostMapping("/upload")
    public ThreadAnalysisResult uploadAndAnalyze(@RequestParam("file") MultipartFile file) {
        return analyzeUploadedFile(file);
    }

    // Combined endpoint used by the updated dashboard frontend.
    @PostMapping("/dashboard/upload")
    public DashboardResponse uploadAndAnalyzeDashboard(@RequestParam("file") MultipartFile file) {
        ThreadAnalysisResult threadAnalysis = analyzeUploadedFile(file);
        return new DashboardResponse(threadAnalysis, runtimeMetricsService.getRuntimeMetrics());
    }

    private ThreadAnalysisResult analyzeUploadedFile(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Please upload a non-empty thread dump file");
        }

        String originalFilename = file.getOriginalFilename();
        String filename = StringUtils.cleanPath(originalFilename == null ? "" : originalFilename);
        String extension = filename.contains(".")
                ? filename.substring(filename.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)
                : "";

        if (!List.of("txt", "tdump", "log").contains(extension)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Unsupported file type. Allowed: txt, tdump, log");
        }

        long maxFileSize = 10L * 1024 * 1024;
        if (file.getSize() > maxFileSize) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,
                    "File size must not exceed 10 MB");
        }

        Path tempFile = null;
        try {
            tempFile = Files.createTempFile("threadviewer-", ".txt");
            file.transferTo(tempFile);
            ThreadDumpData dump = parser.parse(tempFile.toString());
            return analysisService.analyze(dump);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                    "Unable to process thread dump file", e);
        } finally {
            if (tempFile != null) {
                try {
                    Files.deleteIfExists(tempFile);
                } catch (IOException ignored) {
                    // Temporary-file cleanup failure does not change analysis result.
                }
            }
        }
    }
}
