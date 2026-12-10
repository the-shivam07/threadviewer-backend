
package com.threadviewer.service;

import com.threadviewer.dto.DashboardResponse;
import com.threadviewer.dto.ThreadAnalysisResult;
import org.springframework.stereotype.Service;

@Service
public class DashboardService {

    private final ThreadAnalysisService threadAnalysisService;
    private final RuntimeMetricsService runtimeMetricsService;

    public DashboardService(
            ThreadAnalysisService threadAnalysisService,
            RuntimeMetricsService runtimeMetricsService) {

        this.threadAnalysisService = threadAnalysisService;
        this.runtimeMetricsService = runtimeMetricsService;
    }

    public DashboardResponse getDashboard(ThreadAnalysisResult threadAnalysis) {

        DashboardResponse response = new DashboardResponse();

        response.setThreadAnalysis(threadAnalysis);
        response.setRuntimeMetrics(
                runtimeMetricsService.getRuntimeMetrics()
        );

        return response;
    }
}
