package com.weighwiz.weighwizbackend.api;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.weighwiz.weighwizbackend.InternalUtil.Ls;
import com.weighwiz.weighwizbackend.db.CameraConfig;
import com.weighwiz.weighwizbackend.db.CameraConfigRepository;

import jakarta.servlet.http.HttpServletResponse;

// Paid Camera feature (front + back weighbridge views).
// The licence decides whether CAMERA is on, like the extra scales.
// Only the superadmin can configure the cameras. Each slot can be an
// outdoor IP camera (RTSP, converted here to MJPEG for the browser)
// or a USB camera (handled in the browser, nothing streams here).
@RestController
@RequestMapping("/camera")
public class CameraController {

    private final CameraConfigRepository repo;
    private final Ls licence;

    @Value("${weighwiz.camera.ffmpeg-path:ffmpeg}")
    private String ffmpegPath;

    public CameraController(CameraConfigRepository repo, Ls licence) {
        this.repo = repo;
        this.licence = licence;
    }

    public static class CameraRequest {
        public String type;          // IP or USB
        public Boolean enabled;
        public String streamUrl;     // blank keeps the saved address
        public Boolean clearStreamUrl;

        public CameraRequest() {}
    }

    private String currentRole() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null) return "";
        return auth.getAuthorities().stream()
            .findFirst().map(a -> a.getAuthority()).orElse("");
    }

    private String normalizeSlot(String slot) {
        String s = slot == null ? "" : slot.trim().toUpperCase();
        if (!s.equals("FRONT") && !s.equals("BACK")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown camera slot: " + slot);
        }
        return s;
    }

    private String normalizeGate(String gate) {
        String g = gate == null ? "" : gate.trim().toUpperCase();
        if (!g.matches("GATE_[1-4]")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown gate: " + gate);
        }
        return g;
    }

    private CameraConfig find(String gate, String slot) {
        CameraConfig cfg = repo.findBySlot(gate + "_" + slot).orElse(null);
        // Cameras saved before per-gate slots belong to Gate 1.
        if (cfg == null && "GATE_1".equals(gate)) cfg = repo.findBySlot(slot).orElse(null);
        return cfg;
    }

    private Map<String, Object> view(String gate, String slot) {
        CameraConfig cfg = find(gate, slot);
        Map<String, Object> map = new HashMap<>();
        map.put("gate", gate);
        map.put("slot", slot);
        map.put("type", cfg != null && cfg.getType() != null ? cfg.getType() : "IP");
        map.put("enabled", cfg != null && Boolean.TRUE.equals(cfg.getEnabled()));
        map.put("hasStreamUrl", cfg != null && cfg.getStreamUrl() != null && !cfg.getStreamUrl().isBlank());
        return map;
    }

    @GetMapping("/config")
    public Map<String, Object> getConfig() {
        List<Map<String, Object>> cameras = new ArrayList<>();
        for (int i = 1; i <= 4; i++) {
            cameras.add(view("GATE_" + i, "FRONT"));
            cameras.add(view("GATE_" + i, "BACK"));
        }
        Map<String, Object> response = new HashMap<>();
        response.put("featureEnabled", licence.cameraEnabled());
        response.put("licensedScales", licence.licenceScales());
        response.put("cameras", cameras);
        return response;
    }

    @PutMapping({"/config/{gate}/{slot}", "/config/{slot}"})
    public Map<String, Object> saveConfig(@PathVariable(required = false) String gate, @PathVariable String slot, @RequestBody CameraRequest body) {
        if (!"superadmin".equals(currentRole()) && !"admin".equals(currentRole())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                "Only an admin can configure cameras");
        }
        if (!licence.cameraEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                "Camera is a paid feature and is not on this licence");
        }

        String normalizedGate = normalizeGate(gate == null ? "GATE_1" : gate);
        if (!licence.licenceScales().contains(normalizedGate)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                "That scale is not on this licence");
        }
        String normalized = normalizeSlot(slot);
        String type = body.type == null ? "IP" : body.type.trim().toUpperCase();
        if (!type.equals("IP") && !type.equals("USB")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Camera type must be IP or USB");
        }

        CameraConfig cfg = find(normalizedGate, normalized);
        if (cfg == null) {
            cfg = new CameraConfig();
            int gateNo = Integer.parseInt(normalizedGate.substring(5));
            cfg.setId((long) ((gateNo - 1) * 2 + ("FRONT".equals(normalized) ? 1 : 2)));
        }
        cfg.setSlot(normalizedGate + "_" + normalized);

        cfg.setType(type);
        cfg.setEnabled(Boolean.TRUE.equals(body.enabled));

        if (Boolean.TRUE.equals(body.clearStreamUrl)) {
            cfg.setStreamUrl(null);
        } else if (body.streamUrl != null && !body.streamUrl.isBlank()) {
            String url = body.streamUrl.trim();
            if (!url.startsWith("rtsp://") && !url.startsWith("http://") && !url.startsWith("https://")) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "Camera address must start with rtsp://, http:// or https://");
            }
            cfg.setStreamUrl(url);
        }

        repo.save(cfg);
        return view(normalizedGate, normalized);
    }

    // Live MJPEG for an IP camera. The browser cannot play RTSP, so ffmpeg
    // converts the camera feed here and the Capture pop-out shows it as an image.
    @GetMapping({"/{gate}/{slot}/stream", "/{slot}/stream"})
    public void stream(@PathVariable(required = false) String gate, @PathVariable String slot, HttpServletResponse response) throws IOException {
        if (!licence.cameraEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                "Camera is a paid feature and is not on this licence");
        }

        String normalizedGate = normalizeGate(gate == null ? "GATE_1" : gate);
        if (!licence.licenceScales().contains(normalizedGate)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "That scale is not on this licence");
        }
        String normalized = normalizeSlot(slot);
        CameraConfig cfg = find(normalizedGate, normalized);
        if (cfg == null || !Boolean.TRUE.equals(cfg.getEnabled())
                || !"IP".equals(cfg.getType())
                || cfg.getStreamUrl() == null || cfg.getStreamUrl().isBlank()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                "This IP camera is not configured");
        }

        Process process;
        try {
            process = new ProcessBuilder(
                ffmpegPath,
                "-hide_banner", "-loglevel", "error",
                "-rtsp_transport", "tcp",
                "-i", cfg.getStreamUrl(),
                "-an",
                "-vf", "fps=10,scale=960:-2",
                "-q:v", "7",
                "-f", "mpjpeg",
                "-boundary_tag", "weighwizframe",
                "-")
                .redirectErrorStream(false)
                .start();
        } catch (IOException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "ffmpeg is not available on the server PC");
        }

        response.setContentType("multipart/x-mixed-replace; boundary=weighwizframe");
        response.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        response.setHeader("Pragma", "no-cache");

        try (InputStream in = process.getInputStream();
             OutputStream out = response.getOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
                out.flush();
            }
        } catch (IOException ex) {
            // Viewer closed the pop-out or the camera dropped; stop ffmpeg below.
        } finally {
            process.destroy();
            try {
                if (!process.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) {
                    process.destroyForcibly();
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                process.destroyForcibly();
            }
        }
    }
}
