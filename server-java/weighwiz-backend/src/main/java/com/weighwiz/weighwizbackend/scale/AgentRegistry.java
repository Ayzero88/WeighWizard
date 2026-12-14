package com.weighwiz.weighwizbackend.scale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
// Tracks gates currently fed by a client-PC serial agent, so the server reader stays silent for that gate.
public final class AgentRegistry {
    private static final Map<String, Long> ACTIVE = new ConcurrentHashMap<>();
    private AgentRegistry() {}
    public static void mark(String scaleId) { ACTIVE.put(scaleId, System.currentTimeMillis()); }
    public static boolean isActive(String scaleId) {
        Long t = ACTIVE.get(scaleId);
        return t != null && System.currentTimeMillis() - t < 10000;
    }
}
