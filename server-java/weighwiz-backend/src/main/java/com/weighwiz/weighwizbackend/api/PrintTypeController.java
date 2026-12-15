package com.weighwiz.weighwizbackend.api;

import java.util.HashMap;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import com.weighwiz.weighwizbackend.db.PrintTypeService;
import com.weighwiz.weighwizbackend.db.PrintTypeRepository;

@RestController
@RequestMapping("/print-type")
public class PrintTypeController {
    private final PrintTypeRepository repo;

    public PrintTypeController(PrintTypeRepository repo) {
        this.repo = repo;
    }

    public static class PrintTypeRequest {
        public String scaleId;          // "GATE_1" (default) to "GATE_4"
        public Boolean standard;
        public Boolean straight;
        public Integer adjustDecimal;
        public Double capacity;
        public Double resolution;
        public String edit;
        public Boolean manualEntry;

        public PrintTypeRequest() {}
    }

    private String currentRole() {
        return SecurityContextHolder.getContext().getAuthentication().getAuthorities().stream()
            .findFirst().map(a -> a.getAuthority()).orElse("");
    }

    private String normalize(String scaleId) {
        if (scaleId == null || scaleId.isBlank()) return "GATE_1";
        if (!scaleId.equals("GATE_1") && !scaleId.equals("GATE_2")
                && !scaleId.equals("GATE_3") && !scaleId.equals("GATE_4")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown scale: " + scaleId);
        }
        return scaleId;
    }

    @PostMapping
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public Map<String, String> savePrintType(@RequestBody PrintTypeRequest body) {
        String scaleId = normalize(body.scaleId);

        String trueKey;
        String edit;

        if ("GATE_1".equals(scaleId)) {
            if (Boolean.TRUE.equals(body.standard)) {
                trueKey = "standard";
            } else if (Boolean.TRUE.equals(body.straight)) {
                trueKey = "straight";
            } else {
                throw new IllegalArgumentException("No print type selected");
            }
            edit = String.valueOf("true".equalsIgnoreCase(body.edit));
        } else {
            // Extra scales share the print type and edit setting with Gate 1
            PrintTypeService gate1 = repo.findByScaleId("GATE_1").orElseThrow(() ->
                new ResponseStatusException(HttpStatus.BAD_REQUEST, "Save Gate 1 settings first"));
            trueKey = gate1.getPtype();
            edit = gate1.getEdit();
        }

        int decimal = body.adjustDecimal != null ? body.adjustDecimal : 2;
        double capacity = body.capacity != null ? body.capacity : 0;
        double resolution = body.resolution != null ? body.resolution : 0;

        PrintTypeService existing = repo.findByScaleId(scaleId).orElse(null);

        // Manual entry switch: keep the saved value when the request does not carry one.
        // Only superadmin/admin may change it.
        boolean currentManual = existing != null && Boolean.TRUE.equals(existing.getManualEntry());
        boolean manual = body.manualEntry != null ? body.manualEntry : currentManual;
        if (manual != currentManual) {
            String role = currentRole();
            if (!"superadmin".equals(role) && !"admin".equals(role)) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "Only superadmin or admin can change the manual entry setting");
            }
        }

        if (existing != null
            && trueKey.equals(existing.getPtype())
            && decimal == existing.getAdjustedDecimal()
            && Double.compare(capacity, existing.getCapacity()) == 0
            && Double.compare(resolution, existing.getResolution()) == 0
            && edit.equals(existing.getEdit())
            && manual == currentManual) {

            return Map.of("message", "No changes to save", "status", "unchanged");
        }

        PrintTypeService printType = existing != null ? existing : new PrintTypeService();
        if (existing == null) {
            // one print_type row per scale; the row id matches the gate number
            printType.setId(Long.parseLong(scaleId.replace("GATE_", "")));
        }
        printType.setScaleId(scaleId);
        printType.setPtype(trueKey);
        printType.setAdjustDecimal(decimal);
        printType.setCapacity(capacity);
        printType.setResolution(resolution);
        printType.setEdit(edit);
        printType.setManualEntry(manual);

        repo.save(printType);

        return Map.of("message", "Print type saved successfully", "status", "saved");
    }

    @GetMapping
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin', 'operator', 'service')")
    public Map<String, Object> getPrintType(@RequestParam(required = false) String scaleId) {
        String id = normalize(scaleId);

        return repo.findByScaleId(id)
            .or(() -> repo.findByScaleId("GATE_1"))   // extra scales use Gate 1's values until their own are saved
            .map(pt -> {
                Map<String, Object> map = new HashMap<>();
                map.put("ptype", pt.getPtype());
                map.put("adjustDecimal", pt.getAdjustedDecimal());
                map.put("capacity", pt.getCapacity());
                map.put("resolution", pt.getResolution());
                map.put("edit", pt.getEdit());
                map.put("manualEntry", Boolean.TRUE.equals(pt.getManualEntry()));
                return map;
            })
            .orElseGet(() -> {
                Map<String, Object> map = new HashMap<>();
                map.put("ptype", "");
                map.put("adjustDecimal", 0);
                map.put("capacity", 0);
                map.put("resolution", 0);
                map.put("edit", "false");
                map.put("manualEntry", false);
                return map;
            });
    }
}
