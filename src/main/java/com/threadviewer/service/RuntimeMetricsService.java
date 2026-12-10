package com.threadviewer.service;


import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.Measurement;
import com.threadviewer.dto.RuntimeMetricsResponse;
import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Measurement;
import org.springframework.stereotype.Service;



@Service
public class RuntimeMetricsService {
    private final MeterRegistry meterRegistry;

    public RuntimeMetricsService(MeterRegistry meterRegistry) {
        this.meterRegistry = meterRegistry;
    }

    // Missing or unreadable meters stay null so the API/UI can display N/A, never a misleading zero.
    private Double read(String metricName) {

        for (Meter meter : meterRegistry.getMeters()) {

            if (!metricName.equals(meter.getId().getName())) {
                continue;
            }

            for (Measurement measurement : meter.measure()) {

                double value = measurement.getValue();

                if (Double.isFinite(value)) {
                    return value;
                }
            }
        }

        return null;
    }

    public RuntimeMetricsResponse getRuntimeMetrics() {
        RuntimeMetricsResponse response = new RuntimeMetricsResponse();
        Double busy = read("tomcat.threads.busy");
        Double current = read("tomcat.threads.current");
        response.setTomcatBusyThreads(busy);
        response.setTomcatCurrentThreads(current);
        response.setTomcatMaxThreads(read("tomcat.threads.config.max"));
        response.setTomcatFreeThreads(busy == null || current == null ? null : Math.max(0, current - busy));
        response.setLiveJvmThreads(read("jvm.threads.live"));
        response.setPeakJvmThreads(read("jvm.threads.peak"));
        Double processCpu = read("process.cpu.usage");
        Double systemCpu = read("system.cpu.usage");
        response.setProcessCpuUsage(processCpu == null ? null : processCpu * 100.0);
        response.setSystemCpuUsage(systemCpu == null ? null : systemCpu * 100.0);
        response.setActiveDbConnections(read("hikaricp.connections.active"));
        response.setIdleDbConnections(read("hikaricp.connections.idle"));
        response.setPendingDbConnections(read("hikaricp.connections.pending"));
        response.setMaxDbConnections(read("hikaricp.connections.max"));
        return response;
    }
}
