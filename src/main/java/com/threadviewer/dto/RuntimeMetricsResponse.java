package com.threadviewer.dto;

public class RuntimeMetricsResponse {
    private double tomcatBusyThreads;
    private double tomcatCurrentThreads;
    private double tomcatMaxThreads;
    private double tomcatFreeThreads;

    private double liveJvmThreads;
    private double peakJvmThreads;

    private double processCpuUsage;
    private double systemCpuUsage;

    private double activeDbConnections;
    private double idleDbConnections;
    private double pendingDbConnections;
    private double maxDbConnections;

    public double getProcessCpuUsage() {
        return processCpuUsage;
    }

    public void setProcessCpuUsage(double processCpuUsage) {
        this.processCpuUsage = processCpuUsage;
    }

    public double getTomcatBusyThreads() {
        return tomcatBusyThreads;
    }

    public void setTomcatBusyThreads(double tomcatBusyThreads) {
        this.tomcatBusyThreads = tomcatBusyThreads;
    }

    public double getTomcatCurrentThreads() {
        return tomcatCurrentThreads;
    }

    public void setTomcatCurrentThreads(double tomcatCurrentThreads) {
        this.tomcatCurrentThreads = tomcatCurrentThreads;
    }

    public double getTomcatMaxThreads() {
        return tomcatMaxThreads;
    }

    public void setTomcatMaxThreads(double tomcatMaxThreads) {
        this.tomcatMaxThreads = tomcatMaxThreads;
    }

    public double getTomcatFreeThreads() {
        return tomcatFreeThreads;
    }

    public void setTomcatFreeThreads(double tomcatFreeThreads) {
        this.tomcatFreeThreads = tomcatFreeThreads;
    }

    public double getLiveJvmThreads() {
        return liveJvmThreads;
    }

    public void setLiveJvmThreads(double liveJvmThreads) {
        this.liveJvmThreads = liveJvmThreads;
    }

    public double getPeakJvmThreads() {
        return peakJvmThreads;
    }

    public void setPeakJvmThreads(double peakJvmThreads) {
        this.peakJvmThreads = peakJvmThreads;
    }

    public double getSystemCpuUsage() {
        return systemCpuUsage;
    }

    public void setSystemCpuUsage(double systemCpuUsage) {
        this.systemCpuUsage = systemCpuUsage;
    }

    public double getActiveDbConnections() {
        return activeDbConnections;
    }

    public void setActiveDbConnections(double activeDbConnections) {
        this.activeDbConnections = activeDbConnections;
    }

    public double getIdleDbConnections() {
        return idleDbConnections;
    }

    public void setIdleDbConnections(double idleDbConnections) {
        this.idleDbConnections = idleDbConnections;
    }

    public double getPendingDbConnections() {
        return pendingDbConnections;
    }

    public void setPendingDbConnections(double pendingDbConnections) {
        this.pendingDbConnections = pendingDbConnections;
    }

    public double getMaxDbConnections() {
        return maxDbConnections;
    }

    public void setMaxDbConnections(double maxDbConnections) {
        this.maxDbConnections = maxDbConnections;
    }
}
