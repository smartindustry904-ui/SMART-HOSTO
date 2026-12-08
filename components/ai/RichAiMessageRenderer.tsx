import React from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

interface RichAiMessageRendererProps {
  content: string;
  isDark?: boolean;
  compact?: boolean;
}

type Block =
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'divider' }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'kpi_grid'; items: { label: string; value: string; note?: string }[] }
  | { type: 'callout'; tone: 'info' | 'warning' | 'success'; lines: string[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: { num: string; text: string }[] }
  | { type: 'paragraph'; text: string };

function isTableSeparatorLine(line: string): boolean {
  const cleaned = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  if (!cleaned) return false;
  const cells = cleaned.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isPipeRow(line: string): boolean {
  const t = line.trim();
  if (!t || t.startsWith('```')) return false;
  const pipes = (t.match(/\|/g) || []).length;
  // Require at least 2 pipes (e.g. "| A | B |") OR 1 pipe when framed by another table line
  return pipes >= 2 || (t.startsWith('|') && pipes >= 1);
}

function splitPipeCells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim());
}

/**
 * Detects concise metric bullet lines such as:
 *   - **Recettes 30 jours :** 776 000 FCFA (17 factures)
 *   - Lits occupés : 3 / 10 (30 %)
 */
function parseKpiBullet(raw: string): { label: string; value: string; note?: string } | null {
  const clean = raw.replace(/^[-*•]\s+/, '').trim();
  // Match "**Label** : Value" or "**Label :** Value" or "Label : 123 FCFA"
  const m = clean.match(/^(?:\*\*([^*]{2,42}?)\*\*|([A-Za-zÀ-ÿ0-9\s/()'’-]{2,36}))\s*:\s*(.+)$/);
  if (!m) return null;
  const label = (m[1] || m[2] || '').replace(/:$/, '').trim();
  const rest = m[3].replace(/\*\*/g, '').trim();
  // Only render as a KPI card when the value starts with or clearly contains a metric number/currency/%
  if (!/\d/.test(rest) || rest.length > 72 || label.length > 42) return null;

  const parenMatch = rest.match(/^(.+?)\s*\(([^)]{1,40})\)\s*$/);
  if (parenMatch) {
    return {
      label,
      value: parenMatch[1].trim(),
      note: parenMatch[2].trim(),
    };
  }
  return { label, value: rest };
}

function parseMarkdownToBlocks(rawContent: string): Block[] {
  // Strip any stray fenced studio_tool JSON blocks or <think> tags just in case
  const sanitized = String(rawContent || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```studio_tool[\s\S]*?```/gi, '')
    .replace(/\r\n/g, '\n')
    .trim();

  if (!sanitized) return [];

  const lines = sanitized.split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Skip raw code fence markers cleanly (render inner content nicely)
    if (trimmed.startsWith('```')) {
      i++;
      continue;
    }

    // Horizontal divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'divider' });
      i++;
      continue;
    }

    // Markdown Pipe Table
    if (
      isPipeRow(trimmed) &&
      i + 1 < lines.length &&
      (isTableSeparatorLine(lines[i + 1]) || isPipeRow(lines[i + 1]))
    ) {
      const headers = splitPipeCells(trimmed).map((h) => h.replace(/\*\*/g, '').trim());
      i++;
      if (i < lines.length && isTableSeparatorLine(lines[i])) {
        i++;
      }
      const rows: string[][] = [];
      while (i < lines.length && isPipeRow(lines[i])) {
        if (!isTableSeparatorLine(lines[i])) {
          const cells = splitPipeCells(lines[i]);
          if (cells.some((c) => c.length > 0)) {
            rows.push(cells);
          }
        }
        i++;
      }
      if (headers.length >= 2) {
        blocks.push({ type: 'table', headers, rows });
        continue;
      }
    }

    // Headings
    if (trimmed.startsWith('# ') || trimmed.startsWith('## ')) {
      blocks.push({
        type: 'h2',
        text: trimmed.replace(/^#{1,2}\s+/, '').replace(/\*\*/g, '').trim(),
      });
      i++;
      continue;
    }
    if (trimmed.startsWith('### ') || trimmed.startsWith('#### ')) {
      blocks.push({
        type: 'h3',
        text: trimmed.replace(/^#{3,4}\s+/, '').replace(/\*\*/g, '').trim(),
      });
      i++;
      continue;
    }

    // Callout / Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().replace(/^>\s*/, ''));
        i++;
      }
      const joined = quoteLines.join(' ').toLowerCase();
      const tone: 'info' | 'warning' | 'success' =
        /(alerte|vigilance|attention|risque|rupture|critique|impayé|retard|warning)/i.test(joined)
          ? 'warning'
          : /(recommand|action|conseil|objectif|succès|positif|optimal)/i.test(joined)
          ? 'success'
          : 'info';
      blocks.push({ type: 'callout', tone, lines: quoteLines });
      continue;
    }

    // Unordered list (auto-promote consecutive metric bullets into a sleek KPI card grid!)
    if (/^[-*•]\s+/.test(trimmed)) {
      const rawItems: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        rawItems.push(lines[i].trim());
        i++;
      }
      const kpiCandidates = rawItems.map(parseKpiBullet);
      const validKpis = kpiCandidates.filter((k): k is { label: string; value: string; note?: string } => Boolean(k));
      if (rawItems.length >= 2 && rawItems.length <= 8 && validKpis.length >= Math.ceil(rawItems.length * 0.75)) {
        blocks.push({ type: 'kpi_grid', items: validKpis });
        // Render any remaining non-KPI bullet lines cleanly beneath
        const leftovers = rawItems.filter((_, idx) => !kpiCandidates[idx]).map((s) => s.replace(/^[-*•]\s+/, ''));
        if (leftovers.length > 0) {
          blocks.push({ type: 'ul', items: leftovers });
        }
      } else {
        blocks.push({
          type: 'ul',
          items: rawItems.map((s) => s.replace(/^[-*•]\s+/, '').trim()),
        });
      }
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const m = lines[i].trim().match(/^(\d+)\.\s+(.*)$/);
        if (m) items.push({ num: m[1], text: m[2].trim() });
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('> ') &&
      !lines[i].trim().startsWith('```') &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !isPipeRow(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

function renderInlineFormatted(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-extrabold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-sky-300 font-mono text-[10.5px] font-semibold"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic opacity-85">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function getStatusPillStyle(val: string): string | null {
  const clean = val.replace(/\*\*/g, '').trim().toUpperCase();
  if (!clean || clean.length > 24) return null;
  if (['PAYE', 'PAYÉ', 'OK', 'LIBRE', 'FAIT', 'VALIDE', 'VALIDÉ', 'TERMINE', 'TERMINÉ', 'ACTIF', 'NORMAL'].includes(clean)) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
  }
  if (['EN_ATTENTE', 'EN ATTENTE', 'PARTIEL', 'OCCUPE', 'OCCUPÉ', 'CRITIQUE', 'SEUIL BAS', 'STOCK BAS', 'MODERE'].includes(clean)) {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25';
  }
  if (['RUPTURE', 'URGENT', 'RETARD', 'ROUGE', 'IMPAYE', 'IMPAYÉ', 'DEPENSE', 'DÉPENSE', 'ALERTE'].includes(clean)) {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25';
  }
  return null;
}

function isNumericCell(val: string): boolean {
  const clean = val.replace(/\*\*/g, '').trim();
  return /^[\d\s.,+\-]+(\s*(FCFA|F|%|lits?|factures?|dossiers?|articles?))?$/i.test(clean);
}

export const RichAiMessageRenderer: React.FC<RichAiMessageRendererProps> = ({
  content,
  isDark = false,
  compact = false,
}) => {
  const blocks = React.useMemo(() => parseMarkdownToBlocks(content), [content]);
  const textSize = compact ? 'text-[12px]' : 'text-xs sm:text-[13px]';

  return (
    <div className="space-y-2.5 leading-relaxed">
      {blocks.map((block, idx) => {
        if (block.type === 'divider') {
          return (
            <div
              key={idx}
              className={`h-px my-2 ${isDark ? 'bg-white/10' : 'bg-slate-200/80'}`}
            />
          );
        }

        if (block.type === 'h2') {
          return (
            <div
              key={idx}
              className={`flex items-center gap-2 pt-1 pb-1.5 border-b ${
                isDark ? 'border-white/10' : 'border-slate-200/80'
              }`}
            >
              <span className="w-1 h-4 rounded-full bg-blue-500 shrink-0" />
              <h3
                className={`${
                  compact ? 'text-[13px]' : 'text-sm sm:text-[15px]'
                } font-black tracking-tight ${isDark ? 'text-sky-300' : 'text-blue-700'}`}
              >
                {block.text}
              </h3>
            </div>
          );
        }

        if (block.type === 'h3') {
          return (
            <h4
              key={idx}
              className={`${
                compact ? 'text-[12px]' : 'text-xs sm:text-[13.5px]'
              } font-extrabold tracking-tight pt-1 ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              {block.text}
            </h4>
          );
        }

        if (block.type === 'kpi_grid') {
          const accents = [
            isDark ? 'border-l-blue-400 bg-blue-500/[0.08]' : 'border-l-blue-600 bg-blue-50/70',
            isDark ? 'border-l-emerald-400 bg-emerald-500/[0.08]' : 'border-l-emerald-600 bg-emerald-50/70',
            isDark ? 'border-l-amber-400 bg-amber-500/[0.08]' : 'border-l-amber-500 bg-amber-50/70',
            isDark ? 'border-l-indigo-400 bg-indigo-500/[0.08]' : 'border-l-indigo-600 bg-indigo-50/70',
          ];
          return (
            <div
              key={idx}
              className={`grid gap-2 ${
                block.items.length === 2
                  ? 'grid-cols-2'
                  : compact
                  ? 'grid-cols-2'
                  : 'grid-cols-2 sm:grid-cols-3'
              }`}
            >
              {block.items.map((kpi, ki) => (
                <div
                  key={ki}
                  className={`rounded-xl border border-l-[3px] px-2.5 py-2 transition-colors ${
                    isDark ? 'border-white/10' : 'border-slate-200/80'
                  } ${accents[ki % accents.length]}`}
                >
                  <p
                    className={`text-[10px] font-bold uppercase tracking-wider truncate ${
                      isDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {kpi.label}
                  </p>
                  <p
                    className={`${
                      compact ? 'text-[13px]' : 'text-sm sm:text-[15px]'
                    } font-black tracking-tight tabular-nums mt-0.5 ${
                      isDark ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    {kpi.value}
                  </p>
                  {kpi.note && (
                    <p
                      className={`text-[10px] font-semibold truncate mt-0.5 ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {kpi.note}
                    </p>
                  )}
                </div>
              ))}
            </div>
          );
        }

        if (block.type === 'table') {
          return (
            <div
              key={idx}
              className={`rounded-xl border overflow-hidden shadow-xs ${
                isDark ? 'border-white/12 bg-[#0b1222]' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr
                      className={
                        isDark
                          ? 'bg-slate-800/90 text-slate-300 border-b border-white/10'
                          : 'bg-slate-900 text-white'
                      }
                    >
                      {block.headers.map((h, hi) => (
                        <th
                          key={hi}
                          className="px-2.5 py-2 text-[10px] font-extrabold uppercase tracking-wider whitespace-nowrap"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? 'divide-white/8' : 'divide-slate-100'}`}>
                    {block.rows.map((row, ri) => (
                      <tr
                        key={ri}
                        className={
                          ri % 2 === 1
                            ? isDark
                              ? 'bg-white/[0.025]'
                              : 'bg-slate-50/70'
                            : ''
                        }
                      >
                        {block.headers.map((_, ci) => {
                          const cell = row[ci] ?? '—';
                          const pillStyle = getStatusPillStyle(cell);
                          const numeric = !pillStyle && isNumericCell(cell);
                          return (
                            <td
                              key={ci}
                              className={`px-2.5 py-2 align-middle ${
                                numeric ? 'text-right font-bold tabular-nums whitespace-nowrap' : ''
                              }`}
                            >
                              {pillStyle ? (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[9.5px] font-extrabold border whitespace-nowrap ${pillStyle}`}
                                >
                                  {cell.replace(/\*\*/g, '').trim()}
                                </span>
                              ) : (
                                renderInlineFormatted(cell)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        if (block.type === 'callout') {
          const styleMap = {
            warning: isDark
              ? 'bg-amber-500/10 border-amber-400/30 text-amber-100'
              : 'bg-amber-50 border-amber-200 text-amber-900',
            success: isDark
              ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-100'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900',
            info: isDark
              ? 'bg-blue-500/10 border-blue-400/30 text-sky-100'
              : 'bg-blue-50 border-blue-200 text-blue-900',
          };
          const IconComp =
            block.tone === 'warning'
              ? AlertTriangle
              : block.tone === 'success'
              ? CheckCircle2
              : Info;
          return (
            <div
              key={idx}
              className={`rounded-xl border px-3 py-2 flex items-start gap-2 ${textSize} ${styleMap[block.tone]}`}
            >
              <IconComp size={14} className="shrink-0 mt-0.5 opacity-90" />
              <div className="space-y-1">
                {block.lines.map((l, li) => (
                  <p key={li}>{renderInlineFormatted(l)}</p>
                ))}
              </div>
            </div>
          );
        }

        if (block.type === 'ul') {
          return (
            <ul key={idx} className="space-y-1.5 pl-0.5">
              {block.items.map((item, ii) => (
                <li key={ii} className={`flex items-start gap-2 ${textSize}`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0 mt-1.5" />
                  <span className="flex-1">{renderInlineFormatted(item)}</span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'ol') {
          return (
            <ol key={idx} className="space-y-1.5">
              {block.items.map((item, ii) => (
                <li key={ii} className={`flex items-start gap-2 ${textSize}`}>
                  <span
                    className={`w-4.5 h-4.5 min-w-[18px] rounded-md text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5 ${
                      isDark
                        ? 'bg-blue-500/20 text-sky-300 border border-blue-400/30'
                        : 'bg-blue-600 text-white'
                    }`}
                  >
                    {item.num}
                  </span>
                  <span className="flex-1">{renderInlineFormatted(item.text)}</span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className={`${textSize} leading-relaxed`}>
            {renderInlineFormatted(block.text)}
          </p>
        );
      })}
    </div>
  );
};
