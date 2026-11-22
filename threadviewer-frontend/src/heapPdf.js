import { jsPDF } from "jspdf";

const C = {
  navy: [17, 48, 91],
  blue: [39, 126, 195],
  teal: [35, 166, 164],
  orange: [244, 157, 54],
  purple: [137, 99, 194],
  green: [45, 153, 104],
  red: [197, 77, 77],
  ink: [31, 48, 70],
  muted: [100, 119, 141],
  line: [215, 226, 238],
  pale: [241, 247, 252],
  white: [255, 255, 255],
};
const M = 14;
const W = 210;
const H = 297;
const CW = W - 2 * M;

function clean(v, fallback = "Not available") {
  return v === null || v === undefined || v === "" ? fallback : String(v);
}
function keyNorm(v) {
  return String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function numericCount(value) {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
function isAggregateClass(value) {
  const name = String(value ?? "").replace(/\s+/g, " ").trim();
  return /^(?:total\s*:|all\s+objects?\b|objects?\s+total\b)/i.test(name);
}
function classLabel(value) {
  return String(value ?? "Unknown class")
    .replace(/\s+/g, " ")
    .replace(/\s*all\s+objects?\s*$/i, "")
    .trim() || "Unknown class";
}
function findExactHeader(headers, predicate) {
  return headers.find(h => predicate(String(h).toLowerCase().replace(/\s+/g, " ").trim()));
}
function valueOf(row, aliases) {
  if (!row || typeof row !== "object") return undefined;
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const found = keys.find(k => keyNorm(k) === keyNorm(alias));
    if (found !== undefined) return row[found];
  }
  return undefined;
}
function bytes(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const s = String(v).trim().replace(/,/g, "");
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  const unit = s.toLowerCase().match(/(kb|kib|mb|mib|gb|gib|bytes?|b)\b/);
  if (!unit) return n;
  const u = unit[1];
  if (u.startsWith("g")) return n * 1024 * 1024 * 1024;
  if (u.startsWith("m")) return n * 1024 * 1024;
  if (u.startsWith("k")) return n * 1024;
  return n;
}
function formatBytes(v) {
  const n = bytes(v);
  if (!n && (v === null || v === undefined || v === "")) return "Not available";
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(2)} KB`;
  return `${Math.round(n).toLocaleString("en-US")} B`;
}
function fileSafe(v) {
  return String(v || "heap-dump").replace(/\.[^.]+$/, "").replace(/[^a-z0-9-_]+/gi, "-").replace(/^-+|-+$/g, "") || "heap-dump";
}
function drawHeader(doc, pageLabel) {
  doc.setFillColor(...C.navy);
  doc.rect(0, 0, W, 30, "F");
  doc.setFillColor(...C.blue);
  doc.roundedRect(M, 8, 8, 14, 1.5, 1.5, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  doc.setTextColor(...C.white);
  doc.text("HEAP ANALYSER", M + 13, 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Memory Diagnostic Report", M + 13, 21);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(174, 224, 205);
  doc.text("COMPLETED", W - M, 16, { align: "right" });
  doc.setTextColor(...C.muted);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.text(pageLabel, W - M, 35, { align: "right" });
}
function footer(doc, page) {
  doc.setDrawColor(...C.line);
  doc.line(M, 284, W - M, 284);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...C.navy);
  doc.text("HEAP ANALYSER", M, 290);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...C.muted);
  doc.text("Heap Dump Analysis Report", M + 34, 290);
  doc.text(`Page ${page} of 2`, W - M, 290, { align: "right" });
}
function sectionTitle(doc, title, subtitle, y) {
  doc.setFillColor(...C.blue);
  doc.roundedRect(M, y - 5, 2, 8, 0.8, 0.8, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...C.navy);
  doc.text(title, M + 5, y + 1);
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...C.muted);
    doc.text(subtitle, M + 5, y + 7);
  }
}
function drawCard(doc, x, y, w, h, label, value, accent = C.blue) {
  doc.setFillColor(250, 252, 255);
  doc.setDrawColor(...C.line);
  doc.roundedRect(x, y, w, h, 2, 2, "FD");
  doc.setFillColor(...accent);
  doc.roundedRect(x, y, 1.8, h, 0.8, 0.8, "F");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(...C.muted);
  doc.text(label, x + 4, y + 6);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(String(value).length > 17 ? 9 : 12);
  doc.setTextColor(...C.ink);
  const lines = doc.splitTextToSize(clean(value), w - 8).slice(0, 2);
  doc.text(lines, x + 4, y + 14);
}
function drawPie(doc, data, cx, cy, r, totalValue) {
  const positive = data.filter(d => d.value > 0);
  const sum = positive.reduce((a, b) => a + b.value, 0);
  if (!sum) {
    doc.setFont("helvetica", "italic"); doc.setFontSize(8); doc.setTextColor(...C.muted);
    doc.text("Histogram data unavailable", cx, cy, { align: "center" });
    return;
  }
  const palette = [C.blue, C.teal, C.orange, C.purple, C.green, [130, 145, 162]];
  let angle = -Math.PI / 2;
  positive.forEach((item, idx) => {
    const next = angle + (item.value / sum) * Math.PI * 2;
    const steps = Math.max(2, Math.ceil((next - angle) / (Math.PI * 2) * 72));
    doc.setFillColor(...palette[idx % palette.length]);
    for (let j = 0; j < steps; j++) {
      const a1 = angle + (next - angle) * j / steps;
      const a2 = angle + (next - angle) * (j + 1) / steps;
      doc.triangle(cx, cy, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r,
        cx + Math.cos(a2) * r, cy + Math.sin(a2) * r, "F");
    }
    angle = next;
  });
  doc.setFillColor(...C.white);
  doc.circle(cx, cy, r * 0.48, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...C.navy);
  doc.text(formatBytes(totalValue), cx, cy - 1, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.text("Listed heap", cx, cy + 4, { align: "center" });
}
function drawLegend(doc, data, x, y, total) {
  const palette = [C.blue, C.teal, C.orange, C.purple, C.green, [130, 145, 162]];
  data.forEach((item, i) => {
    const yy = y + i * 8;
    doc.setFillColor(...palette[i % palette.length]);
    doc.roundedRect(x, yy - 2.5, 3, 3, 0.6, 0.6, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...C.ink);
    const pct = total ? (item.value / total * 100).toFixed(1) : "0.0";
    doc.text(doc.splitTextToSize(`${item.label}  ·  ${pct}%`, 70).slice(0, 1), x + 5, yy);
  });
}
function drawTable(doc, x, y, widths, headers, rows, rowHeight = 8, fontSize = 7) {
  const totalWidth = widths.reduce((a, b) => a + b, 0);
  doc.setFillColor(...C.navy);
  doc.roundedRect(x, y, totalWidth, 8, 1.5, 1.5, "F");
  let xx = x;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...C.white);
  headers.forEach((h, i) => {
    const lines = doc.splitTextToSize(h, widths[i] - 3).slice(0, 2);
    doc.text(lines, xx + 1.5, y + (lines.length > 1 ? 3 : 5.2));
    xx += widths[i];
  });
  let yy = y + 8;
  rows.forEach((row, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(239, 245, 251);
      doc.rect(x, yy, totalWidth, rowHeight, "F");
    }
    doc.setDrawColor(...C.line);
    doc.line(x, yy + rowHeight, x + totalWidth, yy + rowHeight);
    let cellX = x;
    row.forEach((value, col) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(fontSize);
      doc.setTextColor(...C.ink);
      const lines = doc.splitTextToSize(clean(value), widths[col] - 3).slice(0, 2);
      doc.text(lines, cellX + 1.5, yy + 4.8);
      cellX += widths[col];
    });
    yy += rowHeight;
  });
  return yy;
}
export function downloadHeapPdf({
  fileName, jobId, createdAt, overview, retention, components, histogram, dominator, suspects,
}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const sourceHistogram = Array.isArray(histogram) && histogram.length ? histogram :
    (Array.isArray(components) ? components : []);
  const histogramRows = sourceHistogram.filter(row => {
    const name = String(valueOf(row, ["Class Name", "Class", "Classname", "Name"]) ?? "");
    return name && !/^total\\s*:/i.test(name) && !/^all\\s+objects?/i.test(name);
  }).sort((a, b) => bytes(valueOf(b, ["Shallow Heap", "ShallowHeap"])) -
                    bytes(valueOf(a, ["Shallow Heap", "ShallowHeap"])));
  const topClasses = histogramRows.slice(0, 8);
  const histogramTotal = histogramRows.reduce((sum, row) => sum + bytes(valueOf(row, ["Shallow Heap", "ShallowHeap"])), 0);
  const pieTop = histogramRows.slice(0, 5).map(row => ({
    label: classLabel(valueOf(row, ["Class Name", "Class", "Classname", "Name"])),
    value: bytes(valueOf(row, ["Shallow Heap", "ShallowHeap"])),
  }));
  const pieTopTotal = pieTop.reduce((sum, item) => sum + item.value, 0);
  const remainder = Math.max(0, histogramTotal - pieTopTotal);
  if (remainder > 0) pieTop.push({ label: "Other classes", value: remainder });

  const usedHeapBytes = bytes(overview?.usedHeap);
  const dominatorRows = Array.isArray(dominator?.rows) ? dominator.rows : [];
  const headers = Array.isArray(dominator?.headers) ? dominator.headers : [];
  const nameHeader = findExactHeader(headers, h => /^(?:class name|object|object\s*\(.*\)|description|name)$/i.test(h))
    || headers.find(h => /class name|object|description|name/i.test(h)) || headers[0];
  const shallowHeader = findExactHeader(headers, h => /shallow heap/.test(h));
  const retainedHeader = findExactHeader(headers, h => /retained heap/.test(h));
  // A retained-heap byte column is NOT a percentage column. Require an explicit %/percent header.
  const percentHeader = findExactHeader(headers, h => /%|percent|percentage/.test(h));
  const topDominators = dominatorRows.slice(0, 10);
  const first = topDominators[0] || {};
  const topRetainedValue = retainedHeader ? first[retainedHeader] : undefined;
  const topRetainedBytes = bytes(topRetainedValue);
  const calculatedShare = usedHeapBytes > 0 && topRetainedBytes > 0
    ? `${(topRetainedBytes / usedHeapBytes * 100).toFixed(1)}%` : "Not available";
  const rawTopShare = percentHeader ? clean(first[percentHeader], "") : "";
  const topShare = rawTopShare && /%|percent/i.test(String(percentHeader))
    ? (String(rawTopShare).includes("%") ? rawTopShare : `${rawTopShare}%`)
    : calculatedShare;
  const topName = nameHeader ? clean(first[nameHeader]) : "Top dominator";
  const topRetained = topRetainedValue !== undefined ? formatBytes(topRetainedValue) : "Not available";

  // PAGE 1 — Overview and Histogram
  drawHeader(doc, "PAGE 1 · HEAP OVERVIEW");
  const dateText = createdAt && !Number.isNaN(new Date(createdAt).getTime())
    ? new Date(createdAt).toLocaleString() : "Not available";
  doc.setFillColor(...C.pale);
  doc.roundedRect(M, 39, CW, 11, 2, 2, "F");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(...C.ink);
  doc.text(`File: ${clean(fileName)}   |   Analysis: ${dateText}`, M + 4, 45.5);
  doc.text(`Job ID: ${clean(jobId)}`, W - M - 4, 45.5, { align: "right" });

  sectionTitle(doc, "Heap Overview", "Key metrics captured from the heap dump.", 59);
  const gap = 3;
  const cardW = (CW - gap * 3) / 4;
  const metrics = [
    ["Used Heap", clean(overview?.usedHeap), C.blue],
    ["Total Objects", clean(overview?.totalObjects), C.green],
    ["Total Classes", clean(overview?.totalClasses), C.orange],
    ["GC Roots", clean(overview?.gcRoots), C.teal],
  ];
  metrics.forEach((m, i) => drawCard(doc, M + i * (cardW + gap), 68, cardW, 24, m[0], m[1], m[2]));

  sectionTitle(doc, "Histogram Analysis", "Class-wise shallow heap distribution. Aggregate rows are excluded.", 108);
  const histCards = [
    ["Classes", histogramRows.length, C.blue],
    ["Objects", histogramRows.reduce((sum, row) => sum + numericCount(valueOf(row, ["Objects", "Number of Objects"])), 0).toLocaleString("en-US"), C.teal],
    ["Listed Shallow Heap", formatBytes(histogramTotal), C.orange],
  ];
  const smallW = (CW - 6) / 3;
  histCards.forEach((m, i) => drawCard(doc, M + i * (smallW + 3), 118, smallW, 20, m[0], m[1], m[2]));

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...C.navy);
  doc.text("Shallow Heap Share by Class", M, 150);
  drawPie(doc, pieTop, M + 30, 174, 19, histogramTotal);
  drawLegend(doc, pieTop, M + 68, 159, histogramTotal);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...C.navy);
  doc.text("Top 8 Classes by Shallow Heap", M, 211);
  const classRows = topClasses.map(row => [
    classLabel(valueOf(row, ["Class Name", "Class", "Classname", "Name"])),
    numericCount(valueOf(row, ["Objects", "Number of Objects"])).toLocaleString("en-US"),
    formatBytes(valueOf(row, ["Shallow Heap", "ShallowHeap"])),
    formatBytes(valueOf(row, ["Retained Heap", "RetainedHeap"])),
  ]);
  if (!classRows.length) classRows.push(["No histogram rows available", "—", "—", "—"]);
  drawTable(doc, M, 216, [69, 28, 35, CW - 132],
    ["Class Name", "Objects", "Shallow Heap", "Retained Heap"], classRows, 6.5, 6.2);
  footer(doc, 1);

  // PAGE 2 — Dominator Tree
  doc.addPage();
  drawHeader(doc, "PAGE 2 · DOMINATOR TREE");
  sectionTitle(doc, "Dominator Tree Analysis", "Top objects retaining the largest amount of heap memory.", 45);
  const cardGap = 3;
  const domW = (CW - cardGap * 3) / 4;
  const domCards = [
    ["Dominator Entries", dominatorRows.length.toLocaleString("en-US"), C.purple],
    ["Top Retained Heap", topRetained, C.blue],
    ["Top Dominator", topName, C.orange],
    ["Heap Share", topShare, C.teal],
  ];
  domCards.forEach((m, i) => drawCard(doc, M + i * (domW + cardGap), 57, domW, 28, m[0], m[1], m[2]));

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...C.navy);
  doc.text("Top 10 Dominator Objects", M, 98);

  const domData = topDominators.map(row => {
    const retained = retainedHeader ? row[retainedHeader] : undefined;
    const retainedB = bytes(retained);
    const rawShare = percentHeader ? clean(row[percentHeader], "") : "";
    const share = rawShare
      ? (String(rawShare).includes("%") ? rawShare : `${rawShare}%`)
      : (usedHeapBytes > 0 && retainedB > 0 ? `${(retainedB / usedHeapBytes * 100).toFixed(2)}%` : "Not available");
    return [
      nameHeader ? row[nameHeader] : Object.values(row)[0],
      shallowHeader ? formatBytes(row[shallowHeader]) : "Not available",
      retained !== undefined ? formatBytes(retained) : "Not available",
      share,
    ];
  });
  if (!domData.length) domData.push(["Dominator data unavailable", "—", "—", "—"]);
  const tableEnd = drawTable(doc, M, 103, [91, 29, 35, CW - 155],
    ["Dominator Object / Class", "Shallow Heap", "Retained Heap", "Heap Share"], domData, 10, 6.6);

  // Keep the finding in a dedicated area below the table; never overlay table rows.
  const findingY = Math.max(218, tableEnd + 9);
  doc.setFillColor(239, 248, 243);
  doc.setDrawColor(178, 222, 194);
  doc.roundedRect(M, findingY, CW, 30, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(27, 126, 70);
  doc.text("Key Finding", M + 5, findingY + 8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...C.ink);
  const findingText = topDominators.length
    ? `${topName} retains approximately ${topRetained}${topShare !== "Not available" ? ` (${topShare} of used heap)` : ""}. Review its references in MAT before concluding that it represents a memory leak.`
    : "MAT did not provide dominator rows for this analysis.";
  doc.text(doc.splitTextToSize(findingText, CW - 10).slice(0, 3), M + 5, findingY + 15);

  footer(doc, 2);

  const blob = doc.output("blob");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `Heap-Analyser-${fileSafe(fileName)}-Heap-Analysis.pdf`;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

