# ThreadViewer

ThreadViewer analyzes Java thread dumps, memory summaries and heap dumps.
It has a Spring Boot REST backend and a React dashboard.

## Features

- Parse thread dumps: thread name, ID, state, daemon status, priority,
  stack trace, owned locks and waiting lock.
- Summarize thread states and list blocked and waiting threads.
- Detect deadlocks and report diagnostic findings, such as lock
  contention, thread leaks and connection pool exhaustion.
- Save analysis summaries to PostgreSQL and retrieve the history.
- Show runtime metrics (Tomcat threads, JVM threads, CPU, database
  connections).
- Analyze a text memory summary.
- Analyze `.hprof` heap dumps with Eclipse Memory Analyzer (MAT).
- React dashboard with PDF export.

## Technology Stack

- Java 21, Spring Boot, Spring Data JPA, Maven, JUnit
- PostgreSQL
- React 19, Vite, jsPDF
- Eclipse MAT 1.17.0 (heap analysis)

## Prerequisites

- JDK 21
- PostgreSQL
- Node.js and npm (frontend)
- Eclipse MAT (heap analysis only)

Maven is not required because the Maven Wrapper is included.

## Backend Setup

1. Create a PostgreSQL database named `threadviewer_db`.
2. Create `src/main/resources/application.properties`. The file is
   ignored by Git, so a fresh clone does not contain it.

``` properties
spring.application.name=threadviewer-backend
spring.datasource.url=jdbc:postgresql://localhost:5432/threadviewer_db
spring.datasource.username=postgres
spring.datasource.password=YOUR_LOCAL_PASSWORD
spring.jpa.hibernate.ddl-auto=update

server.port=8181

spring.servlet.multipart.max-file-size=500MB
spring.servlet.multipart.max-request-size=500MB
management.endpoints.web.exposure.include=health,info,metrics
server.tomcat.mbeanregistry.enabled=true

threadviewer.mat.executable=C:/path/to/mat/ParseHeapDump.bat
```

3. Start the backend:

``` bash
./mvnw spring-boot:run
```

On Windows PowerShell, use `.\mvnw.cmd spring-boot:run`. The backend
listens on `http://localhost:8181`.

To run the tests:

``` bash
./mvnw test
```

### Heap analysis settings

| Property | Default |
|---|---|
| `threadviewer.mat.executable` | none (required for heap analysis) |
| `threadviewer.mat.work-dir` | `./heap-analysis-work` |
| `threadviewer.mat.jvm-options` | `-Xmx4g` |
| `threadviewer.mat.max-upload-bytes` | `524288000` (500 MB) |

## Frontend Setup

``` bash
cd threadviewer-frontend
npm install
npm run dev
```

Open `http://127.0.0.1:7500`. The backend URL is set by `API_BASE_URL` in
`threadviewer-frontend/src/App.jsx` (default
`http://localhost:8181/api/v1`). Allowed browser origins are listed in
`CorsConfig.java`.

## API Endpoints

All paths start with `/api/v1`. File uploads use `multipart/form-data`
with a field named `file`.

| Method | Path | Description |
|---|---|---|
| POST | `/thread/analyze` | Analyze a `ThreadDumpData` JSON body |
| POST | `/thread/upload` | Analyze a thread dump file |
| POST | `/thread/dashboard/upload` | Thread analysis plus runtime metrics |
| GET | `/thread/history` | Saved analysis summaries |
| GET | `/runtime/metrics` | Runtime metrics of the backend |
| POST | `/memory/upload` | Analyze a text memory summary |
| POST | `/heap/upload` | Start a heap analysis job |
| GET | `/heap/jobs/{jobId}` | Job status |
| GET | `/heap/jobs/{jobId}/reports/{report}` | MAT report |

### Upload limits

| Upload | File types | Maximum size |
|---|---|---|
| Thread dump | `.txt`, `.tdump`, `.log` | 10 MB |
| Memory summary | `.txt`, `.log` | 10 MB |
| Heap dump | `.hprof` | 500 MB |

A memory summary must contain these three lines:

``` text
Heap Used: 512 MB
Heap Committed: 1024 MB
Heap Max: 2048 MB
```

Heap reports are `overview`, `suspects`, `components`, `histogram` and
`dominator`. Heap jobs are held in memory, so a backend restart loses
their status.

Sample input files are in `sample-dumps/`.

## Docker

The `Dockerfile` builds the backend only and installs Eclipse MAT. The
container listens on port 8081, so supply the database settings at run
time:

``` bash
docker build -t threadviewer-backend .
docker run -p 8081:8081 \
  -e SPRING_DATASOURCE_URL=jdbc:postgresql://host.docker.internal:5432/threadviewer_db \
  -e SPRING_DATASOURCE_USERNAME=postgres \
  -e SPRING_DATASOURCE_PASSWORD=YOUR_PASSWORD \
  -e SPRING_JPA_HIBERNATE_DDL_AUTO=update \
  -e SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE=500MB \
  -e SPRING_SERVLET_MULTIPART_MAX_REQUEST_SIZE=500MB \
  threadviewer-backend
```

## Project Structure

- `src/main/java/com/threadviewer/`
  - `controller` - REST endpoints
  - `service` - analysis, history, metrics and MAT execution
  - `parser` - thread dump and memory summary parsing
  - `analysis` - deadlock detection and diagnostics
  - `config`, `exception` - CORS and error handling
  - `dto`, `entity`, `repository` - data objects and database access
- `threadviewer-frontend/` - React dashboard

## Security Notes

- Keep database credentials out of source control.
- The API has no authentication. Add it before exposing the service
  publicly.

## License

No license has been selected yet. Add a license before distributing the
project publicly.
