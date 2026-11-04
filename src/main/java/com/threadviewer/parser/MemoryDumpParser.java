
package com.threadviewer.parser;

import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Component
public class MemoryDumpParser {

    private static final Pattern MEMORY_PATTERN = Pattern.compile(
            "(Heap Used|Heap Committed|Heap Max):\\s*(\\d+)\\s*MB",
            Pattern.CASE_INSENSITIVE
    );

    public Map<String, Long> parse(String filePath) throws IOException {

        Map<String, Long> metrics = new HashMap<>();

        try (BufferedReader reader =
                     Files.newBufferedReader(Path.of(filePath))) {

            String line;

            while ((line = reader.readLine()) != null) {

                Matcher matcher = MEMORY_PATTERN.matcher(line);

                if (matcher.find()) {

                    String metricName = matcher.group(1)
                            .toLowerCase(Locale.ROOT)
                            .replace(" ", "_");

                    long value = Long.parseLong(matcher.group(2));

                    metrics.put(metricName, value);
                }
            }
        }

        if (metrics.isEmpty()) {
            throw new IllegalArgumentException(
                    "No supported memory metrics found in the file."
            );
        }

        return metrics;
    }
}
