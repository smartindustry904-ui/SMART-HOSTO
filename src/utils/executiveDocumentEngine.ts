import jsPDF from 'jspdf';
import {
  StudioDocumentAttachment,
  StudioDocumentBreakdown,
  StudioDocumentKpi,
} from '../types/studioWorkspace';

/**
 * Formats an integer with plain ASCII spaces (NEVER U+202F narrow no-break space)
 * so jsPDF WinAnsi Helvetica NEVER glitches into "7 7 6 / 0 0 0".
 */
export function formatNumberAscii(val: number): string {
  const n = Math.round(Number(val) || 0);
  const sign = n < 0 ? '-' : '';
  const digits = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${digits}`;
}

export function formatFcfaAscii(val: number): string {
  return `${formatNumberAscii(val)} FCFA`;
}

/**
 * Normalizes any text for jsPDF built-in Helvetica (WinAnsi / Latin-1)
 * eliminating U+202F/U+00A0 spacing glitches, smart quotes, emojis, and raw markdown tokens.
 */
export function sanitizePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[\u00A0\u202F\u2009\u2007\u2002\u2003\u200B]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[—–]/g, '-')
    .replace(/→/g, '->')
    .replace(/…/g, '...')
    .replace(/•/g, '-')
    .replace(/€/g, 'EUR')
    .replace(/[^\x20-\x7E\xA1-\xFF\n]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function dedupeReportTitle(title: string, hospitalName: string): string {
  const cleanTitle = String(title || 'Rapport Analytique').trim();
  const hosp = String(hospitalName || '').trim();
  if (!hosp) return cleanTitle;
  // Remove redundant trailing " - hospitalName" or " — hospitalName"
  const escaped = hosp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const trimmed = cleanTitle.replace(new RegExp(`(\\s*[-—–:]\\s*${escaped})+$`, 'i'), '').trim();
  return trimmed || cleanTitle;
}

type DocBlock =
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'divider' }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'callout'; lines: string[]; tone: 'info' | 'warning' | 'success' }
  | { type: 'bullet'; text: string }
  | { type: 'ordered'; num: string; text: string }
  | { type: 'paragraph'; text: string };

function isTableSep(line: string): boolean {
  const c = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  if (!c) return false;
  const parts = c.split('|').map((x) => x.trim());
  return parts.length >= 2 && parts.every((x) => /^:?-{2,}:?$/.test(x));
}

function isPipeLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.startsWith('```')) return false;
  return (t.match(/\|/g) || []).length >= 2;
}

function splitCells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.replace(/\*\*/g, '').replace(/`/g, '').trim());
}

function parseMarkdownBlocks(md: string): DocBlock[] {
  const clean = String(md || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```studio_tool[\s\S]*?```/gi, '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!clean) return [];

  const lines = clean.split('\n');
  const blocks: DocBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t || t.startsWith('```')) {
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      blocks.push({ type: 'divider' });
      i++;
      continue;
    }
    if (isPipeLine(t) && i + 1 < lines.length && (isTableSep(lines[i + 1]) || isPipeLine(lines[i + 1]))) {
      const headers = splitCells(t);
      i++;
      if (i < lines.length && isTableSep(lines[i])) i++;
      const rows: string[][] = [];
      while (i < lines.length && isPipeLine(lines[i])) {
        if (!isTableSep(lines[i])) rows.push(splitCells(lines[i]));
        i++;
      }
      if (headers.length >= 2) {
        blocks.push({ type: 'table', headers, rows });
        continue;
      }
    }
    if (t.startsWith('# ') || t.startsWith('## ')) {
      blocks.push({ type: 'h2', text: t.replace(/^#{1,2}\s+/, '').replace(/\*\*/g, '').trim() });
      i++;
      continue;
    }
    if (t.startsWith('### ') || t.startsWith('#### ')) {
      blocks.push({ type: 'h3', text: t.replace(/^#{3,4}\s+/, '').replace(/\*\*/g, '').trim() });
      i++;
      continue;
    }
    if (t.startsWith('> ')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        qLines.push(lines[i].trim().replace(/^>\s*/, '').replace(/\*\*/g, ''));
        i++;
      }
      const joined = qLines.join(' ').toLowerCase();
      const tone = /(alerte|vigilance|risque|rupture|impayé|critique|warning)/i.test(joined)
        ? 'warning'
        : /(recommand|action|conseil|objectif)/i.test(joined)
        ? 'success'
        : 'info';
      blocks.push({ type: 'callout', lines: qLines, tone });
      continue;
    }
    if (/^[-*•]\s+/.test(t)) {
      blocks.push({ type: 'bullet', text: t.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').replace(/`/g, '') });
      i++;
      continue;
    }
    if (/^\d+\.\s+/.test(t)) {
      const m = t.match(/^(\d+)\.\s+(.*)$/);
      blocks.push({
        type: 'ordered',
        num: m?.[1] || '1',
        text: (m?.[2] || t).replace(/\*\*/g, '').replace(/`/g, ''),
      });
      i++;
      continue;
    }
    blocks.push({ type: 'paragraph', text: t.replace(/\*\*/g, '').replace(/`/g, '') });
    i++;
  }
  return blocks;
}

const ACCENT_RGB: Record<string, [number, number, number]> = {
  blue: [37, 99, 235],
  emerald: [16, 185, 129],
  amber: [217, 119, 6],
  rose: [225, 29, 72],
  indigo: [79, 70, 229],
};

function isRightAlignedCol(label: string, sampleVals: string[]): boolean {
  if (/(montant|fcfa|tarif|stock|seuil|total|taux|%|nombre|qté|quantité|count|valeur)/i.test(label)) {
    return true;
  }
  const nonEmpty = sampleVals.filter(Boolean);
  if (nonEmpty.length === 0) return false;
  return nonEmpty.every((v) => /^[\d\s.,+\-]+(\s*(FCFA|F|%))?$/i.test(v));
}

function getStatusRgb(val: string): [number, number, number] | null {
  const s = val.toUpperCase().trim();
  if (['PAYE', 'PAYÉ', 'OK', 'LIBRE', 'FAIT', 'VALIDE', 'VALIDÉ', 'RECETTE'].includes(s)) return [5, 150, 105];
  if (['EN_ATTENTE', 'EN ATTENTE', 'PARTIEL', 'OCCUPE', 'OCCUPÉ', 'CRITIQUE'].includes(s)) return [180, 83, 9];
  if (['RUPTURE', 'URGENT', 'RETARD', 'ROUGE', 'DEPENSE', 'DÉPENSE', 'IMPAYE'].includes(s)) return [190, 18, 60];
  return null;
}

/**
 * Generates an executive-grade multi-page PDF document with:
 * - Navy cover banner with accent stripe
 * - 4-up KPI summary cards
 * - Vector horizontal bar chart breakdown
 * - Properly parsed Markdown headings, tables, callouts & numbered action items
 * - Styled live data tables with zebra striping, status colors, and totals
 * - Clean repeating headers & page numbers on every page
 */
function buildExecutivePdfInstance(docAtt: StudioDocumentAttachment): { pdf: jsPDF; filename: string } {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth(); // 210mm
  const ph = pdf.internal.pageSize.getHeight(); // 297mm
  const m = 14;
  const cw = pw - m * 2; // 182mm

  const hosp = sanitizePdfText(docAtt.hospitalName || 'SmartHosto SIH');
  const cleanTitle = sanitizePdfText(dedupeReportTitle(docAtt.title, docAtt.hospitalName));
  const nowStr = sanitizePdfText(
    new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
      ' a ' +
      new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  );
  const periodStr = sanitizePdfText(docAtt.periodLabel || 'Donnees Temps Reel');

  let y = 0;

  const addNewPageWithMiniHeader = () => {
    pdf.addPage();
    pdf.setFillColor(248, 250, 252);
    pdf.rect(0, 0, pw, 12, 'F');
    pdf.setDrawColor(226, 232, 240);
    pdf.line(0, 12, pw, 12);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(30, 41, 59);
    pdf.text(hosp, m, 7.8);
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(100, 116, 139);
    pdf.text(cleanTitle.slice(0, 68), pw - m, 7.8, { align: 'right' });
    y = 19;
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > ph - 16) {
      addNewPageWithMiniHeader();
    }
  };

  // ==================== 1. INSTITUTIONAL COVER HEADER BANNER ====================
  pdf.setFillColor(15, 23, 42); // Slate-900
  pdf.rect(0, 0, pw, 34, 'F');
  // Vivid bottom dual-accent bar
  pdf.setFillColor(37, 99, 235);
  pdf.rect(0, 34, pw * 0.65, 1.8, 'F');
  pdf.setFillColor(14, 165, 233);
  pdf.rect(pw * 0.65, 34, pw * 0.35, 1.8, 'F');

  // Emblem box
  pdf.setFillColor(37, 99, 235);
  pdf.roundedRect(m, 7, 9, 9, 2, 2, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(255, 255, 255);
  pdf.text('SH', m + 4.5, 12.8, { align: 'center' });

  // Hospital name + badge pill
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(255, 255, 255);
  pdf.text(hosp, m + 12, 11.5);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(148, 163, 184);
  const bannerTag =
    docAtt.kpis && docAtt.kpis.length > 0
      ? 'SMARTHOSTO SIH  |  RAPPORT ANALYTIQUE'
      : 'SMARTHOSTO SIH  |  DOCUMENT OFFICIEL';
  pdf.text(bannerTag, m + 12, 15.8);

  // Right metadata block
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(56, 189, 248);
  pdf.text(periodStr.toUpperCase(), pw - m, 11.2, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(203, 213, 225);
  pdf.text(`Genere le ${nowStr}`, pw - m, 15.8, { align: 'right' });

  // Main Report Title inside banner
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(255, 255, 255);
  const titleWrapped = pdf.splitTextToSize(cleanTitle, cw);
  pdf.text(titleWrapped[0] || cleanTitle, m, 26.5);
  if (docAtt.subtitle) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(186, 230, 253);
    pdf.text(sanitizePdfText(docAtt.subtitle).slice(0, 105), m, 31.2);
  }

  y = 42;

  // ==================== 2. EXECUTIVE KPI SUMMARY CARDS ====================
  const kpis: StudioDocumentKpi[] = (docAtt.kpis || []).slice(0, 4);
  if (kpis.length > 0) {
    const gap = 3.5;
    const cols = kpis.length;
    const cardW = (cw - gap * (cols - 1)) / cols;
    const cardH = 21;
    ensureSpace(cardH + 6);

    kpis.forEach((kpi, idx) => {
      const cx = m + idx * (cardW + gap);
      const rgb = ACCENT_RGB[kpi.accent || 'blue'] || ACCENT_RGB.blue;

      // Card surface
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(226, 232, 240);
      pdf.roundedRect(cx, y, cardW, cardH, 2.2, 2.2, 'FD');

      // Colored top accent bar
      pdf.setFillColor(rgb[0], rgb[1], rgb[2]);
      pdf.rect(cx + 1, y, cardW - 2, 1.3, 'F');

      // Micro label
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(sanitizePdfText(kpi.label).toUpperCase().slice(0, 24), cx + 3, y + 6);

      // Value
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11.5);
      pdf.setTextColor(15, 23, 42);
      const valTxt = sanitizePdfText(kpi.value);
      const valFont = valTxt.length > 16 ? 9.5 : valTxt.length > 13 ? 10.5 : 11.5;
      pdf.setFontSize(valFont);
      pdf.text(valTxt, cx + 3, y + 13.2);

      // Sublabel
      if (kpi.sublabel) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(6.8);
        pdf.setTextColor(71, 85, 105);
        pdf.text(sanitizePdfText(kpi.sublabel).slice(0, 28), cx + 3, y + 18.2);
      }
    });

    y += cardH + 6;
  }

  // ==================== 3. VECTOR HORIZONTAL BREAKDOWN CHART ====================
  const renderBreakdownChart = (bd: StudioDocumentBreakdown) => {
    const items = bd.items.filter((x) => x.value >= 0).slice(0, 7);
    if (items.length === 0) return;

    const totalSum = items.reduce((s, it) => s + it.value, 0);
    const maxVal = Math.max(1, ...items.map((it) => it.value));
    const boxH = 12 + items.length * 7.8 + 3;
    ensureSpace(boxH + 4);

    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(226, 232, 240);
    pdf.roundedRect(m, y, cw, boxH, 2.2, 2.2, 'FD');

    // Header inside card
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    pdf.text(sanitizePdfText(bd.title), m + 4, y + 6.5);
    pdf.setDrawColor(241, 245, 249);
    pdf.line(m + 4, y + 8.8, m + cw - 4, y + 8.8);

    const barColors: [number, number, number][] = [
      [37, 99, 235],
      [16, 185, 129],
      [79, 70, 229],
      [217, 119, 6],
      [236, 72, 153],
      [6, 182, 212],
      [100, 116, 139],
    ];

    let rowY = y + 14;
    const labelW = 48;
    const valW = 44;
    const trackX = m + 4 + labelW;
    const trackW = cw - 8 - labelW - valW;

    items.forEach((it, idx) => {
      const pct = totalSum > 0 ? Math.round((it.value / totalSum) * 100) : 0;
      const barW = Math.max(1.5, (it.value / maxVal) * trackW);
      const col = barColors[idx % barColors.length];

      // Name
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(51, 65, 85);
      pdf.text(sanitizePdfText(it.name).slice(0, 26), m + 4, rowY);

      // Bar track
      pdf.setFillColor(241, 245, 249);
      pdf.roundedRect(trackX, rowY - 3.2, trackW, 3.6, 1.2, 1.2, 'F');
      pdf.setFillColor(col[0], col[1], col[2]);
      pdf.roundedRect(trackX, rowY - 3.2, barW, 3.6, 1.2, 1.2, 'F');

      // Right-aligned formatted value + %
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.8);
      pdf.setTextColor(15, 23, 42);
      const labelRight = `${sanitizePdfText(it.formattedValue)} (${pct}%)`;
      pdf.text(labelRight, m + cw - 4, rowY, { align: 'right' });

      rowY += 7.8;
    });

    y += boxH + 6;
  };

  if (docAtt.breakdown && docAtt.breakdown.items.length > 0) {
    renderBreakdownChart(docAtt.breakdown);
  }

  // ==================== HELPER: VECTOR PDF TABLE RENDERER ====================
  const drawStyledTable = (
    headers: string[],
    rows: string[][],
    sectionTitle?: string,
    totalRow?: string[]
  ) => {
    if (headers.length === 0) return;

    if (sectionTitle) {
      ensureSpace(22);
      pdf.setFillColor(37, 99, 235);
      pdf.rect(m, y - 3.2, 1.4, 4.8, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10.5);
      pdf.setTextColor(15, 23, 42);
      pdf.text(sanitizePdfText(sectionTitle), m + 3.5, y + 0.5);
      y += 5.5;
    }

    const colCount = headers.length;
    // Smart proportional column widths
    const weights = headers.map((h, ci) => {
      const sampleLen = Math.max(
        h.length,
        ...rows.slice(0, 15).map((r) => String(r[ci] || '').length)
      );
      return Math.max(10, Math.min(34, sampleLen + 3));
    });
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const colWidths = weights.map((w) => (w / weightSum) * cw);
    const rightAlign = headers.map((h, ci) =>
      isRightAlignedCol(h, rows.slice(0, 10).map((r) => String(r[ci] || '')))
    );

    const drawHeaderRow = () => {
      pdf.setFillColor(15, 23, 42);
      pdf.rect(m, y, cw, 7.5, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.4);
      pdf.setTextColor(255, 255, 255);
      let x = m;
      headers.forEach((h, ci) => {
        const txt = sanitizePdfText(h).toUpperCase();
        if (rightAlign[ci]) {
          pdf.text(txt, x + colWidths[ci] - 2, y + 5, { align: 'right' });
        } else {
          pdf.text(txt, x + 2, y + 5);
        }
        x += colWidths[ci];
      });
      y += 7.5;
    };

    ensureSpace(16);
    drawHeaderRow();

    rows.forEach((row, rIdx) => {
      const cellLines = headers.map((_, ci) => {
        const rawCell = sanitizePdfText(row[ci] ?? '-');
        return pdf.splitTextToSize(rawCell || '-', Math.max(8, colWidths[ci] - 4));
      });
      const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
      const rowH = Math.max(6.4, maxLines * 3.8 + 2.6);

      if (y + rowH > ph - 16) {
        addNewPageWithMiniHeader();
        drawHeaderRow();
      }

      if (rIdx % 2 === 1) {
        pdf.setFillColor(248, 250, 252);
        pdf.rect(m, y, cw, rowH, 'F');
      }
      pdf.setDrawColor(226, 232, 240);
      pdf.line(m, y + rowH, m + cw, y + rowH);

      let x = m;
      headers.forEach((_, ci) => {
        const rawCell = sanitizePdfText(row[ci] ?? '-');
        const stRgb = getStatusRgb(rawCell);
        if (stRgb) {
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(stRgb[0], stRgb[1], stRgb[2]);
        } else if (rightAlign[ci]) {
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(15, 23, 42);
        } else {
          pdf.setFont('helvetica', 'normal');
          pdf.setTextColor(51, 65, 85);
        }
        pdf.setFontSize(7.6);
        const linesForCell = cellLines[ci];
        linesForCell.forEach((ln: string, li: number) => {
          const ly = y + 4.4 + li * 3.8;
          if (rightAlign[ci]) {
            pdf.text(ln, x + colWidths[ci] - 2, ly, { align: 'right' });
          } else {
            pdf.text(ln, x + 2, ly);
          }
        });
        x += colWidths[ci];
      });
      y += rowH;
    });

    if (totalRow && totalRow.length === colCount) {
      ensureSpace(8);
      pdf.setFillColor(239, 246, 255);
      pdf.rect(m, y, cw, 7.4, 'F');
      pdf.setDrawColor(147, 197, 253);
      pdf.line(m, y, m + cw, y);
      pdf.line(m, y + 7.4, m + cw, y + 7.4);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(30, 64, 175);
      let x = m;
      totalRow.forEach((val, ci) => {
        const txt = sanitizePdfText(val);
        if (rightAlign[ci]) {
          pdf.text(txt, x + colWidths[ci] - 2, y + 5, { align: 'right' });
        } else {
          pdf.text(txt, x + 2, y + 5);
        }
        x += colWidths[ci];
      });
      y += 7.4;
    }

    y += 5.5;
  };

  // ==================== 4. PARSED NARRATIVE / AI EXECUTIVE ANALYSIS ====================
  const blocks = parseMarkdownBlocks(docAtt.markdownContent);
  blocks.forEach((b) => {
    if (b.type === 'divider') {
      ensureSpace(4);
      pdf.setDrawColor(226, 232, 240);
      pdf.line(m, y, m + cw, y);
      y += 4;
      return;
    }
    if (b.type === 'h2') {
      const txt = sanitizePdfText(b.text);
      // Skip duplicate document title if AI echoed it verbatim as first H2
      if (txt.toLowerCase() === cleanTitle.toLowerCase()) return;
      ensureSpace(12);
      y += 2;
      pdf.setFillColor(37, 99, 235);
      pdf.rect(m, y - 3.3, 1.5, 5, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(15, 23, 42);
      pdf.text(txt, m + 3.8, y + 0.5);
      pdf.setDrawColor(226, 232, 240);
      pdf.line(m, y + 2.5, m + cw, y + 2.5);
      y += 6.8;
      return;
    }
    if (b.type === 'h3') {
      ensureSpace(9);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9.5);
      pdf.setTextColor(30, 64, 175);
      pdf.text(sanitizePdfText(b.text), m, y);
      y += 5;
      return;
    }
    if (b.type === 'table') {
      drawStyledTable(b.headers, b.rows);
      return;
    }
    if (b.type === 'callout') {
      const wrapped = pdf.splitTextToSize(sanitizePdfText(b.lines.join(' ')), cw - 10);
      const boxH = wrapped.length * 4.2 + 5;
      ensureSpace(boxH + 3);
      const bg: [number, number, number] =
        b.tone === 'warning' ? [255, 251, 235] : b.tone === 'success' ? [236, 253, 245] : [239, 246, 255];
      const bar: [number, number, number] =
        b.tone === 'warning' ? [217, 119, 6] : b.tone === 'success' ? [16, 185, 129] : [37, 99, 235];
      pdf.setFillColor(bg[0], bg[1], bg[2]);
      pdf.roundedRect(m, y, cw, boxH, 1.8, 1.8, 'F');
      pdf.setFillColor(bar[0], bar[1], bar[2]);
      pdf.rect(m, y, 1.6, boxH, 'F');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.4);
      pdf.setTextColor(30, 41, 59);
      pdf.text(wrapped, m + 5, y + 4.8);
      y += boxH + 3.5;
      return;
    }
    if (b.type === 'bullet') {
      const wrapped = pdf.splitTextToSize(sanitizePdfText(b.text), cw - 7);
      ensureSpace(wrapped.length * 4.3 + 2);
      pdf.setFillColor(37, 99, 235);
      pdf.circle(m + 2, y - 1.1, 0.85, 'F');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.6);
      pdf.setTextColor(51, 65, 85);
      pdf.text(wrapped, m + 5.5, y);
      y += wrapped.length * 4.3 + 1.5;
      return;
    }
    if (b.type === 'ordered') {
      const wrapped = pdf.splitTextToSize(sanitizePdfText(b.text), cw - 9);
      ensureSpace(wrapped.length * 4.3 + 2.5);
      pdf.setFillColor(37, 99, 235);
      pdf.roundedRect(m, y - 3.3, 4.6, 4.6, 1, 1, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.5);
      pdf.setTextColor(255, 255, 255);
      pdf.text(b.num, m + 2.3, y, { align: 'center' });
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.6);
      pdf.setTextColor(30, 41, 59);
      pdf.text(wrapped, m + 7, y);
      y += wrapped.length * 4.3 + 1.8;
      return;
    }
    const wrapped = pdf.splitTextToSize(sanitizePdfText(b.text), cw);
    ensureSpace(wrapped.length * 4.3 + 2);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.6);
    pdf.setTextColor(51, 65, 85);
    pdf.text(wrapped, m, y);
    y += wrapped.length * 4.3 + 2;
  });

  // ==================== 5. DETAILED LIVE DATA LEDGER TABLE ====================
  const renderRecordTable = (
    sectionTitle: string,
    cols: { key: string; label: string }[],
    rowsData: Record<string, any>[]
  ) => {
    if (!rowsData || rowsData.length === 0 || cols.length === 0) return;
    const displayRows = rowsData.slice(0, 60);
    const headers = cols.map((c) => c.label);
    const body = displayRows.map((r) =>
      cols.map((c) => {
        const val = r[c.key];
        if (c.key === 'montant') return formatFcfaAscii(Number(val || 0));
        if (c.key === 'stock' || c.key === 'seuil') return formatNumberAscii(Number(val || 0));
        return sanitizePdfText(String(val ?? '-'));
      })
    );

    // Optional automatic total footer row for montant / stock
    const montantIdx = cols.findIndex((c) => c.key === 'montant');
    let totalRow: string[] | undefined;
    if (montantIdx !== -1) {
      const sum = rowsData.reduce((s, r) => s + (Number(r.montant) || 0), 0);
      totalRow = cols.map((_, ci) =>
        ci === 0
          ? `TOTAL (${rowsData.length} lignes${rowsData.length > 60 ? ', 60 affichees' : ''})`
          : ci === montantIdx
          ? formatFcfaAscii(sum)
          : ''
      );
    }

    drawStyledTable(headers, body, sectionTitle, totalRow);
  };

  if (docAtt.rows && docAtt.rows.length > 0 && docAtt.columns && docAtt.columns.length > 0) {
    renderRecordTable(
      docAtt.tableTitle || `Données Détaillées (${docAtt.rows.length} enregistrements)`,
      docAtt.columns,
      docAtt.rows
    );
  }

  if (docAtt.secondaryTable && docAtt.secondaryTable.rows.length > 0) {
    renderRecordTable(
      `${docAtt.secondaryTable.title} (${docAtt.secondaryTable.rows.length})`,
      docAtt.secondaryTable.columns,
      docAtt.secondaryTable.rows
    );
  }

  // Optional concise closing summary box enclosing the table
  if (docAtt.closingSummary && docAtt.closingSummary.trim()) {
    const cleanClosing = sanitizePdfText(docAtt.closingSummary.trim());
    const wrapped = pdf.splitTextToSize(cleanClosing, cw - 8);
    const boxH = Math.max(11, wrapped.length * 4.5 + 6);
    ensureSpace(boxH + 4);
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(203, 213, 225);
    pdf.roundedRect(m, y, cw, boxH, 2, 2, 'FD');
    pdf.setFillColor(37, 99, 235);
    pdf.rect(m, y + 1, 1.5, boxH - 2, 'F');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text(wrapped, m + 4.5, y + 5.5);
    y += boxH + 4;
  }

  // ==================== 6. FOOTER WITH PAGE NUMBERS ON EVERY PAGE ====================
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(226, 232, 240);
    pdf.line(m, ph - 11.5, pw - m, ph - 11.5);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(100, 116, 139);
    pdf.text(`SmartHosto SIH  |  ${hosp}  |  Document confidentiel genere en temps reel`, m, ph - 7);
    pdf.setFont('helvetica', 'bold');
    pdf.text(`Page ${p} / ${totalPages}`, pw - m, ph - 7, { align: 'right' });
  }

  const outName = docAtt.filename.endsWith('.pdf') ? docAtt.filename : `${docAtt.filename}.pdf`;
  return { pdf, filename: outName };
}

export function generateExecutivePdf(docAtt: StudioDocumentAttachment): void {
  const { pdf, filename } = buildExecutivePdfInstance(docAtt);
  pdf.save(filename);
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a print-ready styled Word (.docx / HTML-Word) executive document
 */
function buildExecutiveWordHtml(docAtt: StudioDocumentAttachment): { html: string; filename: string } {
  const hosp = escapeHtml(docAtt.hospitalName || 'SmartHosto SIH');
  const cleanTitle = escapeHtml(dedupeReportTitle(docAtt.title, docAtt.hospitalName));
  const period = escapeHtml(docAtt.periodLabel || 'Données Temps Réel');
  const dateStr = escapeHtml(new Date().toLocaleString('fr-FR'));

  const kpiHtml =
    docAtt.kpis && docAtt.kpis.length > 0
      ? `<table style="width:100%;border-collapse:separate;border-spacing:8px 0;margin:16px 0;"><tr>${docAtt.kpis
          .slice(0, 4)
          .map((k) => {
            const colorMap: Record<string, string> = {
              blue: '#2563eb',
              emerald: '#10b981',
              amber: '#d97706',
              rose: '#e11d48',
              indigo: '#4f46e5',
            };
            const accent = colorMap[k.accent || 'blue'] || '#2563eb';
            return `<td style="background:#f8fafc;border:1px solid #e2e8f0;border-top:3px solid ${accent};padding:12px;vertical-align:top;width:25%;">
              <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;">${escapeHtml(k.label)}</div>
              <div style="font-size:18px;font-weight:800;color:#0f172a;margin-top:4px;">${escapeHtml(k.value)}</div>
              ${k.sublabel ? `<div style="font-size:11px;color:#475569;margin-top:3px;">${escapeHtml(k.sublabel)}</div>` : ''}
            </td>`;
          })
          .join('')}</tr></table>`
      : '';

  const blocks = parseMarkdownBlocks(docAtt.markdownContent);
  const bodyHtml = blocks
    .map((b) => {
      if (b.type === 'divider') return '<hr style="border:none;border-top:1px solid #e2e8f0;margin:14px 0;"/>';
      if (b.type === 'h2') {
        return `<h2 style="color:#0f172a;font-size:15px;border-left:4px solid #2563eb;padding-left:10px;border-bottom:1px solid #e2e8f0;padding-bottom:4px;margin-top:20px;">${escapeHtml(b.text)}</h2>`;
      }
      if (b.type === 'h3') {
        return `<h3 style="color:#1e40af;font-size:13px;margin-top:14px;">${escapeHtml(b.text)}</h3>`;
      }
      if (b.type === 'table') {
        return `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:12px;">
          <thead><tr>${b.headers
            .map(
              (h) =>
                `<th style="background:#0f172a;color:#ffffff;padding:8px 10px;text-align:left;border:1px solid #cbd5e1;font-size:11px;text-transform:uppercase;">${escapeHtml(h)}</th>`
            )
            .join('')}</tr></thead>
          <tbody>${b.rows
            .map(
              (r, ri) =>
                `<tr style="background:${ri % 2 === 1 ? '#f8fafc' : '#ffffff'};">${b.headers
                  .map(
                    (_, ci) =>
                      `<td style="padding:7px 10px;border:1px solid #e2e8f0;color:#334155;">${escapeHtml(r[ci] ?? '-')}</td>`
                  )
                  .join('')}</tr>`
            )
            .join('')}</tbody>
        </table>`;
      }
      if (b.type === 'callout') {
        const bg = b.tone === 'warning' ? '#fffbeb' : b.tone === 'success' ? '#ecfdf5' : '#eff6ff';
        const br = b.tone === 'warning' ? '#d97706' : b.tone === 'success' ? '#10b981' : '#2563eb';
        return `<div style="background:${bg};border-left:4px solid ${br};padding:10px 14px;margin:10px 0;font-size:12.5px;color:#1e293b;">${escapeHtml(b.lines.join(' '))}</div>`;
      }
      if (b.type === 'bullet') return `<p style="margin:4px 0 4px 14px;font-size:12.5px;color:#334155;">• ${escapeHtml(b.text)}</p>`;
      if (b.type === 'ordered') return `<p style="margin:5px 0 5px 10px;font-size:12.5px;color:#1e293b;"><strong>${b.num}.</strong> ${escapeHtml(b.text)}</p>`;
      return `<p style="margin:6px 0;font-size:12.5px;line-height:1.55;color:#334155;">${escapeHtml(b.text)}</p>`;
    })
    .join('');

  const buildDataTableHtml = (
    heading: string,
    cols: { key: string; label: string }[],
    rowsData: Record<string, any>[]
  ) => {
    if (!rowsData.length || !cols.length) return '';
    return `<h2 style="color:#0f172a;font-size:15px;border-left:4px solid #2563eb;padding-left:10px;margin-top:22px;">${escapeHtml(heading)}</h2>
      <table style="width:100%;border-collapse:collapse;margin:10px 0;font-size:11.5px;">
        <thead><tr>${cols
          .map(
            (c) =>
              `<th style="background:#0f172a;color:#ffffff;padding:7px 9px;text-align:left;border:1px solid #cbd5e1;text-transform:uppercase;font-size:10.5px;">${escapeHtml(c.label)}</th>`
          )
          .join('')}</tr></thead>
        <tbody>${rowsData
          .slice(0, 80)
          .map(
            (r, ri) =>
              `<tr style="background:${ri % 2 === 1 ? '#f8fafc' : '#ffffff'};">${cols
                .map((c) => {
                  const val =
                    c.key === 'montant'
                      ? formatFcfaAscii(Number(r[c.key] || 0))
                      : String(r[c.key] ?? '-');
                  return `<td style="padding:6px 9px;border:1px solid #e2e8f0;">${escapeHtml(val)}</td>`;
                })
                .join('')}</tr>`
          )
          .join('')}</tbody>
      </table>`;
  };

  const primaryTableHtml =
    docAtt.rows?.length && docAtt.columns?.length
      ? buildDataTableHtml(`Détail des Enregistrements (${docAtt.rows.length})`, docAtt.columns, docAtt.rows)
      : '';

  const secondaryTableHtml =
    docAtt.secondaryTable && docAtt.secondaryTable.rows.length
      ? buildDataTableHtml(
          `${docAtt.secondaryTable.title} (${docAtt.secondaryTable.rows.length})`,
          docAtt.secondaryTable.columns,
          docAtt.secondaryTable.rows
        )
      : '';

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>${cleanTitle}</title>
</head>
<body style="font-family:Calibri,Segoe UI,Arial,sans-serif;color:#0f172a;margin:0;padding:24px;">
  <div style="background:#0f172a;color:#ffffff;padding:22px 24px;border-bottom:4px solid #2563eb;">
    <div style="font-size:11px;letter-spacing:1px;color:#38bdf8;font-weight:700;text-transform:uppercase;">${hosp} • SMARTHOSTO SIH • ${period}</div>
    <h1 style="margin:6px 0 4px 0;font-size:21px;color:#ffffff;">${cleanTitle}</h1>
    <div style="font-size:11.5px;color:#cbd5e1;">Généré automatiquement le ${dateStr}</div>
  </div>
  ${kpiHtml}
  ${bodyHtml}
  ${primaryTableHtml}
  ${secondaryTableHtml}
  <div style="margin-top:28px;padding-top:10px;border-top:1px solid #cbd5e1;font-size:10.5px;color:#64748b;">
    SmartHosto SIH • ${hosp} • Document de direction généré à partir des données temps réel
  </div>
</body>
</html>`;

  const outName =
    docAtt.filename.endsWith('.docx') || docAtt.filename.endsWith('.doc')
      ? docAtt.filename
      : `${docAtt.filename}.docx`;
  return { html, filename: outName };
}

export function generateExecutiveWord(docAtt: StudioDocumentAttachment): void {
  const { html, filename } = buildExecutiveWordHtml(docAtt);
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  triggerDownload(blob, filename);
}

/**
 * Generates an executive Excel (.xlsx) workbook table with KPI header + French column labels + totals
 */
function buildExecutiveExcelHtml(docAtt: StudioDocumentAttachment): { html: string; filename: string } {
  const hosp = escapeHtml(docAtt.hospitalName || 'SmartHosto SIH');
  const cleanTitle = escapeHtml(dedupeReportTitle(docAtt.title, docAtt.hospitalName));
  const cols =
    docAtt.columns && docAtt.columns.length > 0
      ? docAtt.columns
      : docAtt.rows.length > 0
      ? Object.keys(docAtt.rows[0])
          .filter((k) => k !== 'id')
          .map((k) => ({ key: k, label: k }))
      : [{ key: 'resume', label: 'Synthèse' }];

  const kpiBlock =
    docAtt.kpis && docAtt.kpis.length > 0
      ? `<table style="margin-bottom:14px;border-collapse:collapse;">
          <tr><th colspan="2" style="background:#1e3a8a;color:#fff;padding:6px 10px;text-align:left;">INDICATEURS CLES (${hosp})</th></tr>
          ${docAtt.kpis
            .map(
              (k) =>
                `<tr><td style="padding:5px 10px;border:1px solid #cbd5e1;font-weight:bold;background:#f8fafc;">${escapeHtml(k.label)}</td><td style="padding:5px 10px;border:1px solid #cbd5e1;">${escapeHtml(k.value)}${k.sublabel ? ` (${escapeHtml(k.sublabel)})` : ''}</td></tr>`
            )
            .join('')}
        </table>`
      : '';

  const ths = cols
    .map(
      (c) =>
        `<th style="background:#0f172a;color:#ffffff;padding:7px 10px;border:1px solid #cbd5e1;text-align:left;">${escapeHtml(c.label)}</th>`
    )
    .join('');

  const dataRows = docAtt.rows.length > 0 ? docAtt.rows : [{ resume: docAtt.markdownContent }];
  const trs = dataRows
    .map(
      (r, idx) =>
        `<tr style="background:${idx % 2 === 1 ? '#f8fafc' : '#ffffff'};">${cols
          .map((c) => {
            const val = c.key === 'montant' ? formatFcfaAscii(Number(r[c.key] || 0)) : String(r[c.key] ?? '');
            return `<td style="padding:5px 10px;border:1px solid #e2e8f0;">${escapeHtml(val)}</td>`;
          })
          .join('')}</tr>`
    )
    .join('');

  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body>
    <h2 style="color:#0f172a;">${hosp} — ${cleanTitle}</h2>
    <p style="color:#64748b;font-size:12px;">Généré le ${escapeHtml(new Date().toLocaleString('fr-FR'))}</p>
    ${kpiBlock}
    <table style="border-collapse:collapse;"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>
  </body></html>`;

  const outName =
    docAtt.filename.endsWith('.xlsx') || docAtt.filename.endsWith('.xls')
      ? docAtt.filename
      : `${docAtt.filename}.xlsx`;
  return { html, filename: outName };
}

export function generateExecutiveExcel(docAtt: StudioDocumentAttachment): void {
  const { html, filename } = buildExecutiveExcelHtml(docAtt);
  const blob = new Blob(['\ufeff', html], { type: 'application/vnd.ms-excel' });
  triggerDownload(blob, filename);
}

function buildExecutiveCsvText(docAtt: StudioDocumentAttachment): { text: string; filename: string } {
  const cols =
    docAtt.columns && docAtt.columns.length > 0
      ? docAtt.columns
      : docAtt.rows.length > 0
      ? Object.keys(docAtt.rows[0])
          .filter((k) => k !== 'id')
          .map((k) => ({ key: k, label: k }))
      : [{ key: 'resume', label: 'Synthèse' }];

  const header = cols.map((c) => `"${c.label.replace(/"/g, '""')}"`).join(';');
  const body =
    docAtt.rows.length > 0
      ? docAtt.rows
          .map((r) =>
            cols
              .map((c) => `"${String(r[c.key] ?? '').replace(/"/g, '""')}"`)
              .join(';')
          )
          .join('\n')
      : `"${docAtt.markdownContent.replace(/"/g, '""')}"`;

  const outName = docAtt.filename.endsWith('.csv') ? docAtt.filename : `${docAtt.filename}.csv`;
  return { text: `${header}\n${body}`, filename: outName };
}

export function generateExecutiveCsv(docAtt: StudioDocumentAttachment): void {
  const { text, filename } = buildExecutiveCsvText(docAtt);
  const blob = new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename);
}

export interface ExecutiveDocumentPayload {
  base64: string;
  mimeType: string;
  filename: string;
  sizeBytes: number;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Builds a Meta WhatsApp Cloud API compatible base64 payload for any Studio executive document
 * (PDF, Word .doc, Excel .xls, or CSV as text/plain) without triggering a browser download.
 */
export function buildExecutiveDocumentPayload(docAtt: StudioDocumentAttachment): ExecutiveDocumentPayload {
  if (docAtt.format === 'pdf') {
    const { pdf, filename } = buildExecutivePdfInstance(docAtt);
    const ab = pdf.output('arraybuffer');
    const bytes = new Uint8Array(ab);
    return {
      base64: uint8ToBase64(bytes),
      mimeType: 'application/pdf',
      filename,
      sizeBytes: bytes.byteLength,
    };
  }
  if (docAtt.format === 'xlsx') {
    const { html, filename } = buildExecutiveExcelHtml(docAtt);
    const bytes = new TextEncoder().encode(`\ufeff${html}`);
    // Use .xls extension with application/vnd.ms-excel so WhatsApp & mobile Office open HTML-Excel cleanly
    const waFilename = filename.replace(/\.xlsx$/i, '.xls');
    return {
      base64: uint8ToBase64(bytes),
      mimeType: 'application/vnd.ms-excel',
      filename: waFilename.endsWith('.xls') ? waFilename : `${waFilename}.xls`,
      sizeBytes: bytes.byteLength,
    };
  }
  if (docAtt.format === 'csv') {
    const { text, filename } = buildExecutiveCsvText(docAtt);
    const bytes = new TextEncoder().encode(`\ufeff${text}`);
    // Meta Cloud API allowlists text/plain for CSV/text attachments
    return {
      base64: uint8ToBase64(bytes),
      mimeType: 'text/plain',
      filename,
      sizeBytes: bytes.byteLength,
    };
  }
  const { html, filename } = buildExecutiveWordHtml(docAtt);
  const bytes = new TextEncoder().encode(`\ufeff${html}`);
  // Use .doc extension with application/msword so WhatsApp & mobile Word/Docs open HTML-Word cleanly
  const waFilename = filename.replace(/\.docx$/i, '.doc');
  return {
    base64: uint8ToBase64(bytes),
    mimeType: 'application/msword',
    filename: waFilename.endsWith('.doc') ? waFilename : `${waFilename}.doc`,
    sizeBytes: bytes.byteLength,
  };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
