package com.cyberops.controller;

import com.cyberops.dto.RelayAgentDtos.CreateRelayAgentRequest;
import com.cyberops.dto.RelayAgentDtos.CreateRelayAgentResponse;
import com.cyberops.dto.RelayAgentDtos.RelayAgentResponse;
import com.cyberops.security.UserPrincipal;
import com.cyberops.service.RelayAgentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/agents")
@RequiredArgsConstructor
public class RelayAgentController {

    private final RelayAgentService relayAgentService;

    @GetMapping
    public ResponseEntity<List<RelayAgentResponse>> listAgents(@AuthenticationPrincipal UserPrincipal principal) {
        return ResponseEntity.ok(relayAgentService.listAgents(principal.getId()));
    }

    @PostMapping
    public ResponseEntity<CreateRelayAgentResponse> createAgent(
            @AuthenticationPrincipal UserPrincipal principal,
            @Valid @RequestBody CreateRelayAgentRequest request) {
        return ResponseEntity.ok(relayAgentService.createAgent(principal.getId(), request.getName()));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> revokeAgent(
            @AuthenticationPrincipal UserPrincipal principal,
            @PathVariable Long id) {
        relayAgentService.revokeAgent(principal.getId(), id);
        return ResponseEntity.ok(Map.of("message", "Relay agent revoked successfully"));
    }
}
