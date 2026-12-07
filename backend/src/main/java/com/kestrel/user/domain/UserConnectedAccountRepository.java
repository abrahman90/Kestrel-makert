package com.kestrel.user.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface UserConnectedAccountRepository extends JpaRepository<UserConnectedAccountEntity, UUID> {

    List<UserConnectedAccountEntity> findByUserIdOrderByCreatedAtAsc(UUID userId);
}
