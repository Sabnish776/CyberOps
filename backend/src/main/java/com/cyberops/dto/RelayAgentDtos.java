package com.cyberops.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.*;

import java.time.OffsetDateTime;

public class RelayAgentDtos {

    @Getter
    @Setter
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class CreateRelayAgentRequest {
        @NotBlank(message = "Agent name is required")
        @Size(min = 2, max = 100, message = "Agent name must be between 2 and 100 characters")
        private String name;
    }

    @Getter
    @Setter
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class RelayAgentResponse {
        private Long id;
        private String name;
        private String tokenPrefix;
        private boolean online;
        private OffsetDateTime lastSeenAt;
        private OffsetDateTime createdAt;
    }

    @Getter
    @Setter
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class CreateRelayAgentResponse {
        private RelayAgentResponse agent;
        // Raw pairing token — returned ONLY once upon creation
        private String token;
    }
}
