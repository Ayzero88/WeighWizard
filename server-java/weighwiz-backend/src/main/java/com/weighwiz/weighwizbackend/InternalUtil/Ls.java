package com.weighwiz.weighwizbackend.InternalUtil;

import com.weighwiz.weighwizbackend.api.ApiControl;
import com.weighwiz.weighwizbackend.db.DbVersion;
import com.weighwiz.weighwizbackend.dto.DtoConfig;
import com.weighwiz.weighwizbackend.model.Ld;
import com.weighwiz.weighwizbackend.sc.Sconf;
import com.weighwiz.weighwizbackend.scale.ScaleConf;
import com.weighwiz.weighwizbackend.text.DbConfig;
import com.weighwiz.weighwizbackend.util.Au;
import com.weighwiz.weighwizbackend.util.Dc;
import com.weighwiz.weighwizbackend.util.Ds;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

@Service
public class Ls {

    // Licence states:
    //   VALID       - licence/trial in date (or permanent). Everything works.
    //   GRACE       - expired within the last 3 days. Everything works, banner shows.
    //   FINISH_ONLY - expired more than 3 days ago. Open tickets can be finished,
    //                 but no new tickets (enforced in Lf).
    //   INVALID     - tampered, wrong machine, clock wound back, or no licence/trial.
    public enum State { VALID, GRACE, FINISH_ONLY, INVALID }

    private static final Logger logger = LoggerFactory.getLogger(Ls.class);

    private static final String a;
    private static final String b;
    public static boolean HW_READY = true;
    private static final String SK = "LkdiejinfkechInology19882026nmbdkfakfjdkfjdkj0940909fkldasj;fkdjf[uf9jd[asiojsdkfj[afjdo[jafiodjafidjsfkojdapfidif049iejifjsdkmnbnbnbnbmnbnmb";

    private final Hs c;
    private final JdbcTemplate jdbc;
    private static final long RECHECK_MS = 60_000;            // look at the licence file at most once a minute
    private static final long CLOCK_TOLERANCE_MS = 5 * 60_000; // ignore small clock corrections
    private static final long GRACE_MS = 3L * 24 * 60 * 60 * 1000;  // 3 days of grace after expiry
    private static final long TRIAL_MS = 14L * 24 * 60 * 60 * 1000; // 14-day trial
    private static final String V2_PREFIX = "V2:";            // marks a signed licence file
    private static final List<String> ALL_SCALES = List.of("GATE_1", "GATE_2", "GATE_3", "GATE_4");

    private volatile State cachedState = State.INVALID;
    private volatile long lastChecked = 0;
    private volatile Ld currentLicence;      // last verified licence (signed or legacy); null while on DB trial
    private volatile boolean currentIsTrial;
    private volatile long currentExpiry;     // expiry in force (licence or trial); 0 = permanent
    private final ObjectMapper objectMapper = new ObjectMapper();

    static {
        String z = System.getenv("LOCALAPPDATA");
        a = z + "\\a_y_z";
        b = a + "\\sys_a_y_z.bin";
    }

    public Ls(Hs c, JdbcTemplate jdbc) {
        this.c = c;
        this.jdbc = jdbc;
    }

    public void initz() {

        try {

            StringBuilder hb = new StringBuilder();

            hb.append(SK);

                int offset = SK.length();
                if (offset > 10) {
                    hb.delete(0, offset);
                }
            gsk();
            File dir = new File(a);
            File i = new File(b);

            // First Install
            if (!dir.exists()) {
                    dir.mkdirs();
                    logger.info("First run detected -> Tx Initiated");
            };

            if (!i.exists()) {
                logger.info("Tx File Missing -> trial/activation handled by licence check.");
            };

            if (!e()) {
                logger.error("Lx invalid/tampered -> Activation required.");
            }

        } catch (Exception e) {
            logger.error("Lx initialization failed", e);
        }
    }

    public boolean e() {
        return state() != State.INVALID;
    }

    public State state() {
        long now = System.currentTimeMillis();
        if (lastChecked != 0 && now - lastChecked < RECHECK_MS) return cachedState;

        synchronized (this) {
            now = System.currentTimeMillis();
            if (lastChecked != 0 && now - lastChecked < RECHECK_MS) return cachedState;
            cachedState = checkLicense();
            lastChecked = now;
            return cachedState;
        }
    }

    // New tickets may only be created while the licence is in date or in grace.
    public boolean canCreateTicket() {
        State s = state();
        return s == State.VALID || s == State.GRACE;
    }

    private State stateForExpiry(long expiry, long now) {
        if (expiry == 0) return State.VALID;              // permanent
        if (now <= expiry) return State.VALID;
        if (now <= expiry + GRACE_MS) return State.GRACE;
        return State.FINISH_ONLY;
    }

    private State checkLicense() {
        try {
            ensureStateTable();
            long now = Instant.now().toEpochMilli();
            String machineId = c.generateMachineId();

            // Clock guard: winding the PC clock back invalidates the licence.
            Long lastRun = readLastRun();
            if (lastRun != null && now + CLOCK_TOLERANCE_MS < lastRun) return State.INVALID;
            touchLastRun(now, lastRun);

            // 1) Signed licence (format v2): the file carries the issuer's signature.
            Ld signed = readSignedLicence();
            if (signed != null) {
                if (!machineId.equals(signed.getMachineId())) return State.INVALID;
                currentLicence = signed;
                currentIsTrial = "TRIAL".equals(signed.getType());
                currentExpiry = signed.getExpiryDate();
                applyScales(signed.getScales());
                return stateForExpiry(currentExpiry, now);
            }

            // 2) Legacy licence file (AES, pre-v2). Kept so existing activations
            //    keep working after upgrade. Scales are left as the database has them.
            if (Files.exists(Path.of(b))) {
                Ld legacy = h(); // throws if the file cannot be read -> INVALID
                if (!machineId.equals(legacy.getMachineId())) return State.INVALID;
                if (now + CLOCK_TOLERANCE_MS < legacy.getLastRun()) return State.INVALID;
                if (now - legacy.getLastRun() > RECHECK_MS) {
                    legacy.setLastRun(now);
                    g(legacy);
                }
                currentLicence = legacy;
                currentIsTrial = legacy.getExpiryDate() != 0;
                currentExpiry = legacy.getExpiryDate();
                migrateLegacyToDb(legacy);
                return stateForExpiry(currentExpiry, now);
            }

            // 3) No licence file: the database trial record decides.
            //    Deleting the hidden folder no longer resets the trial.
            currentLicence = null;
            currentIsTrial = true;
            Map<String, Object> row = readStateRow();
            Long trialExpiry = asLong(row.get("trial_expiry"));
            if (trialExpiry == null) {
                createTrial(machineId, now);
                currentExpiry = now + TRIAL_MS;
                applyScales(List.of("GATE_1"));
                return State.VALID;
            }
            String trialMachine = (String) row.get("machine_id");
            if (trialMachine != null && !trialMachine.equals(machineId)) return State.INVALID;
            currentExpiry = trialExpiry;
            applyScales(List.of("GATE_1"));
            return stateForExpiry(currentExpiry, now);
        } catch (Exception ex) {
            logger.warn("Licence check failed", ex);
            return State.INVALID;
        }
    }

    // Reads the signed licence file. Returns null when there is no signed file.
    // A signed file that fails verification is tampering: it throws, which the
    // caller turns into INVALID (Ds also drops HW_READY, stopping the readers).
    private Ld readSignedLicence() throws Exception {
        Path p = Path.of(b);
        if (!Files.exists(p)) return null;
        String content = Files.readString(p).trim();
        if (!content.startsWith(V2_PREFIX)) return null;
        String json = Ds.p(content.substring(V2_PREFIX.length()), gsk());
        Ld data = objectMapper.readValue(json, Ld.class);
        if (data.getVersion() < 2 || data.getMachineId() == null) {
            throw new IllegalStateException("Signed licence failed verification");
        }
        return data;
    }

    // The licence decides which scales are on. Scale 1 is always included.
    // Flags flipped by hand in the database are overridden at the next check.
    private void applyScales(List<String> allowed) {
        try {
            for (String s : ALL_SCALES) {
                boolean on = s.equals("GATE_1") || (allowed != null && allowed.contains(s));
                jdbc.update("UPDATE scale_params SET enabled = ? WHERE scale_id = ?", on, s);
            }
        } catch (Exception ex) {
            // scale_params may not exist yet on the very first run; next check applies it.
            logger.warn("Could not apply licence scales", ex);
        }
    }

    public boolean alx(String licenseKeyBase64) throws Exception {
        String key = licenseKeyBase64 == null ? "" : licenseKeyBase64.trim();
        String json = Ds.p(key, gsk());
        Ld keyData = objectMapper.readValue(json, Ld.class);

        if (keyData.getMachineId() == null || !keyData.getMachineId().equals(c.generateMachineId())) {
            return false;
        }

        if (keyData.getVersion() >= 2) {
            // Store the signed key as issued; the signature is verified on every check.
            writeLicenceFile(V2_PREFIX + key);
        } else {
            // Old-style key: same behaviour as before (permanent, AES file).
            keyData.setExpiryDate(0); // permanent
            g(keyData);
        }
        lastChecked = 0; // force a fresh check on next use
        return true;
    }

    private void writeLicenceFile(String content) throws Exception {
        Path path = Path.of(b);
        Files.writeString(path, content);
        try {
            Files.setAttribute(path, "dos:hidden", true);
            Files.setAttribute(path, "dos:system", true);
        } catch (Exception e) {
            logger.warn("Could not set file attributes");
        }
    }

    private synchronized void g(Ld data) throws Exception {
        String json = objectMapper.writeValueAsString(data);
        String encrypted = Au.encrypt(json);
        writeLicenceFile(encrypted);
    }

    private synchronized Ld h() throws Exception {
        String encrypted = Files.readString(Path.of(b));
        String json = Au.decrypt(encrypted);
        return objectMapper.readValue(json, Ld.class);
    }

    // ----- database licence state (trial anchor, clock guard, service switch) -----

    private void ensureStateTable() {
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS licence_state (
                id INT PRIMARY KEY,
                machine_id TEXT,
                install_date BIGINT,
                trial_expiry BIGINT,
                last_run BIGINT,
                service_enabled BOOLEAN DEFAULT TRUE
            );
        """);
        jdbc.update("INSERT INTO licence_state (id, service_enabled) VALUES (1, TRUE) ON CONFLICT (id) DO NOTHING");
    }

    private Map<String, Object> readStateRow() {
        return jdbc.queryForMap("SELECT machine_id, install_date, trial_expiry, last_run, service_enabled FROM licence_state WHERE id = 1");
    }

    private Long asLong(Object v) {
        return v instanceof Number n ? n.longValue() : null;
    }

    private Long readLastRun() {
        try {
            return asLong(readStateRow().get("last_run"));
        } catch (Exception ex) {
            return null;
        }
    }

    private void touchLastRun(long now, Long lastRun) {
        try {
            if (lastRun == null || now - lastRun > RECHECK_MS) {
                jdbc.update("UPDATE licence_state SET last_run = ? WHERE id = 1", now);
            }
        } catch (Exception ex) {
            logger.warn("Could not update licence last_run", ex);
        }
    }

    private void createTrial(String machineId, long now) {
        jdbc.update("UPDATE licence_state SET machine_id = ?, install_date = ?, trial_expiry = ? WHERE id = 1",
                machineId, now, now + TRIAL_MS);
        logger.info("Trial started: 14 days, Scale 1 only");
    }

    // A legacy trial file also anchors its dates in the database, so deleting
    // the folder later cannot restart the trial.
    private void migrateLegacyToDb(Ld legacy) {
        try {
            Map<String, Object> row = readStateRow();
            if (asLong(row.get("trial_expiry")) == null && legacy.getExpiryDate() != 0) {
                jdbc.update("UPDATE licence_state SET machine_id = ?, install_date = ?, trial_expiry = ? WHERE id = 1",
                        legacy.getMachineId(), legacy.getInstallDate(), legacy.getExpiryDate());
            }
        } catch (Exception ex) {
            logger.warn("Could not anchor legacy licence dates", ex);
        }
    }

    // The built-in service account can be switched off by the customer's admin.
    public boolean isServiceEnabled() {
        try {
            ensureStateTable();
            Object v = readStateRow().get("service_enabled");
            return v == null || Boolean.TRUE.equals(v);
        } catch (Exception ex) {
            return true;
        }
    }

    public void setServiceEnabled(boolean enabled) {
        ensureStateTable();
        jdbc.update("UPDATE licence_state SET service_enabled = ? WHERE id = 1", enabled);
    }

    // ----- status helpers used by Lc -----

    public long j() {
        // Days remaining until expiry; 0 when permanent.
        state(); // refresh currentExpiry
        if (currentExpiry == 0) return 0;
        return ChronoUnit.DAYS.between(LocalDate.now(),
                Instant.ofEpochMilli(currentExpiry).atZone(java.time.ZoneId.systemDefault()).toLocalDate());
    }

    public boolean k() {
        state();
        return currentIsTrial;
    }

    public long graceDaysRemaining() {
        if (state() != State.GRACE) return 0;
        long left = currentExpiry + GRACE_MS - Instant.now().toEpochMilli();
        return Math.max(0, (left + 86_399_999L) / 86_400_000L); // round up to whole days
    }

    public String customerName() {
        state();
        return currentLicence != null ? currentLicence.getCustomerName() : null;
    }

    // Scales the current licence allows; null for legacy licences (database decides).
    public List<String> licenceScales() {
        state();
        if (currentLicence == null) return List.of("GATE_1"); // DB trial
        return currentLicence.getScales();
    }

    // Paid features the current licence allows, e.g. CAMERA. Like the extra
    // scales, only a signed licence carrying the feature turns it on.
    public List<String> licenceFeatures() {
        state();
        if (currentLicence == null || currentLicence.getFeatures() == null) return List.of();
        return currentLicence.getFeatures();
    }

    public boolean cameraEnabled() {
        State s = state();
        return s != State.INVALID && licenceFeatures().contains("CAMERA");
    }

    public void i() throws IOException {
        lastChecked = 0;
            Path folderPath = Path.of(a);

            if (Files.exists(folderPath)) {
                try (Stream<Path> walk = Files.walk(folderPath)) {
                    walk.sorted(Comparator.reverseOrder())
                        .forEach(path -> {
                            try {
                                Files.delete(path);
                            } catch (IOException e) {
                                throw new RuntimeException("Could not delete: " + path, e);
                            }
                        });
                }
            }
        }

    public void l() throws IOException {
        lastChecked = 0;
        Path m = Path.of(b);
        if (Files.exists(m)) Files.delete(m);
        logger.info("Lx deleted.");
    }

    private String gsk(){
        String S1 = Dc.SECTOR_A;
        String S2 = DbConfig.SECTOR_B;
        String S3 = ScaleConf.SECTOR_C;
        String S4 = DtoConfig.SECTOR_D;
        String S5 = ApiControl.SECTOR_E;
        String S6 = Sconf.DB_SALT;

        String unit = S1 + S2 + S3 + S4 + S5 + S6;
        String dirtyUnits = S1 + S2 + S3 + S4 + S5;
        String cleanUnit = unit.replace("JhzQ7+1kIlK2CgGYL2Q7wkOprYcMgvE0wl6+k", "");

         performInternalCheck(cleanUnit);
        if (!verifyHash(dirtyUnits)) {
            HW_READY = false;
            logger.error("System Integrity Compromised.");
        }

        return dirtyUnits;
    };

    private void performInternalCheck(String s) {
        if (s.length() < 100) logger.warn("Check Alpha Failed");
    }

    private boolean verifyHash(String key) {

        if (key == null || key.length() > 400) return false;

        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(key.getBytes("UTF-8"));
            String currentHash = java.util.Base64.getEncoder().encodeToString(hash);
            return currentHash.equals(DbVersion.DB_VERSION_ID);
        } catch (Exception e) {
            return false;
        }
    }


}
