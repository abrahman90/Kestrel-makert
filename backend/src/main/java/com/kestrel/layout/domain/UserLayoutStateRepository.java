package com.kestrel.layout.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.UUID;

public interface UserLayoutStateRepository extends JpaRepository<UserLayoutStateEntity, UUID> {
}
