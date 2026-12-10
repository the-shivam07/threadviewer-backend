
package com.threadviewer;

import com.threadviewer.controller.ThreadAnalysisController;
import com.threadviewer.parser.ThreadDumpParser;
import com.threadviewer.service.RuntimeMetricsService;
import com.threadviewer.service.ThreadAnalysisService;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.mock.web.MockMultipartFile;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import static org.mockito.Mockito.mock;

class ThreadAnalysisControllerTest {

    private ThreadAnalysisService service;
    private ThreadDumpParser parser;
    private RuntimeMetricsService runtimeMetricsService;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {

        service = mock(ThreadAnalysisService.class);
        parser = mock(ThreadDumpParser.class);
        runtimeMetricsService = mock(RuntimeMetricsService.class);

        mockMvc = MockMvcBuilders.standaloneSetup(
                new ThreadAnalysisController(
                        service,
                        parser,
                        runtimeMetricsService
                )
        ).build();
    }

    @Test
    void shouldRejectEmptyFile() throws Exception {

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "empty.txt",
                MediaType.TEXT_PLAIN_VALUE,
                new byte[0]
        );

        mockMvc.perform(multipart("/api/v1/thread/upload")
                        .file(file))
                .andExpect(status().isBadRequest());
    }

    @Test
    void shouldRejectUnsupportedFileType() throws Exception {

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "test.pdf",
                MediaType.APPLICATION_PDF_VALUE,
                "test data".getBytes()
        );

        mockMvc.perform(multipart("/api/v1/thread/upload")
                        .file(file))
                .andExpect(status().isBadRequest());
    }
}
