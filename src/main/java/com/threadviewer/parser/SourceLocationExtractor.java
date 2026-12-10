
package com.threadviewer.parser;

import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Component
public class SourceLocationExtractor {

    private static final Pattern STACK_FRAME_PATTERN =
            Pattern.compile(
                    "^\\s*at\\s+([\\w.$]+)\\.([\\w$<>]+)\\(([^():]+):(\\d+)\\)\\s*$"
            );

    private static final Pattern NATIVE_FRAME_PATTERN =
            Pattern.compile(
                    "^\\s*at\\s+([\\w.$]+)\\.([\\w$<>]+)\\(([^()]*)\\)\\s*$"
            );

    private static final List<String> FRAMEWORK_PREFIXES = List.of(
            "java.",
            "javax.",
            "jdk.",
            "sun.",
            "com.sun.",
            "org.springframework.",
            "org.apache.",
            "org.hibernate.",
            "com.zaxxer.",
            "io.netty.",
            "jakarta.servlet."
    );

    public List<SourceLocation> extractLocations(String stackTrace) {

        Map<String, SourceLocation> locations = new LinkedHashMap<>();

        if (stackTrace == null || stackTrace.isBlank()) {
            return List.of();
        }

        String[] lines = stackTrace.split("\\R");

        for (String line : lines) {

            Matcher matcher = STACK_FRAME_PATTERN.matcher(line);

            if (!matcher.matches()) {
                continue;
            }

            String className = matcher.group(1);
            String methodName = matcher.group(2);
            String fileName = matcher.group(3);
            int lineNumber;

            try {
                lineNumber = Integer.parseInt(matcher.group(4));
            } catch (NumberFormatException exception) {
                continue;
            }

            SourceLocation location = new SourceLocation(
                    className,
                    methodName,
                    fileName,
                    lineNumber,
                    isApplicationFrame(className)
            );

            String key = className + "#" + methodName
                    + "#" + fileName + "#" + lineNumber;

            locations.putIfAbsent(key, location);
        }

        return new ArrayList<>(locations.values());
    }

    public List<SourceLocation> extractApplicationLocations(
            String stackTrace) {

        return extractLocations(stackTrace)
                .stream()
                .filter(SourceLocation::applicationCode)
                .toList();
    }

    public List<SourceLocation> extractFrameworkLocations(
            String stackTrace) {

        return extractLocations(stackTrace)
                .stream()
                .filter(location -> !location.applicationCode())
                .toList();
    }

    private boolean isApplicationFrame(String className) {

        return FRAMEWORK_PREFIXES.stream()
                .noneMatch(className::startsWith);
    }

    public record SourceLocation(
            String className,
            String methodName,
            String fileName,
            int lineNumber,
            boolean applicationCode
    ) {
        public String getDisplayLocation() {
            return fileName + ":" + lineNumber;
        }

        public String getFullyQualifiedLocation() {
            return className + "." + methodName
                    + "(" + fileName + ":" + lineNumber + ")";
        }
    }
}
