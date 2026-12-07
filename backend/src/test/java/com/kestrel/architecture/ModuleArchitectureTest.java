package com.kestrel.architecture;

import com.kestrel.news.provider.FinnhubCircuitBreaker;
import com.kestrel.news.provider.FinnhubRequestBudgetManager;
import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchRule;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Component;
import org.springframework.stereotype.Controller;
import org.springframework.stereotype.Repository;
import org.springframework.stereotype.Service;
import org.springframework.web.bind.annotation.RestController;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.List;

import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Enforces Kestrel modular-monolith boundaries:
 * 1. API classes (controllers and DTOs) may use enum types from their own module's
 *    domain package to avoid duplicating contract enums, but must never depend on
 *    non-enum domain types (entities, repositories, value objects).
 * 2. Modules never access another module's domain or api packages (including enums);
 *    cross-module collaboration goes strictly through application services or common.*.
 * 3. Every REST controller in the {@code admin} module must be annotated with {@link PreAuthorize}.
 * 4. {@code admin} may reach {@code news} ONLY through {@code news.application}, and
 *    {@code news} must never depend on {@code admin}.
 * 5. Finnhub {@code resetForTesting()} helpers must remain non-public and unreachable from production code.
 */
class ModuleArchitectureTest {

    private static final String BASE = "com.kestrel";

    private static final List<String> MODULES = List.of(
            "auth",
            "user",
            "marketdata",
            "chart",
            "streaming",
            "watchlist",
            "drawing",
            "layout",
            "alert",
            "notification",
            "screener",
            "news",
            "calendar",
            "portfolio",
            "admin"
    );

    private static final DescribedPredicate<JavaClass> NOT_ENUM = new DescribedPredicate<>("are not enums") {
        @Override
        public boolean test(JavaClass input) {
            return !input.isEnum();
        }
    };

    private final JavaClasses classes = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages(BASE);

    @Test
    void apiClassesMustNotAccessNonEnumDomainTypes() {
        ArchRule rule = noClasses()
                .that().resideInAPackage("..api..")
                .should().dependOnClassesThat(resideInAPackage("..domain..").and(NOT_ENUM))
                .allowEmptyShould(true);

        rule.check(classes);
    }

    @Test
    void domainMustNotDependOnApiOrApplication() {
        ArchRule rule = noClasses()
                .that().resideInAPackage("..domain..")
                .should().dependOnClassesThat().resideInAnyPackage("..api..", "..application..")
                .allowEmptyShould(true);

        rule.check(classes);
    }

    @Test
    void modulesMustNotAccessOtherModulesDomainOrApi() {
        for (String sourceModule : MODULES) {
            for (String targetModule : MODULES) {
                if (sourceModule.equals(targetModule)) {
                    continue;
                }
                ArchRule rule = noClasses()
                        .that().resideInAPackage(BASE + "." + sourceModule + "..")
                        .should().dependOnClassesThat()
                        .resideInAnyPackage(
                                BASE + "." + targetModule + ".domain..",
                                BASE + "." + targetModule + ".api.."
                        )
                        .allowEmptyShould(true);

                rule.check(classes);
            }
        }
    }

    @Test
    void adminControllersMustRequirePreAuthorize() {
        ArchRule rule = classes()
                .that().resideInAPackage(BASE + ".admin.api..")
                .and().areAnnotatedWith(RestController.class)
                .should().beAnnotatedWith(PreAuthorize.class);

        rule.check(classes);
    }

    @Test
    void adminMayReachNewsOnlyThroughApplicationAndNewsMustNotDependOnAdmin() {
        ArchRule adminToNews = noClasses()
                .that().resideInAPackage(BASE + ".admin..")
                .should().dependOnClassesThat()
                .resideInAnyPackage(
                        BASE + ".news.domain..",
                        BASE + ".news.provider..",
                        BASE + ".news.api.."
                )
                .allowEmptyShould(true);
        adminToNews.check(classes);

        ArchRule newsToAdmin = noClasses()
                .that().resideInAPackage(BASE + ".news..")
                .should().dependOnClassesThat()
                .resideInAPackage(BASE + ".admin..")
                .allowEmptyShould(true);
        newsToAdmin.check(classes);
    }

    @Test
    void finnhubResetForTestingHelpersAreNotPublicAndNotCalledByProductionCode() throws Exception {
        Method budgetReset = FinnhubRequestBudgetManager.class.getDeclaredMethod("resetForTesting");
        Method cbReset = FinnhubCircuitBreaker.class.getDeclaredMethod("resetForTesting");

        assertThat(Modifier.isPublic(budgetReset.getModifiers())).isFalse();
        assertThat(Modifier.isPublic(cbReset.getModifiers())).isFalse();

        ArchRule noProdCalls = noClasses()
                .should().callMethod(FinnhubRequestBudgetManager.class, "resetForTesting")
                .andShould().callMethod(FinnhubCircuitBreaker.class, "resetForTesting");
        noProdCalls.check(classes);
    }

    @Test
    void springBeansWithMultipleConstructorsMustAnnotateOneWithAutowired() {
        List<String> violations = new ArrayList<>();
        for (JavaClass jc : classes) {
            boolean isSpringBean = jc.isAnnotatedWith(Component.class)
                    || jc.isAnnotatedWith(Service.class)
                    || jc.isAnnotatedWith(Repository.class)
                    || jc.isAnnotatedWith(Controller.class)
                    || jc.isAnnotatedWith(RestController.class)
                    || jc.isAnnotatedWith(Configuration.class);
            if (!isSpringBean || jc.isInterface() || jc.isEnum() || jc.isRecord()) {
                continue;
            }
            Class<?> raw = jc.reflect();
            if (Modifier.isAbstract(raw.getModifiers())) {
                continue;
            }
            Constructor<?>[] ctors = raw.getDeclaredConstructors();
            if (ctors.length <= 1) {
                continue;
            }
            long autowiredCount = 0;
            for (Constructor<?> ctor : ctors) {
                if (ctor.isAnnotationPresent(Autowired.class)) {
                    autowiredCount++;
                }
            }
            if (autowiredCount != 1) {
                violations.add(raw.getName() + " (" + ctors.length + " constructors, " + autowiredCount + " @Autowired)");
            }
        }
        assertThat(violations)
                .as("Every Spring bean with multiple constructors must mark exactly one constructor @Autowired")
                .isEmpty();
    }
}
