# Build with repository-root context: docker build -f backend/Dockerfile .
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build/backend
COPY backend/pom.xml ./pom.xml
COPY backend/src ./src
RUN mvn -B -DskipTests package

FROM eclipse-temurin:21-jre-jammy
RUN sed -i 's|http://|https://|g' /etc/apt/sources.list && apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/* && useradd --uid 10001 --create-home ledger
WORKDIR /app
COPY --from=build /build/backend/target/ledger-1.0.0.jar /app/ledger.jar
COPY seed /app/seed
USER 10001
ENV PORT=8080 LEDGER_SEED_DIR=/app/seed SEED_ON_STARTUP=false DEMO_RESET_ENABLED=false
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["java", "-jar", "/app/ledger.jar"]
