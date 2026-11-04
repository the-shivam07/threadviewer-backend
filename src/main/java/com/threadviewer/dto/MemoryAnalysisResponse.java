
package com.threadviewer.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MemoryAnalysisResponse {

    private long heapUsedMB;
    private long heapCommittedMB;
    private long heapMaxMB;
    private long freeHeapMB;

    private double heapUtilizationPercentage;

    private String memoryStatus;
}
