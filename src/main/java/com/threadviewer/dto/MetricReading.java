package com.threadviewer.dto;

public class MetricReading {

    private double value;
    private boolean available;
    private String status;

    public MetricReading() {
    }

    public MetricReading(double value, boolean available, String status) {
        this.value = value;
        this.available = available;
        this.status = status;
    }

    public double getValue() {
        return value;
    }

    public void setValue(double value) {
        this.value = value;
    }

    public boolean isAvailable() {
        return available;
    }

    public void setAvailable(boolean available) {
        this.available = available;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }
}