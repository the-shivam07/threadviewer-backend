package com.threadviewer.service;

import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Service;
import com.threadviewer.dto.RuntimeMetricsResponse;
import com.threadviewer.dto.MetricReading;

@Service
public class RuntimeMetricsService {

    private final MeterRegistry meterRegistry;

    public RuntimeMetricsService(MeterRegistry meterRegistry) {
        this.meterRegistry = meterRegistry;
    }

    public MetricReading getMetricReading(String metricName) {

        return meterRegistry.getMeters().stream()
                .filter(meter -> meter.getId().getName().equals(metricName))
                .findFirst()
                .map(meter -> {
                    double value = meter.measure().iterator().next().getValue();

                    return new MetricReading(value, true, "AVAILABLE");
                })
                .orElseGet(() ->
                        new MetricReading(0.0, false, "UNAVAILABLE")
                );
    }
    public double getTomcatBusyThreads() {
        return getMetricValue("tomcat.threads.busy");
    }

    public double getTomcatCurrentThreads() {
        return getMetricValue("tomcat.threads.current");
    }

    public double getTomcatMaxThreads() {
        return getMetricValue("tomcat.threads.config.max");
    }

    public double getTomcatFreeThreads() {
        return getTomcatCurrentThreads() - getTomcatBusyThreads();
    }
    // JVM Metrics
    public double getLiveJvmThreads() {
        return getMetricValue("jvm.threads.live");
    }

    public double getPeakJvmThreads() {
        return getMetricValue("jvm.threads.peak");
    }

    // CPU Metrics
    public double getProcessCpuUsage() {
        return getMetricValue("process.cpu.usage") * 100;
    }

    public double getSystemCpuUsage() {
        return getMetricValue("system.cpu.usage") * 100;
    }

    // Database Connection Metrics
    public double getActiveDbConnections() {
        return getMetricValue("hikaricp.connections.active");
    }

    public double getIdleDbConnections() {
        return getMetricValue("hikaricp.connections.idle");
    }

    public double getPendingDbConnections() {
        return getMetricValue("hikaricp.connections.pending");
    }

    public double getMaxDbConnections() {
        return getMetricValue("hikaricp.connections.max");
    }

    public RuntimeMetricsResponse getRuntimeMetrics() {

        RuntimeMetricsResponse response = new RuntimeMetricsResponse();

        response.setTomcatBusyThreads(getTomcatBusyThreads());
        response.setTomcatCurrentThreads(getTomcatCurrentThreads());
        response.setTomcatMaxThreads(getTomcatMaxThreads());
        response.setTomcatFreeThreads(getTomcatFreeThreads());

        response.setLiveJvmThreads(getLiveJvmThreads());
        response.setPeakJvmThreads(getPeakJvmThreads());

        response.setProcessCpuUsage(getProcessCpuUsage());
        response.setSystemCpuUsage(getSystemCpuUsage());

        response.setActiveDbConnections(getActiveDbConnections());
        response.setIdleDbConnections(getIdleDbConnections());
        response.setPendingDbConnections(getPendingDbConnections());
        response.setMaxDbConnections(getMaxDbConnections());

        return response;
    }
    public double getMetricValue(String metricName) {

        return getMetricReading(metricName).getValue();
    }
}