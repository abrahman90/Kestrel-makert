package com.kestrel.marketdata.domain;

import com.kestrel.common.util.AssetClass;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * Symbols are normalized to uppercase on write and query so lookups hit the
 * unique B-tree index on {@code symbols(symbol)} without {@code upper(symbol)} scans.
 */
public interface SymbolRepository extends JpaRepository<SymbolEntity, Long> {

    Optional<SymbolEntity> findBySymbol(String symbol);

    List<SymbolEntity> findByActiveTrueOrderByIdAsc();

    List<SymbolEntity> findByAssetClassAndActiveTrueOrderByIdAsc(AssetClass assetClass);

    List<SymbolEntity> findBySymbolIn(Collection<String> symbols);

    List<SymbolEntity> findByIdIn(Collection<Long> ids);

    boolean existsBySymbol(String symbol);

    long countByActiveTrue();
}
