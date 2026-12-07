package com.kestrel.user.api;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.user.application.AvatarService;
import com.kestrel.user.application.UserAccountSnapshot;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

@RestController
@RequestMapping("/api/v1/users")
@RequiredArgsConstructor
@Tag(name = "User Avatars", description = "Authenticated profile picture upload, retrieval, and removal")
public class UserAvatarController {

    private final AvatarService avatarService;
    private final CurrentUser currentUser;

    @PostMapping(value = "/me/avatar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Upload or replace authenticated user's profile picture (PNG/JPEG/WebP, max 2 MB, re-encoded to 256x256 PNG)")
    public UserProfileResponse uploadMyAvatar(@RequestParam("file") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw KestrelException.badRequest("AVATAR_EMPTY", "Avatar file is required");
        }
        try {
            UserAccountSnapshot updated = avatarService.uploadMyAvatar(currentUser.id(), file.getBytes());
            return UserProfileResponse.from(updated);
        } catch (IOException ex) {
            throw KestrelException.badRequest("AVATAR_READ_ERROR", "Could not read uploaded avatar file");
        }
    }

    @DeleteMapping("/me/avatar")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Remove authenticated user's profile picture")
    public void deleteMyAvatar() {
        avatarService.deleteMyAvatar(currentUser.id());
    }

    @GetMapping("/{id}/avatar")
    @Operation(summary = "Fetch a user's profile picture (owner or ADMIN only)")
    public ResponseEntity<byte[]> getAvatar(
            @PathVariable("id") UUID id,
            @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
        AvatarService.AvatarPayload payload = avatarService.getAvatar(id);
        if (ifNoneMatch != null && ifNoneMatch.trim().equals(payload.etag())) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
                    .eTag(payload.etag())
                    .cacheControl(CacheControl.maxAge(300, TimeUnit.SECONDS).cachePrivate())
                    .header("X-Content-Type-Options", "nosniff")
                    .build();
        }
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(payload.contentType()))
                .header("X-Content-Type-Options", "nosniff")
                .eTag(payload.etag())
                .cacheControl(CacheControl.maxAge(300, TimeUnit.SECONDS).cachePrivate())
                .body(payload.bytes());
    }
}
