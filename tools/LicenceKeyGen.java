// LicenceKeyGen — issues WeighWiz licence keys.
//
// Run with any JDK 25 (single-file launch, no build needed):
//
//   Generate a NEW keypair (only if you do not have the private key that
//   matches the public key inside the app):
//     java LicenceKeyGen.java newkeypair my-private-key.txt
//   This writes the private key to my-private-key.txt (KEEP IT SAFE, never
//   commit it) and prints the 5 public-key pieces + DB_VERSION_ID to paste
//   into the app source (files listed in the output), then rebuild the app.
//
//   Issue a licence key for a customer:
//     java LicenceKeyGen.java issue my-private-key.txt <machineId> <customerName> <FULL|TRIAL> <scales> <days> [features]
//   Example (permanent, Scales 1 and 2):
//     java LicenceKeyGen.java issue my-private-key.txt 9f2c... "Acme Ltd" FULL GATE_1,GATE_2 0
//   Example (permanent, Scale 1, paid Camera feature):
//     java LicenceKeyGen.java issue my-private-key.txt 9f2c... "Acme Ltd" FULL GATE_1 0 CAMERA
//   Example (30-day trial, Scale 1 only):
//     java LicenceKeyGen.java issue my-private-key.txt 9f2c... "Acme Ltd" TRIAL GATE_1 30
//   days = 0 means permanent. Negative days makes an already-expired key
//   (for testing the grace period and finish-only behaviour).
//
// The customer pastes the printed key into the app's activation screen.
// The machine ID comes from the app's activation screen (/l/machine-id).

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;

public class LicenceKeyGen {

    public static void main(String[] args) throws Exception {
        if (args.length >= 1 && args[0].equals("newkeypair")) {
            newKeyPair(args);
        } else if (args.length >= 1 && args[0].equals("issue")) {
            issue(args);
        } else {
            System.out.println("Usage:");
            System.out.println("  java LicenceKeyGen.java newkeypair <privateKeyFile>");
            System.out.println("  java LicenceKeyGen.java issue <privateKeyFile> <machineId> <customerName> <FULL|TRIAL> <scalesCsv> <days> [featuresCsv]");
        }
    }

    private static void newKeyPair(String[] args) throws Exception {
        if (args.length < 2) {
            System.out.println("Usage: java LicenceKeyGen.java newkeypair <privateKeyFile>");
            return;
        }
        KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
        gen.initialize(2048);
        KeyPair pair = gen.generateKeyPair();

        String privateB64 = Base64.getEncoder().encodeToString(pair.getPrivate().getEncoded());
        String publicB64 = Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());

        Files.writeString(Path.of(args[1]), privateB64);
        System.out.println("Private key written to " + args[1] + " — keep it safe, never commit it.");
        System.out.println();
        System.out.println("Paste these into the app source, then rebuild the app:");
        System.out.println();

        // Split the public key into 5 pieces the same way the app stores them.
        int[] cuts = {36, 76, 76, 76};
        String[] pieces = new String[5];
        int pos = 0;
        for (int i = 0; i < 4; i++) {
            pieces[i] = publicB64.substring(pos, pos + cuts[i]);
            pos += cuts[i];
        }
        pieces[4] = publicB64.substring(pos);

        System.out.println("// util/Dc.java");
        System.out.println("public static final String SECTOR_A = \"" + pieces[0] + "\";");
        System.out.println("// text/DbConfig.java");
        System.out.println("public static final String SECTOR_B = \"" + pieces[1] + "\";");
        System.out.println("// scale/ScaleConf.java");
        System.out.println("public static final String SECTOR_C = \"" + pieces[2] + "\";");
        System.out.println("// dto/DtoConfig.java");
        System.out.println("public static final String SECTOR_D = \"" + pieces[3] + "\";");
        System.out.println("// api/ApiControl.java");
        System.out.println("public static final String SECTOR_E = \"" + pieces[4] + "\";");

        MessageDigest md = MessageDigest.getInstance("SHA-256");
        String versionId = Base64.getEncoder().encodeToString(md.digest(publicB64.getBytes(StandardCharsets.UTF_8)));
        System.out.println("// db/DbVersion.java");
        System.out.println("public static final String DB_VERSION_ID = \"" + versionId + "\";");
    }

    private static void issue(String[] args) throws Exception {
        if (args.length < 7) {
            System.out.println("Usage: java LicenceKeyGen.java issue <privateKeyFile> <machineId> <customerName> <FULL|TRIAL> <scalesCsv> <days>");
            return;
        }
        String privateB64 = Files.readString(Path.of(args[1])).trim();
        PrivateKey privateKey = KeyFactory.getInstance("RSA")
                .generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(privateB64)));

        String machineId = args[2];
        String customerName = args[3];
        String type = args[4].toUpperCase();
        String scalesCsv = args[5];
        long days = Long.parseLong(args[6]);
        String featuresCsv = args.length >= 8 ? args[7] : "";

        long now = System.currentTimeMillis();
        long expiry = days == 0 ? 0 : now + days * 86_400_000L;

        StringBuilder scalesJson = new StringBuilder("[");
        String[] parts = scalesCsv.split(",");
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) scalesJson.append(",");
            scalesJson.append("\"").append(parts[i].trim()).append("\"");
        }
        scalesJson.append("]");

        StringBuilder featuresJson = new StringBuilder("[");
        if (!featuresCsv.isBlank() && !"NONE".equalsIgnoreCase(featuresCsv)) {
            String[] featureParts = featuresCsv.split(",");
            for (int i = 0; i < featureParts.length; i++) {
                if (i > 0) featuresJson.append(",");
                featuresJson.append("\"").append(featureParts[i].trim().toUpperCase()).append("\"");
            }
        }
        featuresJson.append("]");

        String json = "{"
                + "\"machineId\":\"" + esc(machineId) + "\","
                + "\"installDate\":0,"
                + "\"expiryDate\":" + expiry + ","
                + "\"lastRun\":0,"
                + "\"version\":2,"
                + "\"customerName\":\"" + esc(customerName) + "\","
                + "\"type\":\"" + esc(type) + "\","
                + "\"scales\":" + scalesJson + ","
                + "\"features\":" + featuresJson + ","
                + "\"issuedDate\":" + now
                + "}";

        byte[] jsonBytes = json.getBytes(StandardCharsets.UTF_8);
        Signature sig = Signature.getInstance("SHA256withRSA");
        sig.initSign(privateKey);
        sig.update(jsonBytes);
        byte[] signature = sig.sign();

        byte[] combined = new byte[jsonBytes.length + signature.length];
        System.arraycopy(jsonBytes, 0, combined, 0, jsonBytes.length);
        System.arraycopy(signature, 0, combined, jsonBytes.length, signature.length);

        System.out.println("Licence key for " + customerName + " (" + type + ", scales " + scalesCsv
                + (featuresCsv.isBlank() ? "" : ", features " + featuresCsv) + ", "
                + (days == 0 ? "permanent" : days + " days") + "):");
        System.out.println(Base64.getEncoder().encodeToString(combined));
    }

    private static String esc(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
