package com.cyberops.repository;

import com.cyberops.model.RelayAgent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface RelayAgentRepository extends JpaRepository<RelayAgent, Long> {
    List<RelayAgent> findByUserIdOrderByCreatedAtDesc(Long userId);
    Optional<RelayAgent> findByIdAndUserId(Long id, Long userId);
    Optional<RelayAgent> findByTokenHash(String tokenHash);
    void deleteByUserId(Long userId);
}
