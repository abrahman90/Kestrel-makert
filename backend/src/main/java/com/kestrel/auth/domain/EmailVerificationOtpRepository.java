package com.kestrel.auth.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface EmailVerificationOtpRepository extends JpaRepository<EmailVerificationOtpEntity, UUID> {

    Optional<EmailVerificationOtpEntity> findTopByEmailIgnoreCaseAndPurposeOrderByCreatedAtDesc(
            String email, EmailOtpPurpose purpose);

    long countByEmailIgnoreCaseAndPurposeAndCreatedAtAfter(
            String email, EmailOtpPurpose purpose, Instant since);

    @Modifying
    @Query("""
            UPDATE EmailVerificationOtpEntity o
               SET o.used = true,
                   o.usedAt = :now
             WHERE LOWER(o.email) = LOWER(:email)
               AND o.purpose = :purpose
               AND o.used = false
            """)
    int invalidateActiveByEmailAndPurpose(
            @Param("email") String email,
            @Param("purpose") EmailOtpPurpose purpose,
            @Param("now") Instant now);

    @Modifying
    @Query("""
            UPDATE EmailVerificationOtpEntity o
               SET o.used = true,
                   o.usedAt = :now
             WHERE o.id = :id
               AND o.used = false
            """)
    int markUsedIfUnused(@Param("id") UUID id, @Param("now") Instant now);
}
