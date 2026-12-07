package com.kestrel.calendar.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

import java.util.UUID;

public interface EconomicEventRepository
        extends JpaRepository<EconomicEventEntity, UUID>, JpaSpecificationExecutor<EconomicEventEntity> {
}
