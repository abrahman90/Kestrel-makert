package com.kestrel.portfolio.domain;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface PortfolioTransactionRepository
        extends JpaRepository<PortfolioTransactionEntity, UUID>, JpaSpecificationExecutor<PortfolioTransactionEntity> {

    List<PortfolioTransactionEntity> findByUserIdOrderByTimestampAsc(UUID userId);

    List<PortfolioTransactionEntity> findByUserIdAndAccountTypeOrderByTimestampAsc(
            UUID userId, AccountType accountType);

    List<PortfolioTransactionEntity> findByUserIdAndAccountTypeOrderByTimestampAscIdAsc(
            UUID userId, AccountType accountType);

    Page<PortfolioTransactionEntity> findByUserIdOrderByTimestampDesc(UUID userId, Pageable pageable);

    Page<PortfolioTransactionEntity> findByUserIdAndAccountTypeOrderByTimestampDesc(
            UUID userId, AccountType accountType, Pageable pageable);

    Optional<PortfolioTransactionEntity> findByUserIdAndIdempotencyKey(UUID userId, String idempotencyKey);

    long countByUserIdAndTimestampGreaterThanEqual(UUID userId, Instant since);

    long countByUserId(UUID userId);

    /**
     * Acquires a PostgreSQL transaction-scoped advisory lock keyed by user so concurrent
     * portfolio writes serialize cleanly without overspending cash or overselling holdings.
     */
    @Query(value = "SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(:lockKey, 0))) AS lock_acquired",
            nativeQuery = true)
    Integer acquireUserTransactionLock(@Param("lockKey") String lockKey);
}
