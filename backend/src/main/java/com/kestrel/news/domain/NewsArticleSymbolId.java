package com.kestrel.news.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import lombok.AllArgsConstructor;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.io.Serializable;
import java.util.UUID;

@Embeddable
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@EqualsAndHashCode
public class NewsArticleSymbolId implements Serializable {

    @Column(name = "article_id", nullable = false)
    private UUID articleId;

    @Column(name = "symbol_id", nullable = false)
    private Long symbolId;
}
