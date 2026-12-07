package com.kestrel.layout.api;

import jakarta.validation.constraints.NotNull;

import java.util.UUID;

public record LastOpenedLayoutDto(
        @NotNull(message = "layoutId is required")
        UUID layoutId
) {
}
