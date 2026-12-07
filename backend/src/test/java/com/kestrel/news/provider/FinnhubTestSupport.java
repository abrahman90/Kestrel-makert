package com.kestrel.news.provider;

/**
 * Test-only bridge inside {@code com.kestrel.news.provider} so integration tests in
 * {@code com.kestrel.news} can reset package-private test helpers without exposing them
 * publicly to production code.
 */
public final class FinnhubTestSupport {

    private FinnhubTestSupport() {
    }

    public static void reset(FinnhubRequestBudgetManager budgetManager, FinnhubCircuitBreaker circuitBreaker) {
        if (budgetManager != null) {
            budgetManager.resetForTesting();
        }
        if (circuitBreaker != null) {
            circuitBreaker.resetForTesting();
        }
    }
}
