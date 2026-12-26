import { Fragment, useState } from "react";
import { downloadHeapPdf } from "./heapPdf";
import { downloadMemoryPdf } from "./memoryPdf";
import "./App.css";

//const API_BASE_URL = "https://threadviewer-backend.onrender.com/api/v1";
const API_BASE_URL = "http://localhost:8181/api/v1";
const STATE_COLORS = {
  RUNNABLE: "#4c91c0",
  BLOCKED: "#d96b63",
  WAITING: "#55a69b",
  TIMED_WAITING: "#d99a52",
  NEW: "#8d83bd",
  TERMINATED: "#84909c",
  UNKNOWN: "#b5bdc7",
};

const DAEMON_COLORS = {
  DAEMON: "#4c91c0",
  NON_DAEMON: "#d99a52",
};

async function readResponse(response) {
  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const message =
      typeof data === "string"
        ? data
        : data?.message || data?.error || data?.detail;

    throw new Error(
      message || `Request failed (${response.status})`
    );
  }

  return data;
}

function getThreadName(thread) {
  return thread?.name || thread?.threadName || "Unnamed thread";
}

function getStackTrace(thread) {
  const trace = thread?.stackTrace;

  if (Array.isArray(trace)) {
    return trace.length > 0
      ? trace.join("\n")
      : "No stack trace available.";
  }

  if (typeof trace === "string" && trace.trim() !== "") {
    return trace;
  }

  return "No stack trace available.";
}

function formatCpuTime(value) {
  if (value == null || !Number.isFinite(Number(value))) {
    return "Not available";
  }

  return `${Number(value).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })} ms`;
}

function getLockIds(thread) {
  const trace = getStackTrace(thread);
  const waiting = [...trace.matchAll(/(?:waiting to lock|parking to wait for|waiting to re-lock in wait\(\))\s*<(0x[\da-fA-F]+)>/g)].map((match) => match[1].toLowerCase());
  const locked = [...trace.matchAll(/(?:-\s*locked|locked)\s*<(0x[\da-fA-F]+)>/g)].map((match) => match[1].toLowerCase());
  return { waiting: [...new Set(waiting)], locked: [...new Set(locked)] };
}

function normalizeStackTrace(thread) {
  return getStackTrace(thread)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line !== "No stack trace available.")
    .join("\n");
}

function RelationshipGraph({ relationships, emptyMessage, onSelectThread }) {
  if (!relationships?.length) return <p className="empty-message">{emptyMessage}</p>;

  const groups = new Map();
  relationships.forEach((relationship) => {
    const key = getThreadName(relationship.from);
    const current = groups.get(key) || { owner: relationship.from, edges: [] };
    current.edges.push(relationship);
    groups.set(key, current);
  });

  const activateThread = (thread) => {
    if (thread && typeof onSelectThread === "function") onSelectThread(thread);
  };

  return (
    <div className="relationship-graphs">
      {[...groups.values()].map(({ owner, edges }, groupIndex) => {
        const height = Math.max(132, edges.length * 40 + 42);
        const rootY = height / 2;
        const ownerLabel = getThreadName(owner);
        const shortOwner = ownerLabel.length > 25 ? `${ownerLabel.slice(0, 22)}…` : ownerLabel;
        return (
          <div className="graph-owner-group" key={`${ownerLabel}-${groupIndex}`}>
            <h4>{ownerLabel} is blocking {edges.length} {edges.length === 1 ? "thread" : "threads"}.</h4>
            <p className="graph-explainer">Select a node to inspect its thread details.</p>
            <svg className="graph-svg" viewBox={`0 0 760 ${height}`} role="img" aria-label={`Lock relationships owned by ${ownerLabel}`}>
              {edges.map(({ to, lockId }, index) => {
                const y = index * 40 + 21;
                const nodeY = y + 10;
                const waiterLabel = getThreadName(to);
                const shortWaiter = waiterLabel.length > 42 ? `${waiterLabel.slice(0, 39)}…` : waiterLabel;
                return (
                  <g key={`${lockId}-${waiterLabel}-${index}`}>
                    <path className="graph-link" d={`M 190 ${rootY} C 265 ${rootY}, 315 ${nodeY}, 410 ${nodeY}`} />
                    <circle
                      className="graph-leaf-node graph-clickable-node"
                      cx="410"
                      cy={nodeY}
                      r="8"
                      role="button"
                      tabIndex="0"
                      aria-label={`View ${waiterLabel}`}
                      onClick={() => activateThread(to)}
                      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activateThread(to); } }}
                    >
                      <title>{waiterLabel}</title>
                    </circle>
                    <text
                      className="graph-thread-label graph-clickable-label"
                      x="428"
                      y={nodeY + 4}
                      role="button"
                      tabIndex="0"
                      onClick={() => activateThread(to)}
                      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activateThread(to); } }}
                    >
                      {shortWaiter}
                      <title>{`${waiterLabel} — lock ${lockId}`}</title>
                    </text>
                  </g>
                );
              })}
              <circle
                className="graph-root-node graph-clickable-node"
                cx="170"
                cy={rootY}
                r="19"
                role="button"
                tabIndex="0"
                aria-label={`View blocking thread ${ownerLabel}`}
                onClick={() => activateThread(owner)}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activateThread(owner); } }}
              >
                <title>{ownerLabel}</title>
              </circle>
              <text className="graph-owner-label" x="16" y={rootY - 5}>
                <tspan x="16" dy="0">{shortOwner.length > 18 ? `${shortOwner.slice(0, 17)}…` : shortOwner}</tspan>
                <tspan x="16" dy="17">Blocking thread</tspan>
              </text>
            </svg>
          </div>
        );
      })}
    </div>
  );
}


function heapNumeric(value) {
  if (value == null) return 0;
  const text = String(value).replace(/,/g, "").trim();
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const number = Number(match[0]);
  if (!Number.isFinite(number)) return 0;
  if (/\bGB\b/i.test(text)) return number * 1024 * 1024 * 1024;
  if (/\bMB\b/i.test(text)) return number * 1024 * 1024;
  if (/\bKB\b/i.test(text)) return number * 1024;
  return number;
}

function heapClassLabel(item) {
  return String(item?.["Class Name"] ?? item?.["Class"] ?? "Unknown class")
    .replace(/All\s+objects?$/i, "").trim();
}

function heapFindValue(row, headers, terms) {
  const header = headers.find((name) => terms.some((term) => name.toLowerCase().includes(term)));
  return header ? row?.[header] : undefined;
}


function PictureOneDashboard({ result, threads }) {
    const [expandedWebGroups, setExpandedWebGroups] = useState({});
  const [selectedWebThread, setSelectedWebThread] = useState(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const all = Array.isArray(threads) ? threads : [];
  const findings = Array.isArray(result?.diagnosticFindings) ? result.diagnosticFindings : [];
  const states = result?.threadStateCounts || {};
  const countState = (key) => Number(states[key] ?? all.filter(t => String(t?.state || "").toUpperCase() === key).length);
  const threadLabel = t => t?.name || t?.threadName || "Unnamed thread";
  const stackOf = t => getStackTrace(t);
  const webThreads = all.filter(t =>
    /(?:http|https|ajp)-(?:nio|bio|apr)-.*-exec-/i.test(threadLabel(t))
  );
  // Classify only from positive stack-trace evidence. WAITING/TIMED_WAITING
  // by itself is not proof that a servlet worker is idle.
const classifyWebThread = t => {
  const trace = stackOf(t);
  const state = String(t?.state || "").toUpperCase();

  if (state === "BLOCKED") {
    return { label: "Blocked", kind: "blocked", category: "blocked" };
  }

  if (/HikariPool\.getConnection|DataSource\.getConnection|ConcurrentBag\.borrow|connection pool/i.test(trace)) {
    return { label: "DB wait", kind: "db", category: "db" };
  }

  if (/(?:java\.net\.http|org\.apache\.http|okhttp3?|RestTemplate|WebClient|HttpURLConnection|SocketDispatcher\.read0)/i.test(trace) &&
      !/(?:jdbc|PreparedStatement|QueryExecutor|HikariPool|ConcurrentBag)/i.test(trace)) {
    return { label: "API", kind: "api", category: "api" };
  }

  if (/(?:executeQuery|executeUpdate|PreparedStatement|Statement\.execute|QueryExecutor|org\.hibernate\.loader|org\.springframework\.jdbc)/i.test(trace)) {
    return { label: "Query", kind: "query", category: "query" };
  }

  const idleQueueWait = /(?:org\.apache\.tomcat\.util\.threads\.TaskQueue\.take|java\.util\.concurrent\.LinkedBlockingQueue\.take|java\.util\.concurrent\.ArrayBlockingQueue\.take|ThreadPoolExecutor\.getTask)/i.test(trace);

  if (idleQueueWait && (state === "WAITING" || state === "TIMED_WAITING")) {
    return { label: "Free", kind: "free", category: "free" };
  }

  return { label: "Unknown", kind: "unknown", category: "unknown" };
};

  const webClassifications = webThreads.map(thread => ({
      thread,
      ...classifyWebThread(thread)
  }));

  const webCounts = webClassifications.reduce((counts, item) => {
      counts[item.category] = (counts[item.category] || 0) + 1;
      return counts;
  }, { db: 0, query: 0, api: 0, free: 0, unknown: 0, blocked: 0 });

const webGroupConfig = [
  { key: "db", label: "DB Wait", color: "#FF5252" },
  { key: "query", label: "Slow Query / IO", color: "#FFB74D" },
  { key: "api", label: "External API", color: "#38BDF8" },
  { key: "blocked", label: "Blocked", color: "#A855F7" },
  { key: "free", label: "Free / Idle", color: "#4ADE80" },
  { key: "unknown", label: "Unknown", color: "#9CA3AF" },
];

const webGroups = webGroupConfig.map(category => {
  const groupThreads = webClassifications
    .filter(item => item.category === category.key)
    .map(item => item.thread);

  const methodCounts = {};

  groupThreads.forEach(thread => {
    const match = stackOf(thread).match(/^\s*at\s+([^\s(]+)/m);
    const method = match?.[1] || "Method not available";
    methodCounts[method] = (methodCounts[method] || 0) + 1;
  });

  const topMethod = Object.entries(methodCounts)
    .sort((a, b) => b[1] - a[1])[0]?.[0] || "Method not available";

  return {
    ...category,
    threads: groupThreads,
    count: groupThreads.length,
    percentage: webThreads.length
      ? (groupThreads.length / webThreads.length) * 100
      : 0,
    topMethod,
  };
});

const toggleWebGroup = key => {
  setExpandedWebGroups(previous => ({
    ...previous,
    [key]: !previous[key],
  }));
};

const observedWebThreads = webThreads.length;
const webPoolMax = Math.max(observedWebThreads, 1);
const freeWebThreads = webCounts.free;
const unknownWebThreads = webCounts.unknown;
const stuckWebThreads = webCounts.blocked + webCounts.db;

const busyWebThreads = webCounts.query + webCounts.api;



const utilizationPercent =
  observedWebThreads > 0
    ? Math.round((busyWebThreads / observedWebThreads) * 100)
    : 0;

const freePercent =
  webPoolMax > 0
    ? (freeWebThreads / webPoolMax) * 100
    : 0;

const isPoolExhausted =
  observedWebThreads >= webPoolMax &&
  freeWebThreads === 0 &&
  unknownWebThreads === 0 &&
  busyWebThreads >= webPoolMax;

const webAvailabilityStatus =
  observedWebThreads === 0
    ? "unavailable"
    : freeWebThreads === 0
      ? "critical"
      : freePercent <= 30
        ? "warning"
        : "healthy";

const webAvailabilityColor = {
  critical: {
    number: "#FF5252",
    line: "#FF8A80"
  },
  warning: {
    number: "#FFB74D",
    line: "#FFE082"
  },
  healthy: {
    number: "#4ADE80",
    line: "#86EFAC"
  }
};

const webColors = webAvailabilityColor[webAvailabilityStatus] || {
  number: "#9CA3AF",
  line: "#9CA3AF"
};

const webAvailabilityText =
  observedWebThreads === 0
    ? "Web thread information unavailable"
    : `${freeWebThreads} Idle · ${busyWebThreads} Busy · ${stuckWebThreads} Stuck/Blocked`;



const dbWaitThreads = all.filter(t =>
    /HikariPool.*getConnection|DataSource.*getConnection|ConcurrentBag.*borrow|ConnectionPool.*borrowConnection|BasicDataSource.*getConnection|connection pool/i.test(stackOf(t))
);

const dbWaitingCount = dbWaitThreads.length;

const dbPoolMethod = dbWaitingCount === 0
    ? "No threads waiting"
    : dbWaitThreads.some(t => /HikariPool.*getConnection/i.test(stackOf(t)))
        ? "HikariPool.getConnection"
        : dbWaitThreads.some(t => /ConnectionPool.*borrowConnection/i.test(stackOf(t)))
            ? "ConnectionPool.borrowConnection"
            : dbWaitThreads.some(t => /BasicDataSource.*getConnection/i.test(stackOf(t)))
                ? "BasicDataSource.getConnection"
                : "DataSource.getConnection";

const dbWaitStatus =
    dbWaitingCount === 0
        ? "healthy"
        : dbWaitingCount <= 2
            ? "warning"
            : "critical";

const cpuThreads = (Array.isArray(result?.cpuConsumingThreads)
    ? result.cpuConsumingThreads
    : []
).filter(t => Number.isFinite(Number(t?.cpuTimeMillis)));

const runawayCpuThreads = cpuThreads.filter(t =>
    Number(t.cpuTimeMillis) > 900000 &&
    !/GC Thread|G1 |ZGC|Shenandoah|C2 Compiler|CompilerThread/i.test(
        t.threadName || t.name || ""
    )
);

const highCpuThreadCount = runawayCpuThreads.length;

const totalCombinedCpu = (
    runawayCpuThreads.reduce(
        (sum, t) => sum + Number(t.cpuTimeMillis), 0
    ) / 3600000
).toFixed(1);

const cpuDataAvailable = cpuThreads.length > 0;

const cpuStatus =
    highCpuThreadCount === 0 ? "healthy" :
    highCpuThreadCount <= 2 ? "warning" : "critical";

const cpuSubtext = !cpuDataAvailable
    ? "CPU time not recorded in dump"
    : highCpuThreadCount > 0
        ? `≈ ${totalCombinedCpu} h CPU combined`
        : "No CPU hogs detected";

  const total = Number(result?.totalThreads ?? all.length);
  const runnable = countState("RUNNABLE"), timed = countState("TIMED_WAITING");
  const waiting = countState("WAITING"), blocked = countState("BLOCKED");
  const stateTotal = runnable + timed + waiting + blocked;
const alertFindings = findings
  .filter(f => {
    const severity = String(f?.severity || "").toUpperCase();
    return severity === "CRITICAL" || severity === "WARNING";
  })
  .sort((a, b) => {
    const rank = value =>
      String(value?.severity || "").toUpperCase() === "CRITICAL" ? 0 : 1;

    return rank(a) - rank(b);
  });

const alerts = alertFindings.length > 0
  ? alertFindings
  : result?.deadlockDetected
    ? [{
        title: "Deadlock detected",
        rootCause: "A lock cycle was detected in the captured dump.",
        severity: "CRITICAL"
      }]
    : [];
    const visibleAlerts = showAllAlerts
        ? alerts
        : alerts.slice(0, 1);

    const remainingAlertCount = Math.max(0, alerts.length - 1);
   const fmt = n => Number(n).toLocaleString();
  const duration = ms => ms >= 3600000 ? `${(ms/3600000).toFixed(1)} h` : ms >= 60000 ? `${(ms/60000).toFixed(0)} min` : `${(ms/1000).toFixed(1)} s`;
  const threadType = t => {const classified = classifyWebThread(t);
    return [classified.label, classified.kind];
  };
  const maxCpu = Math.max(1, ...cpuThreads.map(t => Number(t.cpuTimeMillis)));
  const severityClass = value => String(value || "INFO").toLowerCase();
  return (
    <section className="picture-one-dashboard" aria-label="Thread dump analysis overview">
      <div className="p1-dashboard-header">
        <div><span className="p1-eyebrow">THREAD DUMP ANALYSIS</span><h2>{result?.serviceName || "Java Application"} · {result?.nodeName || "Node information unavailable"}</h2></div>
        {/*<div className="p1-capture-meta">Captured: {result?.capturedAt || "Not available"}<br/>Java version: {result?.javaVersion || "Not available"} · Total Java threads: {fmt(total)}</div>*/}
      </div>

<div className={`p1-alerts ${alerts.length ? "has-alerts" : "clear"}`}>
  {alerts.length > 0 ? (
    visibleAlerts.map((finding, index) => {
      const severity = String(finding?.severity || "WARNING").toUpperCase();
      const title = String(finding?.title || "").toLowerCase();

      let displayTitle = finding?.title || "Detected issue";
      let displayDescription =
        finding?.description ||
        finding?.rootCause ||
        "No explanation available for this finding.";

      if (title.includes("deadlock")) {
        displayTitle = "Threads are stuck waiting for each other's locks";
        displayDescription = "A deadlock has been detected between 2 threads.";
      } else if (title.includes("monitor lock")) {
        displayTitle = "Multiple threads are blocked and unable to proceed";
        displayDescription = `${blocked} threads are waiting to acquire monitor locks.`;
      } else if (title.includes("cpu")) {
        displayTitle = "Multiple threads have recorded CPU activity";
        displayDescription = `Cumulative CPU-time data is available for ${cpuThreads.length} threads.`;
      }

      return (
        <div
          className={`p1-alert ${severity.toLowerCase()}`}
          key={`${finding?.title || "finding"}-${index}`}
        >
          <strong>{severity}</strong>

          <div className="p1-alert-content">
            <b>{displayTitle}</b>
            <span>{displayDescription}</span>
          </div>

          {index === 0 && remainingAlertCount > 0 && (
            <button
              type="button"
              className="p1-alert-toggle"
              onClick={() => setShowAllAlerts(prev => !prev)}
            >
              {showAllAlerts
                ? "Show less ⌃"
                : `+ ${remainingAlertCount} more alerts ⌄`}
            </button>
          )}
        </div>
      );
    })
  ) : (
    <div className="p1-alert clear">
      <strong>INFO</strong>
      <div>
        <b>No critical or warning issues detected</b>
        <span>No supported issue was identified in this dump.</span>
      </div>
    </div>
  )}
</div>



      <div className="p1-metrics">
<article>
    <label>FREE WEB THREADS</label>

    <strong className={
        webAvailabilityStatus === "critical"
            ? "p1-red"
            : webAvailabilityStatus === "warning"
                ? "p1-orange"
                : "p1-green"
    }>
        {observedWebThreads > 0
            ? `${fmt(freeWebThreads)} / ${fmt(observedWebThreads)}`
            : "N/A"}
    </strong>

    <small className={
        webAvailabilityStatus === "critical"
            ? "p1-status-critical"
            : webAvailabilityStatus === "warning"
                ? "p1-status-warning"
                : "p1-status-healthy"
    }>
        {webAvailabilityText}
    </small>

    <small className="p1-status-muted">
        {observedWebThreads > 0
            ? `Out of ${fmt(observedWebThreads)} observed HTTP threads`
            : "No recognizable HTTP threads found in this dump"}
    </small>
</article>

<article className="p1-db-wait-card">
    <label>WAITING FOR DB CONNECTION</label>

    <strong className={`p1-db-wait-${dbWaitStatus}`}>
        {fmt(dbWaitingCount)}
    </strong>

    <small className="p1-db-wait-subtext">
        {dbPoolMethod}
    </small>
</article>
<article className="p1-cpu-card">
    <label>RUNAWAY CPU THREADS</label>

    <strong className={`p1-cpu-${cpuStatus}`}>
        {cpuDataAvailable ? fmt(highCpuThreadCount) : "N/A"}
    </strong>

    <small className="p1-cpu-subtext">
        {cpuSubtext}
    </small>
</article>
  <article>
      <label>DEADLOCKS</label>
      <strong className={result?.deadlockDetected ? "p1-red" : "p1-green"}>{result?.deadlockDetected == null ? "N/A" : result.deadlockDetected ? "Detected" : "0"}</strong><small>{result?.deadlockDetected ? "Lock cycle reported by analyzer" : "No lock cycle found"}</small></article>
      </div>

<div className="p1-panels">
<article className="p1-panel p1-web-groups-panel">
  <h3>Web threads – what each one is doing</h3>

  {webThreads.length > 0 ? (
    <>
      <div className="p1-category-chips">
        {webGroups.filter(group => group.count > 0).map(group => (
          <button
            type="button"
            key={group.key}
            className={`p1-category-chip ${group.key}`}
            style={{ backgroundColor: group.color }}
            onClick={() => toggleWebGroup(group.key)}
            aria-expanded={!!expandedWebGroups[group.key]}
          >
            {group.label}
          </button>
        ))}
      </div>

      <div className="p1-category-summary">
        {webGroups.map(group => {
          const descriptions = {
            db: "waiting for a DB connection",
            query: "showing database query activity",
            api: "using an external API",
            blocked: "blocked on a lock",
            free: "free to serve customers",
            unknown: "not yet classified"
          };

          return (
            <div className="p1-category-item" key={group.key}>
              <button
                type="button"
                className="p1-category-summary-button"
                onClick={() => toggleWebGroup(group.key)}
                aria-expanded={!!expandedWebGroups[group.key]}
              >
                <span
                  className="p1-category-indicator"
                  style={{ backgroundColor: group.color }}
                />
                <span className="p1-category-description">
                  {group.count} {descriptions[group.key]}
                </span>
                <span className="p1-category-arrow">
                  {expandedWebGroups[group.key] ? "⌄" : "›"}
                </span>
              </button>

              {expandedWebGroups[group.key] && group.count > 0 && (
                <div className="p1-category-thread-list">
                  {group.threads.map((thread, index) => (
                    <button
                      type="button"
                      className="p1-category-thread"
                      key={`${threadLabel(thread)}-${index}`}
                      onClick={() => setSelectedWebThread(thread)}
                    >
                      <span>{threadLabel(thread)}</span>
                      <small>
                        {String(thread?.state || "UNKNOWN").replaceAll("_", " ")}
                      </small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  ) : (
    <p className="p1-muted">
      No recognizable Tomcat HTTP executor threads found in this dump.
    </p>
  )}

  {selectedWebThread && (
    <div
      className="p1-web-modal-backdrop"
      onClick={() => setSelectedWebThread(null)}
    >
      <div
        className="p1-web-stack-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Thread stack trace"
        onClick={event => event.stopPropagation()}
      >
        <div className="p1-web-modal-header">
          <div>
            <h3>{threadLabel(selectedWebThread)}</h3>
            <small>
              {String(selectedWebThread?.state || "UNKNOWN").replaceAll("_", " ")}
            </small>
          </div>
          <button
            type="button"
            onClick={() => setSelectedWebThread(null)}
            aria-label="Close stack trace"
          >
            ×
          </button>
        </div>

        <pre>{stackOf(selectedWebThread)}</pre>
      </div>
    </div>
  )}
</article>

        <article className="p1-panel">
          <h3>Top Threads by Cumulative CPU Time</h3>
          {cpuThreads.length ? cpuThreads.map((t,i)=><div className="p1-cpu-row" key={`${threadLabel(t)}-${i}`}><div><span>{threadLabel(t)}</span><b>{duration(Number(t.cpuTimeMillis))}</b></div><div className="p1-track"><i style={{width:`${Math.max(2,Number(t.cpuTimeMillis)/maxCpu*100)}%`}}/></div></div>) : <p className="p1-muted">CPU ranking unavailable. A standard thread dump does not reliably provide per-thread CPU time.</p>}
          <h3 className="p1-state-heading">Thread states ({fmt(total)})</h3>
          <div className="p1-state-bar">{stateTotal > 0 && <><i className="run" style={{width:`${runnable/stateTotal*100}%`}}/><i className="timed" style={{width:`${timed/stateTotal*100}%`}}/><i className="wait" style={{width:`${waiting/stateTotal*100}%`}}/><i className="block" style={{width:`${blocked/stateTotal*100}%`}}/></>}</div>
          <div className="p1-state-legend"><span>Runnable {runnable}</span><span>Timed wait {timed}</span><span>Waiting {waiting}</span><span>Blocked {blocked}</span></div>
        </article>
        <article className="p1-panel p1-findings">
          <h3>Findings and fixes</h3>

          {findings.length ? (
            findings.map((f, i) => (
              <div className="p1-finding" key={`${f.title}-${i}`}>
                <span className={`p1-severity ${severityClass(f.severity)}`}>
                  {f.severity || "INFO"}
                </span>

                <div className="p1-finding-content">
                  <b>{f.title || `Finding ${i + 1}`}</b>

                  <small>
                    {f.sourceLocation || "Source location unavailable"}
                  </small>

                  <em>
                    → {f.recommendedFix || "No automated recommendation available."}
                  </em>
                </div>
              </div>
            ))
          ) : (
            <p className="p1-muted">
              No findings were returned by the current diagnostic engine.
            </p>
          )}
        </article>
        </div>

      <p className="p1-disclaimer">Metrics unavailable from a single uploaded dump are shown as N/A.
          Live pool capacity and CPU telemetry require runtime monitoring data.</p>
    </section>
  );
}

function App() {
  const [file, setFile] = useState(null);

  const [memoryFile, setMemoryFile] = useState(null);
  const [memoryResult, setMemoryResult] = useState(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState("");

  const [heapFile, setHeapFile] = useState(null);
  const [heapLoading, setHeapLoading] = useState(false);
  const [heapError, setHeapError] = useState("");
  const [heapResult, setHeapResult] = useState(null);
  const [heapOverviewMetrics, setHeapOverviewMetrics] = useState(null);
  const [heapRetentionData, setHeapRetentionData] = useState(null);
  const [heapComponentsData, setHeapComponentsData] = useState(null);
  const [heapSuspectsData, setHeapSuspectsData] = useState(null);
  const [heapDominatorData, setHeapDominatorData] = useState(null);
  const [heapSelectedReport, setHeapSelectedReport] = useState("histogram");

  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [historyRequested, setHistoryRequested] = useState(false);
  const [selectedThreadType, setSelectedThreadType] =
    useState("DAEMON");
  const [showThreadDetails, setShowThreadDetails] = useState(false);
  const [selectedStackTraceKey, setSelectedStackTraceKey] = useState(null);
  const [selectedState, setSelectedState] = useState(null);
  const [selectedThreadGroup, setSelectedThreadGroup] = useState(null);
const [showAllThreadGroups, setShowAllThreadGroups] = useState(false);





  async function loadHistory() {
    setHistoryRequested(true);
    setHistoryLoading(true);
    setHistoryError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/thread/history`
      );

      const data = await readResponse(response);

      const records = Array.isArray(data)
        ? data
        : Array.isArray(data?.content)
          ? data.content
          : Array.isArray(data?.data)
            ? data.data
            : [];

      setHistory(records);
    } catch (err) {
      setHistoryError(
        err.message || "Unable to load analysis history."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  function handleFileChange(event) {
    const selectedFile = event.target.files?.[0];

    setFile(selectedFile || null);
    setError("");
    setResult(null);
  }

  async function handleAnalyze() {
    if (!file) {
      setError("Please select a thread dump file first.");
      return;
    }

    setLoading(true);
    setError("");
    setResult(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch(
        `${API_BASE_URL}/thread/upload`,
        {
          method: "POST",
          body: formData,
        }
      );

      const data = await readResponse(response);

      if (!data || typeof data !== "object") {
        throw new Error(
          "Invalid analysis result received from the server."
        );
      }

      setResult(data);
      setSelectedThreadType("DAEMON");
      setSelectedState(null);
    } catch (err) {
      setError(
        `${err.message || "Analysis failed."} Check that the backend is running on port 8081.`
      );
    } finally {
      setLoading(false);
    }
  }

function handleMemoryFileChange(event) {
  setMemoryFile(event.target.files?.[0] || null);
  setMemoryError("");
  setMemoryResult(null);
}

async function handleMemoryAnalyze() {
  if (!memoryFile) {
    setMemoryError("Please select a memory dump file first.");
    return;
  }

  setMemoryLoading(true);
  setMemoryError("");
  setMemoryResult(null);

  try {
    const formData = new FormData();
    formData.append("file", memoryFile);

    const response = await fetch(`${API_BASE_URL}/memory/upload`, {
      method: "POST",
      body: formData,
    });

    const data = await readResponse(response);
    setMemoryResult(data);
  } catch (err) {
    setMemoryError(err.message || "Memory analysis failed.");
  } finally {
    setMemoryLoading(false);
  }
}

function handleHeapFileChange(event) {
    setHeapFile(event.target.files?.[0] || null);
    setHeapError("");
    setHeapResult(null);
    setHeapSelectedReport("histogram");
    setHeapOverviewMetrics(null);
    setHeapRetentionData(null);
    setHeapComponentsData(null);
    setHeapSuspectsData(null);
    setHeapDominatorData(null);
}

const fetchHeapOverviewMetrics = async (jobId) => {
  const response = await fetch(
    `${API_BASE_URL}/heap/jobs/${jobId}/reports/overview`
  );

  if (!response.ok) {
    throw new Error("Unable to fetch Heap Overview report.");
  }

  const html = await response.text();

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  const metrics = {};

  doc.querySelectorAll("table.result tr").forEach((row) => {
    const cells = row.querySelectorAll("td");

    if (cells.length >= 2) {
      const label = cells[0].innerText.trim();
      const value = cells[1].innerText.trim();

      metrics[label] = value;
    }
  });

  return {
    usedHeap: metrics["Used heap dump"] ?? "N/A",
    totalObjects: metrics["Number of objects"] ?? "N/A",
    totalClasses: metrics["Number of classes"] ?? "N/A",
    classLoaders: metrics["Number of class loaders"] ?? "N/A",
    gcRoots: metrics["Number of GC roots"] ?? "N/A",
    format: metrics["Format"] ?? "N/A"
  };
};


const fetchHeapRetentionData = async (jobId) => {
  const response = await fetch(
    `${API_BASE_URL}/heap/jobs/${jobId}/reports/components`
  );

  if (!response.ok) {
    throw new Error("Unable to fetch Memory Retention report.");
  }

  const html = await response.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  const tables = Array.from(doc.querySelectorAll("table.result"));

  const retentionTable = tables.find((table) => {
    const headers = Array.from(table.querySelectorAll("th"))
      .map((th) => th.innerText.trim().toLowerCase());

    return headers.includes("retained heap, %");
  });

  if (!retentionTable) {
    throw new Error("Memory Retention data was not found in MAT report.");
  }

  const headers = Array.from(retentionTable.querySelectorAll("th"))
    .map((th) => th.innerText.trim());

  const rows = Array.from(retentionTable.querySelectorAll("tbody tr"))
    .map((row) => {
      const values = Array.from(row.querySelectorAll("td"))
        .map((td) => td.innerText.trim());

      return Object.fromEntries(
        headers.map((header, index) => [header, values[index] ?? "N/A"])
      );
    });

  return rows;
};

function formatHeapBytes(value) {
  const bytes = Number(String(value).replace(/,/g, ""));

  if (!Number.isFinite(bytes)) {
    return "N/A";
  }

  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const fetchHeapComponentsData = async (jobId) => {
  const response = await fetch(
    `${API_BASE_URL}/heap/jobs/${jobId}/reports/histogram`
  );

  if (!response.ok) {
    throw new Error("Unable to fetch Components Analysis report.");
  }

  const html = await response.text();

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  const tables = Array.from(doc.querySelectorAll("table.result"));

  const componentsTable = tables.find((table) => {
    const headers = Array.from(table.querySelectorAll("th"))
      .map((th) => th.innerText.trim().toLowerCase());

    return (
      headers.includes("class name") &&
      headers.includes("objects") &&
      headers.includes("shallow heap") &&
      headers.includes("retained heap")
    );
  });

  if (!componentsTable) {
    throw new Error("Components data was not found in MAT report.");
  }

  const headers = Array.from(componentsTable.querySelectorAll("th"))
    .map((th) => th.innerText.trim());

  const rows = Array.from(componentsTable.querySelectorAll("tbody tr"))
    .map((row) => {
      const values = Array.from(row.querySelectorAll("td"))
        .map((td) => td.innerText.trim());

      return Object.fromEntries(
        headers.map((header, index) => [
          header,
          values[index] ?? "N/A"
        ])
      );
    })
    .filter((item) => item["Class Name"]);

  return rows;
};
const fetchHeapDominatorData = async (jobId) => {
  const response = await fetch(
    `${API_BASE_URL}/heap/jobs/${jobId}/reports/dominator`
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Unable to fetch Dominator Tree report (${response.status}): ${errorText.slice(0, 180)}`
    );
  }

  const html = await response.text();
  const parsedDoc = new DOMParser().parseFromString(html, "text/html");
  const tables = Array.from(parsedDoc.querySelectorAll("table.result, table"));

  const normalizeHeader = (value) =>
    String(value || "")
      .replace(/\s+/g, " ")
      .replace(/[,:]/g, "")
      .trim()
      .toLowerCase();

  // MAT pages can contain navigation/layout tables as well as the result table.
  // Select the table by its actual column headings, not by row count alone.
  const candidates = tables.map((table) => {
    const tableRows = Array.from(table.querySelectorAll("tr"));
    const headerRowIndex = tableRows.findIndex((row) =>
      row.querySelectorAll("th").length > 0
    );

    if (headerRowIndex < 0) {
      return { table, score: -1, rows: [], headers: [] };
    }

    const headerRow = tableRows[headerRowIndex];
    const headers = Array.from(headerRow.querySelectorAll("th")).map((cell) =>
      cell.innerText.replace(/\s+/g, " ").trim()
    );
    const normalized = headers.map(normalizeHeader);

    const hasRetained = normalized.some((header) => header.includes("retained heap"));
    const hasName = normalized.some((header) =>
      /class name|object|description|name/.test(header)
    );
    const hasShallow = normalized.some((header) => header.includes("shallow heap"));
    const hasShare = normalized.some((header) =>
      /%|percentage|retained heap/.test(header)
    );

    const dataRows = tableRows
      .slice(headerRowIndex + 1)
      .map((row) => {
        const cells = Array.from(row.querySelectorAll("td"));
        if (!cells.length) return null;

        const values = cells.map((cell) =>
          cell.innerText
            .replace(/\s+/g, " ")
            .replace(/[›»]\s*$/, "")
            .trim()
        );

        if (!values.some(Boolean)) return null;

        const item = {};
        headers.forEach((header, index) => {
          item[header || `Column ${index + 1}`] = values[index] ?? "N/A";
        });

        return item;
      })
      .filter(Boolean);

    const score =
      (hasRetained ? 5 : 0) +
      (hasName ? 3 : 0) +
      (hasShallow ? 2 : 0) +
      (hasShare ? 1 : 0) +
      Math.min(dataRows.length, 100) / 100;

    return { table, score, rows: dataRows, headers };
  });

  const best = candidates
    .filter((candidate) =>
      candidate.score >= 8 &&
      candidate.rows.length > 0 &&
      candidate.headers.length > 1
    )
    .sort((a, b) => b.score - a.score)[0];

  if (!best) {
    const availableHeaders = candidates
      .filter((candidate) => candidate.headers.length)
      .map((candidate) => candidate.headers.join(" | "))
      .slice(0, 3);

    console.error("MAT Dominator table could not be identified.", {
      tableCount: tables.length,
      candidateHeaders: availableHeaders,
      pageTitle: parsedDoc.title,
    });

    throw new Error(
      "MAT Dominator result table with Class/Object and Retained Heap columns was not found."
    );
  }

  return { headers: best.headers, rows: best.rows };
};

const fetchHeapSuspectsData = async (jobId) => {
  const response = await fetch(
    `${API_BASE_URL}/heap/jobs/${jobId}/reports/suspects`
  );

  if (!response.ok) {
    const errorText = await response.text();

    console.error(
      "Leak Suspects API Error:",
      response.status,
      errorText
    );

    throw new Error("Unable to fetch Leak Suspects report.");
  }

  const html = await response.text();

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  const suspectSection = doc.querySelector("div.important");
  console.log("Leak Suspects HTML:", doc.body.innerText.slice(0, 2000));

  if (!suspectSection) {
    throw new Error("Leak Suspects data was not found in MAT report.");
  }

  const text = suspectSection.innerText.replace(/\s+/g, " ").trim();

  const threadMatch = text.match(
    /The thread\s+(.+?)\s+keeps local variables/
  );

  const heapMatch = text.match(
    /total size\s+([\d,]+)\s+\(([\d.]+%)\)\s+bytes/
  );

  const accumulatedMatch = text.match(
    /accumulated in one instance of\s+(.+?),\s+loaded by/
  );

  const stackMatch = text.match(
    /Significant stack frames and local variables\s+(.+?)\s+\(/
  );

  return {
    suspectThread: threadMatch?.[1] ?? "N/A",
    retainedHeap: heapMatch?.[1] ?? "N/A",
    heapPercentage: heapMatch?.[2] ?? "N/A",
    accumulatedObject: accumulatedMatch?.[1] ?? "N/A",
    stackFrame: stackMatch?.[1] ?? "N/A"
  };
};

async function handleHeapAnalyze() {
    if (!heapFile) {
        setHeapError("Please select a heap dump file first.");
        return;
    }

    setHeapLoading(true);
    setHeapError("");
    setHeapResult(null);
    setHeapDominatorData(null);

    try {
        const formData = new FormData();
        formData.append("file", heapFile);

        // Step 1: Upload heap dump
        const response = await fetch(`${API_BASE_URL}/heap/upload`, {
            method: "POST",
            body: formData,
        });

        let data = await readResponse(response);

        if (!data?.jobId) {
            throw new Error("Job ID was not received from the server.");
        }

        setHeapResult(data);

        // Step 2: Check analysis status
        while (true) {
            await new Promise(resolve => setTimeout(resolve, 2000));

            const statusResponse = await fetch(
                `${API_BASE_URL}/heap/jobs/${data.jobId}`
            );

            data = await readResponse(statusResponse);
            setHeapResult(data);

            if (data.status === "COMPLETED") {
                const detailedReports = ["histogram", "dominator"]
                    .filter((report) => data.reports?.includes(report));

                setHeapSelectedReport(
                    detailedReports.includes("histogram")
                        ? "histogram"
                        : detailedReports[0] || ""
                );

                const retentionData = await fetchHeapRetentionData(data.jobId);
                const componentsData = await fetchHeapComponentsData(data.jobId);
                let suspectsData = null;

                try {
                  suspectsData = await fetchHeapSuspectsData(data.jobId);
                  console.log("Heap Leak Suspects Data:", suspectsData);
                } catch (suspectError) {
                  console.warn("Leak Suspects report unavailable:", suspectError.message);
                }

                setHeapSuspectsData(suspectsData);
                setHeapComponentsData(componentsData);
                setHeapRetentionData(retentionData);

                let dominatorData = null;
                if (data.reports?.includes("dominator")) {
                  try {
                    dominatorData = await fetchHeapDominatorData(data.jobId);
                  } catch (dominatorError) {
                    console.warn("Dominator Tree data unavailable:", dominatorError.message);
                  }
                }
                setHeapDominatorData(dominatorData);

                const overviewMetrics = await fetchHeapOverviewMetrics(data.jobId);

                setHeapOverviewMetrics(overviewMetrics);
                console.log("Heap Overview Metrics:", overviewMetrics);

                break;
            }

            if (data.status === "FAILED") {
                throw new Error(data.message || "Heap analysis failed.");
            }

            if (!["QUEUED", "RUNNING"].includes(data.status)) {
                throw new Error(`Unexpected analysis status: ${data.status}`);
            }
        }

    } catch (err) {
        setHeapError(err.message || "Heap dump analysis failed.");
    } finally {
        setHeapLoading(false);
    }
}

function handleMemoryGeneratePdf() {
  if (!memoryResult) {
    setMemoryError("Analyze a memory metrics file before generating the PDF.");
    return;
  }

  try {
    downloadMemoryPdf({
      fileName: memoryFile?.name || "memory-analysis",
      metrics: memoryResult,
    });
  } catch (err) {
    setMemoryError(err?.message || "Unable to generate the Memory Analysis PDF.");
  }
}

function handleHeapGeneratePdf() {
  setHeapError("");
  if (!heapResult || heapResult.status !== "COMPLETED") {
    setHeapError("Complete a heap dump analysis before downloading the PDF.");
    return;
  }

  try{
    downloadHeapPdf({
      fileName: heapResult.fileName || heapFile?.name || "heap-dump",
      jobId: heapResult.jobId,
      createdAt: heapResult.createdAt || heapResult.completedAt || null,
      overview: heapOverviewMetrics,
      retention: heapRetentionData,
      components: heapComponentsData,
      histogram: heapComponentsData,
      dominator: heapDominatorData,
      suspects: heapSuspectsData,
    });
  } catch (err) {
    console.error("Heap PDF download failed:", err);
    const message = err?.message || String(err) || "Unknown PDF generation error";
    setHeapError(`Heap PDF download failed: ${message}`);
    window.alert(`Heap PDF download failed: ${message}`);
  }
}

function handleGeneratePdf(reportType = "analysis") {
  if (!result) {
    setError("Analyze a thread dump before generating the PDF.");
    return;
  }

  const previousTitle = document.title;

  const printClass =
    reportType === "summary"
      ? "print-thread-summary"
      : "print-thread-analysis";

  document.body.classList.remove(
    "print-thread-analysis",
    "print-thread-summary"
  );

  document.body.classList.add(printClass);

  const fileName = file?.name || "thread-dump";

  document.title = `ThreadViewer-${fileName.replace(/\.[^.]+$/, "")}-${reportType}`;

  setError("");


  const restorePrintSettings = () => {
    document.title = previousTitle;

    document.body.classList.remove(
      "print-thread-analysis",
      "print-thread-summary"
    );

    window.removeEventListener("afterprint", restorePrintSettings);
  };

  window.addEventListener("afterprint", restorePrintSettings);
window.setTimeout(() => {
  window.print();
}, 300);}

  function renderThread(thread, index) {
    return (
      <article
        className="thread-item compact-thread-card"
        key={`${thread?.id ?? "thread"}-${index}`}
      >
        <div className="thread-item-header">
          <div className="compact-thread-title">
            <h3>{getThreadName(thread)}</h3>
            <p>Thread ID: {thread?.id ?? "N/A"}</p>
          </div>
          <span
            className={`state-badge state-${String(thread?.state ?? "UNKNOWN")
              .toLowerCase()
              .replaceAll("_", "-")}`}
          >
            {String(thread?.state ?? "UNKNOWN").replaceAll("_", " ")}
          </span>
        </div>
        <div className="thread-metadata compact-thread-metadata">
          <span><strong>Priority</strong><b>{thread?.priority ?? "N/A"}</b></span>
          <span><strong>Daemon</strong><b>{String(thread?.daemon ?? thread?.isDaemon ?? "N/A")}</b></span>
          <span><strong>Native ID</strong><b>{thread?.nativeThreadId ?? "N/A"}</b></span>
        </div>
        <details className="stack-trace-details">
          <summary>View Stack Trace</summary>
          <pre>{getStackTrace(thread)}</pre>
        </details>
      </article>
    );
  }

  const allThreads = Array.isArray(result?.allThreads)
    ? result.allThreads
    : [];
    const deadlockedThreadDetails = Array.isArray(result?.deadlockedThreads)
      ? result.deadlockedThreads
          .map((deadlockedName) =>
            allThreads.find(
              (thread) =>
                thread?.name === deadlockedName ||
                thread?.threadName === deadlockedName
            )
          )
          .filter(Boolean)
      : [];

  // Build lock-owner relationships only from lock IDs present in real stack traces.
  const lockOwners = new Map();
  allThreads.forEach((thread) => {
    getLockIds(thread).locked.forEach((lockId) => {
      if (!lockOwners.has(lockId)) lockOwners.set(lockId, thread);
    });
  });
  const lockRelationships = allThreads.flatMap((thread) =>
    getLockIds(thread).waiting.flatMap((lockId) => {
      const owner = lockOwners.get(lockId);
      return owner && owner !== thread
        ? [{ from: owner, to: thread, lockId }]
        : [];
    })
  );
  const blockedThreads = allThreads.filter(
    (thread) => String(thread?.state ?? "").toUpperCase() === "BLOCKED"
  );
  const deadlockedNames = new Set(deadlockedThreadDetails.map(getThreadName));
  const deadlockRelationships = lockRelationships.filter(
    ({ from, to }) => deadlockedNames.has(getThreadName(from)) || deadlockedNames.has(getThreadName(to))
  );
  const identicalStackGroups = (() => {
    const groups = new Map();
    allThreads.forEach((thread) => {
      const normalized = normalizeStackTrace(thread);
      if (!normalized) return;
      const group = groups.get(normalized) || [];
      group.push(thread);
      groups.set(normalized, group);
    });
    return [...groups.entries()]
      .map(([trace, threads]) => ({ trace, threads }))
      .filter((group) => group.threads.length > 1)
      .sort((a, b) => b.threads.length - a.threads.length);
  })();
  const callTreeThreads = allThreads.filter((thread) => normalizeStackTrace(thread)).slice(0, 8);

  const stateCounts = result?.threadStateCounts || {};

  const getStateCount = (state) => {
    const backendValue = stateCounts[state];

    if (backendValue != null) {
      return Number(backendValue) || 0;
    }

    return allThreads.filter(
      (thread) =>
        String(thread?.state ?? "").trim().toUpperCase() === state
    ).length;
  };

  const summaryStates = [
    { key: "WAITING", label: "Waiting" },
    { key: "BLOCKED", label: "Blocked" },
    { key: "RUNNABLE", label: "Runnable" },
    { key: "TIMED_WAITING", label: "Timed Waiting" },
  ];

  const selectedStateThreads = selectedState
    ? allThreads.filter(
        (thread) =>
          String(thread?.state ?? "").trim().toUpperCase() ===
          selectedState
      )
    : [];

const selectedGroupThreads = Array.isArray(
  selectedThreadGroup?.threads
)
  ? selectedThreadGroup.threads
  : [];


  const daemonThreads = allThreads.filter(
    (thread) => thread?.daemon === true || thread?.isDaemon === true
  );

  const nonDaemonThreads = allThreads.filter(
    (thread) => thread?.daemon === false || thread?.isDaemon === false
  );

  const selectedThreads =
    selectedThreadType === "DAEMON"
      ? daemonThreads
      : nonDaemonThreads;

  const daemonCount =
    result?.daemonThreads ?? daemonThreads.length;

  const nonDaemonCount =
    result?.nonDaemonThreads ?? nonDaemonThreads.length;

  const daemonChartTotal = daemonCount + nonDaemonCount;
  const daemonPercentage = daemonChartTotal > 0
    ? (daemonCount / daemonChartTotal) * 100
    : 0;
  const daemonChartStyle = {
    background: daemonChartTotal > 0
      ? `conic-gradient(${DAEMON_COLORS.DAEMON} 0% ${daemonPercentage}%, ${DAEMON_COLORS.NON_DAEMON} ${daemonPercentage}% 100%)`
      : "conic-gradient(#e5e7eb 0% 100%)",
  };

  const totalThreads =
    result?.totalThreads ?? allThreads.length;

  const unknownThreads =
    result?.unknownDaemonThreads ??
    Math.max(0, totalThreads - daemonCount - nonDaemonCount);

  const pieTotal = summaryStates.reduce(
    (total, state) => total + getStateCount(state.key),
    0
  );



  const cpuThreads = Array.isArray(result?.cpuConsumingThreads)
    ? result.cpuConsumingThreads
    : [];

  const gcThreads = Array.isArray(result?.gcConsumingThreads)
    ? result.gcConsumingThreads
    : [];

const methodFrequency =
  result?.methodFrequency &&
  typeof result.methodFrequency === "object"
    ? Object.entries(result.methodFrequency)
        .filter(
          ([method, count]) =>
            method && Number.isFinite(Number(count))
        )
        .sort((a, b) => Number(b[1]) - Number(a[1]))
    : [];
    const [selectedMethod, setSelectedMethod] = useState(null);
    const [showAllMethods, setShowAllMethods] = useState(false);

    const selectedMethodThreads = selectedMethod
      ? allThreads.filter((thread) =>
          getStackTrace(thread)
            .split(/\r?\n/)
            .some((line) => line.includes(selectedMethod))
        )
      : [];
      const getMethodThreadCount = (method) =>
        allThreads.filter((thread) =>
          getStackTrace(thread)
            .split(/\r?\n/)
            .some((line) => line.includes(method))
        ).length;


  // Thread Group Summary
  const threadGroups = Array.isArray(result?.threadGroupSummaries)
    ? result.threadGroupSummaries
    : [];

  const groupTotal = threadGroups.reduce(
    (total, group) => total + (Number(group.threadCount) || 0),
    0
  );

  const groupColors = [
    "#64748b",
    "#2563eb",
    "#0f766e",
    "#d97706",
    "#7c3aed",
  ];

  const groupChartGradient =
    groupTotal > 0
      ? `conic-gradient(${threadGroups
          .map((group, index) => {
            const start = threadGroups
              .slice(0, index)
              .reduce(
                (sum, item) => sum + (Number(item.threadCount) || 0),
                0
              );

            const end = start + (Number(group.threadCount) || 0);

            return `${groupColors[index % groupColors.length]} ${
              (start / groupTotal) * 100
            }% ${(end / groupTotal) * 100}%`;
          })
          .join(", ")})`
      : "conic-gradient(#E5E7EB 0% 100%)";

  return (
<div className="app">
    <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="#dashboard">
            <span className="brand-mark">TV</span>
            <span className="brand-name">ThreadViewer</span>
          </a>

          <nav className="top-navigation" aria-label="Main navigation">
            <a href="#dashboard">Dashboard</a>
            <a href="#upload">Thread Dump</a>
            <a href="#memory-upload">Memory Dump</a>
            <a href="#heap-upload">Heap Dump</a>
            <a href="#summary">Thread Summary</a>
            <a href="#state-distribution">Thread States</a>
            <a href="#cpu-analysis">CPU Threads</a>
            <a href="#gc-analysis">GC Threads</a>

            <a href="#most-used-methods">Most Used Methods</a>

            <a href="#deadlocks">Deadlocks</a>
            {!memoryFile && !heapFile && <a href="#history">History</a>}
          </nav>

        </div>
      </header>





      <main className="container" id="dashboard">
        {result && <z result={result} threads={allThreads} />}
      {result && (() => {
          const findings = Array.isArray(result?.diagnosticFindings)
            ? result.diagnosticFindings
            : [];
          const textOf = (f) => `${f?.title || ""} ${f?.rootCause || ""} ${f?.evidence || ""} ${f?.affectedComponent || ""}`.toLowerCase();

          // Resolve application source locations only from real stack frames or
          // explicit file:line references present in this analysis.
          const sourceLocationsFor = (finding) => {
            if (!finding) return [];
            const findingText = `${finding?.title || ""} ${finding?.rootCause || ""} ${finding?.evidence || ""} ${finding?.affectedComponent || ""}`;
            const frames = [];
            const addFrames = (value) => {
              if (!value) return;
              const framePattern = /\bat\s+([\w.$]+)\(([^():]+\.java):(\d+)\)/g;
              let match;
              while ((match = framePattern.exec(String(value))) !== null) {
                const className = match[1] || "";
                const fileName = match[2];
                const lineNumber = match[3];
                const frameworkFrame = /^(java\.|javax\.|jdk\.|sun\.|com\.sun\.|com\.zaxxer\.|org\.apache\.|org\.springframework\.|org\.hibernate\.|io\.micrometer\.|reactor\.|okhttp3?\.|org\.postgresql\.)/.test(className);
                if (!frameworkFrame) frames.push(`${fileName}:${lineNumber}`);
              }
              const explicitPattern = /\b([A-Za-z_$][\w$.-]*\.java):(\d+)\b/g;
              while ((match = explicitPattern.exec(String(value))) !== null) {
                frames.push(`${match[1]}:${match[2]}`);
              }
            };

            // First use source references already included in the diagnostic payload.
            addFrames(findingText);

            // Then inspect only thread stacks named by this finding's evidence.
            const relevantThreads = (Array.isArray(allThreads) ? allThreads : []).filter((thread) => {
              const name = getThreadName(thread);
              return name && name !== "Unnamed thread" && findingText.includes(name);
            });
            relevantThreads.forEach((thread) => addFrames(getStackTrace(thread)));

            return [...new Set(frames)].slice(0, 4);
          };

          // Select the main application failure by diagnostic meaning, not array order.
          const mainScore = (f) => {
            const value = textOf(f);
            if (/deadlock|circular lock/.test(value)) return 1000;
            if (/database connection|connection pool|hikaripool|concurrentbag|\.getconnection/.test(value)) return 900;
            if (/monitor lock|lock contention|blocked/.test(value)) return 800;
            if (/database query|jdbc|preparedstatement/.test(value)) return 700;
            if (String(f?.severity || "").toUpperCase() === "CRITICAL") return 650;
            if (/network|external i\/o/.test(value)) return 500;
            return 100;
          };
          // CPU-only observations are not allowed to become the main application failure.
          const mainCandidates = findings.filter(f => !/cumulative cpu time|collection processing hotspot|potentially expensive regular-expression/.test(String(f?.title || "").toLowerCase()));
          const mainFinding = [...mainCandidates].sort((a, b) => mainScore(b) - mainScore(a))[0] || null;

          // Show a separate CPU/code investigation only when a code hotspot and
          // parsed cumulative CPU-time evidence are both present in this analysis.
          const cpuHotspotFinding = findings.find(f => /collection processing hotspot|potentially expensive regular-expression/.test(String(f?.title || "").toLowerCase())) || null;
          const cpuFinding = findings.find(f => /cumulative cpu time|cpu-time/.test(String(f?.title || "").toLowerCase())) || null;
          const showCpuStory = Boolean(cpuHotspotFinding && cpuFinding);
          const cpuHotspotText = [
            cpuHotspotFinding?.title,
            cpuHotspotFinding?.rootCause,
            cpuHotspotFinding?.evidence,
            cpuHotspotFinding?.affectedComponent
          ].filter(Boolean).join(" ");

          const cpuStoryHeading = /regular-expression/i.test(cpuHotspotText)
            ? "Separate problem: CPU being burned in the background"
            : /collection processing/i.test(cpuHotspotText)
              ? "Separate problem: expensive collection processing"
              : `Separate problem: ${cpuHotspotFinding?.title || "Background processing"}`;

          const cpuStoryIsRegex = /regular-expression|regex/i.test(cpuHotspotText);

          const cpuStoryThreads = allThreads.filter(thread => {
            const stack = getStackTrace(thread);

            return cpuStoryIsRegex
              ? /java\.util\.regex|Pattern\.match|Matcher\.match/i.test(stack)
              : /HashMap|ArrayList|Collectors|java\.util\.stream/i.test(stack);
          });

          const cpuStoryThreadNames = new Set(
            cpuStoryThreads.map(getThreadName)
          );

          const cpuStoryCpuThreads = cpuThreads.filter(thread =>
            cpuStoryThreadNames.has(
              thread?.threadName || thread?.name || "Unnamed thread"
            ) &&
            Number.isFinite(Number(thread?.cpuTimeMillis))
          );

          const cpuStoryTotalMillis = cpuStoryCpuThreads.reduce(
            (total, thread) => total + Number(thread.cpuTimeMillis),
            0
          );

          const cpuStoryHours = (cpuStoryTotalMillis / 3600000).toFixed(2);

const cpuStoryRunnableThreads = cpuStoryThreads.filter(
  thread => String(thread?.state || "").toUpperCase() === "RUNNABLE"
);

const cpuStoryRunnableCount = cpuStoryRunnableThreads.length;

const cpuStoryHotFrame = cpuStoryThreads
  .map(thread =>
    getStackTrace(thread)
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(line =>
        cpuStoryIsRegex
          ? /Pattern\$Loop|Matcher\.(match|find)/i.test(line)
          : /HashMap\.(putVal|getNode)|ArrayList|Collectors|java\.util\.stream/i.test(line)
      )
  )
  .find(Boolean);

const cpuStoryHotFrameLabel = cpuStoryHotFrame
  ? cpuStoryHotFrame.replace(/^\s*at\s+/, "").replace(/\(.*$/, "").split(".").slice(-2).join(".")
  : cpuStoryIsRegex ? "Regex matching" : "Collection processing";

const cpuStoryRootTitle = cpuStoryIsRegex
  ? "Expensive regex in background job"
  : /HashMap/i.test(cpuHotspotText)
    ? "HashMap processing hotspot"
    : "Expensive collection processing";

const cpuStoryRootDescription = cpuStoryIsRegex
  ? "Regex matching on long input can consume CPU in the background."
  : "Collection processing keeps background threads busy and consumes CPU.";

const cpuStoryImpactTitle = cpuStoryCpuThreads.length > 0
  ? `~${cpuStoryHours} hours of CPU time`
  : "CPU time unavailable";






         const storyDbWaitingThreads = allThreads.filter(thread =>
           /HikariPool.*getConnection|DataSource.*getConnection|ConcurrentBag.*borrow|ConnectionPool.*borrowConnection|BasicDataSource.*getConnection/i
             .test(getStackTrace(thread))
         );

         const storyWebThreads = allThreads.filter(thread =>
           /(?:http|https|ajp)-(?:nio|bio|apr)-.*-exec-/i.test(getThreadName(thread))
         );

         const storyWebDbWaitingCount = storyWebThreads.filter(thread =>
           /HikariPool.*getConnection|DataSource.*getConnection|ConcurrentBag.*borrow|ConnectionPool.*borrowConnection|BasicDataSource.*getConnection/i
             .test(getStackTrace(thread))
         ).length;

         const storyDbWaitingCount = storyDbWaitingThreads.length;

         const storyPoolMethod = storyDbWaitingThreads.some(thread =>
           /HikariPool.*getConnection/i.test(getStackTrace(thread))
         )
           ? "HikariPool.getConnection"
           : storyDbWaitingCount > 0
             ? "DataSource.getConnection"
             : "No DB connection wait found";

         const storyFreeWebCount = Math.max(
           0,
           storyWebThreads.length - storyWebDbWaitingCount
         );

          const impactFor = (f) => {
            const value = textOf(f);
            if (/deadlock|circular lock/.test(value)) return "Threads in the detected lock cycle cannot make progress until the lock dependency is resolved.";
            if (/database connection|connection pool|hikaripool|concurrentbag|\.getconnection/.test(value)) return "Requests represented by these stacks are waiting to acquire JDBC connections; request latency can increase.";
            if (/blocked|monitor lock|lock contention/.test(value)) return "Threads are waiting to enter a Java monitor; affected request progress depends on the lock owner.";
            if (/database query|jdbc|preparedstatement/.test(value)) return "JDBC execution is present in this snapshot; query duration and user impact need database-side timing evidence.";
            return "The captured stack identifies this issue, but the dump alone does not quantify user impact.";
          };

const matchingThreadsFor = (finding) => {
  const evidenceText = String(finding?.evidence || "");
  const value = textOf(finding);

  const namedThreads = allThreads.filter(thread => {
    const name = getThreadName(thread);
    return name && name !== "Unnamed thread" && evidenceText.includes(name);
  });

  if (namedThreads.length) return namedThreads;

  let pattern = null;

  if (/database connection|connection pool|hikaripool/.test(value)) {
    pattern = /HikariPool.*getConnection|DataSource.*getConnection|ConcurrentBag.*borrow/i;
  } else if (/deadlock/.test(value)) {
    const names = result?.deadlockedThreads || [];
    return allThreads.filter(thread => names.includes(getThreadName(thread)));
  } else if (/blocked|lock contention/.test(value)) {
    return allThreads.filter(thread =>
      String(thread?.state || "").toUpperCase() === "BLOCKED"
    );
  } else if (/logging/.test(value)) {
    pattern = /log4j|logback|writerappender|callappenders/i;
  } else if (/regular-expression|regex/.test(value)) {
    pattern = /Pattern\$|Matcher\.match|java\.util\.regex/i;
  } else if (/network|external i\/o/.test(value)) {
    pattern = /SocketInputStream|HttpClient|RestTemplate|okhttp/i;
  } else if (/collection processing/.test(value)) {
    pattern = /HashMap|ArrayList|HashSet|ConcurrentHashMap|\.merge\(/i;
  } else if (/database query|jdbc/.test(value)) {
    pattern = /PreparedStatement|executeQuery|executeUpdate|QueryExecutor/i;
  }


  return pattern
    ? allThreads.filter(thread => pattern.test(getStackTrace(thread)))
    : [];
};

const sourceDetailsFor = (finding, relatedThreads) => {
  const sources = [
    finding?.sourceLocation || "",
    ...relatedThreads.map(getStackTrace)
  ];

  const frameworkFrame = /^(java\.|javax\.|jdk\.|sun\.|com\.sun\.|com\.zaxxer\.|org\.apache\.|org\.springframework\.|org\.hibernate\.)/;

  for (const source of sources) {
    const framePattern =
      /(?:at\s+)?([\w.$]+)\(([^():]+\.java):(\d+)\)/g;

    let match;

    while ((match = framePattern.exec(String(source))) !== null) {
      const qualifiedMethod = match[1];

      if (frameworkFrame.test(qualifiedMethod)) continue;

      const parts = qualifiedMethod.split(".");
      const method = parts.pop();
      const className = parts.pop();

      return {
        method: className && method
          ? `${className}.${method}`
          : qualifiedMethod,
        line: match[3]
      };
    }
  }

  const value = textOf(finding);

  return {
    method: /database connection|connection pool|hikaripool/.test(value)
      ? "HikariCP configuration"
      : finding?.affectedComponent || "Application component",
    line: null
  };
};

const formatCpuDuration = (milliseconds) => {
  if (!milliseconds || milliseconds <= 0) return null;

  const minutes = milliseconds / 60000;

  return minutes >= 60
    ? `${(minutes / 60).toFixed(1)} hours`
    : `${minutes.toFixed(0)} minutes`;
};

const evidenceSummaryFor = (finding, relatedThreads) => {
  const value = textOf(finding);
  const count = relatedThreads.length;

  if (/deadlock/.test(value)) {
    return `Confirmed deadlock cycle involving ${count || "detected"} thread(s).`;
  }

  if (/database connection|connection pool|hikaripool/.test(value)) {
return `${count} ${
  count === 1 ? "thread is" : "threads are"
} waiting for a HikariCP database connection.`;
  }

  if (/blocked|lock contention/.test(value)) {
return `${count} ${
  count === 1 ? "thread is" : "threads are"
} in BLOCKED state waiting for a monitor.`;  }

  if (/logging/.test(value)) {
    return `${count} threads blocked in logging framework code.`;
  }

  if (/regular-expression|regex/.test(value)) {
    return `${count} ${
      count === 1 ? "thread was" : "threads were"
    } observed in Java regex matching.`;
  }

  if (/network|external i\/o/.test(value)) {
    return `${count} threads observed in socket or HTTP client calls.`;
  }

  if (/collection processing/.test(value)) {
    const runnable = relatedThreads.filter(thread =>
      String(thread?.state || "").toUpperCase() === "RUNNABLE"
    );

    const cpuTotal = relatedThreads.reduce(
      (total, thread) => total + Number(thread?.cpuTimeMillis || 0),
      0
    );

    const duration = formatCpuDuration(cpuTotal);

    return `${runnable.length} RUNNABLE threads in Java collection processing${duration ? `; cumulative CPU ${duration}` : ""}.`;
  }

  if (/database query|jdbc/.test(value)) {
    return `${count} threads observed in JDBC query execution.`;
  }

  if (/cumulative cpu time|cpu-time/.test(value)) {
    return "Cumulative CPU counters are present; repeated samples are needed to establish CPU growth.";
  }

  return finding?.rootCause || "Issue observed in captured thread stacks.";
};

const verificationFor = (finding) => {
  const value = textOf(finding);

  if (/deadlock/.test(value))
    return "No deadlock cycle in the next thread dump.";

  if (/database connection|connection pool|hikaripool/.test(value))
    return "No threads waiting in getConnection.";

  if (/blocked|lock contention/.test(value))
    return "No sustained BLOCKED threads on the same monitor.";

  if (/logging/.test(value))
    return "No BLOCKED threads in logging framework.";

  if (/regex|regular-expression/.test(value))
    return "Validation completes without sustained regex matching.";

  if (/network|external i\/o/.test(value))
    return "External calls complete within configured timeouts.";

  if (/collection processing/.test(value))
return "Job completes successfully, and CPU-time increases more slowly across repeated samples.";
  if (/database query|jdbc/.test(value))
    return "Slow-query logs and query plans show improvement.";

  return "Capture another dump and check whether the same stack remains.";
};

const compactText = (value, maxLength = 155) => {
  const text = String(value || "").replace(/\s+/g, " ").trim();

  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength).replace(/\s+\S*$/, "")}…`;
};

const cpuAggregateFinding = findings.find(f =>
  /cumulative cpu time|cpu-time/.test(String(f?.title || "").toLowerCase())
);

const hasCpuHotspot = Boolean(cpuHotspotFinding);

const rowFindings = findings.filter(f => {
  const title = String(f?.title || "").toLowerCase();

  // Avoid a duplicate CPU counter row when a specific CPU hotspot exists.
  return !(hasCpuHotspot &&
    /cumulative cpu time|cpu-time/.test(title));
});

const rows = rowFindings
  .map((finding, originalIndex) => {
    const relatedThreads = matchingThreadsFor(finding);
    const source = sourceDetailsFor(finding, relatedThreads);

    const priority =
      String(finding?.severity || "").toUpperCase() === "CRITICAL"
        ? "CRITICAL"
        : "WARNING";

    return {
      finding,
      originalIndex,
      priority,
      where: source.method,
      line: source.line,
      evidence: compactText(
        evidenceSummaryFor(finding, relatedThreads)
      ),
      change: compactText(
        finding?.recommendedFix || "Review the identified application component."
      ),
      verify: compactText(verificationFor(finding))
    };
  })
  .sort((a, b) => {
    const priorityOrder = { CRITICAL: 0, WARNING: 1 };

    return (
      priorityOrder[a.priority] - priorityOrder[b.priority] ||
      a.originalIndex - b.originalIndex
    );
  });

const fixOrderText = rows.length
  ? rows.map((row, index) => `${index + 1}. ${row.finding.title}`).join("; ")
  : "No evidence-backed fixes identified in this dump.";

          const mainEvidenceLabel = mainFinding?.status || "OBSERVED";
          const mainSourceLocations = sourceLocationsFor(mainFinding);
const cpuSourceLocations = [
  ...new Set(
    cpuStoryThreads.flatMap((thread) => {
      const stack = getStackTrace(thread);
      const framePattern =
        /\bat\s+([\w.$]+)\(([^():]+\.java):(\d+)\)/g;

      const locations = [];
      let match;

      while ((match = framePattern.exec(stack)) !== null) {
        const className = match[1];
        const fileName = match[2];
        const lineNumber = match[3];

        const frameworkFrame =
          /^(java\.|javax\.|jdk\.|sun\.|com\.sun\.|com\.zaxxer\.|org\.apache\.|org\.springframework\.|org\.hibernate\.|io\.micrometer\.|reactor\.|okhttp3?\.|org\.postgresql\.)/.test(className);

        if (!frameworkFrame) {
          locations.push(`${fileName}:${lineNumber}`);
        }
      }

      return locations;
    })
  )
].slice(0, 4);          const sourceLabel = (locations) => {
            if (!locations || locations.length === 0) {
              return "Line number not available";
            }

            const primaryLocation = locations[0];
            const lineMatch = primaryLocation.match(/:(\d+)$/);

            return lineMatch
              ? `Line ${lineMatch[1]}`
              : "Line number not available";
          };
          const cpuEvidence = showCpuStory
            ? `${cpuHotspotFinding.evidence || "Code-hotspot frames observed"}. Cumulative CPU-time data: ${cpuFinding.evidence || "reported by parser"}.`
            : "";

          return (
            <section className="developer-view developer-reference-view" id="developer-diagnostics">
              <div className="developer-view-heading">
                <div>
                  <p className="developer-eyebrow">THREAD DUMP ANALYSIS · DEVELOPER VIEW</p>
                  <h1>What broke, where, and what to change</h1>
                </div>
                <span className="developer-status">Analysis loaded</span>
              </div>

              <section className="developer-story-section" style={{ textAlign: "left" }}>
                <h2><span>1</span> Root Cause Analysis (5-Point Developer Breakdown)</h2>
                {Array.isArray(result?.diagnosticFindings) && result.diagnosticFindings.length > 0 ? (
                  result.diagnosticFindings.map((finding, idx) => (
                    <div
                      className="developer-panel"
                      key={idx}
                      style={{
                        marginBottom: "1.5rem",
                        padding: "1.5rem",
                        borderLeft: "4px solid #ef4444",
                        textAlign: "left",
                        background: "rgba(15, 23, 42, 0.65)",
                        borderRadius: "10px",
                        border: "1px solid rgba(255, 255, 255, 0.08)"
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: "1rem",
                          paddingBottom: "0.75rem",
                          borderBottom: "1px solid rgba(255, 255, 255, 0.08)"
                        }}
                      >
                        <strong style={{ fontSize: "1rem", color: "#f8fafc" }}>{finding.title}</strong>
                        <span className="developer-status" style={{ background: "rgba(239, 68, 68, 0.15)", color: "#f87171", borderColor: "rgba(239, 68, 68, 0.4)" }}>
                          {finding.severity}
                        </span>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "1rem", marginBottom: "1rem" }}>
                        <div style={{ minWidth: 0, overflowWrap: "anywhere", background: "rgba(30, 41, 59, 0.7)", padding: "0.85rem 1rem", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.06)" }}>
                          <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#f87171", letterSpacing: "0.05em", marginBottom: "0.35rem" }}>1. WHAT HAPPENED</div>
                          <div style={{ fontSize: "0.84rem", color: "#e2e8f0", lineHeight: 1.45 }}>{finding.rootCause}</div>
                        </div>

                        <div style={{ minWidth: 0, overflowWrap: "anywhere", background: "rgba(30, 41, 59, 0.7)", padding: "0.85rem 1rem", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.06)" }}>
                          <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#fbbf24", letterSpacing: "0.05em", marginBottom: "0.35rem" }}>2. WHEN</div>
                          <div style={{ fontSize: "0.84rem", color: "#e2e8f0", lineHeight: 1.45 }}>{finding.when}</div>
                        </div>

                        <div style={{ minWidth: 0, overflowWrap: "anywhere", background: "rgba(30, 41, 59, 0.7)", padding: "0.85rem 1rem", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.06)" }}>
                          <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#38bdf8", letterSpacing: "0.05em", marginBottom: "0.35rem" }}>3. IMPACT</div>
                          <div style={{ fontSize: "0.84rem", color: "#e2e8f0", lineHeight: 1.45 }}>{finding.impact}</div>
                        </div>

                        <div style={{ minWidth: 0, overflowWrap: "anywhere", background: "rgba(30, 41, 59, 0.7)", padding: "0.85rem 1rem", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.06)" }}>
                          <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#4ade80", letterSpacing: "0.05em", marginBottom: "0.35rem" }}>4. NEXT STEP</div>
                          <div style={{ fontSize: "0.84rem", color: "#e2e8f0", lineHeight: 1.45 }}>{finding.recommendedFix}</div>
                        </div>
                      </div>

                      <div style={{ minWidth: 0, background: "rgba(2, 6, 23, 0.6)", padding: "0.85rem 1rem", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#94a3b8", letterSpacing: "0.05em", marginBottom: "0.5rem", overflowWrap: "anywhere" }}>
                          5. PROOF · LOCATION: <code style={{ color: "#38bdf8" }}>{finding.sourceLocation}</code>
                        </div>
                        <pre style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word", fontSize: "0.78rem", color: "#cbd5e1", lineHeight: 1.45, textAlign: "left" }}>
                          {finding.evidence}
                        </pre>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="developer-panel">
                    <p className="developer-empty">No critical lock contention, deadlock, thread leak, or pool exhaustion detected in this dump.</p>
                  </div>
                )}
              </section>




{showCpuStory && (
  <section className="developer-story-section">
    <h2>
      <span>2</span> {cpuStoryHeading}
    </h2>

    <div className="developer-story-panel">
      <div className="diagnostic-flow-row cpu-flow-row">

        {/* CARD 1: ROOT CAUSE */}
        <article className="diagnostic-flow-card root">

          <span className="diagnostic-flow-label">
            ROOT CAUSE
          </span>

          <strong>
            {cpuStoryRootTitle}
          </strong>

          <p>
            {cpuStoryRootDescription}
          </p>

          <small className="story-code">
            {cpuSourceLocations[0] || "Source location unavailable"}
          </small>

        </article>

        <span className="diagnostic-flow-connector">→</span>

        {/* CARD 2: THREAD EVIDENCE */}
        <article className="diagnostic-flow-card evidence">

          <strong>
            {cpuStoryRunnableCount > 1
              ? "Threads stay RUNNABLE"
              : "Thread stays RUNNABLE"}
          </strong>

          <p>
            {cpuStoryRunnableCount > 0
              ? `${cpuStoryRunnableCount} candidate thread(s) stay active in hotspot processing and consume CPU.`
              : `${cpuStoryThreads.length} candidate thread(s) contain the hotspot stack.`}
          </p>

          <small className="story-code">
            {cpuStoryHotFrameLabel}
          </small>

        </article>

        <span className="diagnostic-flow-connector">→</span>

        {/* CARD 3: IMPACT */}
        <article className="diagnostic-flow-card change">

          <span className="diagnostic-flow-label">
            IMPACT
          </span>

          <strong>
            {cpuStoryImpactTitle}
          </strong>

          <p>
            Consumes CPU needed by active web requests and can delay background jobs.
          </p>

        </article>

      </div>
    </div>
  </section>
)}


              <section className="developer-story-section developer-actions-section">
                <h2><span>{showCpuStory ? "3" : "2"}</span> Developer to-do list (priority order)</h2>
                {rows.length > 0 ? (
                  <div className="developer-todo-panel">
                    <div className="developer-todo-table-wrap">
                      <table className="developer-todo-table">
                        <thead><tr><th>#</th><th>Priority</th><th>Where to look / source location</th><th>Evidence in the dump</th><th>Change to make</th><th>How to confirm it is fixed</th></tr></thead>
                        <tbody>
                          {rows.map((row, index) => (
                            <tr key={`${row.finding.title || "action"}-${index}`}>
                              <td>{index + 1}</td>
                              <td><span className={`todo-priority ${String(row.priority).toLowerCase()}`}>{row.priority}</span></td>
                              <td>
                                <strong>{row.where}</strong>
                                <small className="developer-table-source">Source: {sourceLabel(sourceLocationsFor(row.finding))}</small>
                              </td>
                             <td>{row.finding?.rootCause || row.evidence}</td>
                             <td>{row.finding?.recommendedFix || row.change}</td>
                             <td>
                               {/leak/i.test(row.finding?.title || "")
                                 ? "Thread count stays stable across consecutive dumps with no unclosed pool-*-thread-* or Timer-* buildup."
                                 : /http connection pool/i.test(row.finding?.title || "")
                                   ? "Zero threads blocked in getPoolEntryBlocking and outbound HTTP latency remains within configured timeouts."
                                   : /deadlock/i.test(row.finding?.title || "")
                                     ? "Zero Java-level deadlock cycles and zero cascading BLOCKED threads on affected monitors."
                                     : /lock contention/i.test(row.finding?.title || "")
                                       ? "Lock hold time drops and zero worker threads queue on the contested monitor."
                                       : row.verify}
                             </td>

                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="developer-panel"><p className="developer-empty">No evidence-backed action can be recommended from the current analysis.</p></div>
                )}
              </section>

              <div className="developer-proof-notes">
                <p><strong>Fix order:</strong> Address the primary application failure first{showCpuStory ? "; then profile and validate the separate CPU/code hotspot." : "; do not change unrelated components without supporting evidence."}</p>
                <p><strong>To prove it:</strong> Capture at least two or three thread dumps several seconds apart after the change. Compare the same thread stacks and CPU-time deltas, and correlate with runtime metrics where available.</p>
              </div>
               </section>
             );
           })()}


        <section className="page-heading">
          <div>
            <p className="eyebrow">JAVA PERFORMANCE ANALYSIS</p>
            <h1>Thread Dump Analyzer</h1>
            <p>
              Analyze thread states, CPU time, garbage collection
              activity and potential deadlocks in your Java application.
            </p>
          </div>
        </section>

        <section className="upload-panel" id="upload">
          <div className="section-heading">
            <h2>Upload Thread Dump</h2>
            <p>Select a thread dump file from your computer to begin.</p>
          </div>

          <div className="upload-controls">
            <input
              type="file"
              accept=".txt,.log,.dump,.tdump"
              onChange={handleFileChange}
              disabled={loading}
            />

            <button
              type="button"
              className="primary-button"
              onClick={handleAnalyze}
              disabled={loading || !file}
            >
              {loading ? "Analyzing..." : "Upload and Analyze"}
            </button>
          </div>

          {file && (
            <p className="selected-file">
              <strong>Selected file:</strong> {file.name}
            </p>
          )}

          {error && <p className="error">{error}</p>}

          <p className="note">
            The file is sent to your Spring Boot backend for analysis.
          </p>
        </section>
        <section className="upload-panel" id="heap-upload">
          <div className="section-heading">
            <h2>Heap Dump Analyzer</h2>
            <p>Select a Java heap dump file to analyze memory objects.</p>
          </div>

          <div className="upload-controls">
            <input
              type="file"
              accept=".hprof"
              onChange={handleHeapFileChange}
              disabled={heapLoading}
            />

            <button
              type="button"
              className="primary-button"
              onClick={handleHeapAnalyze}
              disabled={heapLoading || !heapFile}
            >
              {heapLoading ? "Uploading..." : "Upload and Analyze"}
            </button>
          </div>

          {heapFile && (
            <p className="selected-file">
              <strong>Selected file:</strong> {heapFile.name}
            </p>
          )}

          {heapError && <p className="error">{heapError}</p>}

          <p className="note">
            Supported format: .hprof
          </p>
        </section>

        <section className="upload-panel" id="memory-upload">
          <div className="section-heading">
            <h2>Memory Dump Analyzer</h2>
            <p>Select a memory metrics file to analyze heap usage.</p>
          </div>

          <div className="upload-controls">
             <input
               type="file"
               accept=".txt,.log"
               onChange={handleMemoryFileChange}
               disabled={memoryLoading}
             />

             <button
               type="button"
               className="primary-button"
               onClick={handleMemoryAnalyze}
               disabled={memoryLoading || !memoryFile}
             >
               {memoryLoading ? "Analyzing..." : "Upload and Analyze"}
             </button>
           </div>

          {memoryFile && (
            <p className="selected-file">
              <strong>Selected file:</strong> {memoryFile.name}
            </p>
          )}

          {memoryError && <p className="error">{memoryError}</p>}

          <p className="note">
            Supported formats: .txt and .log (supported memory metrics format).
          </p>
        </section>

        {memoryResult && (
          <section className="analysis-report" id="memory-report">

            <div className="report-heading">
              <div>
                <h2>Memory Analysis Report</h2>
                <p>Heap usage metrics returned by the backend.</p>
                <p className="report-file-name">
                  <strong>Memory file:</strong> {memoryFile?.name || "Not available"}
                </p>
              </div>
              <div className="memory-report-actions">
                <span className="report-status">Analysis complete</span>
                <button type="button" className="primary-button" onClick={handleMemoryGeneratePdf}>
                  Download Memory Analysis PDF
                </button>
              </div>
            </div>

            <div className="summary-cards">
              <article className="summary-card">
                <span className="summary-label">Heap Used</span>
                <strong>{memoryResult.heapUsedMB ?? "N/A"} MB</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Heap Committed</span>
                <strong>{memoryResult.heapCommittedMB ?? "N/A"} MB</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Heap Maximum</span>
                <strong>{memoryResult.heapMaxMB ?? "N/A"} MB</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Free Heap</span>
                <strong>{memoryResult.freeHeapMB ?? "N/A"} MB</strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Heap Utilization</span>
                <strong>
                  {memoryResult.heapUtilizationPercentage == null
                    ? "N/A"
                    : `${Number(memoryResult.heapUtilizationPercentage).toFixed(2)}%`}
                </strong>
              </article>
              <article className="summary-card">
                <span className="summary-label">Memory Status</span>
                <strong>{memoryResult.memoryStatus ?? "N/A"}</strong>
              </article>
            </div>
          </section>
        )}

        {heapResult && (

    <section className="analysis-report" id="heap-report">


{heapResult.status === "COMPLETED" && (
  <div className="heap-dashboard">
    <div className="heap-dashboard-banner">
      <div className="heap-brand-mark">▱</div>
      <div><h1>HEAP ANALYSER</h1><p>Memory Diagnostic Report</p></div>
      <span className="heap-complete-pill">✓ COMPLETED</span>
    </div>

    <div className="heap-report-meta">
      <span><b>File:</b> {heapResult.fileName || heapFile?.name || "Not available"}</span>
      <span><b>Analysis Time:</b> {heapResult.createdAt ? new Date(heapResult.createdAt).toLocaleString() : "Not available"}</span>
      <span><b>Job ID:</b> {heapResult.jobId || "Not available"}</span>
    </div>

    <div className="heap-dashboard-tabs" role="tablist" aria-label="Heap report sections">
      <button type="button" role="tab" aria-selected={heapSelectedReport === "histogram"} className={heapSelectedReport === "histogram" ? "active" : ""} onClick={() => setHeapSelectedReport("histogram")}>Heap Overview & Histogram</button>
      <button type="button" role="tab" aria-selected={heapSelectedReport === "dominator"} className={heapSelectedReport === "dominator" ? "active" : ""} onClick={() => setHeapSelectedReport("dominator")}>Dominator Tree</button>
    </div>

    {heapSelectedReport === "histogram" ? (() => {
      const histogramRows = (Array.isArray(heapComponentsData) ? heapComponentsData : []).filter((row) => !/total:/i.test(heapClassLabel(row)));
      const topRows = histogramRows.slice().sort((a,b) => heapNumeric(b["Shallow Heap"]) - heapNumeric(a["Shallow Heap"])).slice(0,8);
      const palette = ["#2584c7", "#20aaa7", "#ff9d2e", "#8d63c7", "#8797a8", "#3b9b70", "#d36c75", "#6687c8"];
      const totalShallow = topRows.reduce((sum,row) => sum + heapNumeric(row["Shallow Heap"]),0);
      let cursor = 0;
      const stops = topRows.map((row,i) => { const pct = totalShallow ? heapNumeric(row["Shallow Heap"])/totalShallow*100 : 0; const part = `${palette[i%palette.length]} ${cursor}% ${cursor+pct}%`; cursor += pct; return part; });
      const pieStyle = { background: stops.length ? `conic-gradient(${stops.join(",")})` : "#e8edf2" };
      return <>
        <section className="heap-dashboard-section">
          <h2>Heap Overview</h2>
          <div className="heap-kpi-grid">
            {[ ["Used Heap",heapOverviewMetrics?.usedHeap], ["Total Objects",heapOverviewMetrics?.totalObjects], ["Total Classes",heapOverviewMetrics?.totalClasses], ["GC Roots",heapOverviewMetrics?.gcRoots] ].map(([label,value]) => <article className="heap-kpi-card" key={label}><span>{label}</span><strong>{value ?? "Not available"}</strong></article>)}
          </div>
        </section>
        <section className="heap-dashboard-section">
          <h2>Heap Distribution by Class (Histogram)</h2>
          <div className="heap-histogram-layout">
            <div className="heap-pie-chart" style={pieStyle}><div><strong>{heapOverviewMetrics?.usedHeap || "Heap"}</strong><span>Total Heap</span></div></div>
            <div className="heap-pie-legend">{topRows.slice(0,6).map((row,i) => { const share = totalShallow ? heapNumeric(row["Shallow Heap"])/totalShallow*100 : 0; return <div className="heap-legend-row" key={`${heapClassLabel(row)}-${i}`}><i style={{background:palette[i%palette.length]}}/><span>{heapClassLabel(row)}</span><b>{share.toFixed(1)}%</b></div>; })}</div>
          </div>
        </section>
        <section className="heap-dashboard-section">
          <h2>Top 8 Classes by Shallow Heap</h2>
          <div className="heap-dashboard-table-wrap"><table className="heap-dashboard-table"><thead><tr><th>#</th><th>Class Name</th><th>Objects</th><th>Shallow Heap</th><th>Retained Heap</th></tr></thead><tbody>{topRows.map((row,i)=><tr key={`${heapClassLabel(row)}-${i}`}><td>{i+1}</td><td>{heapClassLabel(row)}</td><td>{row["Objects"] ?? "N/A"}</td><td>{formatHeapBytes(row["Shallow Heap"])}</td><td>{Number.isFinite(Number(String(row["Retained Heap"] ?? "").replace(/,/g,""))) ? formatHeapBytes(row["Retained Heap"]) : "Not available"}</td></tr>)}</tbody></table></div>
        </section>
      </>;
    })() : (() => {
      const headers = heapDominatorData?.headers || [];
      const rows = (heapDominatorData?.rows || []).slice(0,10);
      const nameHeader = headers.find(h => /class|object|name|description/i.test(h)) || headers[0];
      const retainedHeader = headers.find(h => /retained heap/i.test(h));
      const shallowHeader = headers.find(h => /shallow heap/i.test(h));
      const percentHeader = headers.find(h => /%|percentage/i.test(h));
      const first = rows[0] || {};
      const topName = first[nameHeader] || "Not available";
      const topRetained = first[retainedHeader] || heapRetentionData?.[0]?.["Retained Heap Size"] || "Not available";
      const topPercent = first[percentHeader] || heapRetentionData?.[0]?.["Retained Heap, %"] || "Not available";
      return <>
        <section className="heap-dashboard-section"><h2>Dominator Tree Analysis</h2><p className="heap-section-subtitle">Objects that retain the largest amount of heap memory.</p>
          <div className="heap-kpi-grid heap-dominator-kpis">
            {[ ["Dominator Entries",heapDominatorData?.rows?.length ?? 0], ["Top Retained Heap",retainedHeader ? first[retainedHeader] : formatHeapBytes(topRetained)], ["Top Dominator",topName], ["Heap Share",topPercent] ].map(([label,value])=><article className="heap-kpi-card" key={label}><span>{label}</span><strong>{value ?? "Not available"}</strong></article>)}
          </div>
        </section>
        <section className="heap-dashboard-section"><h2>Top 10 Dominator Objects</h2>
          {rows.length ? <div className="heap-dashboard-table-wrap"><table className="heap-dashboard-table"><thead><tr><th>#</th><th>Dominator Object / Class</th><th>Shallow Heap</th><th>Retained Heap</th><th>Heap Share</th></tr></thead><tbody>{rows.map((row,i)=><tr key={i}><td>{i+1}</td><td>{row[nameHeader] || Object.values(row)[0] || "N/A"}</td><td>{row[shallowHeader] || "Not available"}</td><td>{row[retainedHeader] || "Not available"}</td><td>{row[percentHeader] || "Not available"}</td></tr>)}</tbody></table></div> : <p className="empty-message">Dominator Tree data is not available.</p>}
        </section>
        <section className="heap-key-finding"><h3>Key Finding</h3><p><strong>{topName}</strong> is the highest-ranked dominator{topRetained !== "Not available" ? ` and retains ${topRetained}` : ""}{topPercent !== "Not available" ? ` (${topPercent} of the heap)` : ""}. Review its references in MAT before concluding that it represents a memory leak.</p></section>
      </>;
    })()}

    <div className="heap-dashboard-footer"><span>HEAP ANALYSER</span><span>Heap Dump Analysis Report</span><button type="button" className="primary-button" onClick={handleHeapGeneratePdf}>Download Heap Analysis PDF</button></div>
  </div>
)}

    </section>
)}

        {result && (
          <section
            className="analysis-report"
            id="thread-detail-report"
          >
            <div className="report-heading">
              <div>
                <h2>Thread Dump Analysis Report</h2>
                <p>Summary of the uploaded thread dump.</p>
                <p className="report-file-name"><strong>Thread dump file:</strong> {file?.name || "Not available"}</p>
              </div>

              <div className="report-actions">
                <span className="report-status">Analysis complete</span>

                <button
                  type="button"
                  className="primary-button"
                  onClick={() => handleGeneratePdf("analysis")}
                >
                  Download Thread Dump Analysis PDF
                </button>

                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => handleGeneratePdf("summary")}
                >
                  Download Thread Count Summary PDF
                </button>
              </div>
            </div>

            <section
              className="report-section summary-section"
              id="summary"
            >
              <div className="section-heading">
                <h2>Thread Count Summary</h2>
                <p>
                  Overview of thread counts and the current thread states.
                </p>
              </div>

              <div className="summary-layout">
                <div className="summary-cards">
                  {summaryStates.map((state) => (
                    <article className="summary-card" key={state.key}>
                      <span className="summary-label">{state.label}</span>
                      <strong>{getStateCount(state.key)}</strong>

                      <button
                        type="button"
                        className="view-details-button"
                        onClick={() => setSelectedState(state.key)}
                      >
                        View Details
                      </button>
                    </article>
                  ))}

                  <article className="summary-card">
                    <span className="summary-label">Total Threads</span>
                    <strong>{totalThreads}</strong>
                  </article>

                  <article className="summary-card">
                    <span className="summary-label">Daemon Threads</span>
                    <strong>{daemonCount}</strong>
                  </article>

                  <article className="summary-card">
                    <span className="summary-label">Non-Daemon Threads</span>
                    <strong>{nonDaemonCount}</strong>
                  </article>

                  <article className="summary-card">
                    <span className="summary-label">Unknown Threads</span>
                    <strong>{unknownThreads}</strong>
                  </article>

                  <article className="summary-card">
                    <span className="summary-label">Deadlock Status</span>
                    <strong>
                      {result?.deadlockDetected ? "Detected" : "Not detected"}
                    </strong>
                  </article>
                </div>

                <div className="state-chart-panel" id="state-distribution">
                  <h3>Thread State Distribution</h3>

                  <div
                    className="state-pie-chart"
                    role="img"
                    aria-label="Pie chart showing thread state distribution"
                    style={{ background: "#ffffff" }}
                  >
                    <svg
                      className="state-pie-slices"
                      viewBox="0 0 200 200"
                      aria-hidden="true"
                    >
                      {(() => {
                        let startAngle = -90;
                        return summaryStates.map((state) => {
                          const count = getStateCount(state.key);
                          if (pieTotal <= 0 || count <= 0) return null;
                          const sweep = (count / pieTotal) * 360;
                          const endAngle = startAngle + sweep;
                          const toPoint = (angle) => ({
                            x: 100 + 100 * Math.cos((angle * Math.PI) / 180),
                            y: 100 + 100 * Math.sin((angle * Math.PI) / 180),
                          });
                          const start = toPoint(startAngle);
                          const end = toPoint(endAngle);
                          const largeArc = sweep > 180 ? 1 : 0;
                          const path = sweep >= 359.999
                            ? "M 100 100 m -100 0 a 100 100 0 1 0 200 0 a 100 100 0 1 0 -200 0"
                            : `M 100 100 L ${start.x} ${start.y} A 100 100 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
                          startAngle = endAngle;
                          return (
                            <path
                              key={state.key}
                              d={path}
                              fill={STATE_COLORS[state.key]}
                              stroke="#ffffff"
                              strokeWidth="1.5"
                            />
                          );
                        });
                      })()}
                    </svg>
                    {summaryStates.map((state) => {
                      const count = getStateCount(state.key);
                      const percentage =
                        pieTotal > 0 ? (count / pieTotal) * 100 : 0;

                      if (percentage === 0) {
                        return null;
                      }

                      const previousCounts = summaryStates
                        .slice(
                          0,
                          summaryStates.findIndex(
                            (item) => item.key === state.key
                          )
                        )
                        .reduce((sum, item) => sum + getStateCount(item.key), 0);

                      const angle =
                        ((previousCounts + count / 2) / pieTotal) * 360 - 90;

                      const radius = 35;
                      const x = 50 + radius * Math.cos((angle * Math.PI) / 180);
                      const y = 50 + radius * Math.sin((angle * Math.PI) / 180);
                      return (
                        <span
                          key={state.key}
                          className="pie-percentage-label"
                          style={{
                            left: `${x}%`,
                            top: `${y}%`,
                          }}
                        >
                          {Math.round(percentage)}%
                        </span>
                      );
                    })}
                  </div>

                  <div className="chart-legend">
                    {summaryStates.map((state) => (
                      <div className="legend-item" key={state.key}>
                        <span
                          className="legend-color"
                          style={{
                            backgroundColor: STATE_COLORS[state.key],
                          }}
                        />
                        <span>{state.label}</span>
                        <strong>{getStateCount(state.key)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>

           {selectedState && (
             <div
               className="thread-modal-overlay"
               onClick={() => setSelectedState(null)}
             >
               <section
                 className="thread-modal"
                 role="dialog"
                 aria-modal="true"
                 aria-labelledby="thread-modal-title"
                 onClick={(event) => event.stopPropagation()}
               >
                 <div className="thread-modal-header">
                   <div>
                     <h2 id="thread-modal-title">
                       {selectedState.replaceAll("_", " ")} Threads
                     </h2>
                     <p>
                       Threads found: {selectedStateThreads.length}
                     </p>
                   </div>

                   <button
                     type="button"
                     className="modal-close-button"
                     onClick={() => setSelectedState(null)}
                   >
                     &times;
                   </button>
                 </div>

                 <div className="thread-modal-content">
                   {selectedStateThreads.length > 0 ? (
                     selectedStateThreads.map(renderThread)
                   ) : (
                     <p className="empty-message">
                       No threads found in this state.
                     </p>
                   )}
                 </div>
               </section>
             </div>
           )}
       {selectedThreadGroup && (
         <div
           className="thread-modal-overlay"
           onClick={() => setSelectedThreadGroup(null)}
         >
           <section
             className="thread-modal"
             role="dialog"
             aria-modal="true"
             aria-labelledby="group-modal-title"
             onClick={(event) => event.stopPropagation()}
           >
             <div className="thread-modal-header">
               <div>
                 <h2 id="group-modal-title">
                   {selectedThreadGroup.groupName || "Unknown"}
                 </h2>
                 <p>
                   Threads found: {selectedGroupThreads.length}
                 </p>
               </div>

               <button
                 type="button"
                 className="modal-close-button"
                 onClick={() => setSelectedThreadGroup(null)}
               >
                 &times;
               </button>
             </div>

             <div className="thread-modal-content">
               {selectedGroupThreads.length > 0 ? (
                 selectedGroupThreads.map(renderThread)
               ) : (
                 <p className="empty-message">
                   No thread details are available for this group.
                 </p>
               )}
             </div>
           </section>
         </div>
       )}
   {selectedMethod && (
     <div
       className="thread-modal-overlay"
       onClick={() => setSelectedMethod(null)}
     >
       <section
         className="thread-modal"
         role="dialog"
         aria-modal="true"
         aria-labelledby="method-modal-title"
         onClick={(event) => event.stopPropagation()}
       >
         <div className="thread-modal-header">
           <div>
             <h2 id="method-modal-title">
               Related Threads
             </h2>
             <p>
               Method: {selectedMethod}
             </p>
             <p>
               Threads found: {selectedMethodThreads.length}
             </p>
           </div>

           <button
             type="button"
             className="modal-close-button"
             onClick={() => setSelectedMethod(null)}
           >
             &times;
           </button>
         </div>

         <div className="thread-modal-content">
           {selectedMethodThreads.length > 0 ? (
             selectedMethodThreads.map(renderThread)
           ) : (
             <p className="empty-message">
               No threads found containing this method in their stack traces.
             </p>
           )}
         </div>
       </section>
     </div>
   )}



<section className="report-section" id="thread-group-summary">
  <div className="section-heading">
    <h2>Thread Group Summary</h2>
    <p>Thread distribution and state counts by group.</p>
  </div>

  {threadGroups.length > 0 ? (
    <div className="thread-group-layout">
      <div className="thread-group-chart-wrap">
        <div
          className="thread-group-chart"
          role="img"
          aria-label={`Thread group distribution: ${groupTotal} threads`}
          style={{ background: groupChartGradient }}
        >
          <div className="thread-group-chart-hole">
            <strong>{groupTotal}</strong>
            <span>Threads</span>
          </div>
        </div>
      </div>

      <div className="thread-group-table-wrap">
        <table className="thread-group-table">
          <thead>
            <tr>
              <th>Legends</th>
              <th>Thread Group</th>
              <th>Count</th>
              <th>States</th>
            </tr>
          </thead>

          <tbody>
            {(showAllThreadGroups
              ? threadGroups
              : threadGroups.slice(0, 4)
            ).map((group, index) => (

<tr
  key={`${group.groupName || "Unknown"}-${index}`}
  className="thread-group-row"
  onClick={() => setSelectedThreadGroup(group)}
  title="Click to view threads in this group"
>

                <td>
                  <span
                    className="thread-group-color"
                    style={{
                      backgroundColor:
                        groupColors[index % groupColors.length],
                    }}
                  />
                </td>

                <td>
                  {group.groupName || "Unknown"}
                </td>

                <td>
                  {Number(group.threadCount) || 0}
                </td>

                <td className="thread-group-states">
                  <span>
                    A: {Number(group.activeCount) || 0}
                  </span>
                  <span>
                    I: {Number(group.idleCount) || 0}
                  </span>
                  <span>
                    B: {Number(group.blockedCount) || 0}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="thread-group-state-note">
          A = Active · I = Idle · B = Blocked
        </p>

        {threadGroups.length > 4 && (
          <button
            type="button"
            className="thread-group-show-all"
            onClick={() =>
              setShowAllThreadGroups((previous) => !previous)
            }
          >
            {showAllThreadGroups
              ? "Show fewer thread groups"
              : "Show all thread groups"}
          </button>
        )}
      </div>
    </div>
  ) : (
    <p className="empty-message">
      Thread group data is not available in the backend response.
    </p>
  )}
</section>



            <section className="report-section" id="daemon-analysis">
              <div className="section-heading">
                <h2>Daemon and Non-Daemon Threads</h2>
                <p>Review threads by daemon classification.</p>
              </div>

              <div className="daemon-analysis-layout">
                <div className="daemon-count-cards">
                <div className={`daemon-count-card daemon-count-card--daemon${selectedThreadType === "DAEMON" ? " is-selected" : ""}`}>
                  <span className="daemon-card-icon" aria-hidden="true">⚙</span>
                  <span className="daemon-count-label">Daemon Threads</span>
                  <strong>{daemonCount}</strong>
                  <span className="daemon-card-description">Background service threads</span>
                  <button
                    type="button"
                    className="daemon-view-details-button"
                    onClick={() => {
                      setSelectedThreadType("DAEMON");
                      setShowThreadDetails(true);
                    }}
                  >
                    View Details
                  </button>
                </div>

                <div className={`daemon-count-card daemon-count-card--non-daemon${selectedThreadType === "NON_DAEMON" ? " is-selected" : ""}`}>
                  <span className="daemon-card-icon" aria-hidden="true">⚙</span>
                  <span className="daemon-count-label">Non-Daemon Threads</span>
                  <strong>{nonDaemonCount}</strong>
                  <span className="daemon-card-description">User application threads</span>
                  <button
                    type="button"
                    className="daemon-view-details-button"
                    onClick={() => {
                      setSelectedThreadType("NON_DAEMON");
                      setShowThreadDetails(true);
                    }}
                  >
                    View Details
                  </button>
                </div>
              </div>

              <div className="daemon-chart-panel">
                  <h3>Thread Classification</h3>
                  <div
                    className="daemon-donut-chart"
                    style={daemonChartStyle}
                    role="img"
                    aria-label={`Daemon: ${daemonCount}; Non-Daemon: ${nonDaemonCount}`}
                  >
                    <div className="daemon-donut-hole">
                      <strong>{daemonChartTotal}</strong>
                      <span>Total threads</span>
                    </div>
                  </div>
                  <div className="daemon-chart-legend">
                    <div className="daemon-chart-legend-item">
                      <span className="daemon-chart-legend-dot daemon-dot--daemon" />
                      <span>Daemon</span>
                      <strong>{daemonCount}</strong>
                    </div>
                    <div className="daemon-chart-legend-item">
                      <span className="daemon-chart-legend-dot daemon-dot--non-daemon" />
                      <span>Non-Daemon</span>
                      <strong>{nonDaemonCount}</strong>
                    </div>
                  </div>
                </div>
              </div>

              {showThreadDetails && (
                <div className="daemon-thread-results" aria-live="polite">
                  <div className="daemon-thread-results-heading">
                    <h3>{selectedThreadType === "DAEMON" ? "Daemon Threads" : "Non-Daemon Threads"} ({selectedThreads.length} details)</h3>
                    <button
                      type="button"
                      className="daemon-hide-details-button"
                      onClick={() => setShowThreadDetails(false)}
                    >
                      Hide details
                    </button>
                  </div>
                  {selectedThreads.length > 0 ? (
                    <div className="daemon-details-table-wrap">
                      <table className="daemon-details-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Thread Name</th>
                            <th>Thread ID</th>
                            <th>State</th>
                            <th>Priority</th>
                            <th>Stack Trace</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedThreads.map((thread, index) => {
                            const traceKey = `${selectedThreadType}-${thread?.id ?? index}-${index}`;
                            const traceIsOpen = selectedStackTraceKey === traceKey;
                            return (
                              <Fragment key={traceKey}>
                                <tr>
                                  <td>{index + 1}</td>
                                  <td className="daemon-details-thread-name">{getThreadName(thread)}</td>
                                  <td>{thread?.id ?? "N/A"}</td>
                                  <td>
                                    <span className={`daemon-state-badge state-${String(thread?.state ?? "UNKNOWN").toLowerCase().replaceAll("_", "-")}`}>
                                      {String(thread?.state ?? "UNKNOWN").replaceAll("_", " ")}
                                    </span>
                                  </td>
                                  <td>{thread?.priority ?? "N/A"}</td>
                                  <td>
                                    <button
                                      type="button"
                                      className="daemon-stack-toggle"
                                      onClick={() => setSelectedStackTraceKey(traceIsOpen ? null : traceKey)}
                                    >
                                      {traceIsOpen ? "Hide Stack Trace" : "View Stack Trace"}
                                    </button>
                                  </td>
                                </tr>
                                {traceIsOpen && (
                                  <tr className="daemon-stack-trace-row">
                                    <td colSpan={6}>
                                      <pre className="daemon-stack-trace-content">{getStackTrace(thread) || "No stack trace available for this thread."}</pre>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="empty-message">
                      No thread details available for this selection.
                    </p>
                  )}
                </div>
              )}
            </section>

            <section className="report-section" id="cpu-analysis">
              <div className="section-heading">
                <h2>CPU Consuming Threads</h2>
                <p>Threads identified by the backend as CPU consumers.</p>
              </div>

            <div className="cpu-table-wrapper">
              <table className="cpu-thread-table">
                <thead>
                  <tr>
                    <th>Thread</th>
                    <th>CPU consuming thread's stacktrace</th>
                  </tr>
                </thead>

                <tbody>
                  {(cpuThreads.length > 0 ? cpuThreads : allThreads).length > 0 ? (
                    (cpuThreads.length > 0 ? cpuThreads : allThreads).map((thread, index) => {
                      const fullStackTrace = getStackTrace(thread);
                      const stackLines = fullStackTrace.split("\n");
                      const stackTracePreview = stackLines.slice(0, 4).join("\n");
                      const nativeId =
                        thread?.nativeThreadId ??
                        thread?.nativeId ??
                        thread?.nid ??
                        "Not available";

                      return (
                        <tr key={`cpu-${thread?.id ?? nativeId ?? index}`}>
                          <td className="cpu-thread-identity">
                            <strong>{getThreadName(thread)}</strong>
                            <p>nativeId: {nativeId}</p>
                          </td>
                          <td className="cpu-stack-cell">
                            <div className="cpu-stack-preview">
                              {thread?.state && (
                                <div>java.lang.Thread.State: {String(thread.state).replaceAll("_", " ")}</div>
                              )}
                              <pre>{stackTracePreview}</pre>
                              {stackLines.length > 4 && (
                                <span className="cpu-stack-ellipsis">...</span>
                              )}
                            </div>
                            <details className="cpu-complete-stacktrace">
                              <summary>See complete stacktrace</summary>
                              <pre className="stack-trace">{fullStackTrace}</pre>
                            </details>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr className="cpu-no-data-row">
                      <td colSpan={2}>
                        No thread records were returned by the analysis response.
                      </td>
                    </tr>
                  )}

                  <tr className="cpu-jvm-summary-row">
                    <td>{allThreads.length} JVM threads</td>
                    <td>
                      {allThreads.length > 0 ? (
                        <details className="cpu-complete-stacktrace">
                          <summary>See complete stacktrace</summary>
                          <div className="cpu-all-stacktraces">
                            {allThreads.map((thread, index) => (
                              <div className="cpu-all-stacktrace-item" key={`jvm-stack-${thread?.id ?? index}`}>
                                <strong>{getThreadName(thread)}</strong>
                                <pre className="stack-trace">{getStackTrace(thread)}</pre>
                              </div>
                            ))}
                          </div>
                        </details>
                      ) : (
                        <span className="cpu-stack-unavailable">No thread details were returned.</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            </section>

            <section className="report-section" id="blocked-transitive-graphs">
              <div className="section-heading">
                <h2>Blocked Thread – Transitive Graph</h2>
                <p>Lock relationships inferred from monitor IDs in the uploaded thread stack traces.</p>
              </div>
              {blockedThreads.length > 0 ? (
                <div className="transitive-graph-grid">
                  {[1, 2].map((graphNumber) => {
                    const relationships = lockRelationships.filter(({ from, to }) =>
                      String(to?.state ?? "").toUpperCase() === "BLOCKED" || String(from?.state ?? "").toUpperCase() === "BLOCKED"
                    ).slice((graphNumber - 1) * 8, graphNumber * 8);
                    return (
                      <article className="transitive-graph-card" key={graphNumber}>
                        <h3>Blocking relationship graph {graphNumber}</h3>
                        <RelationshipGraph relationships={relationships} onSelectThread={(thread) => setSelectedThreadGroup({ groupName: getThreadName(thread), threads: [thread] })} emptyMessage={graphNumber === 1 ? "No matching lock-owner relationship could be inferred from the captured stack traces." : "No additional lock relationships are available for a second graph."} />
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="empty-message">No blocked threads were identified in this dump.</p>
              )}
            </section>

            <section className="report-section" id="gc-analysis">
              <div className="section-heading">
                <h2>GC-Related Threads</h2>
                <p>Threads identified by the backend as GC-related.</p>
              </div>

              {gcThreads.length > 0 ? (
                <article className="gc-summary-card">
                  <div className="gc-summary-icon" aria-hidden="true">GC</div>
                  <strong className="gc-summary-count">{gcThreads.length}</strong>
                  <span className="gc-summary-label">GC threads</span>
                  <button
                    type="button"
                    className="gc-view-details-button"
                    onClick={() => setSelectedThreadGroup({ groupName: "GC Consuming Threads", threads: gcThreads })}
                  >
                    View Details
                  </button>
                </article>
              ) : (
                <p className="empty-message">
                  No GC-related threads were identified.
                </p>
              )}
            </section>



<section className="report-section" id="most-used-methods">
  <div className="section-heading">
    <h2>Most Used Methods</h2>
    <p>
      Methods found most frequently in captured thread stack traces.
      These counts are not actual runtime execution counts.
    </p>
  </div>

  {methodFrequency.length > 0 ? (
    <>
      <div className="method-table-wrapper">
        <table className="method-frequency-table">
          <thead>
            <tr>
              <th>Thread Count</th>
              <th>Method</th>
              <th>Percentage</th>
            </tr>
          </thead>

          <tbody>
            {(showAllMethods
              ? methodFrequency
              : methodFrequency.slice(0, 5)
            ).map(([method, count]) => {
             const totalThreads = allThreads.length;
             const methodThreadCount = getMethodThreadCount(method);

             const percentage = totalThreads > 0
               ? (methodThreadCount / totalThreads) * 100
               : 0;

              return (
                <tr key={method}>
                <td>{methodThreadCount} threads</td>

                  <td>
                    <div className="method-table-name">
                      {method}
                    </div>
                    <button
                      type="button"
                      className="method-stack-link"
                      onClick={() => setSelectedMethod(method)}
                    >
                      click here
                    </button>
                    <span className="method-stack-hint">
                      {" "}to see stack trace
                    </span>
                  </td>

                  <td>
                    <div className="method-percentage">
                      <span>{percentage.toFixed(1)}%</span>
                      <div className="method-percentage-track">
                        <div
                          className="method-percentage-fill"
                          style={{
                            width: `${Math.min(percentage, 100)}%`
                          }}
                        />
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {methodFrequency.length > 5 && (
        <button
          type="button"
          className="show-all-methods-button"
          onClick={() => setShowAllMethods((previous) => !previous)}
        >
          {showAllMethods ? "Show fewer methods <<" : "Show all methods >>"}
        </button>
      )}
    </>
  ) : (
    <p className="empty-message">
      No method frequency data is available for this thread dump.
    </p>
  )}
</section>


            <section className="report-section" id="deadlocks">
              <div className="section-heading">
                <h2>Deadlock Analysis</h2>
                <p>Deadlock detection result returned by the backend.</p>
              </div>

              <article className={`deadlock-status-banner ${result?.deadlockDetected ? "is-detected" : "is-clear"}`}>
                <div className="deadlock-status-icon" aria-hidden="true">{result?.deadlockDetected ? "!" : "✓"}</div>
                <div>
                  <span className="summary-label">Deadlock Status</span>
                  <strong>{result?.deadlockDetected ? "Detected" : "Not detected"}</strong>
                  <p>
                    {result?.deadlockDetected
                      ? `${deadlockedThreadDetails.length} identified thread${deadlockedThreadDetails.length === 1 ? " is" : "s are"} involved in the reported deadlock.`
                      : "No deadlock was reported for this thread dump."}
                  </p>
                </div>
              </article>

              {deadlockedThreadDetails.length > 0 ? (
                <div className="deadlock-thread-list">
                  {deadlockedThreadDetails.map((thread, index) => {
                    const ownerRelationship = lockRelationships.find(
                      ({ to }) => getThreadName(to) === getThreadName(thread)
                    );
                    return (
                      <article className="deadlock-thread-card" key={`${thread?.id ?? "deadlocked"}-${index}`}>
                        <div className="deadlock-thread-details">
                          <div className="deadlock-thread-title-row">
                            <h3>{getThreadName(thread)}</h3>
                            <span className={`state-badge state-${String(thread?.state ?? "UNKNOWN").toLowerCase().replaceAll("_", "-")}`}>
                              {String(thread?.state ?? "UNKNOWN").replaceAll("_", " ")}
                            </span>
                          </div>
                          <dl className="deadlock-metadata-list">
                            <div><dt>Thread ID</dt><dd>{thread?.id ?? "N/A"}</dd></div>
                            <div><dt>Priority</dt><dd>{thread?.priority ?? "N/A"}</dd></div>
                            <div><dt>Daemon</dt><dd>{String(thread?.daemon ?? thread?.isDaemon ?? "N/A")}</dd></div>
                            <div><dt>Native ID</dt><dd>{thread?.nativeThreadId ?? "N/A"}</dd></div>
                            <div><dt>State</dt><dd>{String(thread?.state ?? "UNKNOWN").replaceAll("_", " ")}</dd></div>
                            <div><dt>Lock Owner</dt><dd>{ownerRelationship ? `${getThreadName(ownerRelationship.from)} (ID: ${ownerRelationship.from?.id ?? "N/A"})` : "Not available in dump"}</dd></div>
                          </dl>
                        </div>
                        <div className="deadlock-stack-panel">
                          <h4>Stack Trace</h4>
                          <pre>{getStackTrace(thread)}</pre>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : result?.deadlockDetected ? (
                <p className="empty-message">
                  Deadlock detected, but detailed thread information is unavailable.
                </p>
              ) : (
                <p className="empty-message">
                  No deadlocked threads detected.
                </p>
              )}
            </section>

            <section className="report-section" id="deadlock-transitive-graphs">
              <div className="section-heading">
                <h2>Dead-Locked Thread – Transitive Graph</h2>
                <p>Relationships are shown only when lock ownership can be matched in the supplied stack traces.</p>
              </div>
              <div className="transitive-graph-grid">
                {[1, 2].map((graphNumber) => {
                  const relationships = deadlockRelationships.slice((graphNumber - 1) * 8, graphNumber * 8);
                  return (
                    <article className="transitive-graph-card" key={graphNumber}>
                      <h3>Blocking relationship graph {graphNumber}</h3>
                      <RelationshipGraph relationships={relationships} onSelectThread={(thread) => setSelectedThreadGroup({ groupName: getThreadName(thread), threads: [thread] })} emptyMessage={result?.deadlockDetected ? "The backend reports a deadlock, but matching lock-owner edges are not available in the captured stack traces." : "No deadlock relationships to display."} />
                    </article>
                  );
                })}
              </div>
            </section>

            <section className="report-section" id="call-tree">
              <div className="section-heading">
                <h2>Call Tree</h2>
                <p>Stack frames grouped under each thread. This is a stack-derived view, not a runtime call profiler.</p>
              </div>
              {callTreeThreads.length > 0 ? (
                <div className="call-tree-list">
                  {callTreeThreads.map((thread, index) => {
                    const frames = normalizeStackTrace(thread).split("\n").slice(0, 8);
                    return (
                      <details className="call-tree-thread" key={`${thread?.id ?? getThreadName(thread)}-${index}`} open={index === 0}>
                        <summary>{getThreadName(thread)} — {String(thread?.state ?? "UNKNOWN").replaceAll("_", " ")}</summary>
                        <ol>{frames.map((frame, frameIndex) => <li key={`${frame}-${frameIndex}`}><code>{frame}</code></li>)}</ol>
                      </details>
                    );
                  })}
                </div>
              ) : (
                <p className="empty-message">No stack frames are available to build a call tree.</p>
              )}
            </section>

            <section className="report-section" id="identical-stack-traces">
              <div className="section-heading">
                <h2>Identical Stack Trace Threads</h2>
                <p>Threads are grouped when their captured stack traces match exactly after whitespace normalization.</p>
              </div>
              {identicalStackGroups.length > 0 ? (
                <>
                  <div className="identical-stack-chart" role="img" aria-label="Thread counts for identical stack trace groups">
                    {identicalStackGroups.slice(0, 10).map((group, index) => (
                      <div className="identical-stack-bar-item" key={group.trace}>
                        <span className="identical-stack-count">{group.threads.length}</span>
                        <div className="identical-stack-bar-track"><div className="identical-stack-bar" style={{ height: `${Math.max(6, (group.threads.length / identicalStackGroups[0].threads.length) * 100)}%` }} /></div>
                        <span className="identical-stack-label">Stack {index + 1}</span>
                      </div>
                    ))}
                  </div>
                  <div className="identical-stack-groups">
                    {identicalStackGroups.map((group, index) => (
                      <article className="identical-stack-group" key={group.trace}>
                        <h3>{group.threads.length} threads share stack trace {index + 1}</h3>
                        <p>{group.threads.map(getThreadName).join(", ")}</p>
                        <details><summary>View grouped stack trace</summary><pre>{group.trace}</pre></details>
                      </article>
                    ))}
                  </div>
                </>
              ) : (
                <p className="empty-message">No identical stack-trace groups were found in this dump.</p>
              )}
            </section>
          </section>
        )}




        {!memoryFile && !heapFile && (
        <section className="report-section" id="history">
          <div className="section-heading">
            <h2>Analysis History</h2>
            <p>View previously saved analysis records.</p>
          </div>

          <button
            type="button"
            className="secondary-button"
            onClick={loadHistory}
            disabled={historyLoading}
          >
            {historyLoading ? "Loading History..." : "Load History"}
          </button>

          {historyError && <p className="error">{historyError}</p>}

          {historyRequested && history.length === 0 && !historyLoading && (
            <p className="empty-message">No history records found.</p>
          )}

          {history.map((item, index) => (
            <article
              className="history-item"
              key={item?.id ?? item?.analysisId ?? index}
            >
              <h3>
                Analysis #{item?.id ?? item?.analysisId ?? index + 1}
              </h3>

              <p>
                <strong>Total Threads:</strong>{" "}
                {item?.totalThreads ?? "N/A"}
              </p>

              <p>
                <strong>Daemon Threads:</strong>{" "}
                {item?.daemonThreads ?? "N/A"}
              </p>

              <p>
                <strong>Non-Daemon Threads:</strong>{" "}
                {item?.nonDaemonThreads ?? "N/A"}
              </p>

              <p>
                <strong>Deadlock Detected:</strong>{" "}
                {item?.deadlockDetected == null
                  ? "N/A"
                  : item.deadlockDetected
                    ? "Yes"
                    : "No"}
              </p>

              <p>
                <strong>Created At:</strong>{" "}
                {item?.createdAt ??
                  item?.analysisDate ??
                  item?.timestamp ??
                  "N/A"}
              </p>
            </article>
          ))}
        </section>
        )}

        <footer className="page-footer">
          ThreadViewer · Java Thread Dump Analysis Tool
        </footer>
      </main>
    </div>
  );
}

export default App;
