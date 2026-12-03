package com.weighwiz.weighwizbackend.InternalUtil;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;

import org.springframework.stereotype.Service;

@Service
public class Hs {

    // The machine ID must be STABLE: the same PC must always produce the same
    // ID, or its licence stops matching. Windows does not promise the order
    // in which disks and network adapters are listed, so every multi-valued
    // input below is sorted before one value is picked. Enumeration order
    // can then flip freely without changing the ID.

    public String generateMachineId() {
        try {
            String cpu = getCommandOutput("wmic cpu get processorid");
            String board = getCommandOutput("wmic baseboard get serialnumber");
            String disk = getDiskSerial();
            String mac = getMacAddress();

            String combined = cpu + board + disk + mac;

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(combined.getBytes(StandardCharsets.UTF_8));

            return bytesToHex(hash);
        } catch (Exception e) {
            throw new RuntimeException("Failed to generate machine ID", e);
        }
    }

    // First value line of a wmic command (used for single-valued items).
    private String getCommandOutput(String command) throws Exception {
        List<String> values = getAllCommandOutput(command);
        return values.isEmpty() ? "" : values.get(0);
    }

    // All value lines of a wmic command, header line skipped, blanks dropped.
    private List<String> getAllCommandOutput(String command) throws Exception {
        ProcessBuilder builder = new ProcessBuilder("cmd.exe", "/c", command);
        builder.redirectErrorStream(true);

        Process process = builder.start();

        List<String> values = new ArrayList<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream()))) {
            String line;
            boolean header = true;
            while ((line = reader.readLine()) != null) {
                if (header) {
                    header = false;
                    continue;
                }
                String value = line.trim();
                if (!value.isEmpty()) values.add(value);
            }
        }
        return values;
    }

    // All disk serials, sorted, first one wins. Plugging in a USB drive can
    // change the listing order, but not the sorted first serial.
    private String getDiskSerial() throws Exception {
        List<String> serials = getAllCommandOutput("wmic diskdrive get serialnumber");
        if (serials.isEmpty()) return "";
        Collections.sort(serials);
        return serials.get(0);
    }

    // Physical adapters only (virtual/VPN/Bluetooth adapters come and go),
    // MACs sorted, first one wins. Falls back to every adapter if the
    // physical filter leaves nothing.
    private String getMacAddress() throws Exception {
        List<String> physical = new ArrayList<>();
        List<String> all = new ArrayList<>();

        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        for (NetworkInterface ni : Collections.list(interfaces)) {
            if (ni.isLoopback()) continue;
            byte[] mac = ni.getHardwareAddress();
            if (mac == null) continue;

            StringBuilder sb = new StringBuilder();
            for (byte b : mac) {
                sb.append(String.format("%02X", b));
            }
            String value = sb.toString();
            all.add(value);
            if (!isVirtualAdapter(ni)) physical.add(value);
        }

        List<String> candidates = physical.isEmpty() ? all : physical;
        if (candidates.isEmpty()) return "";
        Collections.sort(candidates);
        return candidates.get(0);
    }

    private boolean isVirtualAdapter(NetworkInterface ni) {
        String name = ((ni.getDisplayName() == null ? "" : ni.getDisplayName()) + " " + ni.getName()).toLowerCase();
        return name.contains("virtual")
                || name.contains("vmware")
                || name.contains("virtualbox")
                || name.contains("hyper-v")
                || name.contains("tap")
                || name.contains("bluetooth")
                || name.contains("vpn")
                || name.contains("wi-fi direct")
                || name.contains("tunnel")
                || name.contains("pseudo")
                || name.contains("loopback");
    }

    private String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }
}
