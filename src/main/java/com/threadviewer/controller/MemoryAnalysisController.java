
package com.threadviewer.controller;

import com.threadviewer.dto.MemoryAnalysisResponse;
import com.threadviewer.service.MemoryAnalysisService;
import org.springframework.http.HttpStatus;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;

@RestController
@RequestMapping("/api/v1/memory")
public class MemoryAnalysisController {

    private final MemoryAnalysisService memoryAnalysisService;

    public MemoryAnalysisController(
            MemoryAnalysisService memoryAnalysisService) {
        this.memoryAnalysisService = memoryAnalysisService;
    }

    @PostMapping("/upload")
    public MemoryAnalysisResponse uploadAndAnalyze(
            @RequestParam("file") MultipartFile file) {

        if (file.isEmpty()) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Please upload a non-empty memory dump file"
            );
        }

        String filename = StringUtils.cleanPath(
                file.getOriginalFilename() == null
                        ? "" : file.getOriginalFilename()
        );

        String extension = filename.contains(".")
                ? filename.substring(filename.lastIndexOf('.') + 1)
                .toLowerCase(Locale.ROOT)
                : "";

        if (!extension.equals("txt") && !extension.equals("log")) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Unsupported file type. Allowed: txt, log"
            );
        }

        if (file.getSize() > 10L * 1024 * 1024) {
            throw new ResponseStatusException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "File size must not exceed 10 MB"
            );
        }

        Path tempFile = null;

        try {
            tempFile = Files.createTempFile(
                    "memory-viewer-", ".txt"
            );

            file.transferTo(tempFile);

            var result = memoryAnalysisService.analyzeMemoryDump(
                    tempFile.toString()
            );

            return MemoryAnalysisResponse.builder()
                    .heapUsedMB((Long) result.get("heapUsedMB"))
                    .heapCommittedMB((Long) result.get("heapCommittedMB"))
                    .heapMaxMB((Long) result.get("heapMaxMB"))
                    .freeHeapMB((Long) result.get("freeHeapMB"))
                    .heapUtilizationPercentage(
                            (Double) result.get("heapUtilizationPercentage"))
                    .memoryStatus((String) result.get("memoryStatus"))
                    .build();

        } catch (IOException e) {
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR,
                    "Unable to process memory dump file",
                    e
            );
        } finally {
            if (tempFile != null) {
                try {
                    Files.deleteIfExists(tempFile);
                } catch (IOException ignored) {
                    // Cleanup failure can be logged.
                }
            }
        }
    }
}
