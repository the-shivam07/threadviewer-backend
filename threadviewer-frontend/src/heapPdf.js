import { jsPDF } from "jspdf";

const COLORS = {
  navy: [25, 41, 87],
  blue: [71, 127, 174],
  teal: [85, 166, 155],
  green: [50, 133, 101],
  text: [48, 59, 73],
  muted: [120, 131, 145],
  border: [225, 229, 233],
  light: [247, 248, 250],
  white: [255, 255, 255],
};

const PAGE = { left: 14, right: 14, top: 17, bottom: 15 };

function clean(value) {
  if (value === null || value === undefined || value === "") return "Not available";
  return String(value);
}

function bytesToMb(value) {
  const bytes = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(bytes) ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : "Not available";
}

function safeFileName(value) {
  return String(value || "heap-dump")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9-_]+/gi, "-")
    .replace(/^-+|-+$/g, "") || "heap-dump";
}

export function downloadHeapPdf({
  fileName,
  jobId,
  createdAt,
  overview,
  retention,
  components,
  suspects,
}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - PAGE.left - PAGE.right;
  let y = 20;

  const addPageIfNeeded = (height) => {
    if (y + height > pageHeight - PAGE.bottom) {
      doc.addPage();
      y = PAGE.top;
    }
  };

  const sectionTitle = (title, subtitle = "") => {
    addPageIfNeeded(subtitle ? 19 : 13);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(...COLORS.navy);
    doc.text(title, PAGE.left, y);
    y += 6;
    if (subtitle) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(...COLORS.muted);
      const lines = doc.splitTextToSize(subtitle, contentWidth);
      doc.text(lines, PAGE.left, y);
      y += lines.length * 4 + 3;
    } else {
      y += 2;
    }
  };

  const drawCards = (cards) => {
    if (!Array.isArray(cards) || cards.length === 0) return;

    const gap = 3;
    const columns = 2;
    const cardWidth = (contentWidth - gap) / columns;
    const cardHeight = 17;
    const rowGap = 2.5;
    const rowCount = Math.ceil(cards.length / columns);

    // Draw one row at a time so page breaks never create large vertical gaps.
    for (let row = 0; row < rowCount; row += 1) {
      addPageIfNeeded(cardHeight + rowGap + 2);
      const rowY = y;

      for (let col = 0; col < columns; col += 1) {
        const index = row * columns + col;
        if (index >= cards.length) break;

        const card = cards[index];
        const x = PAGE.left + col * (cardWidth + gap);

        doc.setDrawColor(...COLORS.border);
        doc.setFillColor(...COLORS.white);
        doc.roundedRect(x, rowY, cardWidth, cardHeight, 1.5, 1.5, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(...COLORS.muted);
        doc.text(clean(card.label), x + 3, rowY + 5.5);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(...COLORS.text);
        const valueLines = doc.splitTextToSize(clean(card.value), cardWidth - 6).slice(0, 2);
        doc.text(valueLines, x + 3, rowY + 11.5);
      }

      y += cardHeight + rowGap;
    }

    y += 1;
  };

  const drawTable = (title, columns, rows) => {
    sectionTitle(title);
    if (!Array.isArray(rows) || rows.length === 0) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(9);
      doc.setTextColor(...COLORS.muted);
      doc.text("No data available for this section.", PAGE.left, y + 4);
      y += 12;
      return;
    }

    const tableWidth = contentWidth;
    const headerHeight = 8;
    const drawHeader = () => {
      let x = PAGE.left;
      doc.setFillColor(...COLORS.navy);
      doc.rect(PAGE.left, y, tableWidth, headerHeight, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(...COLORS.white);
      columns.forEach((column) => {
        const lines = doc.splitTextToSize(column.label, column.width - 3).slice(0, 2);
        doc.text(lines, x + 1.5, y + (lines.length > 1 ? 3.5 : 5.8));
        x += column.width;
      });
      y += headerHeight;
    };

    addPageIfNeeded(headerHeight + 8);
    drawHeader();

    rows.forEach((row, index) => {
      const values = columns.map((column) => clean(
        typeof column.value === "function" ? column.value(row) : row?.[column.key]
      ));
      const wrapped = values.map((value, i) =>
        doc.splitTextToSize(value, columns[i].width - 3)
      );
      const lineCount = Math.max(1, ...wrapped.map((lines) => lines.length));
      const rowHeight = Math.max(7, lineCount * 3.3 + 2.5);

      if (y + rowHeight > pageHeight - PAGE.bottom) {
        doc.addPage();
        y = PAGE.top;
        drawHeader();
      }

      if (index % 2 === 0) {
        doc.setFillColor(...COLORS.light);
        doc.rect(PAGE.left, y, tableWidth, rowHeight, "F");
      }
      doc.setDrawColor(...COLORS.border);
      doc.line(PAGE.left, y + rowHeight, PAGE.left + tableWidth, y + rowHeight);

      let x = PAGE.left;
      wrapped.forEach((lines, i) => {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.2);
        doc.setTextColor(...COLORS.text);
        doc.text(lines, x + 1.5, y + 4.8);
        x += columns[i].width;
      });
      y += rowHeight;
    });
    y += 8;
  };

  // Branded report heading.
  doc.setFillColor(...COLORS.navy);
  doc.rect(0, 0, pageWidth, 34, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(...COLORS.white);
  doc.text("ThreadViewer", PAGE.left, 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text("Heap Dump Analysis Report", PAGE.left, 23);
  doc.setFontSize(8);
  doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth - PAGE.right, 29, { align: "right" });
  y = 40;

  sectionTitle("Analysis Information");
  drawCards([
    { label: "Heap dump file", value: fileName },
    { label: "Job ID", value: jobId },
    { label: "Analysis created", value: createdAt ? new Date(createdAt).toLocaleString() : "Not available" },
    { label: "Report status", value: "Completed" },
  ]);

  if (overview) {
    sectionTitle("Heap Overview", "Summary metrics extracted from the MAT System Overview report.");
    drawCards([
      { label: "Used Heap", value: overview.usedHeap },
      { label: "Total Objects", value: overview.totalObjects },
      { label: "Total Classes", value: overview.totalClasses },
      { label: "Class Loaders", value: overview.classLoaders },
      { label: "GC Roots", value: overview.gcRoots },
      { label: "File Format", value: overview.format },
    ]);
  }

  if (Array.isArray(retention) && retention.length) {
    sectionTitle("Memory Retention Analysis", "Objects and classes retaining the highest amount of heap memory.");
    const first = retention[0];
    drawCards([
      { label: "Number of Objects", value: first["Number of Objects"] },
      { label: "Retained Heap", value: bytesToMb(first["Retained Heap Size"]) },
      { label: "Heap Percentage", value: first["Retained Heap, %"] },
    ]);
    drawTable("Top Retained Objects", [
      { label: "Object / Class", key: "Label", width: 65, value: r => clean(r["Label"]).replace(/All\s+\d+\s+objects?$/i, "").trim() },
      { label: "Objects", key: "Number of Objects", width: 25 },
      { label: "Used Heap", key: "Used Heap Size", width: 30 },
      { label: "Retained Heap", width: 30, value: r => bytesToMb(r["Retained Heap Size"]) },
      { label: "Heap %", key: "Retained Heap, %", width: 26 },
    ], retention);
  }

  if (Array.isArray(components) && components.length) {
    drawTable("Components Analysis", [
      { label: "Class Name", key: "Class Name", width: 75, value: r => clean(r["Class Name"]).replace(/All\s+objects?$/i, "").trim() },
      { label: "Objects", key: "Objects", width: 25 },
      { label: "Shallow Heap", width: 35, value: r => bytesToMb(r["Shallow Heap"]) },
      { label: "Retained Heap", width: 41, value: r => {
        const value = Number(String(r["Retained Heap"] ?? "").replace(/,/g, ""));
        return Number.isFinite(value) ? bytesToMb(value) : "Not available";
      }},
    ], components);
  }

  if (suspects) {
    sectionTitle("Leak Suspects Analysis", "Potential memory leak suspects identified by Eclipse MAT.");
    drawCards([
      { label: "Suspected Thread", value: suspects.suspectThread },
      { label: "Retained Heap", value: `${clean(suspects.retainedHeap)} bytes` },
      { label: "Heap Percentage", value: suspects.heapPercentage },
      { label: "Accumulated Object", value: suspects.accumulatedObject },
    ]);
    sectionTitle("Significant Stack Frame");
    const stackLines = doc.splitTextToSize(clean(suspects.stackFrame), contentWidth);
    addPageIfNeeded(stackLines.length * 4 + 8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.text);
    doc.text(stackLines, PAGE.left, y);
    y += stackLines.length * 4 + 8;
  }

  // Consistent running header and page numbering on every page.
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    if (page > 1) {
      doc.setDrawColor(...COLORS.border);
      doc.line(PAGE.left, 12, pageWidth - PAGE.right, 12);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.navy);
      doc.text("THREADVIEWER  |  HEAP DUMP ANALYSIS", PAGE.left, 9);
    }
    doc.setDrawColor(...COLORS.border);
    doc.line(PAGE.left, pageHeight - 12, pageWidth - PAGE.right, pageHeight - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.muted);
    doc.text("Generated by ThreadViewer", PAGE.left, pageHeight - 7);
    doc.text(`Page ${page} of ${totalPages}`, pageWidth - PAGE.right, pageHeight - 7, { align: "right" });
  }

  doc.save(`ThreadViewer-${safeFileName(fileName)}-Heap-Analysis.pdf`);
}
