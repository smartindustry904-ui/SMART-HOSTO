import {
  LiveQueryEntity,
  LiveQueryDateRange,
  LiveQuerySpec,
  StudioChartVariant,
  StudioColSpan,
  StudioDocumentAttachment,
  StudioExportFormat,
  StudioWidget,
  StudioWidgetType,
} from '../types/studioWorkspace';
import { executeLiveQuerySpec } from './liveQueryEngine';
import { fetchLiveHospitalBiSnapshot, fmtFCFA } from './hospitalBiAnalyst';
import { getApiUrl } from './apiConfig';

export interface StudioMutationActions {
  createWidget: (widget: Omit<StudioWidget, 'id' | 'order' | 'createdAt' | 'updatedAt'>) => StudioWidget;
  updateWidget: (id: string, patch: Partial<StudioWidget>) => void;
  moveResizeWidget: (id: string, colSpan?: StudioColSpan, position?: 'top' | 'bottom' | 'up' | 'down') => void;
  deleteWidget: (id: string) => void;
}

export interface StudioOrchestratorResult {
  reply: string;
  toolBadges: string[];
  document?: StudioDocumentAttachment;
}

function detectEntity(text: string): LiveQueryEntity {
  const q = text.toLowerCase();
  if (/(pharm|stock|rupture|médicament|medicament|drug|meds|inventory)/i.test(q)) return 'pharmacie_stock';
  if (/(labo|lab\b|examen|exam|analyse|test|biolog)/i.test(q)) return 'labo_examens';
  if (/(soin|infirm|nurs|care|sla)/i.test(q)) return 'soins';
  if (/(lit|lits|bed|beds|chambre|room|hospit|inpatient|vip)/i.test(q)) return 'hospitalisations';
  if (/(urgence|emergenc|triage|\ber\b)/i.test(q)) return 'urgences';
  if (/(matern|cpn|accouchement|birth|deliver|pregnan)/i.test(q)) return 'maternite';
  if (/(compta|account|dépense|depense|expense|charge|payroll|salary|salaire)/i.test(q)) return 'comptabilite';
  if (/(visite|visit|accueil|reception|patient|consultation|admission)/i.test(q)) return 'visites';
  return 'factures';
}

function detectDateRange(text: string): LiveQueryDateRange {
  const q = text.toLowerCase();
  if (q.includes("aujourd'hui") || q.includes('jour') && q.includes('ce')) return 'TODAY';
  if (q.includes('7 jour') || q.includes('semaine')) return 'LAST_7_DAYS';
  if (q.includes('30 jour') || q.includes('mois')) return 'LAST_30_DAYS';
  return 'LAST_30_DAYS';
}

function detectChartVariant(text: string): StudioChartVariant | undefined {
  const q = text.toLowerCase();
  if (q.includes('empil') || q.includes('stacked')) return 'stacked_bar';
  if (q.includes('donut') || q.includes('anneau')) return 'donut';
  if (q.includes('camembert') || q.includes('secteur') || q.includes('pie')) return 'pie';
  if (q.includes('courbe') || q.includes('ligne') || q.includes('line')) return 'line';
  if (q.includes('aire') || q.includes('area')) return 'area';
  if (q.includes('combo') || q.includes('combin')) return 'combo';
  if (q.includes('barre') || q.includes('bar')) return 'bar';
  return undefined;
}

function detectColSpan(text: string): StudioColSpan | undefined {
  const q = text.toLowerCase();
  if (q.includes('pleine largeur') || q.includes('100%') || q.includes('tout large') || q.includes('full')) return 12;
  if (q.includes('66%') || q.includes('deux tiers')) return 8;
  if (q.includes('50%') || q.includes('moitié') || q.includes('moitie') || q.includes('demi')) return 6;
  if (q.includes('33%') || q.includes('tiers')) return 4;
  if (q.includes('25%') || q.includes('quart') || q.includes('petit')) return 3;
  return undefined;
}

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'query_live_analytics',
        description: 'Interroge les données hospitalières temps réel de l’établissement pour répondre à une question opérationnelle ou financière.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite'],
            },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            statut: { type: 'STRING' },
            groupBy: { type: 'STRING' },
          },
          required: ['entity'],
        },
      },
      {
        name: 'generate_document',
        description: 'Génère un document ou export téléchargeable (.pdf, .xlsx, .docx, .csv) alimenté par les données temps réel.',
        parameters: {
          type: 'OBJECT',
          properties: {
            format: { type: 'STRING', enum: ['pdf', 'xlsx', 'docx', 'csv'] },
            title: { type: 'STRING' },
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite'],
            },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
          },
          required: ['format', 'title', 'entity'],
        },
      },
      {
        name: 'create_widget',
        description: 'Crée et ajoute un nouveau widget dynamique (lié en temps réel à la base) sur le canevas 12 colonnes.',
        parameters: {
          type: 'OBJECT',
          properties: {
            type: { type: 'STRING', enum: ['kpi_single', 'kpi_group', 'chart', 'table', 'text_board', 'summary_board', 'composite_board'] },
            title: { type: 'STRING' },
            subtitle: { type: 'STRING' },
            colSpan: { type: 'INTEGER' },
            chartVariant: { type: 'STRING', enum: ['bar', 'stacked_bar', 'line', 'area', 'pie', 'donut', 'combo'] },
            entity: {
              type: 'STRING',
              enum: ['factures', 'visites', 'hospitalisations', 'soins', 'labo_examens', 'pharmacie_stock', 'urgences', 'maternite', 'comptabilite'],
            },
            agg: { type: 'STRING', enum: ['SUM', 'COUNT', 'AVG'] },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            statut: { type: 'STRING' },
            groupBy: { type: 'STRING' },
            markdownContent: { type: 'STRING' },
          },
          required: ['type', 'title'],
        },
      },
      {
        name: 'update_widget',
        description: 'Modifie un widget existant (titre, type de graphique, filtres, requête ou contenu).',
        parameters: {
          type: 'OBJECT',
          properties: {
            widgetId: { type: 'STRING' },
            title: { type: 'STRING' },
            subtitle: { type: 'STRING' },
            footerLabel: { type: 'STRING', description: 'Texte ou légende explicative affichée en bas du widget' },
            chartVariant: { type: 'STRING', enum: ['bar', 'stacked_bar', 'line', 'area', 'pie', 'donut', 'combo'] },
            colSpan: { type: 'INTEGER' },
            dateRange: { type: 'STRING', enum: ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'ALL'] },
            statut: { type: 'STRING' },
            markdownContent: { type: 'STRING' },
          },
          required: ['widgetId'],
        },
      },
      {
        name: 'move_resize_widget',
        description: 'Déplace ou redimensionne un widget sur le canevas 12 colonnes.',
        parameters: {
          type: 'OBJECT',
          properties: {
            widgetId: { type: 'STRING' },
            colSpan: { type: 'INTEGER' },
            position: { type: 'STRING', enum: ['top', 'bottom', 'up', 'down'] },
          },
          required: ['widgetId'],
        },
      },
      {
        name: 'delete_widget',
        description: 'Supprime un widget du canevas Studio IA.',
        parameters: {
          type: 'OBJECT',
          properties: {
            widgetId: { type: 'STRING' },
          },
          required: ['widgetId'],
        },
      },
    ],
  },
];

function sanitizeColSpan(val: any, fallback: StudioColSpan = 6): StudioColSpan {
  const n = Number(val);
  if (n === 3 || n === 4 || n === 6 || n === 8 || n === 12) return n;
  if (n >= 10) return 12;
  if (n >= 7) return 8;
  if (n >= 5) return 6;
  if (n >= 4) return 4;
  return fallback;
}

export async function runStudioAiTurn(params: {
  prompt: string;
  tenantId: string;
  hospitalName: string;
  widgets: StudioWidget[];
  targetWidget: StudioWidget | null;
  collectionsData: Record<string, any[]>;
  actions: StudioMutationActions;
  apiKey?: string;
  nvidiaApiKey?: string;
  nvidiaModel?: string;
}): Promise<StudioOrchestratorResult> {
  const { prompt, tenantId, hospitalName, widgets, targetWidget, collectionsData, actions, apiKey, nvidiaApiKey, nvidiaModel } = params;
  const trimmed = prompt.trim();
  const q = trimmed.toLowerCase();
  const toolBadges: string[] = [];

  const executeToolCall = async (
    name: string,
    args: Record<string, any>
  ): Promise<{ confirmation?: string; doc?: StudioDocumentAttachment }> => {
    if (name === 'create_widget') {
      const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
      const wType = (args.type as StudioWidgetType) || 'chart';
      const agg = args.agg || (entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT');
      const created = actions.createWidget({
        type: wType,
        title: args.title || 'Nouveau Widget Live',
        subtitle: args.subtitle || `Données temps réel (${entity})`,
        footerLabel: args.footerLabel,
        colSpan: sanitizeColSpan(args.colSpan, wType === 'kpi_single' ? 3 : wType === 'table' || wType === 'composite_board' ? 12 : 6),
        chartVariant: (args.chartVariant as StudioChartVariant) || 'bar',
        valueSuffix: agg === 'SUM' && (entity === 'factures' || entity === 'comptabilite' || entity === 'hospitalisations') ? ' F' : '',
        markdownContent: args.markdownContent,
        querySpec:
          wType === 'text_board'
            ? undefined
            : {
                entity,
                metrics: [{ field: 'montant', agg, alias: args.title || 'total' }],
                groupBy: [args.groupBy || 'service'],
                filters: {
                  dateRange: (args.dateRange as LiveQueryDateRange) || 'LAST_30_DAYS',
                  ...(args.statut ? { statut: args.statut } : {}),
                },
                orderBy: { field: 'total', dir: 'DESC' },
                limit: 8,
              },
      });
      toolBadges.push(`create_widget: ${created.title}`);
      return { confirmation: `Widget **« ${created.title} »** ajouté en temps réel sur votre canevas.` };
    }
    if (name === 'update_widget') {
      const wid = args.widgetId || targetWidget?.id;
      const existing = widgets.find((w) => w.id === wid);
      if (existing) {
        const patch: Partial<StudioWidget> = {};
        if (args.title) patch.title = args.title;
        if (args.subtitle) patch.subtitle = args.subtitle;
        if (args.footerLabel) patch.footerLabel = args.footerLabel;
        if (args.chartVariant) patch.chartVariant = args.chartVariant;
        if (args.colSpan) patch.colSpan = sanitizeColSpan(args.colSpan, existing.colSpan);
        if (args.markdownContent) patch.markdownContent = args.markdownContent;
        if (existing.querySpec && (args.dateRange || args.statut)) {
          patch.querySpec = {
            ...existing.querySpec,
            filters: {
              ...(existing.querySpec.filters || {}),
              ...(args.dateRange ? { dateRange: args.dateRange } : {}),
              ...(args.statut ? { statut: args.statut } : {}),
            },
          };
        }
        actions.updateWidget(existing.id, patch);
        toolBadges.push(`update_widget: ${existing.title}`);
        return { confirmation: `Widget **« ${existing.title} »** mis à jour.` };
      }
      return {};
    }
    if (name === 'move_resize_widget') {
      const wid = args.widgetId || targetWidget?.id;
      const existing = widgets.find((w) => w.id === wid);
      if (existing) {
        actions.moveResizeWidget(
          existing.id,
          args.colSpan ? sanitizeColSpan(args.colSpan, existing.colSpan) : undefined,
          args.position
        );
        toolBadges.push(`move_resize: ${existing.title}`);
        return { confirmation: `Position/largeur de **« ${existing.title} »** ajustée.` };
      }
      return {};
    }
    if (name === 'delete_widget') {
      const wid = args.widgetId || targetWidget?.id;
      const existing = widgets.find((w) => w.id === wid);
      if (existing) {
        actions.deleteWidget(existing.id);
        toolBadges.push(`delete_widget: ${existing.title}`);
        return { confirmation: `Widget **« ${existing.title} »** supprimé du canevas.` };
      }
      return {};
    }
    if (name === 'generate_document') {
      const format = (args.format as StudioExportFormat) || 'pdf';
      const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
      const dateRange = (args.dateRange as LiveQueryDateRange) || 'LAST_30_DAYS';
      const docResult = await buildLiveDocumentAttachment({
        format,
        title: args.title || `Rapport ${entity}`,
        entity,
        dateRange,
        tenantId,
        hospitalName,
        collectionsData,
      });
      toolBadges.push(`generate_document: .${format}`);
      return {
        doc: docResult,
        confirmation: `Votre fichier **${docResult.filename}** a été généré avec les données temps réel.`,
      };
    }
    if (name === 'query_live_analytics') {
      const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
      const spec: LiveQuerySpec = {
        entity,
        metrics: [{ field: 'montant', agg: entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT', alias: 'total' }],
        groupBy: [args.groupBy || 'service'],
        filters: { dateRange: args.dateRange || 'LAST_30_DAYS', ...(args.statut ? { statut: args.statut } : {}) },
        orderBy: { field: 'total', dir: 'DESC' },
        limit: 6,
      };
      const qRes = executeLiveQuerySpec(spec, collectionsData);
      const isMoney = entity === 'factures' || entity === 'comptabilite';
      const topLines = qRes.chartRows
        .slice(0, 5)
        .map((r) => `- **${r.name}** : ${isMoney ? fmtFCFA(r.value) : r.value}`)
        .join('\n');
      toolBadges.push(`query_live_analytics: ${entity}`);
      return {
        confirmation: `Voici les chiffres temps réel (**${entity}** — ${qRes.totalCount} enregistrements) :\n- **Total :** ${
          isMoney ? fmtFCFA(qRes.primaryValue) : qRes.primaryValue
        }\n${topLines || '- Aucune donnée sur cette période.'}`,
      };
    }
    return {};
  };

  // 0. PRIMARY ENGINE: NVIDIA Nemotron 3.5 via SmartHosto Cloud Run Backend (/api/ai/bi-analyst)
  try {
    const liveSnap = await fetchLiveHospitalBiSnapshot(tenantId, hospitalName);
    const canvasSummary = widgets.map((w) => ({
      id: w.id,
      type: w.type,
      title: w.title,
      colSpan: w.colSpan,
      chartVariant: w.chartVariant,
      footerLabel: w.footerLabel,
      entity: w.querySpec?.entity,
    }));

    const studioMetaPrompt = `Tu es l'Assistant Studio IA de SmartHosto SIH pour "${hospitalName}".
Réponds dans la MÊME LANGUE que l'utilisateur (français ou anglais).

CONTEXTE DU CANEVAS STUDIO (12 colonnes) :
- Widgets actuels : ${JSON.stringify(canvasSummary)}
- Widget ciblé (@Widget) : ${targetWidget ? JSON.stringify({ id: targetWidget.id, type: targetWidget.type, title: targetWidget.title, colSpan: targetWidget.colSpan, chartVariant: targetWidget.chartVariant, footerLabel: targetWidget.footerLabel, entity: targetWidget.querySpec?.entity }) : 'AUCUN'}

RÈGLES D'EXÉCUTION :
1. Si l'utilisateur te salue ("hey", "bonjour", "merci") ou pose une question d'analyse/chiffres sans demander de modifier le canevas ni de fichier téléchargeable, réponds directement et naturellement en texte clair (avec les vrais chiffres du snapshot) SANS bloc JSON.
2. Si l'utilisateur demande d'AJOUTER, MODIFIER (ex: titre, légende/label en bas footerLabel, type de graphique, période), REDIMENSIONNER/DÉPLACER ou SUPPRIMER un widget, OU de GÉNÉRER UN FICHIER TÉLÉCHARGEABLE (pdf, xlsx, docx, csv), inclus À LA FIN de ta réponse un bloc JSON strict entouré de \`\`\`studio_tool et \`\`\` au format :
\`\`\`studio_tool
{
  "tool": "create_widget | update_widget | move_resize_widget | delete_widget | generate_document",
  "args": {
    "widgetId": "id du widget ciblé si modification/déplacement/suppression",
    "type": "kpi_single | kpi_group | chart | table | text_board | summary_board | composite_board",
    "title": "Titre",
    "subtitle": "Sous-titre optionnel",
    "footerLabel": "Texte/légende explicative affichée en bas du widget",
    "colSpan": 3,
    "chartVariant": "bar | stacked_bar | line | area | pie | donut | combo",
    "entity": "factures | visites | hospitalisations | soins | labo_examens | pharmacie_stock | urgences | maternite | comptabilite",
    "dateRange": "TODAY | LAST_7_DAYS | LAST_30_DAYS | ALL",
    "position": "top | bottom | up | down",
    "format": "pdf | xlsx | docx | csv"
  }
}
\`\`\`

MESSAGE UTILISATEUR :
${trimmed}`;

    const backendRes = await fetch(getApiUrl('/api/ai/bi-analyst'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: studioMetaPrompt,
        history: [],
        snapshot: liveSnap,
        userName: 'Direction Studio IA',
      }),
    });

    if (backendRes.ok) {
      const bData = await backendRes.json();
      if (bData?.success && bData?.text) {
        const rawReply = String(bData.text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        const toolMatch = rawReply.match(/```studio_tool\s*([\s\S]*?)```/i);
        const visibleText = rawReply.replace(/```studio_tool[\s\S]*?```/gi, '').trim();

        if (toolMatch?.[1]) {
          try {
            const parsed = JSON.parse(toolMatch[1].trim());
            const actionsList = Array.isArray(parsed) ? parsed : [parsed];
            let generatedDoc: StudioDocumentAttachment | undefined;
            const confirmations: string[] = [];
            for (const act of actionsList) {
              if (act?.tool) {
                const r = await executeToolCall(act.tool, act.args || {});
                if (r.doc) generatedDoc = r.doc;
                if (r.confirmation) confirmations.push(r.confirmation);
              }
            }
            return {
              reply: visibleText || confirmations.join('\n\n') || 'Action exécutée via NVIDIA Nemotron.',
              toolBadges: toolBadges.length > 0 ? toolBadges : ['NVIDIA Nemotron 3.5'],
              document: generatedDoc,
            };
          } catch (parseErr) {
            console.warn('Studio tool JSON parse warning:', parseErr);
          }
        }

        if (visibleText) {
          return {
            reply: visibleText,
            toolBadges: [`NVIDIA Nemotron (${String(bData.modelUsed || '3.5').split('/').pop()})`],
          };
        }
      }
    }
  } catch (cloudErr) {
    console.warn('Cloud Run NVIDIA Nemotron Studio endpoint fallback:', cloudErr);
  }

  // 0b. Direct NVIDIA NIM fallback if local NVIDIA key is set
  const resolvedNvidiaKey = (nvidiaApiKey || process.env.NVIDIA_API_KEY || '').trim();
  if (resolvedNvidiaKey && resolvedNvidiaKey !== 'undefined' && resolvedNvidiaKey.length >= 10) {
    const models = [
      nvidiaModel || process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nemotron-3.5-bolt-e4b',
    ].filter((v, i, a) => v && a.indexOf(v) === i);

    const openAiTools = GEMINI_TOOLS[0].functionDeclarations.map((fn: any) => ({
      type: 'function',
      function: {
        name: fn.name,
        description: fn.description,
        parameters: {
          type: 'object',
          properties: Object.fromEntries(
            Object.entries(fn.parameters.properties).map(([k, v]: [string, any]) => [
              k,
              { ...v, type: String(v.type || 'string').toLowerCase() },
            ])
          ),
          required: fn.parameters.required || [],
        },
      },
    }));

    const nimSystem = `You are the SmartHosto Studio AI Assistant for "${hospitalName}". Reply in the same language as the user (French or English).
Rules:
- For greetings ("hey", "bonjour", "thanks") or casual chat, reply naturally and concisely WITHOUT calling any tool.
- If a widget is targeted (${targetWidget ? `id="${targetWidget.id}", title="${targetWidget.title}"` : 'none'}), use update_widget / move_resize_widget / delete_widget on that exact widgetId.
- Current canvas widgets: ${JSON.stringify(widgets.map((w) => ({ id: w.id, type: w.type, title: w.title, colSpan: w.colSpan, chartVariant: w.chartVariant, footerLabel: w.footerLabel })))}.`;

    for (const model of models) {
      try {
        const resp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resolvedNvidiaKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: nimSystem },
              { role: 'user', content: targetWidget ? `[@Widget: ${targetWidget.title} (id=${targetWidget.id})] ${trimmed}` : trimmed },
            ],
            tools: openAiTools,
            tool_choice: 'auto',
            temperature: 0.25,
            max_tokens: 1536,
            chat_template_kwargs: { enable_thinking: false },
          }),
        });

        if (resp.ok) {
          const data = await resp.json();
          const msg = data?.choices?.[0]?.message;
          const calls = msg?.tool_calls || [];
          const cleanText = String(msg?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

          if (calls.length === 0 && cleanText) {
            return { reply: cleanText, toolBadges: [`nemotron: ${model.split('/').pop()}`] };
          }

          if (calls.length > 0) {
            let generatedDoc: StudioDocumentAttachment | undefined;
            const confirmations: string[] = [];
            for (const c of calls) {
              const fnName = c?.function?.name;
              let parsedArgs: Record<string, any> = {};
              try {
                parsedArgs = typeof c?.function?.arguments === 'string' ? JSON.parse(c.function.arguments) : (c?.function?.arguments || {});
              } catch {}
              const r = await executeToolCall(fnName, parsedArgs);
              if (r.doc) generatedDoc = r.doc;
              if (r.confirmation) confirmations.push(r.confirmation);
            }
            return {
              reply: cleanText || confirmations.join('\n\n') || 'Action exécutée via NVIDIA Nemotron.',
              toolBadges,
              document: generatedDoc,
            };
          }
        }
      } catch (err) {
        console.warn(`[Studio NVIDIA] ${model} failed:`, err);
      }
    }
  }

  // 1. Secondary Engine: Gemini 2.5 Flash Function Calling if API key is available
  const resolvedKey = (apiKey || process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (resolvedKey && resolvedKey !== 'undefined' && resolvedKey.length >= 10) {
    try {
      const systemPrompt = `Tu es l'Assistant Studio IA de SmartHosto SIH pour "${hospitalName}".
Tu as accès à des outils pour interroger les données temps réel, générer des documents téléchargeables (PDF/XLSX/DOCX/CSV), et créer/modifier/déplacer/supprimer des widgets sur le canevas 12 colonnes.
Règles :
- Si l'utilisateur te salue ("Bonjour", "Merci", etc.) ou pose une question générale, réponds naturellement en français SANS appeler d'outil de création de widget.
- Si un widget est ciblé (@Widget), applique les modifications demandées directement sur cet ID (${targetWidget ? `${targetWidget.id} — "${targetWidget.title}"` : 'aucun'}).
- Widgets actuellement sur le canevas : ${JSON.stringify(widgets.map((w) => ({ id: w.id, type: w.type, title: w.title, colSpan: w.colSpan, chartVariant: w.chartVariant })))}.`;

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(resolvedKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: targetWidget ? `[@Widget: ${targetWidget.title} (id=${targetWidget.id})] ${trimmed}` : trimmed }] }],
          tools: GEMINI_TOOLS,
          generationConfig: { temperature: 0.25 },
        }),
      });

      if (res.ok) {
        const json = await res.json();
        const parts = json?.candidates?.[0]?.content?.parts || [];
        const fnCalls = parts.filter((p: any) => p.functionCall);
        const textParts = parts.filter((p: any) => p.text).map((p: any) => p.text).join('\n').trim();

        if (fnCalls.length === 0 && textParts) {
          return { reply: textParts, toolBadges };
        }

        let generatedDoc: StudioDocumentAttachment | undefined;
        const confirmations: string[] = [];

        for (const p of fnCalls) {
          const { name, args = {} } = p.functionCall;
          if (name === 'create_widget') {
            const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
            const wType = (args.type as StudioWidgetType) || 'chart';
            const agg = args.agg || (entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT');
            const created = actions.createWidget({
              type: wType,
              title: args.title || 'Nouveau Widget Live',
              subtitle: args.subtitle || `Données temps réel (${entity})`,
              colSpan: sanitizeColSpan(args.colSpan, wType === 'kpi_single' ? 3 : wType === 'table' || wType === 'composite_board' ? 12 : 6),
              chartVariant: (args.chartVariant as StudioChartVariant) || 'bar',
              valueSuffix: agg === 'SUM' && (entity === 'factures' || entity === 'comptabilite' || entity === 'hospitalisations') ? ' F' : '',
              markdownContent: args.markdownContent,
              querySpec:
                wType === 'text_board'
                  ? undefined
                  : {
                      entity,
                      metrics: [{ field: 'montant', agg, alias: args.title || 'total' }],
                      groupBy: [args.groupBy || 'service'],
                      filters: {
                        dateRange: (args.dateRange as LiveQueryDateRange) || 'LAST_30_DAYS',
                        ...(args.statut ? { statut: args.statut } : {}),
                      },
                      orderBy: { field: 'total', dir: 'DESC' },
                      limit: 8,
                    },
            });
            toolBadges.push(`create_widget: ${created.title}`);
            confirmations.push(`Widget **« ${created.title} »** ajouté en temps réel sur votre canevas.`);
          } else if (name === 'update_widget') {
            const wid = args.widgetId || targetWidget?.id;
            const existing = widgets.find((w) => w.id === wid);
            if (existing) {
              const patch: Partial<StudioWidget> = {};
              if (args.title) patch.title = args.title;
              if (args.subtitle) patch.subtitle = args.subtitle;
              if (args.footerLabel) patch.footerLabel = args.footerLabel;
              if (args.chartVariant) patch.chartVariant = args.chartVariant;
              if (args.colSpan) patch.colSpan = sanitizeColSpan(args.colSpan, existing.colSpan);
              if (args.markdownContent) patch.markdownContent = args.markdownContent;
              if (existing.querySpec && (args.dateRange || args.statut)) {
                patch.querySpec = {
                  ...existing.querySpec,
                  filters: {
                    ...(existing.querySpec.filters || {}),
                    ...(args.dateRange ? { dateRange: args.dateRange } : {}),
                    ...(args.statut ? { statut: args.statut } : {}),
                  },
                };
              }
              actions.updateWidget(existing.id, patch);
              toolBadges.push(`update_widget: ${existing.title}`);
              confirmations.push(`Widget **« ${existing.title} »** mis à jour.`);
            }
          } else if (name === 'move_resize_widget') {
            const wid = args.widgetId || targetWidget?.id;
            const existing = widgets.find((w) => w.id === wid);
            if (existing) {
              actions.moveResizeWidget(
                existing.id,
                args.colSpan ? sanitizeColSpan(args.colSpan, existing.colSpan) : undefined,
                args.position
              );
              toolBadges.push(`move_resize: ${existing.title}`);
              confirmations.push(`Position/largeur de **« ${existing.title} »** ajustée.`);
            }
          } else if (name === 'delete_widget') {
            const wid = args.widgetId || targetWidget?.id;
            const existing = widgets.find((w) => w.id === wid);
            if (existing) {
              actions.deleteWidget(existing.id);
              toolBadges.push(`delete_widget: ${existing.title}`);
              confirmations.push(`Widget **« ${existing.title} »** supprimé du canevas.`);
            }
          } else if (name === 'generate_document') {
            const format = (args.format as StudioExportFormat) || 'pdf';
            const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
            const dateRange = (args.dateRange as LiveQueryDateRange) || 'LAST_30_DAYS';
            const docResult = await buildLiveDocumentAttachment({
              format,
              title: args.title || `Rapport ${entity}`,
              entity,
              dateRange,
              tenantId,
              hospitalName,
              collectionsData,
            });
            generatedDoc = docResult;
            toolBadges.push(`generate_document: .${format}`);
            confirmations.push(`Votre fichier **${docResult.filename}** a été généré avec les données temps réel.`);
          } else if (name === 'query_live_analytics') {
            const entity = (args.entity as LiveQueryEntity) || detectEntity(trimmed);
            const spec: LiveQuerySpec = {
              entity,
              metrics: [{ field: 'montant', agg: entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT', alias: 'total' }],
              groupBy: [args.groupBy || 'service'],
              filters: { dateRange: args.dateRange || 'LAST_30_DAYS', ...(args.statut ? { statut: args.statut } : {}) },
              orderBy: { field: 'total', dir: 'DESC' },
              limit: 6,
            };
            const qRes = executeLiveQuerySpec(spec, collectionsData);
            const isMoney = entity === 'factures' || entity === 'comptabilite';
            const topLines = qRes.chartRows
              .slice(0, 5)
              .map((r) => `- **${r.name}** : ${isMoney ? fmtFCFA(r.value) : r.value}`)
              .join('\n');
            toolBadges.push(`query_live_analytics: ${entity}`);
            confirmations.push(
              `Voici les chiffres temps réel (**${entity}** — ${qRes.totalCount} enregistrements) :\n- **Total :** ${
                isMoney ? fmtFCFA(qRes.primaryValue) : qRes.primaryValue
              }\n${topLines || '- Aucune donnée sur cette période.'}`
            );
          }
        }

        return {
          reply: textParts || confirmations.join('\n\n') || 'Opération effectuée sur votre Studio IA.',
          toolBadges,
          document: generatedDoc,
        };
      }
    } catch (e) {
      console.warn('Studio Gemini Function Calling fallback:', e);
    }
  }

  // 2. Deterministic Bilingual (FR/EN) Multi-Intent Local Orchestrator
  const isEnglish = /\b(hey|hi|hello|add|change|update|remove|delete|show|what|which|how many|label|bottom|chart|table|report|please|thanks)\b/i.test(q);

  // 2a. Natural greetings & casual conversation (NEVER dump DB overview or create widgets)
  if (/^(hey|hi|hello|yo|bonjour|bonsoir|salut|coucou|merci|thanks|thank you|ok|okay|super|parfait|aide|help|how are you|ca va|ça va)\b/i.test(q) && q.length < 55) {
    return {
      reply: isEnglish
        ? `Hey! I'm your **SmartHosto Studio AI Assistant** connected live to **${hospitalName}**.\n\nYou can:\n- Ask live questions (*"Which service generated the most revenue?"*, *"How many beds are free?"*)\n- Target any widget (🎯) to edit its label, chart type, size, or position\n- Create new live widgets or export **PDF / Excel / Word / CSV** reports.`
        : `Bonjour ! Je suis votre **Assistant Studio IA** connecté en temps réel à **${hospitalName}**.\n\nJe peux :\n- Répondre à vos questions sur les chiffres en direct (recettes, lits, stocks, labo, soins)\n- Modifier un widget ciblé (🎯) : légende, titre, type de graphique, taille ou position\n- Créer des widgets live ou générer un rapport téléchargeable (**PDF, Excel, Word, CSV**).`,
      toolBadges: [],
    };
  }

  // 2b. Delete targeted widget
  if (/(supprime|efface|retire|enlève|enleve|delete|remove)/i.test(q) && targetWidget) {
    actions.deleteWidget(targetWidget.id);
    return {
      reply: isEnglish
        ? `Widget **"${targetWidget.title}"** has been removed from your canvas.`
        : `Le widget **« ${targetWidget.title} »** a été supprimé du canevas.`,
      toolBadges: [`delete_widget: ${targetWidget.title}`],
    };
  }

  // 2c. Move / Resize targeted widget
  const desiredSpan = detectColSpan(q);
  const desiredPos = q.includes('tout en haut') || q.includes('en haut') || q.includes('premier') || q.includes('top')
    ? 'top'
    : q.includes('en bas') || q.includes('dernier') || q.includes('bottom') && /(move|put|mets|place|déplace)/i.test(q)
    ? 'bottom'
    : q.includes('monte') || q.includes('move up')
    ? 'up'
    : q.includes('descend') || q.includes('move down')
    ? 'down'
    : undefined;

  if (targetWidget && (desiredSpan || desiredPos) && !/(ajoute|crée|cree|nouveau|add label|label)/i.test(q)) {
    actions.moveResizeWidget(targetWidget.id, desiredSpan, desiredPos);
    return {
      reply: isEnglish
        ? `Updated **"${targetWidget.title}"** layout (${desiredSpan ? `width ${Math.round((desiredSpan / 12) * 100)}%` : ''}${desiredSpan && desiredPos ? ', ' : ''}${desiredPos ? `position: ${desiredPos}` : ''}).`
        : `Le widget **« ${targetWidget.title} »** a été mis à jour (${desiredSpan ? `largeur ${Math.round((desiredSpan / 12) * 100)}%` : ''}${desiredSpan && desiredPos ? ', ' : ''}${desiredPos ? `position: ${desiredPos}` : ''}).`,
      toolBadges: [`move_resize: ${targetWidget.title}`],
    };
  }

  // 2d. Edit targeted widget (label/footer, title, subtitle, chart variant, or date filter)
  const desiredVariant = detectChartVariant(q);
  const wantsFooterOrLabel = /(label|légende|legende|caption|footer|bottom|bas|description|explique|specifies|sous-titre|subtitle)/i.test(q);
  const wantsRename = /(renomme|rename|change title|titre en)/i.test(q);

  if (targetWidget && (desiredVariant || wantsFooterOrLabel || wantsRename || /(modifie|change|transforme|passe en|edit|update|add )/i.test(q))) {
    const patch: Partial<StudioWidget> = {};
    const changes: string[] = [];

    if (desiredVariant) {
      patch.chartVariant = desiredVariant;
      changes.push(`type → **${desiredVariant}**`);
    }

    if (wantsFooterOrLabel) {
      const entityLabelMap: Record<LiveQueryEntity, string> = {
        factures: 'Total des encaissements validés en caisse (FCFA) sur la période sélectionnée.',
        visites: 'Nombre cumulé de cycles et passages patients enregistrés à l’accueil.',
        hospitalisations: 'Nombre de lits actuellement occupés dans l’établissement.',
        soins: 'Actes de soins infirmiers planifiés et exécutés avec suivi SLA.',
        labo_examens: 'Examens biologiques prescrits et suivis au laboratoire.',
        pharmacie_stock: 'État temps réel des références en stock et alertes de rupture.',
        urgences: 'Dossiers actifs pris en charge au service des urgences.',
        maternite: 'Suivis prénatals (CPN) et accouchements enregistrés en maternité.',
        comptabilite: 'Synthèse des recettes encaissées et charges comptables.',
      };
      const quoted = trimmed.match(/["«“]([^"»”]+)["»”]/);
      const footerText = quoted?.[1]
        || (targetWidget.querySpec?.entity ? entityLabelMap[targetWidget.querySpec.entity] : `Indicateur temps réel : ${targetWidget.title}`);
      patch.footerLabel = footerText;
      changes.push(`légende ajoutée en bas : *« ${footerText} »*`);
    }

    if (wantsRename) {
      const quoted = trimmed.match(/["«“]([^"»”]+)["»”]/);
      if (quoted?.[1]) {
        patch.title = quoted[1];
        changes.push(`titre → **${quoted[1]}**`);
      }
    }

    if (q.includes('7 jour') || q.includes('semaine') || q.includes('7 days') || q.includes('week')) {
      patch.querySpec = targetWidget.querySpec
        ? { ...targetWidget.querySpec, filters: { ...targetWidget.querySpec.filters, dateRange: 'LAST_7_DAYS' } }
        : undefined;
      patch.subtitle = 'Live DB • 7 jours';
      changes.push('période → **7 jours**');
    } else if (q.includes("aujourd'hui") || q.includes('today')) {
      patch.querySpec = targetWidget.querySpec
        ? { ...targetWidget.querySpec, filters: { ...targetWidget.querySpec.filters, dateRange: 'TODAY' } }
        : undefined;
      patch.subtitle = "Live DB • Aujourd'hui";
      changes.push("période → **Aujourd'hui**");
    }

    if (Object.keys(patch).length > 0) {
      actions.updateWidget(targetWidget.id, patch);
      return {
        reply: isEnglish
          ? `Updated **"${targetWidget.title}"** (${changes.join(', ')}).`
          : `Widget **« ${targetWidget.title} »** mis à jour (${changes.join(', ')}).`,
        toolBadges: [`update_widget: ${targetWidget.title}`],
      };
    }
  }

  // 2e. Downloadable Document Generation (.pdf, .xlsx, .docx, .csv)
  if (/(pdf|excel|xlsx|word|docx|csv|rapport|export|télécharge|telecharge)/i.test(q) && !/(ajoute|crée un widget|graphique|tableau sur)/i.test(q)) {
    const format: StudioExportFormat = q.includes('excel') || q.includes('xlsx')
      ? 'xlsx'
      : q.includes('word') || q.includes('docx')
      ? 'docx'
      : q.includes('csv')
      ? 'csv'
      : 'pdf';
    const entity = detectEntity(q);
    const dateRange = detectDateRange(q);
    const docAtt = await buildLiveDocumentAttachment({
      format,
      title: `Rapport ${entity.replace('_', ' ').toUpperCase()}`,
      entity,
      dateRange,
      tenantId,
      hospitalName,
      collectionsData,
    });
    return {
      reply: `J'ai généré votre document **${docAtt.filename}** à partir des données temps réel de **${hospitalName}**. Cliquez sur la carte ci-dessous pour le télécharger.`,
      toolBadges: [`generate_document: .${format}`],
      document: docAtt,
    };
  }

  // 2f. Create new Live Widget (bilingual FR/EN, accurate bed/entity/status detection)
  if (/(ajoute|crée|cree|affiche|génère un|genere un|add\b|create\b|new widget|widget|graphique|chart|tableau|table|kpi|camembert|courbe|composite|note|synthèse visuelle)/i.test(q)) {
    const entity = detectEntity(q);
    const dateRange = detectDateRange(q);
    const variant = detectChartVariant(q) || 'bar';
    const isComposite = q.includes('composite') || q.includes('complet') || q.includes('vue département');
    const isTable = q.includes('tableau') || q.includes('table') || q.includes('liste') || q.includes('list');
    const isKpi = q.includes('kpi') || q.includes('compteur') || q.includes('indicateur') || q.includes('total ');
    const isText = q.includes('note') || q.includes('texte') || q.includes('checklist');
    const isSummary = q.includes('scorecard') || q.includes('alerte') || q.includes('résumé') || q.includes('summary');

    const wType: StudioWidgetType = isComposite
      ? 'composite_board'
      : isTable
      ? 'table'
      : isKpi
      ? 'kpi_single'
      : isText
      ? 'text_board'
      : isSummary
      ? 'summary_board'
      : 'chart';

    const isMoney = entity === 'factures' || entity === 'comptabilite';
    let statutFilter: string | undefined;
    let customTitle: string | undefined;

    if (entity === 'hospitalisations') {
      if (/(libre|free|available|dispo)/i.test(q)) {
        statutFilter = 'LIBRE';
        customTitle = isEnglish ? 'Available Beds' : 'Lits Disponibles';
      } else if (/(occup|pris)/i.test(q)) {
        statutFilter = 'OCCUPE';
        customTitle = isEnglish ? 'Occupied Beds' : 'Lits Occupés';
      } else {
        customTitle = isEnglish ? 'Total Hospital Beds' : 'Total des Lits';
      }
    }

    const titleMap: Record<LiveQueryEntity, string> = {
      factures: isEnglish ? 'Cashier Revenue' : 'Recettes & Facturation Caisse',
      visites: isEnglish ? 'Patient Visits' : 'Flux Patients & Visites',
      hospitalisations: customTitle || (isEnglish ? 'Total Hospital Beds' : 'Total des Lits'),
      soins: isEnglish ? 'Nursing Care & SLA' : 'Soins Infirmiers & SLA',
      labo_examens: isEnglish ? 'Lab Exams' : 'Examens Laboratoire',
      pharmacie_stock: isEnglish ? 'Pharmacy Stock & Alerts' : 'Stock Pharmacie & Alertes',
      urgences: isEnglish ? 'Emergency Cases' : 'Activité Urgences',
      maternite: isEnglish ? 'Maternity & CPN' : 'Suivi Maternité & CPN',
      comptabilite: isEnglish ? 'Revenue vs Expenses' : 'Recettes vs Dépenses',
    };

    const created = actions.createWidget({
      type: wType,
      title: titleMap[entity],
      subtitle: entity === 'hospitalisations' ? 'Live Hospitalisation' : `Live DB • ${dateRange}`,
      colSpan: desiredSpan || (wType === 'kpi_single' ? 3 : wType === 'table' || wType === 'composite_board' ? 12 : 6),
      chartVariant: variant,
      valueSuffix: isMoney ? ' F' : '',
      markdownContent: isText
        ? `### Note Opérationnelle — ${hospitalName}\n- Vérifier les factures en attente Caisse avant la sortie administrative.\n- Contrôler les produits en rupture critique en Pharmacie.`
        : undefined,
      querySpec: isText
        ? undefined
        : {
            entity,
            metrics: [{ field: 'montant', agg: isMoney ? 'SUM' : 'COUNT', alias: 'total' }],
            groupBy: ['service'],
            filters: {
              dateRange: entity === 'hospitalisations' || entity === 'pharmacie_stock' ? 'ALL' : dateRange,
              ...(statutFilter ? { statut: statutFilter } : {}),
            },
            orderBy: { field: 'total', dir: 'DESC' },
            limit: 8,
          },
    });

    return {
      reply: isEnglish
        ? `Created **"${created.title}"** as a floating preview card! Drag and drop it anywhere on your canvas (or click a placement slot) and all other widgets will align automatically.`
        : `J'ai préparé le widget flottant **« ${created.title} »** ! Glissez-le où vous souhaitez sur le canevas (ou cliquez sur un emplacement) : tous les autres éléments s'aligneront automatiquement.`,
      toolBadges: [`create_widget: ${created.title}`],
    };
  }

  // 2g. Live Operational Q&A (default intelligent fallback)
  const snap = await fetchLiveHospitalBiSnapshot(tenantId, hospitalName);
  const entity = detectEntity(q);
  if (entity === 'hospitalisations' || q.includes('lit') || q.includes('vip')) {
    const free = Math.max(0, snap.clinical.bedsTotal - snap.clinical.bedsOccupied);
    return {
      reply: `**Occupation des lits (${hospitalName}) :**\n- **Lits libres :** ${free} / ${snap.clinical.bedsTotal}\n- **Lits occupés :** ${snap.clinical.bedsOccupied} (${snap.clinical.occupancyRatePct}%)\n- **Patients hospitalisés actifs :** ${snap.clinical.activeInpatients}`,
      toolBadges: ['query_live_analytics: hospitalisations'],
    };
  }
  if (entity === 'pharmacie_stock') {
    const rupt = snap.diagnosticsAndStock.outOfStockItems.map((i) => `- **${i.name}** (stock 0)`).join('\n');
    return {
      reply: `**État Pharmacie (${snap.diagnosticsAndStock.inventoryCount} références) :**\n- **Ruptures totales :** ${snap.diagnosticsAndStock.outOfStockItems.length}\n- **Seuil critique :** ${snap.diagnosticsAndStock.lowStockItems.length}\n${rupt || '- Aucune rupture actuellement.'}`,
      toolBadges: ['query_live_analytics: pharmacie_stock'],
    };
  }

  const topSvc = snap.finance.revenueByService30d
    .slice(0, 4)
    .map((s) => `- **${s.service}** : ${fmtFCFA(s.amount)}`)
    .join('\n');

  return {
    reply: `**Synthèse Temps Réel — ${hospitalName} :**\n- **Recettes Aujourd'hui :** ${fmtFCFA(snap.finance.revenueToday)} | **7 jours :** ${fmtFCFA(snap.finance.revenue7d)} | **30 jours :** ${fmtFCFA(snap.finance.revenue30d)}\n- **En attente Caisse :** ${fmtFCFA(snap.finance.pendingCaisseAmount)} (${snap.finance.pendingCaisseCount} dossiers)\n- **Cycles patients actifs :** ${snap.clinical.activeVisitCycles} • **Lits :** ${snap.clinical.bedsOccupied}/${snap.clinical.bedsTotal}\n${topSvc ? `\n**Top services (30j) :**\n${topSvc}` : ''}`,
    toolBadges: ['query_live_analytics: overview'],
  };
}

async function buildLiveDocumentAttachment(params: {
  format: StudioExportFormat;
  title: string;
  entity: LiveQueryEntity;
  dateRange: LiveQueryDateRange;
  tenantId: string;
  hospitalName: string;
  collectionsData: Record<string, any[]>;
}): Promise<StudioDocumentAttachment> {
  const { format, title, entity, dateRange, tenantId, hospitalName, collectionsData } = params;
  const spec: LiveQuerySpec = {
    entity,
    metrics: [{ field: 'montant', agg: entity === 'factures' || entity === 'comptabilite' ? 'SUM' : 'COUNT', alias: 'total' }],
    groupBy: ['service'],
    filters: { dateRange },
    orderBy: { field: 'total', dir: 'DESC' },
    limit: 50,
  };
  const live = executeLiveQuerySpec(spec, collectionsData);
  const snap = await fetchLiveHospitalBiSnapshot(tenantId, hospitalName);

  const md = `## ${title} — ${hospitalName}
Généré automatiquement le ${new Date().toLocaleString('fr-FR')} (Données Temps Réel)

### Indicateurs Globaux
- **Recettes Aujourd'hui :** ${fmtFCFA(snap.finance.revenueToday)}
- **Recettes 30 jours :** ${fmtFCFA(snap.finance.revenue30d)} (${snap.finance.txCount30d} factures)
- **En attente Caisse :** ${fmtFCFA(snap.finance.pendingCaisseAmount)} (${snap.finance.pendingCaisseCount} dossiers)
- **Cycles Patients Actifs :** ${snap.clinical.activeVisitCycles} | **Occupation Lits :** ${snap.clinical.bedsOccupied}/${snap.clinical.bedsTotal} (${snap.clinical.occupancyRatePct}%)
- **Ruptures Pharmacie :** ${snap.diagnosticsAndStock.outOfStockItems.length} | **Examens Labo en attente :** ${snap.diagnosticsAndStock.labPending}

### Détail Analytique (${entity} — ${live.totalCount} lignes)
${live.chartRows.map((r) => `- **${r.name}** : ${entity === 'factures' || entity === 'comptabilite' ? fmtFCFA(r.value) : r.value}`).join('\n') || '- Aucune donnée sur la période.'}`;

  const safeSlug = title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'Rapport_SmartHosto';
  const dateTag = new Date().toISOString().split('T')[0];

  return {
    id: `doc-${Date.now()}`,
    filename: `${safeSlug}_${dateTag}.${format}`,
    format,
    title,
    markdownContent: md,
    rows: live.tableRows,
    hospitalName,
  };
}
