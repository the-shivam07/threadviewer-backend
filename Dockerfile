
# Stage 1: Build Spring Boot application
FROM maven:3.9-eclipse-temurin-21 AS build

WORKDIR /app

COPY pom.xml .
COPY src ./src

RUN mvn -B -DskipTests package


# Stage 2: Run application with Eclipse MAT
FROM eclipse-temurin:21-jre

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    unzip \
    wget \
    libgtk-3-0 \
    libgtk-3-bin \
    adwaita-icon-theme \
    hicolor-icon-theme \
    xvfb \
    && rm -rf /var/lib/apt/lists/*
# Download Linux version of Eclipse Memory Analyzer
RUN wget -q -O /tmp/mat.zip \
    https://download.eclipse.org/mat/1.17.0/rcp/MemoryAnalyzer-1.17.0.20260601-linux.gtk.x86_64.zip \
    && mkdir -p /opt/mat \
    && unzip -q /tmp/mat.zip -d /opt/mat \
    && rm /tmp/mat.zip \
    && MAT_SCRIPT="$(find /opt/mat -type f -name 'ParseHeapDump.sh' -print -quit)" \
    && test -n "$MAT_SCRIPT" \
    && chmod +x "$MAT_SCRIPT" \
    && MAT_DIR="$(dirname "$MAT_SCRIPT")" \
    && printf '#!/bin/sh\ncd "%s"\nexec xvfb-run -a "%s" "$@"\n' "$MAT_DIR" "$MAT_SCRIPT" \
       > /usr/local/bin/ParseHeapDump.sh \
    && chmod +x /usr/local/bin/ParseHeapDump.sh

# Configure application
COPY --from=build /app/target/*.jar app.jar

ENV THREADVIEWER_MAT_EXECUTABLE=/usr/local/bin/ParseHeapDump.sh
ENV THREADVIEWER_MAT_WORK_DIR=/app/heap-analysis-work
ENV SERVER_PORT=8081

EXPOSE 8081

ENTRYPOINT ["java", "-jar", "app.jar"]
