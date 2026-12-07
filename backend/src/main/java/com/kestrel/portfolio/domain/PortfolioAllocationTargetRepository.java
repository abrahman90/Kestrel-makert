package com.kestrel.portfolio.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface PortfolioAllocationTargetRepository
        extends JpaRepository<PortfolioAllocationTargetEntity, PortfolioAllocationTargetId> {

    List<PortfolioAllocationTargetEntity> findByIdUserId(UUID userId);

    List<PortfolioAllocationTargetEntity> findByIdUserIdAndIdAccountType(UUID userId, AccountType accountType);

    void deleteByIdUserIdAndIdAccountType(UUID userId, AccountType accountType);
}
