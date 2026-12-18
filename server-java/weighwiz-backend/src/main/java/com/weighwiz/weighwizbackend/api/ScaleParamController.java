package com.weighwiz.weighwizbackend.api;

import java.util.List;
import java.util.Map;
import java.util.Objects;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.security.access.prepost.PreAuthorize;

import com.weighwiz.weighwizbackend.db.ScaleParamService;
import com.weighwiz.weighwizbackend.db.ScaleParamRepository;
import com.weighwiz.weighwizbackend.scale.ScaleReaderManager;
import com.weighwiz.weighwizbackend.scale.AgentRegistry;
import com.weighwiz.weighwizbackend.scale.ScaleReaderInstance;
import com.weighwiz.weighwizbackend.websocket.WeightWebSocketBroadcaster;
import com.weighwiz.weighwizbackend.InternalUtil.Ls;

import org.slf4j.LoggerFactory;
import org.slf4j.Logger;

@RestController
@RequestMapping("/scale")
public class ScaleParamController {

    private final ScaleParamRepository repo;
    private final ScaleReaderManager readerManager;
    private final WeightWebSocketBroadcaster broadcaster;
    private final Ls licence;
    private static final Logger logger = LoggerFactory.getLogger(ScaleParamController.class);

    public ScaleParamController(ScaleParamRepository repo, ScaleReaderManager readerManager,
                                WeightWebSocketBroadcaster broadcaster, Ls licence) {
        this.repo = repo;
        this.readerManager = readerManager;
        this.broadcaster = broadcaster;
        this.licence = licence;
    }

    // Client serial agent: a branch PC reads its own COM scale and pushes the
    // weight here. Authenticated (JWT) + licence-gated per gate. While the
    // agent is active the server reader for that gate stays silent.
    @PostMapping("/agent")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin', 'operator')")
    public Map<String, Object> agentWeight(@RequestBody Map<String, Object> body) {
        String scaleId = String.valueOf(body.getOrDefault("scaleId", "GATE_1")).trim().toUpperCase();
        // Licence scales are applied to the DB enabled flags, and Dump Site /
        // Capture show DB-enabled scales; accept either so a DB-enabled
        // Scale 3 on trial is not refused while the page offers it.
        boolean dbEnabled = repo.findByScaleId(scaleId).map(c -> Boolean.TRUE.equals(c.getEnabled())).orElse(false);
        if (!scaleId.matches("GATE_[1-4]") || !(licence.licenceScales().contains(scaleId) || dbEnabled)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Scale not on this licence: " + scaleId);
        }
        String raw = body.get("raw") == null ? "" : String.valueOf(body.get("raw"));
        Object v = body.get("value");
        AgentRegistry.mark(scaleId);
        if (Boolean.TRUE.equals(body.get("paused"))) {
            // Dump/Capture Stop: keep the server reader off this gate without
            // broadcasting a new (or stale) weight to any screen.
            return Map.of("status", "paused", "scaleId", scaleId);
        }
        if (ScaleReaderInstance.isOverrange(raw) || "Overload".equalsIgnoreCase(String.valueOf(v))) {
            broadcaster.broadcastWeight(scaleId, "Overload");
            return Map.of("status", "overload", "scaleId", scaleId);
        }
        double weight;
        try { weight = Double.parseDouble(String.valueOf(v)); }
        catch (Exception e) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid weight"); }
        broadcaster.broadcastWeight(scaleId, Double.toString(weight));
        return Map.of("status", "ok", "scaleId", scaleId, "value", weight);
    }

    // Get all scale params (both gates, enabled or not — the config screen needs to see
    // a disabled Gate 2 in order to offer turning it on)
    @GetMapping
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin', 'operator', 'service')")
    public List<ScaleParamService> getAll() {
        return repo.findAll();
    }

    // Update an existing scale's connection settings.
    // 'enabled' is deliberately NOT accepted here: it is the paid-feature flag for the
    // second scale and may only be changed directly in the database.
    @PutMapping("/{id}")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin', 'service')")
    public Map<String, Object> update(
        @PathVariable Long id,
        @RequestBody ScaleParamService sp
    ) {
        ScaleParamService existing = repo.findById(id)
            .orElseThrow(() -> {
                logger.warn("Scale config not found: {}", id);
                return new ResponseStatusException(HttpStatus.NOT_FOUND, "Scale config not found");
            });

        // Serial, Ethernet (TCP) or Bluetooth; anything else is treated as Serial
        String requested = sp.getConnectionType() == null ? "SERIAL" : sp.getConnectionType().trim().toUpperCase();
        String type = switch (requested) {
            case "TCP" -> "TCP";
            case "BLUETOOTH" -> "BLUETOOTH";
            default -> "SERIAL";
        };

        String host = sp.getHost() == null ? "" : sp.getHost().trim();

        if (!host.isEmpty() && !host.matches("^[A-Za-z0-9.\\-]{1,253}$")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid IP address or host name");
        }
        if ("TCP".equals(type)) {
            if (host.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter the indicator's IP address");
            }
            Integer p = sp.getTcpPort();
            if (p == null || p < 1 || p > 65535) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Port must be between 1 and 65535");
            }
        }

        String existingHost = existing.getHost() == null ? "" : existing.getHost();

        boolean unchanged =
            Objects.equals(existing.getPort(), sp.getPort()) &&
            Objects.equals(existing.getBaudRate(), sp.getBaudRate()) &&
            Objects.equals(existing.getDatabits(), sp.getDatabits()) &&
            Objects.equals(existing.getStopbits(), sp.getStopbits()) &&
            Objects.equals(existing.getParity(), sp.getParity()) &&
            Objects.equals(existing.getFlowControl(), sp.getFlowControl()) &&
            Objects.equals(existing.getConnectionType(), type) &&
            Objects.equals(existingHost, host) &&
            Objects.equals(existing.getTcpPort(), sp.getTcpPort());

        if (unchanged) {
            return Map.of(
                "status", "unchanged",
                "message", "No scale parameters were changed"
            );
        }

        existing.setPort(sp.getPort());
        existing.setBaudRate(sp.getBaudRate());
        existing.setDatabits(sp.getDatabits());
        existing.setStopbits(sp.getStopbits());
        existing.setParity(sp.getParity());
        existing.setFlowControl(sp.getFlowControl());
        existing.setConnectionType(type);
        existing.setHost(host.isEmpty() ? null : host);
        existing.setTcpPort(sp.getTcpPort());

        ScaleParamService saved = repo.save(existing);

        // make the running reader drop its connection and use the new settings straight away
        readerManager.reconnect(saved.getScaleId());

        logger.info("Scale config {} updated successfully", id);

        return Map.of(
            "status", "updated",
            "message", "Scale parameters updated successfully",
            "data", saved
        );
    }
}
