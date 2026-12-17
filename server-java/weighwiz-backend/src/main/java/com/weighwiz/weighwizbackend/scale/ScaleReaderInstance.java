package com.weighwiz.weighwizbackend.scale;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

import com.fazecast.jSerialComm.SerialPort;
import com.weighwiz.weighwizbackend.InternalUtil.Ls;
import com.weighwiz.weighwizbackend.db.ScaleParamService;
import com.weighwiz.weighwizbackend.websocket.WeightWebSocketBroadcaster;

public class ScaleReaderInstance {

    // SMA weight request: <LF>W<CR>. Ethernet indicators (e.g. ZM201) only answer when asked.
    private static final byte[] SMA_WEIGHT_REQUEST = {0x0A, 'W', 0x0D};
    private static final long SMA_REQUEST_INTERVAL_MS = 500;

    private final String scaleId;
    private final Supplier<ScaleParamService> configSupplier;
    private final WeightWebSocketBroadcaster broadcaster;

    private volatile ScaleConnection connection;
    private volatile boolean reconnectRequested = false;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean running = new AtomicBoolean(false);

    public ScaleReaderInstance(String scaleId, Supplier<ScaleParamService> configSupplier,
                               WeightWebSocketBroadcaster broadcaster) {
        this.scaleId = scaleId;
        this.configSupplier = configSupplier;
        this.broadcaster = broadcaster;
    }

    // Called after the settings are saved, so a new connection type or address applies at once
    public void requestReconnect() {
        reconnectRequested = true;
    }

    public void start() {
        if (!running.compareAndSet(false, true)) {
            System.out.println("Scale reader [" + scaleId + "] already running.");
            return;
        }

        executor.submit(() -> {
            while (running.get()) {
                try {
                    // Local Scale agent owns this gate: do not even open the
                    // server connection (a single-client TCP indicator would
                    // drop the branch PC when the server also connects).
                    if (AgentRegistry.isActive(scaleId)) { Thread.sleep(1000); continue; }
                    reconnectRequested = false;
                    ScaleParamService config = configSupplier.get();   // fresh from the database
                    connection = createConnection(config);

                    if (!connection.open()) {
                        String msg = "BLUETOOTH".equalsIgnoreCase(config.getConnectionType())
                                ? "Bluetooth scale not reachable. Check it is on, paired and in range. Retrying..."
                                : "Scale not connected. Retrying...";
                        broadcastErrorUnlessAgent( msg);
                        if (connection instanceof SerialConnection) broadcastAvailablePorts();
                        closeConnection();
                        Thread.sleep(3000);
                        continue;
                    }

                    broadcastStatusUnlessAgent( "Scale connected " + connection.describe());

                    readLoop(); // exits if the cable is removed or the network drops

                } catch (Exception e) {
                    broadcastErrorUnlessAgent( "Connection error: " + e.getMessage());
                }

                closeConnection();
                sleep(3000);
            }
        });
    }

    // Ethernet uses a network socket; Serial and Bluetooth both use a COM port
    private ScaleConnection createConnection(ScaleParamService cfg) {
        if ("TCP".equalsIgnoreCase(cfg.getConnectionType())) {
            return new TcpConnection(cfg.getHost(), cfg.getTcpPort());
        }
        return new SerialConnection(cfg);
    }

    // While a Local Scale agent feeds this gate, server-reader errors/status
    // must not overwrite the agent weight on Capture / Dump Site.
    private void broadcastErrorUnlessAgent(String msg) {
        if (!AgentRegistry.isActive(scaleId)) broadcaster.broadcastError(scaleId, msg);
    }
    private void broadcastStatusUnlessAgent(String msg) {
        if (!AgentRegistry.isActive(scaleId)) broadcaster.broadcastStatus(scaleId, msg);
    }
    private void broadcastAvailablePorts() {
        SerialPort[] ports = SerialPort.getCommPorts();
        if (ports.length == 0) {
            broadcastStatusUnlessAgent( "No serial ports detected");
            return;
        }

        StringBuilder sb = new StringBuilder("Available Ports:");
        for (SerialPort sp : ports) {
            sb.append(" - ").append(sp.getSystemPortName());
        }
        broadcastStatusUnlessAgent( sb.toString());
    }

    private void readLoop() {
        long lastDataTime = System.currentTimeMillis();
        long lastRequestTime = 0;

        if (!Ls.HW_READY) {
            if (!AgentRegistry.isActive(scaleId)) broadcaster.broadcastWeight(scaleId, "HE");
            return;
        }

        ScaleConnection conn = connection;
        // Ethernet indicators speak SMA: they stay silent until asked for the weight.
        // Serial indicators stream continuously, so they are never polled.
        OutputStream out = null;
        if (conn instanceof TcpConnection) {
            try {
                out = conn.getOutputStream();
            } catch (Exception ignored) {
                out = null;
            }
        }

        try (BufferedReader reader =
                new BufferedReader(new InputStreamReader(conn.getInputStream()))) {

            while (running.get() && !reconnectRequested && conn.isOpen() && !AgentRegistry.isActive(scaleId)) {
                if (out != null && System.currentTimeMillis() - lastRequestTime >= SMA_REQUEST_INTERVAL_MS) {
                    try {
                        out.write(SMA_WEIGHT_REQUEST);
                        out.flush();
                    } catch (Exception e) {
                        broadcastErrorUnlessAgent( "Connection lost. Reconnecting...");
                        return;
                    }
                    lastRequestTime = System.currentTimeMillis();
                }

                String line = null;
                boolean timedOut = false;

                try {
                    line = reader.readLine();
                } catch (SocketTimeoutException e) {
                    timedOut = true;   // Ethernet: nothing arrived within the read timeout
                }

                if (line != null) {
                    // An SMA reply starts with <LF>, which readLine turns into an empty line
                    if (line.isBlank()) continue;

                    lastDataTime = System.currentTimeMillis();

                    if (isOverrange(line)) {
                        if (!AgentRegistry.isActive(scaleId)) broadcaster.broadcastWeight(scaleId, "Overload");
                    } else if (AgentRegistry.isActive(scaleId)) {
                        // Client serial agent owns this gate right now; server reader must not fight it.
                        continue;
                    } else {
                    Double weight = parseWeight(line);

                    if (weight != null) {
                        broadcaster.broadcastWeight(scaleId, weight.toString());
                    } else {
                        broadcastErrorUnlessAgent( "Invalid data from scale");
                    }
                    }
                } else if (!timedOut && conn instanceof TcpConnection) {
                    // Ethernet: a null line without a timeout means the other end closed the connection
                    broadcastErrorUnlessAgent( "Connection closed by the indicator. Reconnecting...");
                    return;
                } else if (System.currentTimeMillis() - lastDataTime > 5000) {
                    broadcastErrorUnlessAgent( "Scale connection lost. Reconnecting...");
                    return;
                }
            }
        } catch (Exception e) {
            broadcastErrorUnlessAgent( "Scale disconnected. Reconnecting...");
        }
    }

    private void closeConnection() {
        ScaleConnection c = connection;
        connection = null;
        if (c != null) c.close();
    }

    private void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public void stop() {
        if (running.compareAndSet(true, false)) {
            broadcastStatusUnlessAgent( "Scale disconnected");
            System.out.println("Stopping scale reader [" + scaleId + "]...");
            closeConnection();
        }
    }

    public static boolean isOverrange(String raw) {
        if (raw == null) return false;
        String u = raw.trim().toUpperCase();
        if (u.contains("^^^") || u.contains("OVER") || u.contains("OVR") || u.contains("O.R") || u.matches(".*\\bOL\\b.*") || u.startsWith("OL") || u.contains("-----")) return true;
        // SMA status O = overload, U = underload
        return u.length() >= 3 && (u.charAt(0) == 'O' || u.charAt(0) == 'U') && Character.isDigit(u.charAt(1)) && "GTN".indexOf(u.charAt(2)) >= 0;
    }

    private Double parseWeight(String raw) {
        if (raw == null || raw.isBlank() || isOverrange(raw)) return null;

        // An SMA reply is parsed as SMA only: its range digit must never be read as the weight
        if (looksLikeSma(raw)) return parseSmaWeight(raw);

        // Streaming formats: the first number in the line is the weight, keeping its sign
        java.util.regex.Matcher matcher =
                java.util.regex.Pattern.compile("-?\\d+(\\.\\d+)?").matcher(raw);

        if (matcher.find()) {
            try {
                return Double.parseDouble(matcher.group());
            } catch (NumberFormatException ignored) {
            }
        }
        return null;
    }

    // SMA reply shape: status character, range digit, then G (gross), T (tare) or N (net)
    private boolean looksLikeSma(String raw) {
        if (raw.length() < 3) return false;
        if ("ZOUET ".indexOf(raw.charAt(0)) < 0) return false;
        if (!Character.isDigit(raw.charAt(1))) return false;
        char type = raw.charAt(2);
        return type == 'G' || type == 'T' || type == 'N';
    }

    // SMA standard response: <LF> + status + range + G/T/N + motion + space + weight + units + <CR>
    // readLine has already removed the <LF> and <CR>, e.g. " 1G  1234.5 kg" or "Z1N  -12.5 kg"
    private Double parseSmaWeight(String raw) {
        if (raw.length() < 6) return null;

        char status = raw.charAt(0);            // Z zero, O overload, U underload, E error, T tare, space normal
        if (status == 'E') return null;         // indicator reporting an error: no weight to show
        if ("ZOUT ".indexOf(status) < 0) return null;
        if (!Character.isDigit(raw.charAt(1))) return null;   // range digit, e.g. '1'
        char type = raw.charAt(2);              // G gross, T tare, N net
        if (type != 'G' && type != 'T' && type != 'N') return null;

        // The weight follows the motion character (position 3), keeping its sign
        java.util.regex.Matcher matcher =
                java.util.regex.Pattern.compile("-?\\d+(\\.\\d+)?").matcher(raw.substring(4));
        if (matcher.find()) {
            try {
                return Double.parseDouble(matcher.group());
            } catch (NumberFormatException ignored) {
            }
        }
        return null;
    }
}