package com.weighwiz.weighwizbackend.api;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.*;

import com.weighwiz.weighwizbackend.db.DatabaseBackUpService;

import org.springframework.security.access.prepost.PreAuthorize;

import java.io.IOException;
import java.util.List;

@RestController
@RequestMapping("/backup")
public class DatabaseBackUpController {

    @Autowired
    private DatabaseBackUpService backupService;


@PostMapping("/full-backup")
@PreAuthorize("hasAnyAuthority('superadmin', 'admin', 'operator')")
public String backupFullDatabase() throws IOException, InterruptedException {
    return backupService.backupFullDatabase();
}

@PostMapping("/full-restore")
@PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
public String restoreFullDatabase(@RequestParam String filePath) throws IOException, InterruptedException {
    backupService.restoreFullDatabase(filePath);
    return "Full database restored from: " + filePath;
}

@GetMapping("/full-backups")
@PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
public List<String> getFullBackups() {
    return backupService.getFullBackupFiles();
}

@GetMapping("/full-backups-by-month")
@PreAuthorize("hasAnyAuthority('superadmin', 'admin')")
public List<String> getFullBackupsByMonth(
        @RequestParam(required = false) String month) {

    return backupService.getFullBackupFilesByMonth(month);
}

}
