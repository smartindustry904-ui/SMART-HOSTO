export type LiveQueryEntity =
  | 'factures'
  | 'visites'
  | 'hospitalisations'
  | 'soins'
  | 'labo_examens'
  | 'pharmacie_stock'
  | 'urgences'
  | 'maternite'
  | 'comptabilite'
  | 'personnel'
  | 'patients'
  | 'consultations'
  | 'ordonnances'
  | 'dettes'
  | 'services'
  | 'rendez_vous'
  | 'partenaires';

export type LiveQueryDateRange = 'TODAY' | 'LAST_7_DAYS' | 'LAST_30_DAYS' | 'ALL';

export type LiveMetricAgg = 'SUM' | 'COUNT' | 'AVG' | 'MIN' | 'MAX';

export interface LiveQueryMetric {
  field: string;
  agg: LiveMetricAgg;
  alias: string;
}

export interface LiveQuerySpec {
  entity: LiveQueryEntity;
  metrics: LiveQueryMetric[];
  groupBy?: string[];
  filters?: {
    statut?: string;
    service?: string;
    dateRange?: LiveQueryDateRange;
  };
  orderBy?: {
    field: string;
    dir: 'ASC' | 'DESC';
  };
  limit?: number;
}

export type StudioWidgetType =
  | 'kpi_single'
  | 'kpi_group'
  | 'chart'
  | 'table'
  | 'text_board'
  | 'summary_board'
  | 'composite_board';

export type StudioChartVariant =
  | 'bar'
  | 'stacked_bar'
  | 'line'
  | 'area'
  | 'pie'
  | 'donut'
  | 'combo';

export type StudioColSpan = 3 | 4 | 6 | 8 | 12;

export type StudioCompositeBlock = 'kpis' | 'calendar' | 'filters' | 'chart' | 'table' | 'text';

export type StudioColorTone = 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'teal' | 'violet' | 'slate';

export interface StudioWidgetStyleConfig {
  accentColor?: StudioColorTone;
  borderColor?: StudioColorTone;
  cardBgTint?: 'none' | StudioColorTone;
  /** Custom conditional badge/status highlights, e.g. { CRITIQUE: 'rose', RUPTURE: 'rose', OK: 'emerald', PAYE: 'emerald' } */
  statusColors?: Record<string, StudioColorTone>;
  /** Highlight entire table rows matching a status/keyword (e.g. { CRITIQUE: 'rose', PAYE: 'emerald' }) */
  rowHighlights?: Record<string, StudioColorTone>;
  /** Custom chart hex palette */
  chartPalette?: string[];
}

export interface StudioWidget {
  id: string;
  type: StudioWidgetType;
  title: string;
  subtitle?: string;
  footerLabel?: string;
  colSpan: StudioColSpan;
  rowSpan?: 1 | 2;
  order: number;
  accent?: 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'teal' | 'violet';
  querySpec?: LiveQuerySpec;
  chartVariant?: StudioChartVariant;
  valueSuffix?: string;
  markdownContent?: string;
  /** Optional fallback chart series computed from verified live DB snapshot */
  fallbackChartRows?: { name: string; value: number }[];
  /** Optional interactive filter bar fields displayed on the widget (e.g. ['service', 'statut', 'agent']) */
  interactiveFilters?: string[];
  /** Show direct data labels on chart slices / bars (e.g. room standards + counts/percentages on donut charts) */
  showDataLabels?: boolean;
  /** Composable sub-blocks rendered inside a composite_board global container */
  compositeBlocks?: StudioCompositeBlock[];
  /** Rich visual customizations (accent, border, tint, conditional status/row color highlights, chart palette) */
  styleConfig?: StudioWidgetStyleConfig;
  /** Optional secondary metrics for kpi_group or composite_board */
  secondarySpecs?: { label: string; spec: LiveQuerySpec; suffix?: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface StudioPage {
  id: string;
  name: string;
  widgets: StudioWidget[];
  createdAt: string;
}

export type StudioExportFormat = 'pdf' | 'xlsx' | 'docx' | 'csv';

export interface StudioDocumentKpi {
  label: string;
  value: string;
  sublabel?: string;
  accent?: 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo';
}

export interface StudioDocumentBreakdown {
  title: string;
  items: { name: string; value: number; formattedValue: string }[];
}

export interface StudioDocumentAttachment {
  id: string;
  filename: string;
  format: StudioExportFormat;
  title: string;
  subtitle?: string;
  periodLabel?: string;
  markdownContent: string;
  tableTitle?: string;
  closingSummary?: string;
  rows: Record<string, any>[];
  columns?: { key: string; label: string }[];
  kpis?: StudioDocumentKpi[];
  breakdown?: StudioDocumentBreakdown;
  secondaryTable?: {
    title: string;
    columns: { key: string; label: string }[];
    rows: Record<string, any>[];
  };
  hospitalName: string;
}

export interface StudioWhatsAppDelivery {
  id: string;
  recipientName: string;
  recipientRole?: string;
  phone: string;
  type: 'message' | 'document';
  filename?: string;
  format?: StudioExportFormat;
  previewText?: string;
  success: boolean;
  templateSent?: boolean;
  metaMessageId?: string;
  error?: string;
  sentAt: string;
}

export interface StudioChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  targetWidgetTitle?: string;
  toolBadges?: string[];
  document?: StudioDocumentAttachment;
  whatsappDeliveries?: StudioWhatsAppDelivery[];
}
