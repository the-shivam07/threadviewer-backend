package com.threadviewer.dto;

public class DashboardResponse {
    private ThreadAnalysisResult threadAnalysis;
    private RuntimeMetricsResponse runtimeMetrics;

    public DashboardResponse() { }

    public DashboardResponse(ThreadAnalysisResult threadAnalysis, RuntimeMetricsResponse runtimeMetrics) {
        this.threadAnalysis = threadAnalysis;
        this.runtimeMetrics = runtimeMetrics;
    }

    public ThreadAnalysisResult getThreadAnalysis() { return threadAnalysis; }
    public void setThreadAnalysis(ThreadAnalysisResult threadAnalysis) { this.threadAnalysis = threadAnalysis; }
    public RuntimeMetricsResponse getRuntimeMetrics() { return runtimeMetrics; }
    public void setRuntimeMetrics(RuntimeMetricsResponse runtimeMetrics) { this.runtimeMetrics = runtimeMetrics; }
}
