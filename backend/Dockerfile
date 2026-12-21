# Stage 1: Build with Maven & JDK 21 (pinned tags, no secrets baked in)
FROM maven:3.10.2-eclipse-temurin-27-alpine AS builder
WORKDIR /build

COPY pom.xml .
RUN mvn -B -q dependency:go-offline

COPY src ./src
RUN mvn -B -DskipTests package

# Stage 2: Minimal JRE 21 Runtime with non-root user & container JVM flags
FROM eclipse-temurin:21.0.5_11-jre-alpine
WORKDIR /app

RUN addgroup -S kestrel && adduser -S kestrel -G kestrel

COPY --from=builder /build/target/kestrel-backend-*.jar /app/app.jar
RUN mkdir -p /var/lib/kestrel/avatars && chown -R kestrel:kestrel /app /var/lib/kestrel

USER kestrel

EXPOSE 8080 8081

ENV JAVA_OPTS="-XX:+UseContainerSupport -XX:MaxRAMPercentage=75.0 -XX:InitialRAMPercentage=25.0 -XX:+ExitOnOutOfMemoryError -Djava.security.egd=file:/dev/./urandom"

HEALTHCHECK --interval=15s --timeout=5s --start-period=35s --retries=5 \
  CMD wget -qO- http://127.0.0.1:${MANAGEMENT_PORT:-8081}/actuator/health/liveness || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
