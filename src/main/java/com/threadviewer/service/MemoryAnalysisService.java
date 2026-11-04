
package com.threadviewer.service;

import com.threadviewer.parser.MemoryDumpParser;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

@Service
public class MemoryAnalysisService {

    private final MemoryDumpParser memoryDumpParser;

    public MemoryAnalysisService(MemoryDumpParser memoryDumpParser) {
        this.memoryDumpParser = memoryDumpParser;
    }

    public Map<String, Object> analyzeMemoryDump(String filePath)
            throws IOException {

        Map<String, Long> metrics = memoryDumpParser.parse(filePath);

        Long heapUsed = metrics.get("heap_used");
        Long heapCommitted = metrics.get("heap_committed");
        Long heapMax = metrics.get("heap_max");

        if (heapUsed == null || heapCommitted == null || heapMax == null) {
            throw new IllegalArgumentException(
                    "Memory dump must contain Heap Used, Heap Committed and Heap Max."
            );
        }

        if (heapUsed < 0 || heapCommitted <= 0 || heapMax <= 0
                || heapUsed > heapCommitted || heapCommitted > heapMax) {

            throw new IllegalArgumentException(
                    "Invalid heap memory values found in the dump."
            );
        }

        long freeHeap = heapCommitted - heapUsed;

        double utilization = (heapUsed * 100.0) / heapMax;

        String memoryStatus;

        if (utilization >= 85) {
            memoryStatus = "HIGH";
        } else if (utilization >= 70) {
            memoryStatus = "WARNING";
        } else {
            memoryStatus = "NORMAL";
        }

        Map<String, Object> result = new LinkedHashMap<>();

        result.put("heapUsedMB", heapUsed);
        result.put("heapCommittedMB", heapCommitted);
        result.put("heapMaxMB", heapMax);
        result.put("freeHeapMB", freeHeap);
        result.put("heapUtilizationPercentage",
                Math.round(utilization * 100.0) / 100.0);
        result.put("memoryStatus", memoryStatus);

        return result;
    }
}
