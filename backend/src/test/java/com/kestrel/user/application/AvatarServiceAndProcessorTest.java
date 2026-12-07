package com.kestrel.user.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.AuthenticatedUser;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.common.security.SsrfUrlValidator;
import com.kestrel.user.domain.UserConnectedAccountRepository;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AvatarServiceAndProcessorTest {

    @TempDir
    Path tempDir;

    @Mock
    private UserRepository userRepository;
    @Mock
    private UserSettingsRepository userSettingsRepository;
    @Mock
    private UserConnectedAccountRepository connectedAccountRepository;

    private KestrelProperties properties;
    private SimpleMeterRegistry meterRegistry;
    private LocalFileAvatarStorage storage;
    private AvatarImageProcessor processor;
    private AvatarService avatarService;
    private UserAccountService userAccountService;

    private UUID userA;
    private UUID userB;
    private UUID adminId;

    @BeforeEach
    void setUp() {
        properties = new KestrelProperties();
        properties.getAvatars().setStoragePath(tempDir.toString());
        meterRegistry = new SimpleMeterRegistry();
        storage = new LocalFileAvatarStorage(properties);
        processor = new AvatarImageProcessor();
        CurrentUser currentUser = new CurrentUser();
        avatarService = new AvatarService(userRepository, storage, processor, currentUser, properties, meterRegistry);
        userAccountService = new UserAccountService(
                userRepository, userSettingsRepository, connectedAccountRepository,
                currentUser, new BCryptPasswordEncoder(), new SsrfUrlValidator(properties), storage);

        userA = UUID.randomUUID();
        userB = UUID.randomUUID();
        adminId = UUID.randomUUID();
        authenticateAs(userA, "alice@kestrel.local", "USER");
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private void authenticateAs(UUID id, String email, String role) {
        AuthenticatedUser principal = new AuthenticatedUser(id, email, role);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        principal, null, java.util.List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }

    private static byte[] createSamplePng(int width, int height) throws Exception {
        BufferedImage img = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(41, 98, 255));
        g.fillRect(0, 0, width, height);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    @Test
    void validUploadIsReencodedTo256x256PngStrippingTrailingPayloadAndAccessibleToOwnerAndAdminOnly() throws Exception {
        byte[] samplePng = createSamplePng(400, 200);
        // Append fake metadata / trailing payload after PNG IEND
        byte[] trailingPayload = "EXIF_SECRET_GPS_COORDS_40.7128N_74.0060W".getBytes(StandardCharsets.UTF_8);
        byte[] withPayload = new byte[samplePng.length + trailingPayload.length];
        System.arraycopy(samplePng, 0, withPayload, 0, samplePng.length);
        System.arraycopy(trailingPayload, 0, withPayload, samplePng.length, trailingPayload.length);

        UserEntity entity = UserEntity.builder()
                .id(userA)
                .email("alice@kestrel.local")
                .passwordHash("hash")
                .fullName("Alice")
                .role(UserRole.USER)
                .enabled(true)
                .createdAt(Instant.now())
                .build();
        when(userRepository.findById(userA)).thenReturn(Optional.of(entity));
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        UserAccountSnapshot updated = avatarService.uploadMyAvatar(userA, withPayload);
        assertThat(updated.avatarUrl()).isEqualTo("/api/v1/users/" + userA + "/avatar");
        assertThat(updated.avatarVersion()).isEqualTo(1L);
        assertThat(entity.getAvatarStorageKey()).endsWith(".png");

        // Owner can fetch avatar and it is strictly 256x256 PNG with trailing payload stripped
        AvatarService.AvatarPayload fetched = avatarService.getAvatar(userA);
        assertThat(fetched.contentType()).isEqualTo("image/png");
        assertThat(new String(fetched.bytes(), StandardCharsets.ISO_8859_1)).doesNotContain("EXIF_SECRET_GPS_COORDS");
        BufferedImage decoded = ImageIO.read(new ByteArrayInputStream(fetched.bytes()));
        assertThat(decoded.getWidth()).isEqualTo(256);
        assertThat(decoded.getHeight()).isEqualTo(256);

        // Admin can fetch another user's avatar
        authenticateAs(adminId, "admin@kestrel.local", "ADMIN");
        assertThat(avatarService.getAvatar(userA).bytes()).isEqualTo(fetched.bytes());

        // Normal user B cannot fetch user A's avatar -> 403
        authenticateAs(userB, "bob@kestrel.local", "USER");
        assertThatThrownBy(() -> avatarService.getAvatar(userA))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));

        // Owner deletes avatar -> file removed and GET returns 404
        String savedKey = entity.getAvatarStorageKey();
        authenticateAs(userA, "alice@kestrel.local", "USER");
        avatarService.deleteMyAvatar(userA);
        assertThat(storage.load(savedKey)).isEmpty();
        assertThatThrownBy(() -> avatarService.getAvatar(userA))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void rejectsSvgFakeExtensionOversizedDimensionsBeforeDecodeAndFileSizeLimit() {
        // 1. SVG rejected by magic bytes
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>"
                .getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(() -> avatarService.uploadMyAvatar(userA, svg))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("AVATAR_INVALID_FORMAT");

        // 2. Fake extension / random text rejected
        byte[] fakePng = "not actually a png file".getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(() -> avatarService.uploadMyAvatar(userA, fakePng))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("AVATAR_INVALID_FORMAT");

        // 3. Decompression bomb header (PNG IHDR claiming 5000 x 5000) rejected BEFORE decode
        byte[] bombHeader = new byte[] {
                (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
                0x00, 0x00, 0x00, 0x0D, 'I', 'H', 'D', 'R',
                0x00, 0x00, 0x13, (byte) 0x88, // width = 5000
                0x00, 0x00, 0x13, (byte) 0x88, // height = 5000
                0x08, 0x02, 0x00, 0x00, 0x00
        };
        assertThatThrownBy(() -> avatarService.uploadMyAvatar(userA, bombHeader))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("AVATAR_DIMENSIONS_EXCEEDED");

        // 4. Size limit > 2 MB rejected with 413
        byte[] tooBig = new byte[properties.getAvatars().getMaxUploadBytes() + 1];
        assertThatThrownBy(() -> avatarService.uploadMyAvatar(userA, tooBig))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.CONTENT_TOO_LARGE);
                    assertThat(ke.getCode()).isEqualTo("AVATAR_TOO_LARGE");
                });

        // Metrics recorded by rejection reason
        assertThat(meterRegistry.get("kestrel.avatars.rejections").tag("reason", "invalid_magic").counter().count())
                .isEqualTo(2.0);
        assertThat(meterRegistry.get("kestrel.avatars.rejections").tag("reason", "dimensions_exceeded").counter().count())
                .isEqualTo(1.0);
        assertThat(meterRegistry.get("kestrel.avatars.rejections").tag("reason", "too_large").counter().count())
                .isEqualTo(1.0);
    }

    @Test
    void deletingUserRemovesAvatarFileFromStorage() throws Exception {
        byte[] png = createSamplePng(64, 64);
        String key = UUID.randomUUID() + ".png";
        storage.save(key, png);
        assertThat(storage.load(key)).isPresent();

        UserEntity entity = UserEntity.builder()
                .id(userA)
                .email("alice@kestrel.local")
                .passwordHash("hash")
                .fullName("Alice")
                .role(UserRole.USER)
                .enabled(true)
                .avatarStorageKey(key)
                .avatarContentType("image/png")
                .avatarVersion(1L)
                .build();
        when(userRepository.findById(userA)).thenReturn(Optional.of(entity));

        userAccountService.deleteUser(userA);
        assertThat(storage.load(key)).isEmpty();
    }

    @Test
    void localStorageRejectsPathTraversalKeys() {
        assertThatThrownBy(() -> storage.save("../evil.png", new byte[]{1, 2, 3}))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
