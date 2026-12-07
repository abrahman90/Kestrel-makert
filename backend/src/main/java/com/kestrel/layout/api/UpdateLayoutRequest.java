package com.kestrel.layout.api;

import jakarta.validation.constraints.Size;

import java.util.Map;

public record UpdateLayoutRequest(
        @Size(max = 80, message = "name must be at most 80 characters")
        String name,
        Map<String, Object> data,
        Boolean autoSave,
        Long version
) {
}
