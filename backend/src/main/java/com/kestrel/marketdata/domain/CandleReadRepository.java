package com.kestrel.marketdata.domain;

import com.kestrel.common.util.Timeframe;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * Read-only Spring Data JPA repository for candles (intentionally extends {@link Repository}
 * rather than JpaRepository so callers cannot invoke JPA save/saveAll on the hypertable).
 */
public interface CandleReadRepository extends Repository<CandleEntity, CandleId> {

    Optional<CandleEntity> findById(CandleId id);

    /** Null-tolerant entry point: null 'from'/'to' mean unbounded. */
    default List<CandleEntity> findRangeAscending(
            Long symbolId, Timeframe timeframe, Instant from, Instant to, Pageable pageable) {
        Instant lower = (from != null) ? from : Instant.EPOCH;
        Instant upper = (to != null) ? to : Instant.parse("9999-12-31T23:59:59Z");
        return findRangeAscendingBounded(symbolId, timeframe, lower, upper, pageable);
    }

    @Query("""
            SELECT c FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
              AND c.id.openTime >= :from
              AND c.id.openTime <= :to
            ORDER BY c.id.openTime ASC
            """)
    List<CandleEntity> findRangeAscendingBounded(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe,
            @Param("from") Instant from,
            @Param("to") Instant to,
            Pageable pageable);

    @Query("""
            SELECT c FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
              AND c.id.openTime < :before
            ORDER BY c.id.openTime DESC
            """)
    List<CandleEntity> findLatestBeforeDescending(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe,
            @Param("before") Instant before,
            Pageable pageable);

    @Query("""
            SELECT c FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
              AND c.id.openTime >= :from
              AND c.id.openTime < :before
            ORDER BY c.id.openTime DESC
            """)
    List<CandleEntity> findRangeBeforeDescending(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe,
            @Param("from") Instant from,
            @Param("before") Instant before,
            Pageable pageable);

    @Query("""
            SELECT c FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
            ORDER BY c.id.openTime DESC
            """)
    List<CandleEntity> findLatestDescending(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe,
            Pageable pageable);

    @Query("""
            SELECT c FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
              AND c.id.openTime >= :from
              AND c.id.openTime <= :to
            ORDER BY c.id.openTime DESC
            """)
    List<CandleEntity> findRangeDescendingBounded(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe,
            @Param("from") Instant from,
            @Param("to") Instant to,
            Pageable pageable);

    @Query("""
            SELECT c.id.openTime FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
            ORDER BY c.id.openTime DESC
            """)
    List<Instant> findOpenTimesDescending(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe,
            Pageable pageable);

    @Query("""
            SELECT MIN(c.id.openTime) FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
            """)
    Optional<Instant> findOldestOpenTime(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe);

    @Query("""
            SELECT MAX(c.id.openTime) FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
            """)
    Optional<Instant> findNewestOpenTime(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe);

    @Query("""
            SELECT COUNT(c) FROM CandleEntity c
            WHERE c.id.symbolId = :symbolId
              AND c.id.timeframe = :timeframe
            """)
    long countByIdSymbolIdAndIdTimeframe(
            @Param("symbolId") Long symbolId,
            @Param("timeframe") Timeframe timeframe);
}
