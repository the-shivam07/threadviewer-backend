package com.threadviewer.controller;

import com.threadviewer.dto.RuntimeMetricsResponse;
import com.threadviewer.service.RuntimeMetricsService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/runtime")
public class RuntimeMetricsController {

    private final RuntimeMetricsService runtimeMetricsService;

    public RuntimeMetricsController(RuntimeMetricsService runtimeMetricsService) {
        this.runtimeMetricsService = runtimeMetricsService;
    }

    @GetMapping("/metrics")
    public RuntimeMetricsResponse getRuntimeMetrics() {
        return runtimeMetricsService.getRuntimeMetrics();
    }
}