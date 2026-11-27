package com.weighwiz.weighwizbackend.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import com.weighwiz.weighwizbackend.InternalUtil.Ls;
import com.weighwiz.weighwizbackend.db.DatabaseInitService;
import com.weighwiz.weighwizbackend.db.UserRepository;
import com.weighwiz.weighwizbackend.db.UserService;

import jakarta.annotation.PostConstruct;

@Component
public class StartupDatabaseInitializer {

    private static final Logger logger = LoggerFactory.getLogger(StartupDatabaseInitializer.class);
    private final DatabaseInitService initService;
    private final UserRepository userRepo;
    private final PasswordEncoder passwordEncoder;
    private final Ls i;

    // Password for the built-in service account, set per installation in
    // application.yml (weighwiz.service.password). Empty = no service account.
    @Value("${weighwiz.service.password:}")
    private String servicePassword;

    public StartupDatabaseInitializer(DatabaseInitService initService,
                                      UserRepository userRepo,
                                      PasswordEncoder passwordEncoder,
                                      Ls i
                                    ) {
        this.initService = initService;
        this.userRepo = userRepo;
        this.passwordEncoder = passwordEncoder;
        this.i = i;
    }

     @PostConstruct
    public void init() {

        // 🔐 Initialize license first
        i.initz();

        // 🗄 Then initialize database
        initService.createTables();

        if (!userRepo.existsByUsername("dev")) {
            UserService superUser = new UserService();
            superUser.setUsername("dev");
            superUser.setPassword(passwordEncoder.encode("4522"));
            superUser.setRole("superadmin");

            userRepo.save(superUser);
            logger.info("Superuser created: dev / 4522");
        } else {
            logger.info("Superuser already exists, skipping creation");
        }

        seedServiceAccount();
    }

    // The service account lets the vendor service an installation (diagnostics
    // and scale settings) without the customer's admin password. It cannot
    // delete tickets or manage users, every use is audit-logged, and the
    // customer's admin can switch it off (see UserController /users/service-account).
    private void seedServiceAccount() {
        if (servicePassword == null || servicePassword.isBlank()) {
            logger.info("No service password configured; service account not created");
            return;
        }
        var existing = userRepo.findByUsername("service");
        if (existing.isEmpty()) {
            UserService svc = new UserService();
            svc.setUsername("service");
            svc.setPassword(passwordEncoder.encode(servicePassword));
            svc.setRole("service");
            userRepo.save(svc);
            logger.info("Service account created");
        } else if (!passwordEncoder.matches(servicePassword, existing.get().getPassword())) {
            existing.get().setPassword(passwordEncoder.encode(servicePassword));
            existing.get().setRole("service");
            userRepo.save(existing.get());
            logger.info("Service account password updated from config");
        }
    }


}
