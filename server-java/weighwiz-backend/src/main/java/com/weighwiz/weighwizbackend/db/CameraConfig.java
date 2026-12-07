package com.weighwiz.weighwizbackend.db;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

// One row per camera slot: FRONT (id 1) and BACK (id 2).
// The paid CAMERA feature itself is decided by the licence, not this table.
@Entity
@Table(name = "camera_config")
public class CameraConfig {

    @Id
    private Long id;

    @Column(nullable = false, unique = true)
    private String slot; // FRONT or BACK

    @Column(nullable = false)
    private String type; // IP or USB

    @Column(nullable = false)
    private Boolean enabled;

    // RTSP/HTTP stream address for IP cameras. Never returned by the API.
    @Column(name = "stream_url", length = 1024)
    private String streamUrl;

    public CameraConfig() {}

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public String getSlot() { return slot; }
    public void setSlot(String slot) { this.slot = slot; }

    public String getType() { return type; }
    public void setType(String type) { this.type = type; }

    public Boolean getEnabled() { return enabled; }
    public void setEnabled(Boolean enabled) { this.enabled = enabled; }

    public String getStreamUrl() { return streamUrl; }
    public void setStreamUrl(String streamUrl) { this.streamUrl = streamUrl; }
}
