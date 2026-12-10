package com.threadviewer.dto;

public class RuntimeMetricsResponse {
    private Double tomcatBusyThreads, tomcatCurrentThreads, tomcatMaxThreads, tomcatFreeThreads;
    private Double liveJvmThreads, peakJvmThreads, processCpuUsage, systemCpuUsage;
    private Double activeDbConnections, idleDbConnections, pendingDbConnections, maxDbConnections;

    public Double getTomcatBusyThreads() { return tomcatBusyThreads; }
    public void setTomcatBusyThreads(Double value) { this.tomcatBusyThreads = value; }
    public Double getTomcatCurrentThreads() { return tomcatCurrentThreads; }
    public void setTomcatCurrentThreads(Double value) { this.tomcatCurrentThreads = value; }
    public Double getTomcatMaxThreads() { return tomcatMaxThreads; }
    public void setTomcatMaxThreads(Double value) { this.tomcatMaxThreads = value; }
    public Double getTomcatFreeThreads() { return tomcatFreeThreads; }
    public void setTomcatFreeThreads(Double value) { this.tomcatFreeThreads = value; }
    public Double getLiveJvmThreads() { return liveJvmThreads; }
    public void setLiveJvmThreads(Double value) { this.liveJvmThreads = value; }
    public Double getPeakJvmThreads() { return peakJvmThreads; }
    public void setPeakJvmThreads(Double value) { this.peakJvmThreads = value; }
    public Double getProcessCpuUsage() { return processCpuUsage; }
    public void setProcessCpuUsage(Double value) { this.processCpuUsage = value; }
    public Double getSystemCpuUsage() { return systemCpuUsage; }
    public void setSystemCpuUsage(Double value) { this.systemCpuUsage = value; }
    public Double getActiveDbConnections() { return activeDbConnections; }
    public void setActiveDbConnections(Double value) { this.activeDbConnections = value; }
    public Double getIdleDbConnections() { return idleDbConnections; }
    public void setIdleDbConnections(Double value) { this.idleDbConnections = value; }
    public Double getPendingDbConnections() { return pendingDbConnections; }
    public void setPendingDbConnections(Double value) { this.pendingDbConnections = value; }
    public Double getMaxDbConnections() { return maxDbConnections; }
    public void setMaxDbConnections(Double value) { this.maxDbConnections = value; }
}
