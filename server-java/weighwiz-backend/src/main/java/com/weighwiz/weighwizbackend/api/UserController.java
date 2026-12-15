package com.weighwiz.weighwizbackend.api;

import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;

import com.weighwiz.weighwizbackend.InternalUtil.Ls;
import com.weighwiz.weighwizbackend.auth.JwtService;
import com.weighwiz.weighwizbackend.db.AuditLog;
import com.weighwiz.weighwizbackend.db.AuditLogRepository;
import com.weighwiz.weighwizbackend.db.UserRepository;
import com.weighwiz.weighwizbackend.db.UserService;

@RestController
@RequestMapping("/users")
public class UserController {

    private final UserRepository repo;
    private final PasswordEncoder passwordEncoder;
    private final AuditLogRepository auditRepo;
    private final JwtService jwtService;
    private final Ls licence;

    public UserController(UserRepository repo, PasswordEncoder passwordEncoder, AuditLogRepository auditRepo, JwtService jwtService, Ls licence) {
        this.repo = repo;
        this.passwordEncoder = passwordEncoder;
        this.auditRepo = auditRepo;
        this.jwtService = jwtService;
        this.licence = licence;
    }

    private void logAudit(String action, String performedBy, String target) {
        AuditLog audit = new AuditLog();
        audit.setAction(action);
        audit.setPerformedBy(performedBy);
        audit.setTarget(target);
        auditRepo.save(audit);
    }

    private String currentUsername() {
        return SecurityContextHolder.getContext().getAuthentication().getName();
    }

    private String currentRole() {
        return SecurityContextHolder.getContext().getAuthentication().getAuthorities().stream()
            .findFirst().map(a -> a.getAuthority()).orElse("");
    }

    // Keep only known scale ids, stored comma-separated. Null or empty stays null (= all scales).
    private String normalizeScales(String scales) {
        if (scales == null || scales.isBlank()) {
            return null;
        }
        StringBuilder sb = new StringBuilder();
        for (String part : scales.split(",")) {
            String id = part.trim();
            if (id.equals("GATE_1") || id.equals("GATE_2") || id.equals("GATE_3") || id.equals("GATE_4")) {
                if (sb.length() > 0) sb.append(",");
                sb.append(id);
            }
        }
        return sb.length() == 0 ? null : sb.toString();
    }

    @PostMapping
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public ResponseEntity<UserService> createUser(@RequestBody UserService user) {
        if ("service".equals(user.getUsername()) || "service".equals(user.getRole())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "The service account is reserved");
        }
        if (repo.existsByUsername(user.getUsername())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username already exists");
        }
        if ("admin".equals(currentRole()) && "superadmin".equals(user.getRole())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admins cannot create a superadmin");
        }
        user.setAllowedScales(normalizeScales(user.getAllowedScales()));
        user.setPassword(passwordEncoder.encode(user.getPassword()));
        UserService saved = repo.save(user);
        logAudit("CREATE_USER", currentUsername(), user.getUsername());
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @GetMapping
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public List<UserService> getAllUsers() {
        return repo.findAll();
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public ResponseEntity<UserService> getUserById(@PathVariable Long id) {
        UserService user = repo.findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        return ResponseEntity.ok(user);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public UserService updateUser(@PathVariable Long id, @RequestBody UserService userDetails) {
        UserService existing = repo.findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if ("service".equals(existing.getUsername()) || "service".equals(userDetails.getRole())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "The service account cannot be changed here");
        }

        if ("admin".equals(currentRole())) {
            if ("superadmin".equals(existing.getRole())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admins cannot change a superadmin");
            }
            if ("superadmin".equals(userDetails.getRole())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admins cannot make a user superadmin");
            }
            if (existing.getUsername().equals(currentUsername())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admins cannot change their own account");
            }
        }

        if (userDetails.getUsername() != null) {
            existing.setUsername(userDetails.getUsername());
        }

        if (userDetails.getPassword() != null && !userDetails.getPassword().isBlank()) {
            existing.setPassword(passwordEncoder.encode(userDetails.getPassword()));
        }

        if (userDetails.getRole() != null) {
            existing.setRole(userDetails.getRole());
        }

        if (userDetails.getAllowedScales() != null) {
            existing.setAllowedScales(normalizeScales(userDetails.getAllowedScales()));
        }

        UserService saved = repo.save(existing);
        logAudit("UPDATE_USER", currentUsername(), existing.getUsername());
        return saved;
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public ResponseEntity<?> deleteUser(@PathVariable Long id) {
        UserService user = repo.findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if ("service".equals(user.getUsername())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "The service account cannot be deleted here");
        }
        if (user.getUsername().equals(currentUsername())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You cannot delete your own account");
        }
        if ("admin".equals(currentRole()) && "superadmin".equals(user.getRole())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Admins cannot delete a superadmin");
        }
        String username = user.getUsername();
        logAudit("DELETE_USER", currentUsername(), username);
        repo.delete(user);
        return ResponseEntity.ok(Map.of("message", "User deleted successfully"));
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody LoginRequest loginRequest) {
        UserService user = repo.findByUsername(loginRequest.getUsername())
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password"));

        if (!passwordEncoder.matches(loginRequest.getPassword(), user.getPassword())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password");
        }

        if ("service".equals(user.getRole()) && !licence.isServiceEnabled()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Service account is disabled");
        }

        String token = jwtService.generateToken(user);
        logAudit("LOGIN", user.getUsername(), user.getUsername());
        return ResponseEntity.ok(Map.of("token", token, "user", user));
    }

    // Successful logins for Service Center. Filter by exact date (yyyy-MM-dd),
    // month (yyyy-MM) or year (yyyy). Existing LOGIN audit rows are the source.
    @GetMapping("/logins")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public List<Map<String, Object>> getLogins(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) String month,
            @RequestParam(required = false) String year) {
        return auditRepo.findAll().stream()
            .filter(a -> "LOGIN".equals(a.getAction()) && a.getTimestamp() != null)
            .filter(a -> date == null || date.isBlank() || a.getTimestamp().toLocalDate().toString().equals(date.trim()))
            .filter(a -> from == null || from.isBlank() || !a.getTimestamp().toLocalDate().toString().isEmpty()
                    && a.getTimestamp().toLocalDate().compareTo(java.time.LocalDate.parse(from.trim())) >= 0)
            .filter(a -> to == null || to.isBlank()
                    || a.getTimestamp().toLocalDate().compareTo(java.time.LocalDate.parse(to.trim())) <= 0)
            .filter(a -> month == null || month.isBlank() || a.getTimestamp().toLocalDate().toString().startsWith(month.trim()))
            .filter(a -> year == null || year.isBlank() || String.valueOf(a.getTimestamp().getYear()).equals(year.trim()))
            .sorted((a, b) -> b.getTimestamp().compareTo(a.getTimestamp()))
            .limit(1000)
            .map(a -> Map.<String, Object>of("username", a.getPerformedBy() == null ? "" : a.getPerformedBy(),
                    "timestamp", a.getTimestamp().toString()))
            .toList();
    }

    @GetMapping("/audit-logs")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public List<AuditLog> getAuditLogs() {
        return auditRepo.findAll();
    }

    // The built-in service account: status and on/off switch for the customer's admin.
    @GetMapping("/service-account")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public Map<String, Object> serviceAccountStatus() {
        return Map.of(
            "exists", repo.existsByUsername("service"),
            "enabled", licence.isServiceEnabled()
        );
    }

    @PutMapping("/service-account")
    @PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
    public Map<String, Object> setServiceAccount(@RequestBody Map<String, Object> body) {
        boolean enabled = Boolean.TRUE.equals(body.get("enabled"));
        licence.setServiceEnabled(enabled);
        logAudit(enabled ? "SERVICE_ACCOUNT_ENABLED" : "SERVICE_ACCOUNT_DISABLED", currentUsername(), "service");
        return Map.of("enabled", enabled);
    }

    public static class LoginRequest {
        private String username;
        private String password;

        public String getUsername() {
            return username;
        }

        public void setUsername(String username) {
            this.username = username;
        }

        public String getPassword() {
            return password;
        }

        public void setPassword(String password) {
            this.password = password;
        }
    }
}
