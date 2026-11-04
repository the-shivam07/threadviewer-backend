package com.threadviewer.controller;

import com.threadviewer.service.MatHeapAnalysisService;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Path;
import java.util.Map;
import java.util.NoSuchElementException;

@RestController
@RequestMapping("/api/v1/heap")
public class HeapDumpController {
    private final MatHeapAnalysisService matService;

    public HeapDumpController(MatHeapAnalysisService matService) {
        this.matService = matService;
    }

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> upload(@RequestParam("file") MultipartFile file) {
        try {
            return ResponseEntity.accepted().body(matService.submit(file));
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Could not store heap dump.", e);
        }
    }

    @GetMapping("/jobs/{jobId}")
    public Map<String, Object> status(@PathVariable String jobId) {
        try {
            return matService.getStatus(jobId);
        } catch (NoSuchElementException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage(), e);
        }
    }

    /*@GetMapping("/jobs/{jobId}/reports/{report}")
    public ResponseEntity<Resource> reportIndex(@PathVariable String jobId, @PathVariable String report) {
        return reportFile(jobId, report, null);
    }*/
    @GetMapping("/jobs/{jobId}/reports/{report}")
    public ResponseEntity<Void> reportIndex(
            @PathVariable String jobId,
            @PathVariable String report) {

        try {
            Path reportPage = matService.reportFile(jobId, report, null);

            String fileName = reportPage.getFileName().toString();

            String reportFolder = reportPage.getParent()
                    .getFileName()
                    .toString();

            String location = "/api/v1/heap/jobs/"
                    + jobId
                    + "/reports/"
                    + report
                    + (reportFolder.equals("pages") ? "/pages/" : "/")
                    + fileName;

            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(location))
                    .build();

        } catch (NoSuchElementException e) {
            throw new ResponseStatusException(
                    HttpStatus.NOT_FOUND, e.getMessage(), e);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST, e.getMessage(), e);
        }
    }
    @GetMapping("/jobs/{jobId}/reports/{report}/**")
    public ResponseEntity<Resource> reportAsset(@PathVariable String jobId, @PathVariable String report,
                                                jakarta.servlet.http.HttpServletRequest request) {
        String uri = request.getRequestURI();
        String marker = "/reports/" + report + "/";
        int index = uri.indexOf(marker);
        String relative = index < 0 ? "index.html" : uri.substring(index + marker.length());
        return reportFile(jobId, report, relative);
    }

    private ResponseEntity<Resource> reportFile(String jobId, String report, String relative) {
        try {
            Path path = matService.reportFile(jobId, report, relative);
            Resource resource = new FileSystemResource(path);
            String name = path.getFileName().toString().toLowerCase();
            MediaType type = name.endsWith(".html") ? MediaType.TEXT_HTML
                    : name.endsWith(".css") ? MediaType.valueOf("text/css")
                    : name.endsWith(".js") ? MediaType.valueOf("application/javascript")
                    : name.endsWith(".png") ? MediaType.IMAGE_PNG
                    : name.endsWith(".gif") ? MediaType.IMAGE_GIF
                    : name.endsWith(".jpg") || name.endsWith(".jpeg") ? MediaType.IMAGE_JPEG
                    : MediaType.APPLICATION_OCTET_STREAM;
            return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + path.getFileName() + "\"")
                    .contentType(type).body(resource);
        } catch (NoSuchElementException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage(), e);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage(), e);
        }
    }
}
