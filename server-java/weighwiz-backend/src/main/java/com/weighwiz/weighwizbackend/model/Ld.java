package com.weighwiz.weighwizbackend.model;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public class Ld {

    private String machineId;
    private long installDate;
    private long expiryDate;
    private long lastRun;

    // Signed-licence fields (format version 2). Old licence files and old keys
    // do not have these; they read as version 0 with nulls.
    private int version;
    private String customerName;
    private String type; // "TRIAL" or "FULL"
    private List<String> scales; // scale ids this licence allows, e.g. ["GATE_1","GATE_2"]
    private List<String> features; // paid features this licence allows, e.g. ["CAMERA"]
    private long issuedDate;

    public String getMachineId() { return machineId; }
    public void setMachineId(String machineId) { this.machineId = machineId; }

    public long getInstallDate() { return installDate; }
    public void setInstallDate(long installDate) { this.installDate = installDate; }

    public long getExpiryDate() { return expiryDate; }
    public void setExpiryDate(long expiryDate) { this.expiryDate = expiryDate; }

    public long getLastRun() { return lastRun; }
    public void setLastRun(long lastRun) { this.lastRun = lastRun; }

    public int getVersion() { return version; }
    public void setVersion(int version) { this.version = version; }

    public String getCustomerName() { return customerName; }
    public void setCustomerName(String customerName) { this.customerName = customerName; }

    public String getType() { return type; }
    public void setType(String type) { this.type = type; }

    public List<String> getScales() { return scales; }
    public void setScales(List<String> scales) { this.scales = scales; }

    public List<String> getFeatures() { return features; }
    public void setFeatures(List<String> features) { this.features = features; }

    public long getIssuedDate() { return issuedDate; }
    public void setIssuedDate(long issuedDate) { this.issuedDate = issuedDate; }
}
