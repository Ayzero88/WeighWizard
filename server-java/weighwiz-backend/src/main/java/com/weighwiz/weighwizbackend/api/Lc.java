package com.weighwiz.weighwizbackend.api;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import com.weighwiz.weighwizbackend.InternalUtil.Hs;
import com.weighwiz.weighwizbackend.InternalUtil.Ls;
import com.weighwiz.weighwizbackend.scale.ScaleReaderManager;

@RestController
@RequestMapping("/l")
public class Lc {

    private final Ls a;
    private final Hs b;
    private final ScaleReaderManager readerManager;

    public Lc(Ls a, Hs b, ScaleReaderManager readerManager) {
        this.a = a;
        this.b = b;
        this.readerManager = readerManager;
    }

   @GetMapping("/status")
    public Map<String, Object> getStatus() {

        Ls.State state = a.state();
        long daysRemaining = a.j();
        boolean trial = a.k();

        Map<String, Object> response = new HashMap<>();
        response.put("valid", state != Ls.State.INVALID);
        response.put("state", state.name());
        response.put("daysRemaining", daysRemaining);
        response.put("graceDaysRemaining", a.graceDaysRemaining());
        response.put("trial", trial);
        response.put("customerName", a.customerName());
        response.put("scales", a.licenceScales());
        response.put("features", a.licenceFeatures());
        response.put("camera", a.cameraEnabled());

        return response;
    }

   @PostMapping("/activate")
    public ResponseEntity<String> activate(@RequestBody String licenseKey) {
        try {
            boolean success = a.alx(licenseKey);

            if (success) {
                // Start readers for scales the new licence unlocks, stop the rest.
                List<String> scales = a.licenceScales();
                readerManager.startAll();
                if (scales != null) {
                    for (String s : List.of("GATE_1", "GATE_2", "GATE_3", "GATE_4")) {
                        if (!s.equals("GATE_1") && !scales.contains(s)) {
                            readerManager.stop(s);
                        }
                    }
                }
                return ResponseEntity.ok("activated");
            } else {
                return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                        .body("invalid key");
            }

        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body("error: " + e.getMessage());
        }
    }

    @GetMapping("/machine-id")
    public String getMachineId() {
        return b.generateMachineId();
    }


}
