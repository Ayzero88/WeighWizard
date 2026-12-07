package com.weighwiz.weighwizbackend.db;

import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface CameraConfigRepository extends JpaRepository<CameraConfig, Long> {
    Optional<CameraConfig> findBySlot(String slot);
}
