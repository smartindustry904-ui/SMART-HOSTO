import React, { useMemo, useState } from 'react';
import {
  GripVertical,
  Crosshair,
  Trash2,
  ArrowUp,
  ArrowDown,
  Search,
  BarChart3,
  Table2,
  FileText,
  Layers,
  Activity,
  Filter,
  RotateCcw,
  CalendarDays,
  Columns2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
  LabelList,
} from 'recharts';
import {
  StudioColSpan,
  StudioColorTone,
  StudioCompositeBlock,
  StudioWidget,
  StudioWidgetStyleConfig,
} from '../../src/types/studioWorkspace';
import { executeLiveQuerySpec } from '../../src/utils/liveQueryEngine';

interface StudioWidgetCardProps {
  widget: StudioWidget;
  effectiveColSpan?: StudioColSpan;
  collectionsData: Record<string, any[]>;
  isTargeted: boolean;
  isDark: boolean;
  isFloatingPreview?: boolean;
  inKpiStrip?: boolean;
  onTarget: (widget: StudioWidget) => void;
  onMove: (id: string, dir: 'up' | 'down') => void;
  onToggleWidth?: (id: string) => void;
  onDelete: (id: string) => void;
  onDragStart: (id: string) => void;
  onDropOn: (targetId: string, side?: 'left' | 'right') => void;
}

const COLORS = ['#2563eb', '#10b981', '#6366f1', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6'];

const COL_SPAN_CLASS: Record<StudioColSpan, string> = {
  3: 'col-span-12 sm:col-span-6 lg:col-span-3',
  4: 'col-span-12 sm:col-span-6 lg:col-span-4',
  6: 'col-span-12 lg:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12',
};

const TONE_BADGE_CLASS: Record<StudioColorTone, string> = {
  emerald: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
  rose: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  blue: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30',
  indigo: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30',
  teal: 'bg-teal-500/15 text-teal-600 dark:text-teal-300 border-teal-500/30',
  violet: 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30',
  slate: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
};

const TONE_ROW_HIGHLIGHT_CLASS: Record<StudioColorTone, string> = {
  emerald: 'bg-emerald-500/[0.10] hover:bg-emerald-500/[0.16]',
  rose: 'bg-rose-500/[0.11] hover:bg-rose-500/[0.18]',
  amber: 'bg-amber-500/[0.11] hover:bg-amber-500/[0.18]',
  blue: 'bg-blue-500/[0.10] hover:bg-blue-500/[0.16]',
  indigo: 'bg-indigo-500/[0.10] hover:bg-indigo-500/[0.16]',
  teal: 'bg-teal-500/[0.10] hover:bg-teal-500/[0.16]',
  violet: 'bg-violet-500/[0.10] hover:bg-violet-500/[0.16]',
  slate: 'bg-slate-500/[0.08] hover:bg-slate-500/[0.14]',
};

const TONE_BORDER_CLASS: Record<StudioColorTone, string> = {
  emerald: 'border-emerald-500/55 ring-1 ring-emerald-500/20',
  rose: 'border-rose-500/55 ring-1 ring-rose-500/20',
  amber: 'border-amber-500/55 ring-1 ring-amber-500/20',
  blue: 'border-blue-500/55 ring-1 ring-blue-500/20',
  indigo: 'border-indigo-500/55 ring-1 ring-indigo-500/20',
  teal: 'border-teal-500/55 ring-1 ring-teal-500/20',
  violet: 'border-violet-500/55 ring-1 ring-violet-500/20',
  slate: 'border-slate-400/50',
};

const TONE_TINT_CLASS: Record<StudioColorTone, string> = {
  emerald: 'bg-emerald-500/[0.06] dark:bg-emerald-500/[0.09]',
  rose: 'bg-rose-500/[0.06] dark:bg-rose-500/[0.09]',
  amber: 'bg-amber-500/[0.06] dark:bg-amber-500/[0.09]',
  blue: 'bg-blue-500/[0.06] dark:bg-blue-500/[0.09]',
  indigo: 'bg-indigo-500/[0.06] dark:bg-indigo-500/[0.09]',
  teal: 'bg-teal-500/[0.06] dark:bg-teal-500/[0.09]',
  violet: 'bg-violet-500/[0.06] dark:bg-violet-500/[0.09]',
  slate: 'bg-slate-500/[0.05] dark:bg-slate-500/[0.08]',
};

const TONE_ACCENT_ICON_CLASS: Record<StudioColorTone, string> = {
  emerald: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  rose: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  blue: 'bg-blue-500/12 text-blue-600 dark:text-blue-400',
  indigo: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  teal: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
  violet: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  slate: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
};

function badgeClass(status: string, styleConfig?: StudioWidgetStyleConfig): string {
  const s = String(status || '').toUpperCase();
  if (styleConfig?.statusColors) {
    for (const [key, tone] of Object.entries(styleConfig.statusColors)) {
      if (key && s.includes(key.toUpperCase()) && TONE_BADGE_CLASS[tone]) {
        return TONE_BADGE_CLASS[tone];
      }
    }
  }
  if (['PAYE', 'FAIT', 'OK', 'RECETTE', 'LIBRE', 'TERMINE', 'VALIDE'].some((k) => s.includes(k))) {
    return TONE_BADGE_CLASS.emerald;
  }
  if (['RUPTURE', 'CRITIQUE', 'ROUGE', 'DEPENSE', 'IMPAYE', 'RETARD'].some((k) => s.includes(k))) {
    return TONE_BADGE_CLASS.rose;
  }
  if (['ATTENTE', 'PARTIEL', 'OCCUPE', 'ADMITTED'].some((k) => s.includes(k))) {
    return TONE_BADGE_CLASS.amber;
  }
  return TONE_BADGE_CLASS.blue;
}

function resolveRowHighlightClass(row: Record<string, any>, isDark: boolean, styleConfig?: StudioWidgetStyleConfig): string {
  const map = styleConfig?.rowHighlights || styleConfig?.statusColors;
  if (map) {
    const rowBlob = Object.values(row)
      .map((v) => String(v ?? '').toUpperCase())
      .join(' ');
    for (const [key, tone] of Object.entries(map)) {
      if (key && rowBlob.includes(key.toUpperCase()) && TONE_ROW_HIGHLIGHT_CLASS[tone]) {
        return TONE_ROW_HIGHLIGHT_CLASS[tone];
      }
    }
  }
  return isDark ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50';
}

function fmtVal(val: number, suffix?: string): string {
  return `${Math.round(val || 0).toLocaleString('fr-FR')}${suffix || ''}`;
}

/**
 * Resolves a human / AI / misspelled filter field name (e.g. 'cetegroy', 'categorie', 'Catégorie', 'status', 'etat')
 * to the actual normalized column { key, label } present on this widget's dataset.
 */
function resolveFilterColumn(
  rawField: string,
  cols: { key: string; label: string }[]
): { key: string; label: string } | null {
  const norm = String(rawField || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!norm) return null;

  // 1. Direct key or label match
  const direct = cols.find(
    (c) =>
      c.key.toLowerCase() === norm ||
      c.label
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '') === norm
  );
  if (direct) return direct;

  // 2. Semantic + typo-tolerant match
  const isCategoryLike = /(cat|ceteg|cteg|gorie|gory|serv|dept|depart|famill|type|stand|exam|grav)/i.test(norm);
  if (isCategoryLike) {
    const svcCol = cols.find((c) => c.key === 'service');
    if (svcCol) return svcCol;
  }

  const isStatusLike = /(stat|etat|state|sla|rupt|alert|dispon|occup)/i.test(norm);
  if (isStatusLike) {
    const stCol = cols.find((c) => c.key === 'statut');
    if (stCol) return stCol;
  }

  const isAgentLike = /(agent|caiss|infirm|labor|user|staff|medec|doct)/i.test(norm);
  if (isAgentLike) {
    const agCol = cols.find((c) => c.key === 'agent');
    if (agCol) return agCol;
  }

  const isDateLike = /(date|jour|day|period|mois)/i.test(norm);
  if (isDateLike) {
    const dtCol = cols.find((c) => c.key === 'jour');
    if (dtCol) return dtCol;
  }

  const isProductLike = /(prod|nom|name|patient|libell|article|item)/i.test(norm);
  if (isProductLike) {
    const pCol = cols.find((c) => c.key === 'patient');
    if (pCol) return pCol;
  }

  return cols[1] || cols[0] || null;
}

export const StudioWidgetCard: React.FC<StudioWidgetCardProps> = ({
  widget,
  effectiveColSpan,
  collectionsData,
  isTargeted,
  isDark,
  isFloatingPreview = false,
  inKpiStrip = false,
  onTarget,
  onMove,
  onToggleWidth,
  onDelete,
  onDragStart,
  onDropOn,
}) => {
  const [tableSearch, setTableSearch] = useState('');
  const [activeFilters, setActiveFilters] = useState<Record<string, string>>({});
  const [selectedDay, setSelectedDay] = useState<string>('ALL');
  const [dragSide, setDragSide] = useState<'left' | 'right' | null>(null);
  const spanToUse = effectiveColSpan ?? widget.colSpan;
  const palette =
    widget.styleConfig?.chartPalette && widget.styleConfig.chartPalette.length > 0
      ? widget.styleConfig.chartPalette
      : COLORS;
  const accentTone: StudioColorTone =
    widget.styleConfig?.accentColor || (widget.accent as StudioColorTone) || 'blue';

  const liveData = useMemo(() => {
    if (!widget.querySpec) return null;
    return executeLiveQuerySpec(widget.querySpec, collectionsData);
  }, [widget.querySpec, collectionsData]);

  // Build resolved interactive filter controls configured on this widget (e.g., Catégorie, État, Service)
  const filterControls = useMemo(() => {
    if (!liveData || !Array.isArray(widget.interactiveFilters) || widget.interactiveFilters.length === 0) {
      return [];
    }
    const cols = liveData.columns || [];
    const seenKeys = new Set<string>();
    const controls: { key: string; label: string; options: { value: string; count: number }[] }[] = [];

    widget.interactiveFilters.forEach((rawField) => {
      const col = resolveFilterColumn(rawField, cols);
      if (!col || seenKeys.has(col.key)) return;
      seenKeys.add(col.key);

      const counts = new Map<string, number>();
      liveData.tableRows.forEach((row) => {
        const val = String(row[col.key] ?? '').trim();
        if (!val) return;
        counts.set(val, (counts.get(val) || 0) + 1);
      });
      const options = Array.from(counts.entries())
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));

      controls.push({ key: col.key, label: col.label, options });
    });

    return controls;
  }, [liveData, widget.interactiveFilters]);

  const hasActiveFilterValue = useMemo(
    () => Object.values(activeFilters).some((v) => v && v !== 'ALL') || selectedDay !== 'ALL',
    [activeFilters, selectedDay]
  );

  // Extract distinct activity dates for the Calendar sub-block inside composite_board
  const calendarDays = useMemo(() => {
    if (!liveData) return [];
    const counts = new Map<string, number>();
    liveData.tableRows.forEach((row) => {
      const raw = String(row.jour || row.date || '').trim();
      if (!raw || raw === '—') return;
      counts.set(raw, (counts.get(raw) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([day, count]) => ({ day, count }))
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, 10);
  }, [liveData]);

  const secondaryResults = useMemo(() => {
    if (!widget.secondarySpecs) return [];
    return widget.secondarySpecs.map((s) => ({
      label: s.label,
      suffix: s.suffix,
      result: executeLiveQuerySpec(s.spec, collectionsData),
    }));
  }, [widget.secondarySpecs, collectionsData]);

  const filteredTableRows = useMemo(() => {
    if (!liveData) return [];
    let rows = liveData.tableRows;

    // Apply interactive calendar date filter
    if (selectedDay && selectedDay !== 'ALL') {
      rows = rows.filter((row) => String(row.jour || row.date || '').trim() === selectedDay);
    }

    // Apply interactive dropdown/pill column filters
    Object.entries(activeFilters).forEach(([colKey, selectedVal]) => {
      if (selectedVal && selectedVal !== 'ALL') {
        rows = rows.filter((row) => String(row[colKey] ?? '').trim() === selectedVal);
      }
    });

    const q = tableSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(q))
    );
  }, [liveData, tableSearch, activeFilters, selectedDay]);

  const effectiveChartRows = useMemo(() => {
    if (liveData?.chartRows && liveData.chartRows.length > 0) {
      // If user applied an interactive filter on a chart widget, reflect it cleanly
      if (hasActiveFilterValue && widget.querySpec) {
        const grp = widget.querySpec.groupBy?.[0] || 'service';
        const agg = widget.querySpec.metrics?.[0]?.agg || 'COUNT';
        const metricField = widget.querySpec.metrics?.[0]?.field || 'montant';
        const map = new Map<string, number[]>();
        filteredTableRows.forEach((r) => {
          const k = String(r[grp] ?? 'Autre').slice(0, 22);
          if (!map.has(k)) map.set(k, []);
          map.get(k)!.push(Number(r[metricField] ?? 1) || 0);
        });
        return Array.from(map.entries()).map(([name, vals]) => ({
          name,
          value:
            agg === 'COUNT'
              ? vals.length
              : agg === 'AVG'
              ? Math.round(vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length))
              : Math.round(vals.reduce((a, b) => a + b, 0)),
        }));
      }
      return liveData.chartRows;
    }
    if (widget.fallbackChartRows && widget.fallbackChartRows.length > 0) return widget.fallbackChartRows;
    return [];
  }, [liveData, widget.fallbackChartRows]);

  const getSliceColor = (name: string, idx: number): string => {
    const lower = String(name || '').toLowerCase();
    if (widget.styleConfig?.statusColors) {
      const hexByTone: Record<StudioColorTone, string> = {
        emerald: '#10b981',
        rose: '#ef4444',
        amber: '#f59e0b',
        blue: '#2563eb',
        indigo: '#6366f1',
        teal: '#14b8a6',
        violet: '#8b5cf6',
        slate: '#64748b',
      };
      for (const [k, tone] of Object.entries(widget.styleConfig.statusColors)) {
        if (k && lower.includes(k.toLowerCase()) && hexByTone[tone]) {
          return hexByTone[tone];
        }
      }
    }
    if (lower.includes('vip') || lower.includes('individuel')) return '#6366f1';
    if (lower.includes('semi')) return '#0ea5e9';
    if (lower.includes('commune')) return '#14b8a6';
    if (lower.includes('libre') || lower.includes('disponib') || lower.includes('free')) return '#10b981';
    if (lower.includes('occup')) return '#f59e0b';
    if (lower.includes('rupture') || lower.includes('critique')) return '#ef4444';
    return palette[idx % palette.length];
  };

  const renderChart = (height = 240) => {
    const data = effectiveChartRows;
    if (data.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center text-center py-10 text-slate-400">
          <BarChart3 size={24} className="mb-1.5 opacity-60" />
          <p className="text-xs font-bold">Aucune donnée sur cette période</p>
        </div>
      );
    }

    const variant = widget.chartVariant || 'bar';
    const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0';
    const tickStyle = { fill: isDark ? '#94a3b8' : '#64748b', fontSize: 11 };
    const tooltipStyle = {
      backgroundColor: isDark ? '#0f172a' : '#ffffff',
      borderColor: isDark ? 'rgba(255,255,255,0.15)' : '#e2e8f0',
      borderRadius: '12px',
      fontSize: '12px',
      fontWeight: 700,
    };

    const totalSum = data.reduce((s, d) => s + (Number(d.value) || 0), 0);
    const showLabels = Boolean(widget.showDataLabels);

    return (
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer width="100%" height="100%">
          {variant === 'pie' || variant === 'donut' ? (
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="48%"
                innerRadius={variant === 'donut' ? (showLabels ? 42 : 50) : 0}
                outerRadius={showLabels ? 66 : 80}
                paddingAngle={data.filter((d) => d.value > 0).length > 1 ? 2 : 0}
                labelLine={showLabels ? { stroke: isDark ? '#94a3b8' : '#64748b', strokeWidth: 1 } : false}
                label={
                  showLabels
                    ? ({ name, value, percent }: any) => {
                        const pct = Math.round((Number(percent) || 0) * 100);
                        return `${String(name).slice(0, 18)}: ${value} (${pct}%)`;
                      }
                    : false
                }
              >
                {data.map((entry, i) => (
                  <Cell key={i} fill={getSliceColor(entry.name, i)} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(val: any, name: any) => [fmtVal(Number(val || 0), widget.valueSuffix), name]}
              />
              <Legend
                wrapperStyle={{ fontSize: '11px', fontWeight: 700 }}
                formatter={(val: any) => {
                  const found = data.find((d) => d.name === val);
                  if (!found) return val;
                  const pct = totalSum > 0 ? Math.round((found.value / totalSum) * 100) : 0;
                  return showLabels
                    ? `${val} (${fmtVal(found.value, widget.valueSuffix)} • ${pct}%)`
                    : `${val} (${fmtVal(found.value, widget.valueSuffix)})`;
                }}
              />
            </PieChart>
          ) : variant === 'line' ? (
            <LineChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis dataKey="name" tick={tickStyle} axisLine={false} tickLine={false} />
              <YAxis tick={tickStyle} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line type="monotone" dataKey="value" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 4 }} />
            </LineChart>
          ) : variant === 'area' ? (
            <AreaChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis dataKey="name" tick={tickStyle} axisLine={false} tickLine={false} />
              <YAxis tick={tickStyle} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Area type="monotone" dataKey="value" stroke="#10b981" fill="#10b981" fillOpacity={0.2} strokeWidth={2.5} />
            </AreaChart>
          ) : variant === 'combo' ? (
            <ComposedChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis dataKey="name" tick={tickStyle} axisLine={false} tickLine={false} />
              <YAxis tick={tickStyle} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="value" fill="#2563eb" radius={[6, 6, 0, 0]} maxBarSize={36} />
              <Line type="monotone" dataKey="value" stroke="#f59e0b" strokeWidth={2} />
            </ComposedChart>
          ) : (
            <BarChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis dataKey="name" tick={tickStyle} axisLine={false} tickLine={false} />
              <YAxis tick={tickStyle} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar
                dataKey="value"
                stackId={variant === 'stacked_bar' ? 'a' : undefined}
                radius={[6, 6, 0, 0]}
                maxBarSize={42}
              >
                {data.map((entry, i) => (
                  <Cell key={i} fill={getSliceColor(entry.name, i)} />
                ))}
                {showLabels && (
                  <LabelList
                    dataKey="value"
                    position="top"
                    style={{ fontSize: 10.5, fontWeight: 700, fill: isDark ? '#e4e4e7' : '#334155' }}
                  />
                )}
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    );
  };

  const renderInteractiveFilterBar = () => {
    if (filterControls.length === 0) return null;
    return (
        <div
          className={`mb-2.5 p-2 rounded-lg border flex flex-wrap items-center gap-2 ${
            isDark ? 'bg-[#242426] border-white/[0.07]' : 'bg-slate-50/90 border-slate-200/80'
          }`}
        >
        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-blue-600 dark:text-sky-300 px-1">
          <Filter size={11} />
          Filtres
        </span>

        {filterControls.map((ctrl) => {
          const selected = activeFilters[ctrl.key] || 'ALL';
          // Compact clickable pills when <= 5 options; sleek select dropdown otherwise
          if (ctrl.options.length > 0 && ctrl.options.length <= 5) {
            return (
              <div key={ctrl.key} className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-bold text-slate-400 mr-0.5">{ctrl.label} :</span>
                <button
                  type="button"
                  onClick={() => setActiveFilters((prev) => ({ ...prev, [ctrl.key]: 'ALL' }))}
                  className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer border ${
                    selected === 'ALL'
                      ? 'bg-blue-600 text-white border-blue-500 shadow-xs'
                      : isDark
                      ? 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Toutes ({liveData?.tableRows.length || 0})
                </button>
                {ctrl.options.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setActiveFilters((prev) => ({
                        ...prev,
                        [ctrl.key]: selected === opt.value ? 'ALL' : opt.value,
                      }))
                    }
                    className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer border ${
                      selected === opt.value
                        ? 'bg-blue-600 text-white border-blue-500 shadow-xs'
                        : isDark
                        ? 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {opt.value} ({opt.count})
                  </button>
                ))}
              </div>
            );
          }

          return (
            <label key={ctrl.key} className="inline-flex items-center gap-1.5 text-[11px] font-bold">
              <span className="text-[10px] text-slate-400">{ctrl.label} :</span>
              <select
                value={selected}
                onChange={(e) => setActiveFilters((prev) => ({ ...prev, [ctrl.key]: e.target.value }))}
                className={`px-2 py-1 rounded-lg text-[11px] font-semibold border outline-none cursor-pointer ${
                  isDark
                    ? 'bg-[#11192c] border-white/15 text-white'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <option value="ALL">Toutes ({liveData?.tableRows.length || 0})</option>
                {ctrl.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({opt.count})
                  </option>
                ))}
              </select>
            </label>
          );
        })}

        {hasActiveFilterValue && (
          <button
            type="button"
            onClick={() => setActiveFilters({})}
            className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
            title="Réinitialiser les filtres"
          >
            <RotateCcw size={10} />
            Réinitialiser
          </button>
        )}
      </div>
    );
  };

  const renderTable = (compact = false) => {
    const cols = liveData?.columns || [];
    const rows = compact ? filteredTableRows.slice(0, 5) : filteredTableRows;
    return (
      <div className="space-y-2">
        {!compact && renderInteractiveFilterBar()}
        {!compact && (
          <div className="relative flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Filtrer ce tableau..."
                className={`w-full pl-8 pr-3 py-1.5 rounded-xl text-xs font-semibold border outline-none ${
                  isDark ? 'bg-[#0a0f1c] border-white/12 text-white' : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              />
            </div>
            {(hasActiveFilterValue || tableSearch.trim()) && (
              <span className="text-[10.5px] font-bold text-slate-400 shrink-0 tabular-nums">
                {rows.length} / {liveData?.tableRows.length || 0}
              </span>
            )}
          </div>
        )}
        <div className="overflow-auto max-h-[235px] rounded-xl border border-slate-200/80 dark:border-white/10">
          {rows.length === 0 ? (
            <div className="py-8 text-center text-xs font-bold text-slate-400">
              <Table2 size={22} className="mx-auto mb-1 opacity-60" />
              Aucun enregistrement trouvé
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className={isDark ? 'bg-[#242426] text-zinc-400' : 'bg-slate-50 text-slate-500'}>
                <tr>
                  {cols.map((c) => (
                    <th key={c.key} className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wider whitespace-nowrap">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/8">
                {rows.map((r, i) => (
                  <tr key={r.id || i} className={resolveRowHighlightClass(r, isDark, widget.styleConfig)}>
                    {cols.map((c) => (
                      <td key={c.key} className="px-3 py-2 whitespace-nowrap tabular-nums">
                        {c.key === 'statut' ? (
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${badgeClass(r[c.key], widget.styleConfig)}`}>
                            {r[c.key]}
                          </span>
                        ) : c.key === 'montant' ? (
                          <span className="font-bold">{fmtVal(Number(r[c.key] || 0), ' F')}</span>
                        ) : (
                          <span className="block truncate max-w-[180px] font-medium">{String(r[c.key] ?? '—')}</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      draggable
      onDragStart={() => onDragStart(widget.id)}
      onDragOver={(e) => {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        setDragSide(e.clientX < midX ? 'left' : 'right');
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDragSide(null);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        const side = dragSide || 'left';
        setDragSide(null);
        onDropOn(widget.id, side);
      }}
      className={`${isFloatingPreview || inKpiStrip ? 'w-full' : COL_SPAN_CLASS[spanToUse]} group relative rounded-2xl border p-3 flex flex-col transition-all duration-200 ${
        isTargeted
          ? 'ring-2 ring-[#3b9eff] border-[#60cdff]/80 shadow-[0_12px_32px_-6px_rgba(59,158,255,0.38),inset_0_1px_0_rgba(255,255,255,0.28)]'
          : dragSide
          ? 'border-[#3b9eff] ring-2 ring-[#3b9eff]/45 scale-[1.005]'
          : widget.styleConfig?.borderColor && TONE_BORDER_CLASS[widget.styleConfig.borderColor]
          ? `${isDark ? 'bg-[#28282c]' : 'bg-white'} ${TONE_BORDER_CLASS[widget.styleConfig.borderColor]}`
          : isDark
          ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] hover:border-[#60cdff]/45 shadow-[0_12px_30px_-6px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.22)]'
          : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-300/85 hover:border-[#0078d4]/50 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]'
      } ${
        widget.styleConfig?.cardBgTint && widget.styleConfig.cardBgTint !== 'none'
          ? TONE_TINT_CLASS[widget.styleConfig.cardBgTint]
          : ''
      }`}
    >
      {/* Directional Side-by-Side Drop Indicator when dragging another widget over left/right half */}
      {dragSide && !isFloatingPreview && (
        <>
          <div
            className={`absolute ${
              dragSide === 'left' ? '-left-2' : '-right-2'
            } inset-y-2 w-1.5 rounded-full bg-blue-500 shadow-[0_0_14px_rgba(37,99,235,0.9)] pointer-events-none z-20`}
          />
          <span
            className={`absolute top-2 ${
              dragSide === 'left' ? 'left-2' : 'right-2'
            } z-20 px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-black shadow-md pointer-events-none`}
          >
            {dragSide === 'left' ? '⇤ Côte à côte (Gauche)' : 'Côte à côte (Droite) ⇥'}
          </span>
        </>
      )}

      {/* Clean Studio Header (No cluttered percentage buttons) */}
      <div className="flex items-center justify-between gap-1.5 mb-2 pb-1.5 border-b border-slate-100 dark:border-white/8">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-blue-500 shrink-0"
            title="Glisser pour déplacer"
          >
            <GripVertical size={15} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs sm:text-sm font-black tracking-tight truncate">{widget.title}</h3>
              {widget.querySpec && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" title="Connecté en temps réel" />
              )}
            </div>
            {widget.subtitle && (
              <p className="text-[10px] font-semibold text-slate-400 truncate">{widget.subtitle}</p>
            )}
          </div>
        </div>

        {/* Minimal Hover / Active Studio Controls */}
        {!isFloatingPreview && (
        <div
          className={`flex items-center gap-1 shrink-0 transition-opacity ${
            isTargeted ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={() => onTarget(widget)}
            title="Cibler ce widget pour l'éditer via l'Assistant IA"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${
              isTargeted
                ? 'bg-blue-600 text-white border-blue-500'
                : isDark
                ? 'bg-white/5 text-sky-300 border-white/12 hover:bg-blue-600 hover:text-white'
                : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-600 hover:text-white'
            }`}
          >
            <Crosshair size={11} />
            <span className="hidden sm:inline">{isTargeted ? 'Ciblé' : 'Cibler'}</span>
          </button>

          {onToggleWidth && !inKpiStrip && (
            <button
              type="button"
              onClick={() => onToggleWidth(widget.id)}
              title="Ajuster la largeur (1/2 • 1/3 • Pleine largeur)"
              className="p-1 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-sky-300 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
            >
              <Columns2 size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onMove(widget.id, 'up')}
            title="Monter"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
          >
            <ArrowUp size={12} />
          </button>
          <button
            type="button"
            onClick={() => onMove(widget.id, 'down')}
            title="Descendre"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
          >
            <ArrowDown size={12} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(widget.id)}
            title="Supprimer ce widget"
            className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
          >
            <Trash2 size={12} />
          </button>
        </div>
        )}
      </div>

      {/* Polymorphic Body */}
      {widget.type === 'kpi_single' && (
        <div className="py-0.5 flex items-end justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xl sm:text-2xl font-black tracking-tight tabular-nums truncate">
              {fmtVal(liveData?.primaryValue || 0, widget.valueSuffix)}
            </p>
            <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {liveData?.totalCount || 0} enr. temps réel
            </p>
          </div>
          <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${TONE_ACCENT_ICON_CLASS[accentTone]}`}>
            <Activity size={16} />
          </span>
        </div>
      )}

      {widget.type === 'kpi_group' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
            <p className="text-[10px] font-bold uppercase text-slate-400">{liveData?.primaryLabel || 'Total'}</p>
            <p className="text-lg font-black tabular-nums mt-0.5">{fmtVal(liveData?.primaryValue || 0, widget.valueSuffix)}</p>
          </div>
          {secondaryResults.map((sr, i) => (
            <div key={i} className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
              <p className="text-[10px] font-bold uppercase text-slate-400 truncate">{sr.label}</p>
              <p className="text-lg font-black tabular-nums mt-0.5">{fmtVal(sr.result.primaryValue, sr.suffix)}</p>
            </div>
          ))}
        </div>
      )}

      {widget.type === 'chart' && (
        <>
          {renderInteractiveFilterBar()}
          {renderChart(205)}
        </>
      )}

      {widget.type === 'table' && renderTable(false)}

      {widget.type === 'text_board' && (
        <div className="space-y-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-200">
          {(widget.markdownContent || 'Aucune note rédigée.').split('\n').map((line, i) => {
            const t = line.trim();
            if (!t) return <div key={i} className="h-1" />;
            if (t.startsWith('### ')) return <h4 key={i} className="font-black text-blue-600 dark:text-sky-300">{t.slice(4)}</h4>;
            if (t.startsWith('- ')) return <p key={i} className="pl-2">• {t.slice(2)}</p>;
            return <p key={i}>{t}</p>;
          })}
        </div>
      )}

      {widget.type === 'summary_board' && (
        <div className="space-y-2">
          {effectiveChartRows.slice(0, 6).map((row, idx) => {
            const maxVal = Math.max(1, ...effectiveChartRows.map((x) => x.value));
            const pct = Math.round((row.value / maxVal) * 100);
            return (
              <div key={idx} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="truncate">{row.name}</span>
                  <span className="tabular-nums text-blue-600 dark:text-sky-300">
                    {fmtVal(row.value, widget.valueSuffix)}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${pct}%`, backgroundColor: getSliceColor(row.name, idx) }}
                  />
                </div>
              </div>
            );
          })}
          {effectiveChartRows.length === 0 && (
            <p className="text-xs text-slate-400 py-4 text-center">Aucune donnée disponible</p>
          )}
        </div>
      )}

      {widget.type === 'composite_board' && (() => {
        const blocks: StudioCompositeBlock[] =
          widget.compositeBlocks && widget.compositeBlocks.length > 0
            ? widget.compositeBlocks
            : ['kpis', 'filters', 'chart', 'table', 'text'];
        const hasBlock = (b: StudioCompositeBlock) => blocks.includes(b);
        const topItem = effectiveChartRows[0];
        return (
          <div className="space-y-3.5">
            {/* Composable KPI Summary Strip */}
            {hasBlock('kpis') && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className={`p-3 rounded-xl border flex items-center justify-between ${TONE_TINT_CLASS[accentTone]} border-slate-200/70 dark:border-white/10`}>
                  <div>
                    <p className="text-[10px] font-extrabold uppercase text-slate-500 dark:text-zinc-400">Total Live</p>
                    <p className="text-lg font-black tabular-nums mt-0.5">{fmtVal(liveData?.primaryValue || 0, widget.valueSuffix)}</p>
                  </div>
                  <Layers size={18} className="opacity-70" />
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                  <p className="text-[10px] font-extrabold uppercase text-slate-500 dark:text-zinc-400">Enregistrements</p>
                  <p className="text-lg font-black tabular-nums mt-0.5">{filteredTableRows.length}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                  <p className="text-[10px] font-extrabold uppercase text-slate-500 dark:text-zinc-400">Catégorie #1</p>
                  <p className="text-xs font-black truncate mt-1">{topItem ? topItem.name : '—'}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
                  <p className="text-[10px] font-extrabold uppercase text-slate-500 dark:text-zinc-400">Groupes Actifs</p>
                  <p className="text-lg font-black tabular-nums mt-0.5">{effectiveChartRows.length}</p>
                </div>
              </div>
            )}

            {/* Composable Interactive Calendar / Activity Date Strip */}
            {hasBlock('calendar') && calendarDays.length > 0 && (
              <div className={`p-2 rounded-xl border flex flex-wrap items-center gap-1.5 ${isDark ? 'bg-[#242426] border-white/[0.07]' : 'bg-slate-50/90 border-slate-200/80'}`}>
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300 px-1">
                  <CalendarDays size={11} />
                  Calendrier
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedDay('ALL')}
                  className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold border cursor-pointer ${
                    selectedDay === 'ALL'
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : isDark
                      ? 'bg-white/5 text-slate-300 border-white/10'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  Toutes les dates
                </button>
                {calendarDays.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    onClick={() => setSelectedDay((prev) => (prev === d.day ? 'ALL' : d.day))}
                    className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold border cursor-pointer tabular-nums ${
                      selectedDay === d.day
                        ? 'bg-indigo-600 text-white border-indigo-500'
                        : isDark
                        ? 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {d.day} ({d.count})
                  </button>
                ))}
              </div>
            )}

            {/* Composable Filter Bar (shared by chart + table) */}
            {hasBlock('filters') && renderInteractiveFilterBar()}

            {/* Composable Text Narrative Card */}
            {hasBlock('text') && widget.markdownContent && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10 text-xs flex items-start gap-2 leading-relaxed">
                <FileText size={14} className="text-indigo-500 shrink-0 mt-0.5" />
                <span>{widget.markdownContent}</span>
              </div>
            )}

            {/* Composable Chart + Table Layout */}
            {(hasBlock('chart') || hasBlock('table')) && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {hasBlock('chart') && (
                  <div className={hasBlock('table') ? 'lg:col-span-5' : 'lg:col-span-12'}>
                    {renderChart(220)}
                  </div>
                )}
                {hasBlock('table') && (
                  <div className={hasBlock('chart') ? 'lg:col-span-7' : 'lg:col-span-12'}>
                    {renderTable(true)}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Optional Custom Footer Label / Caption (editable via AI @Widget targeting) */}
      {widget.footerLabel && (
        <div className="mt-3 pt-2 border-t border-slate-100 dark:border-white/8 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500/70 shrink-0" />
          <span>{widget.footerLabel}</span>
        </div>
      )}
    </div>
  );
};
