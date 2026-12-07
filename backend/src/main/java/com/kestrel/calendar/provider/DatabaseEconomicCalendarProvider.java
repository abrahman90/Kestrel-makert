package com.kestrel.calendar.provider;

import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.EconomicEventRepository;
import com.kestrel.calendar.domain.ImpactLevel;
import jakarta.persistence.criteria.Predicate;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

@Component
@RequiredArgsConstructor
public class DatabaseEconomicCalendarProvider implements EconomicCalendarProvider {

    private final EconomicEventRepository repository;

    @Override
    public String providerName() {
        return "database";
    }

    @Override
    public Page<EconomicEventEntity> fetchEvents(
            Instant fromInclusive,
            Instant toExclusive,
            ImpactLevel impact,
            String currency,
            String country,
            Pageable pageable) {
        Specification<EconomicEventEntity> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.greaterThanOrEqualTo(root.get("scheduledAt"), fromInclusive));
            predicates.add(cb.lessThan(root.get("scheduledAt"), toExclusive));

            if (impact != null) {
                predicates.add(cb.equal(root.get("impact"), impact));
            }
            if (currency != null && !currency.isBlank()) {
                predicates.add(cb.equal(cb.upper(root.get("currency")), currency.trim().toUpperCase(Locale.ROOT)));
            }
            if (country != null && !country.isBlank()) {
                predicates.add(cb.equal(cb.lower(root.get("country")), country.trim().toLowerCase(Locale.ROOT)));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };
        return repository.findAll(spec, pageable);
    }
}
