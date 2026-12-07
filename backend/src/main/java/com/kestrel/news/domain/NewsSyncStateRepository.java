package com.kestrel.news.domain;

import org.springframework.data.jpa.repository.JpaRepository;

public interface NewsSyncStateRepository extends JpaRepository<NewsSyncStateEntity, String> {
}
