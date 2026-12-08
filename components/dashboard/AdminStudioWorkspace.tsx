import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  Sparkles,
  Plus,
  Copy,
  LayoutGrid,
  RotateCcw,
  Radio,
  X,
  ArrowDownToLine,
  ArrowUpToLine,
  Move,
} from 'lucide-react';
import { db, sanitizeData } from '../../src/firebase';
import {
  LiveQueryEntity,
  StudioChatMessage,
  StudioColSpan,
  StudioWidget,
} from '../../src/types/studioWorkspace';
import { useStudioLiveCollections } from '../../src/utils/liveQueryEngine';
import { runStudioAiTurn } from '../../src/utils/studioAiOrchestrator';
import { StudioWidgetCard } from './StudioWidgetCard';
import { StudioFloatingAssistant } from './StudioFloatingAssistant';

interface AdminStudioWorkspaceProps {
  tenantId: string;
  userId: string;
  hospitalName: string;
  isDark: boolean;
}

function buildClonedStandardWidgets(): StudioWidget[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'w-kpi-recettes',
      type: 'kpi_single',
      title: 'Recettes Encaissées (30j)',
      subtitle: 'Live Caisse',
      colSpan: 3,
      order: 0,
      valueSuffix: ' F',
      querySpec: {
        entity: 'factures',
        metrics: [{ field: 'montant', agg: 'SUM', alias: 'recettes' }],
        filters: { statut: 'PAYE', dateRange: 'LAST_30_DAYS' },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'w-kpi-visites',
      type: 'kpi_single',
      title: 'Cycles & Passages (30j)',
      subtitle: 'Live Accueil',
      colSpan: 3,
      order: 1,
      querySpec: {
        entity: 'visites',
        metrics: [{ field: 'montant', agg: 'COUNT', alias: 'visites' }],
        filters: { dateRange: 'LAST_30_DAYS' },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'w-kpi-lits',
      type: 'kpi_single',
      title: 'Lits Occupés',
      subtitle: 'Live Hospitalisation',
      colSpan: 3,
      order: 2,
      querySpec: {
        entity: 'hospitalisations',
        metrics: [{ field: 'montant', agg: 'COUNT', alias: 'lits' }],
        filters: { statut: 'OCCUPE' },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'w-kpi-labo',
      type: 'kpi_single',
      title: 'Examens Labo (30j)',
      subtitle: 'Live Laboratoire',
      colSpan: 3,
      order: 3,
      querySpec: {
        entity: 'labo_examens',
        metrics: [{ field: 'montant', agg: 'COUNT', alias: 'examens' }],
        filters: { dateRange: 'LAST_30_DAYS' },
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'w-chart-rev',
      type: 'chart',
      title: 'Répartition des Recettes par Service',
      subtitle: 'Live DB • 30 derniers jours',
      colSpan: 6,
      order: 4,
      chartVariant: 'bar',
      valueSuffix: ' F',
      querySpec: {
        entity: 'factures',
        metrics: [{ field: 'montant', agg: 'SUM', alias: 'recettes' }],
        groupBy: ['service'],
        filters: { statut: 'PAYE', dateRange: 'LAST_30_DAYS' },
        orderBy: { field: 'recettes', dir: 'DESC' },
        limit: 8,
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'w-table-stock',
      type: 'table',
      title: 'Suivi Pharmacie & Alertes Stock',
      subtitle: 'Live Inventaire',
      colSpan: 6,
      order: 5,
      querySpec: {
        entity: 'pharmacie_stock',
        metrics: [{ field: 'stock', agg: 'COUNT', alias: 'articles' }],
        orderBy: { field: 'stock', dir: 'ASC' },
        limit: 12,
      },
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export const AdminStudioWorkspace: React.FC<AdminStudioWorkspaceProps> = ({
  tenantId,
  userId,
  hospitalName,
  isDark,
}) => {
  const workspaceDocId = `${tenantId || 'default'}_${userId || 'admin'}`;
  const localKey = `smart_hosto_studio_ws_${workspaceDocId}`;

  const [initialized, setInitialized] = useState<boolean>(false);
  const [needsOnboarding, setNeedsOnboarding] = useState<boolean>(false);
  const [widgets, setWidgets] = useState<StudioWidget[]>([]);
  const [pendingWidget, setPendingWidget] = useState<StudioWidget | null>(null);
  const [targetWidgetId, setTargetWidgetId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudioChatMessage[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [activePromptText, setActivePromptText] = useState('');
  const [nvidiaApiKey, setNvidiaApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem('smart_hosto_nvidia_key') || '';
    } catch {
      return '';
    }
  });
  const [nvidiaModel, setNvidiaModel] = useState<string>('nvidia/nemotron-3.5-super-vl-120b-a12b');
  const [geminiApiKey, setGeminiApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem('smart_hosto_gemini_key') || '';
    } catch {
      return '';
    }
  });

  // Freely draggable position for the Floating Generated Widget card
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingFloat, setIsDraggingFloat] = useState(false);
  const floatCardRef = useRef<HTMLDivElement | null>(null);
  const floatDragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  useEffect(() => {
    if (pendingWidget) {
      const cardW = Math.min(460, Math.max(320, window.innerWidth - 32));
      setFloatingPos({
        x: Math.max(16, Math.round((window.innerWidth - cardW) / 2)),
        y: 84,
      });
    } else {
      setFloatingPos(null);
      setIsDraggingFloat(false);
    }
  }, [pendingWidget?.id]);

  useEffect(() => {
    if (!isDraggingFloat) return;
    const handlePointerMove = (e: PointerEvent) => {
      const rect = floatCardRef.current?.getBoundingClientRect();
      const cardW = rect?.width || 440;
      const cardH = rect?.height || 360;
      const maxX = Math.max(12, window.innerWidth - cardW - 12);
      const maxY = Math.max(12, window.innerHeight - Math.min(cardH, 160) - 12);
      const nextX = Math.min(maxX, Math.max(12, e.clientX - floatDragOffsetRef.current.dx));
      const nextY = Math.min(maxY, Math.max(12, e.clientY - floatDragOffsetRef.current.dy));
      setFloatingPos({ x: nextX, y: nextY });
    };
    const handlePointerUp = () => setIsDraggingFloat(false);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDraggingFloat]);

  const startFloatingDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = floatCardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.preventDefault();
    floatDragOffsetRef.current = {
      dx: e.clientX - rect.left,
      dy: e.clientY - rect.top,
    };
    setFloatingPos({ x: rect.left, y: rect.top });
    setIsDraggingFloat(true);
  };

  // Auto-load saved NVIDIA Nemotron (primary) & Gemini keys from Firestore whatsapp_agent_config
  useEffect(() => {
    if (nvidiaApiKey) return;
    let active = true;
    const loadKeys = async () => {
      for (const docId of [tenantId, 'default'].filter(Boolean)) {
        try {
          const snap = await getDoc(doc(db, 'whatsapp_agent_config', docId));
          const data = snap.data();
          if (data?.nvidiaApiKey && typeof data.nvidiaApiKey === 'string' && data.nvidiaApiKey.trim().length > 10 && active) {
            setNvidiaApiKey(data.nvidiaApiKey.trim());
            if (data.nvidiaModel) setNvidiaModel(String(data.nvidiaModel).trim());
            return;
          }
          if (!geminiApiKey && data?.geminiApiKey && typeof data.geminiApiKey === 'string' && data.geminiApiKey.trim().length > 10 && active) {
            setGeminiApiKey(data.geminiApiKey.trim());
          }
        } catch {}
      }
    };
    loadKeys();
    return () => { active = false; };
  }, [tenantId, nvidiaApiKey, geminiApiKey]);

  // Load workspace from localStorage + Firestore admin_ai_workspaces
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const cached = localStorage.getItem(localKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed.widgets)) {
            if (mounted) {
              setWidgets(parsed.widgets);
              setNeedsOnboarding(false);
              setInitialized(true);
            }
            return;
          }
        }
      } catch {}

      try {
        const snap = await getDoc(doc(db, 'admin_ai_workspaces', workspaceDocId));
        if (snap.exists() && Array.isArray(snap.data()?.widgets)) {
          const savedWidgets = snap.data().widgets as StudioWidget[];
          if (mounted) {
            setWidgets(savedWidgets);
            setNeedsOnboarding(false);
            setInitialized(true);
            try {
              localStorage.setItem(localKey, JSON.stringify({ widgets: savedWidgets }));
            } catch {}
          }
          return;
        }
      } catch {}

      if (mounted) {
        setNeedsOnboarding(true);
        setInitialized(true);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [workspaceDocId, localKey]);

  // Always keep a synchronous ref to the latest widgets so multi-action AI turns never lose updates to stale closures
  const widgetsRef = useRef<StudioWidget[]>(widgets);
  useEffect(() => {
    widgetsRef.current = widgets;
  }, [widgets]);

  // Persist workspace to localStorage + Firestore admin_ai_workspaces
  const persistWidgets = useCallback(
    (nextWidgets: StudioWidget[]) => {
      const ordered = nextWidgets.map((w, idx) => ({ ...w, order: idx }));
      widgetsRef.current = ordered;
      setWidgets(ordered);
      try {
        localStorage.setItem(localKey, JSON.stringify({ widgets: ordered, updatedAt: new Date().toISOString() }));
      } catch {}
      setDoc(
        doc(db, 'admin_ai_workspaces', workspaceDocId),
        sanitizeData({
          hospital_id: tenantId,
          user_id: userId,
          widgets: ordered,
          updatedAt: new Date().toISOString(),
        }),
        { merge: true }
      ).catch(() => {});
    },
    [localKey, workspaceDocId, tenantId, userId]
  );

  // Always subscribe to active entities used by widgets + pending floating widget + core entities
  const activeEntities = useMemo<LiveQueryEntity[]>(() => {
    const set = new Set<LiveQueryEntity>(['factures', 'visites', 'hospitalisations', 'pharmacie_stock', 'labo_examens', 'soins']);
    widgets.forEach((w) => {
      if (w.querySpec?.entity) set.add(w.querySpec.entity);
      w.secondarySpecs?.forEach((s) => set.add(s.spec.entity));
    });
    if (pendingWidget?.querySpec?.entity) set.add(pendingWidget.querySpec.entity);
    return Array.from(set);
  }, [widgets, pendingWidget]);

  // Compute balanced visual 12-column row spans so widgets NEVER leave haphazard gaps
  const balancedSpanMap = useMemo(() => {
    const map: Record<string, StudioColSpan> = {};
    let row: StudioWidget[] = [];
    let rowSum = 0;

    const flushRow = () => {
      if (row.length === 0) return;
      if (rowSum < 12) {
        if (row.length === 1) {
          map[row[0].id] = 12;
        } else if (row.length === 2) {
          map[row[0].id] = 6;
          map[row[1].id] = 6;
        } else if (row.length === 3) {
          row.forEach((w) => { map[w.id] = 4; });
        } else {
          row.forEach((w) => { map[w.id] = 3; });
        }
      } else {
        row.forEach((w) => { map[w.id] = w.colSpan; });
      }
      row = [];
      rowSum = 0;
    };

    widgets.forEach((w) => {
      if (rowSum + w.colSpan > 12) {
        flushRow();
      }
      row.push(w);
      rowSum += w.colSpan;
      if (rowSum === 12) {
        flushRow();
      }
    });
    flushRow();
    return map;
  }, [widgets]);

  const { collectionsData, lastUpdated } = useStudioLiveCollections(tenantId, activeEntities);

  const targetWidget = useMemo(
    () => widgets.find((w) => w.id === targetWidgetId) || null,
    [widgets, targetWidgetId]
  );

  // Newly AI-created widgets start in the Floating Staging Card so the user can drag & drop them exactly where they want
  const createWidget = useCallback(
    (w: Omit<StudioWidget, 'id' | 'order' | 'createdAt' | 'updatedAt'>): StudioWidget => {
      const now = new Date().toISOString();
      const created: StudioWidget = {
        ...w,
        id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        order: widgets.length,
        createdAt: now,
        updatedAt: now,
      };
      setPendingWidget(created);
      return created;
    },
    [widgets.length]
  );

  const placePendingWidget = useCallback(
    (insertIndex: number) => {
      if (!pendingWidget) return;
      const next = [...widgets];
      const clamped = Math.max(0, Math.min(next.length, insertIndex));
      next.splice(clamped, 0, pendingWidget);
      persistWidgets(next);
      setTargetWidgetId(pendingWidget.id);
      setPendingWidget(null);
    },
    [pendingWidget, widgets, persistWidgets]
  );

  const updateWidget = useCallback(
    (id: string, patch: Partial<StudioWidget>) => {
      persistWidgets(
        widgetsRef.current.map((w) => (w.id === id ? { ...w, ...patch, updatedAt: new Date().toISOString() } : w))
      );
    },
    [persistWidgets]
  );

  const moveResizeWidget = useCallback(
    (id: string, colSpan?: StudioColSpan, position?: 'top' | 'bottom' | 'up' | 'down') => {
      const list = [...widgetsRef.current];
      const idx = list.findIndex((w) => w.id === id);
      if (idx === -1) return;
      const item = { ...list[idx], ...(colSpan ? { colSpan } : {}), updatedAt: new Date().toISOString() };
      list.splice(idx, 1);
      if (position === 'top') list.unshift(item);
      else if (position === 'bottom') list.push(item);
      else if (position === 'up') list.splice(Math.max(0, idx - 1), 0, item);
      else if (position === 'down') list.splice(Math.min(list.length, idx + 1), 0, item);
      else list.splice(idx, 0, item);
      persistWidgets(list);
    },
    [persistWidgets]
  );

  const deleteWidget = useCallback(
    (id: string) => {
      if (targetWidgetId === id) setTargetWidgetId(null);
      persistWidgets(widgetsRef.current.filter((w) => w.id !== id));
    },
    [targetWidgetId, persistWidgets]
  );

  const handleDropOn = (targetId: string) => {
    if (!draggedId) return;
    // Dropping the floating newly-created AI widget onto any canvas card inserts it right before that card
    if (pendingWidget && draggedId === pendingWidget.id) {
      const toIdx = widgets.findIndex((w) => w.id === targetId);
      placePendingWidget(toIdx === -1 ? widgets.length : toIdx);
      setDraggedId(null);
      return;
    }
    if (draggedId === targetId) return;
    const list = [...widgets];
    const fromIdx = list.findIndex((w) => w.id === draggedId);
    const toIdx = list.findIndex((w) => w.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    setDraggedId(null);
    persistWidgets(list);
  };

  const handleSendPrompt = async (text: string) => {
    const priorHistory = messages;
    const userMsg: StudioChatMessage = {
      id: `su-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
      targetWidgetTitle: targetWidget?.title,
    };
    setMessages((prev) => [...prev, userMsg]);
    setActivePromptText(text);
    setIsThinking(true);

    try {
      const res = await runStudioAiTurn({
        prompt: text,
        history: priorHistory,
        tenantId,
        hospitalName,
        widgets,
        targetWidget,
        collectionsData,
        actions: { createWidget, updateWidget, moveResizeWidget, deleteWidget },
        apiKey: geminiApiKey,
        nvidiaApiKey,
        nvidiaModel,
      });

      const aiMsg: StudioChatMessage = {
        id: `sa-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        timestamp: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        toolBadges: res.toolBadges,
        document: res.document,
      };
      setMessages((prev) => [...prev, aiMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  if (!initialized) return null;

  // First-entry Onboarding: Clone Standard Widgets OR Blank Canvas
  if (needsOnboarding) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div
          className={`max-w-xl w-full rounded-xl border p-8 text-center space-y-6 ${
            isDark
              ? 'bg-[#2b2b2e] border-white/[0.08] text-zinc-100'
              : 'bg-white border-slate-200 text-slate-900 shadow-lg'
          }`}
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/30">
            <Sparkles size={26} />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-black tracking-tight">Bienvenue dans le Mode Studio IA</h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Construisez votre cockpit décisionnel sur mesure connecté en temps réel à vos données hospitalières, avec l'Assistant IA Flottant.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                persistWidgets(buildClonedStandardWidgets());
                setNeedsOnboarding(false);
              }}
              className="p-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-left space-y-1 transition-all cursor-pointer shadow-md"
            >
              <div className="flex items-center gap-2 text-sm font-black">
                <Copy size={16} />
                <span>Cloner la vue Standard</span>
              </div>
              <p className="text-[11px] text-blue-100">
                Démarre avec 4 KPIs, le graphique des recettes et le tableau stock connectés en direct.
              </p>
            </button>
            <button
              type="button"
              onClick={() => {
                persistWidgets([]);
                setNeedsOnboarding(false);
              }}
              className={`p-4 rounded-2xl border font-bold text-left space-y-1 transition-all cursor-pointer ${
                isDark
                  ? 'bg-white/5 border-white/15 hover:border-blue-400/50 text-white'
                  : 'bg-slate-50 border-slate-200 hover:border-blue-400 text-slate-900'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-black">
                <LayoutGrid size={16} className="text-blue-500" />
                <span>Canevas vierge</span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Partez d'une feuille blanche et demandez à l'IA de composer vos propres widgets.
              </p>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col gap-3 pb-24">
      {/* Compact Studio Status & Quick Actions Bar */}
      <div
        className={`px-3.5 py-2 rounded-2xl border flex flex-wrap items-center justify-between gap-2 ${
          isDark
            ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] shadow-[0_8px_22px_-6px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.22)]'
            : 'bg-white border-slate-300/85 shadow-[0_6px_18px_-6px_rgba(15,23,42,0.07),inset_0_1px_0_#ffffff]'
        }`}
      >
        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25 font-extrabold">
            <Radio size={11} className="animate-pulse" />
            <span>Studio Live ({widgets.length} widgets)</span>
          </span>
          <span className="text-[11px] text-slate-400 hidden sm:inline">
            Sync temps réel • Dernière MAJ {lastUpdated.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              createWidget({
                type: 'composite_board',
                title: 'Vue Département Composite',
                subtitle: 'KPI + Graphique + Tableau Live',
                colSpan: 12,
                chartVariant: 'bar',
                valueSuffix: ' F',
                markdownContent: 'Synthèse dynamique connectée en direct aux encaissements et flux de l’établissement.',
                querySpec: {
                  entity: 'factures',
                  metrics: [{ field: 'montant', agg: 'SUM', alias: 'recettes' }],
                  groupBy: ['service'],
                  filters: { dateRange: 'LAST_30_DAYS' },
                  orderBy: { field: 'recettes', dir: 'DESC' },
                  limit: 6,
                },
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold cursor-pointer"
          >
            <Plus size={12} />
            <span>Ajouter un Board</span>
          </button>
          <button
            type="button"
            onClick={() => persistWidgets(buildClonedStandardWidgets())}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border text-[11px] font-bold cursor-pointer ${
              isDark ? 'bg-white/5 border-white/12 text-slate-300 hover:text-white' : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
            title="Réinitialiser avec les widgets standards"
          >
            <RotateCcw size={11} />
            <span>Réinitialiser</span>
          </button>
        </div>
      </div>

      {/* Freely Draggable Floating Staging Card for Newly AI-Created Diagram/Widget */}
      {pendingWidget && (
        <div
          ref={floatCardRef}
          style={
            floatingPos
              ? { left: `${floatingPos.x}px`, top: `${floatingPos.y}px` }
              : { left: '50%', top: '84px', transform: 'translateX(-50%)' }
          }
          className={`fixed z-[65] w-[calc(100vw-2rem)] max-w-[460px] rounded-2xl border border-[#3b9eff]/70 p-3 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.45)] backdrop-blur-xl ${
            isDraggingFloat ? 'shadow-[0_32px_80px_-10px_rgba(0,0,0,0.6)] scale-[1.01] select-none' : 'transition-shadow duration-200'
          } ${
            isDark ? 'bg-[#2b2b2e]/96 text-white' : 'bg-white/96 text-slate-900'
          }`}
        >
          <div
            onPointerDown={startFloatingDrag}
            title="Maintenez et glissez pour déplacer librement cette fenêtre"
            className="flex items-center justify-between gap-2 px-1.5 pb-2 mb-2 border-b border-blue-500/20 cursor-grab active:cursor-grabbing select-none touch-none"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-blue-600 dark:text-sky-300">
              <Move size={13} className="shrink-0" />
              <span>Diagramme prêt — Glissez cette barre pour déplacer</span>
            </span>
            <button
              type="button"
              onClick={() => setPendingWidget(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
              title="Fermer"
            >
              <X size={14} />
            </button>
          </div>

          <StudioWidgetCard
            widget={pendingWidget}
            collectionsData={collectionsData}
            isTargeted={false}
            isDark={isDark}
            isFloatingPreview
            onTarget={() => {}}
            onMove={() => {}}
            onDelete={() => setPendingWidget(null)}
            onDragStart={(id) => setDraggedId(id)}
            onDropOn={() => {}}
          />

          <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
            <span className="text-[10px] font-semibold text-slate-400">
              Épingler sur le tableau de bord :
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => placePendingWidget(0)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold cursor-pointer"
              >
                <ArrowUpToLine size={11} />
                <span>En haut</span>
              </button>
              <button
                type="button"
                onClick={() => placePendingWidget(widgets.length)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-extrabold cursor-pointer"
              >
                <ArrowDownToLine size={11} />
                <span>En bas</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 12-Column Auto-Balanced Live Widget Canvas */}
      {widgets.length === 0 ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (pendingWidget && draggedId === pendingWidget.id) {
              placePendingWidget(0);
              setDraggedId(null);
            }
          }}
          className={`flex-1 min-h-[360px] rounded-xl border border-dashed flex flex-col items-center justify-center text-center p-8 ${
            isDark ? 'border-white/15 bg-[#2b2b2e]' : 'border-slate-300 bg-white'
          }`}
        >
          <Sparkles size={28} className="text-blue-500 mb-2" />
          <p className="text-sm font-black">Votre canevas Studio IA est vide</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
            Utilisez l'Assistant Studio IA en bas à droite pour créer des KPIs, graphiques, tableaux ou rapports (ex: « Ajoute un KPI total des lits »).
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-4 items-stretch">
          {widgets.map((w) => (
            <StudioWidgetCard
              key={w.id}
              widget={w}
              effectiveColSpan={balancedSpanMap[w.id] ?? w.colSpan}
              collectionsData={collectionsData}
              isTargeted={targetWidgetId === w.id}
              isDark={isDark}
              onTarget={(widget) =>
                setTargetWidgetId((prev) => (prev === widget.id ? null : widget.id))
              }
              onMove={(id, dir) => moveResizeWidget(id, undefined, dir)}
              onDelete={deleteWidget}
              onDragStart={setDraggedId}
              onDropOn={handleDropOn}
            />
          ))}
        </div>
      )}

      {/* Floating Unconstrained AI Assistant */}
      <StudioFloatingAssistant
        hospitalName={hospitalName}
        isDark={isDark}
        targetWidget={targetWidget}
        onClearTarget={() => setTargetWidgetId(null)}
        messages={messages}
        onClearMessages={() => setMessages([])}
        isThinking={isThinking}
        activePrompt={activePromptText}
        onSendPrompt={handleSendPrompt}
      />
    </div>
  );
};
