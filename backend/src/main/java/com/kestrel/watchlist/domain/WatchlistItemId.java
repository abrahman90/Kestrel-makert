package com.kestrel.watchlist.domain;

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
public class WatchlistItemId implements Serializable {

    @Column(name = "watchlist_id", nullable = false)
    private UUID watchlistId;

    @Column(name = "symbol_id", nullable = false)
    private Long symbolId;
}
