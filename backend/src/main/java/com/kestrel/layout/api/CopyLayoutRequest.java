package com.kestrel.layout.api;

import jakarta.validation.constraints.Size;

public record CopyLayoutRequest(
        @Size(max = 80, message = "name must be at most 80 characters")
        String name
) {
}
