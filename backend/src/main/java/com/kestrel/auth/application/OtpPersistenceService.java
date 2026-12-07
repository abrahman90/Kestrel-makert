package com.kestrel.auth.application;

import com.kestrel.auth.domain.EmailOtpPurpose;
import com.kestrel.auth.domain.EmailVerificationOtpEntity;
import com.kestrel.auth.domain.EmailVerificationOtpRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.UUID;

/**
 * Isolated REQUIRES_NEW persistence operations for OTP brute-force tracking so failed attempt
 * counts commit reliably even when verification throws an exception.
 */
@Service
@RequiredArgsConstructor
public class OtpPersistenceService {

    private final EmailVerificationOtpRepository otpRepository;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public int recordFailedAttempt(UUID otpId, Instant now) {
        EmailVerificationOtpEntity entity = otpRepository.findById(otpId).orElse(null);
        if (entity == null || entity.isUsed()) {
            return Integer.MAX_VALUE;
        }
        int nextAttempts = entity.getAttemptCount() + 1;
        entity.setAttemptCount(nextAttempts);
        if (nextAttempts >= entity.getMaxAttempts()) {
            entity.setUsed(true);
            entity.setUsedAt(now);
        }
        otpRepository.saveAndFlush(entity);
        return Math.max(0, entity.getMaxAttempts() - nextAttempts);
    }

    @Transactional
    public void invalidateAndSaveNewOtp(
            String normalizedEmail,
            EmailOtpPurpose purpose,
            EmailVerificationOtpEntity newOtp,
            Instant now) {
        otpRepository.invalidateActiveByEmailAndPurpose(normalizedEmail, purpose, now);
        otpRepository.saveAndFlush(newOtp);
    }

    @Transactional
    public boolean consumeOtpAtomically(UUID otpId, Instant now) {
        return otpRepository.markUsedIfUnused(otpId, now) == 1;
    }
}
