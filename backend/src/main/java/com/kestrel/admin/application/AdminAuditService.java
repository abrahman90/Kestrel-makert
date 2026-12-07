package com.kestrel.admin.application;

import com.kestrel.admin.domain.AdminAuditLogEntity;
import com.kestrel.admin.domain.AdminAuditLogRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class AdminAuditService {

    private static final Set<String> FORBIDDEN_KEY_SUBSTRINGS = Set.of(
            "password", "secret", "token", "ticket", "webhook", "authorization", "cookie"
    );

    private final AdminAuditLogRepository auditLogRepository;

    @Transactional
    public void record(
            UUID adminUserId,
            String action,
            String targetType,
            String targetId,
            Map<String, Object> rawDetails,
            String requestIp) {
        Map<String, Object> safeDetails = sanitizeDetails(rawDetails);
        String safeIp = requestIp == null ? null : requestIp.substring(0, Math.min(64, requestIp.length()));
        auditLogRepository.saveAndFlush(AdminAuditLogEntity.builder()
                .adminUserId(adminUserId)
                .action(action)
                .targetType(targetType)
                .targetId(targetId)
                .details(safeDetails)
                .requestIp(safeIp)
                .build());
        log.info("AUDIT admin_action adminUserId={} action={} targetType={} targetId={}",
                adminUserId, action, targetType, targetId);
    }

    @Transactional(readOnly = true)
    public AdminAuditLogPageView list(int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(Math.max(1, size), 100);
        Page<AdminAuditLogEntity> result = auditLogRepository.findAllByOrderByCreatedAtDesc(
                PageRequest.of(safePage, safeSize));
        return new AdminAuditLogPageView(
                result.getContent().stream().map(e -> new AdminAuditLogView(
                        e.getId(),
                        e.getAdminUserId(),
                        e.getAction(),
                        e.getTargetType(),
                        e.getTargetId(),
                        e.getDetails(),
                        e.getRequestIp(),
                        e.getCreatedAt()
                )).toList(),
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    public static Map<String, Object> sanitizeDetails(Map<String, Object> raw) {
        Map<String, Object> safe = new LinkedHashMap<>();
        if (raw == null) {
            return safe;
        }
        for (Map.Entry<String, Object> entry : raw.entrySet()) {
            String key = entry.getKey();
            if (key == null) {
                continue;
            }
            String lowerKey = key.toLowerCase(Locale.ROOT);
            boolean forbidden = FORBIDDEN_KEY_SUBSTRINGS.stream().anyMatch(lowerKey::contains);
            if (!forbidden && entry.getValue() != null) {
                safe.put(key, entry.getValue());
            }
        }
        return safe;
    }
}
