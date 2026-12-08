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
  FilePlus2,
  Pencil,
  Check,
  FolderOpen,
} from 'lucide-react';
import { db, sanitizeData } from '../../src/firebase';
import {
  LiveQueryEntity,
  StudioChatMessage,
  StudioColSpan,
  StudioPage,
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
  const [pages, setPages] = useState<StudioPage[]>([]);
  const [activePageId, setActivePageId] = useState<string>('page-main');
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [editingPageName, setEditingPageName] = useState<string>('');
  const [newPageNameDraft, setNewPageNameDraft] = useState<string>('');
  const [pendingWidgets, setPendingWidgets] = useState<StudioWidget[]>([]);
  const [targetWidgetId, setTargetWidgetId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudioChatMessage[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [activePromptText, setActivePromptText] = useState('');

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) || pages[0] || null,
    [pages, activePageId]
  );
  const widgets = useMemo(() => activePage?.widgets || [], [activePage]);
  const otherPages = useMemo(
    () => pages.filter((p) => p.id !== (activePage?.id || activePageId)),
    [pages, activePage, activePageId]
  );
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

  const pendingKey = pendingWidgets.map((w) => w.id).join(',');
  useEffect(() => {
    if (pendingWidgets.length > 0) {
      const hasWide = pendingWidgets.length > 1 || pendingWidgets.some((w) => w.type === 'composite_board' || w.type === 'table');
      const targetMaxW = hasWide ? 780 : 520;
      const cardW = Math.min(targetMaxW, Math.max(320, window.innerWidth - 32));
      setFloatingPos((prev) =>
        prev || {
          x: Math.max(16, Math.round((window.innerWidth - cardW) / 2)),
          y: 72,
        }
      );
      const firstTitle = pendingWidgets[0]?.title || 'Nouvelle Page';
      const cleanDraft = String(pendingWidgets.length > 1 ? `Vue ${firstTitle}` : firstTitle)
        .replace(/\(.*?\)/g, '')
        .trim()
        .slice(0, 32);
      setNewPageNameDraft(cleanDraft || 'Nouvelle Page');
    } else {
      setFloatingPos(null);
      setIsDraggingFloat(false);
    }
  }, [pendingKey]);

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

  // Load multi-page workspace from localStorage + Firestore admin_ai_workspaces (auto-migrating legacy single-page widgets)
  useEffect(() => {
    let mounted = true;
    const hydrateFromPayload = (parsed: any): { pages: StudioPage[]; activePageId: string } | null => {
      if (Array.isArray(parsed?.pages) && parsed.pages.length > 0) {
        const validPages: StudioPage[] = parsed.pages.map((p: any, i: number) => ({
          id: String(p.id || `page-${i}`),
          name: String(p.name || `Page ${i + 1}`),
          widgets: Array.isArray(p.widgets)
            ? p.widgets.map((w: any, wi: number) => ({
                ...w,
                title: (typeof w?.title === 'string' && w.title.trim()) ? w.title : `Widget ${wi + 1}`,
              }))
            : [],
          createdAt: String(p.createdAt || new Date().toISOString()),
        }));
        const nextActive = validPages.some((p) => p.id === parsed.activePageId)
          ? String(parsed.activePageId)
          : validPages[0].id;
        return { pages: validPages, activePageId: nextActive };
      }
      if (Array.isArray(parsed?.widgets)) {
        return {
          pages: [
            {
              id: 'page-main',
              name: 'Page Principale',
              widgets: parsed.widgets,
              createdAt: new Date().toISOString(),
            },
          ],
          activePageId: 'page-main',
        };
      }
      return null;
    };

    const load = async () => {
      try {
        const cached = localStorage.getItem(localKey);
        if (cached) {
          const hydrated = hydrateFromPayload(JSON.parse(cached));
          if (hydrated && mounted) {
            setPages(hydrated.pages);
            setActivePageId(hydrated.activePageId);
            setNeedsOnboarding(false);
            setInitialized(true);
            return;
          }
        }
      } catch {}

      try {
        const snap = await getDoc(doc(db, 'admin_ai_workspaces', workspaceDocId));
        if (snap.exists()) {
          const hydrated = hydrateFromPayload(snap.data());
          if (hydrated && mounted) {
            setPages(hydrated.pages);
            setActivePageId(hydrated.activePageId);
            setNeedsOnboarding(false);
            setInitialized(true);
            try {
              localStorage.setItem(localKey, JSON.stringify(hydrated));
            } catch {}
            return;
          }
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

  // Synchronous refs so multi-action AI turns never lose updates to stale closures
  const pagesRef = useRef<StudioPage[]>(pages);
  const activePageIdRef = useRef<string>(activePageId);
  const widgetsRef = useRef<StudioWidget[]>(widgets);
  const pendingWidgetsRef = useRef<StudioWidget[]>(pendingWidgets);
  useEffect(() => {
    pagesRef.current = pages;
    activePageIdRef.current = activePageId;
    widgetsRef.current = widgets;
    pendingWidgetsRef.current = pendingWidgets;
  }, [pages, activePageId, widgets, pendingWidgets]);

  // Sync Studio pages list to Sidebar & listen for Sidebar page clicks
  useEffect(() => {
    if (!initialized) return;
    window.dispatchEvent(
      new CustomEvent('smarthosto:studio-pages-updated', {
        detail: {
          pages: pages.map((p) => ({ id: p.id, name: p.name, count: p.widgets.length })),
          activePageId,
        },
      })
    );
  }, [initialized, pages, activePageId]);

  useEffect(() => {
    const selectPageById = (pageId: string) => {
      if (!pageId) return;
      if (pagesRef.current.some((p) => p.id === pageId)) {
        setActivePageId(pageId);
        activePageIdRef.current = pageId;
        setTargetWidgetId(null);
      }
    };
    try {
      const pendingId = sessionStorage.getItem('smart_hosto_pending_studio_page');
      if (pendingId && pages.some((p) => p.id === pendingId)) {
        selectPageById(pendingId);
        sessionStorage.removeItem('smart_hosto_pending_studio_page');
      }
    } catch {}
    const onSelectEvent = (e: Event) => {
      const pid = (e as CustomEvent)?.detail?.pageId;
      if (pid) selectPageById(String(pid));
    };
    window.addEventListener('smarthosto:studio-select-page', onSelectEvent);
    return () => window.removeEventListener('smarthosto:studio-select-page', onSelectEvent);
  }, [pages]);

  // Persist all pages + activePageId to localStorage + Firestore admin_ai_workspaces
  const persistPages = useCallback(
    (nextPages: StudioPage[], nextActiveId?: string) => {
      const normalizedPages = nextPages.map((p) => ({
        ...p,
        widgets: p.widgets.map((w, idx) => ({ ...w, order: idx })),
      }));
      const resolvedActiveId =
        nextActiveId && normalizedPages.some((p) => p.id === nextActiveId)
          ? nextActiveId
          : normalizedPages.some((p) => p.id === activePageIdRef.current)
          ? activePageIdRef.current
          : normalizedPages[0]?.id || 'page-main';
      const activeW = normalizedPages.find((p) => p.id === resolvedActiveId)?.widgets || [];

      pagesRef.current = normalizedPages;
      activePageIdRef.current = resolvedActiveId;
      widgetsRef.current = activeW;
      setPages(normalizedPages);
      setActivePageId(resolvedActiveId);

      const payload = {
        pages: normalizedPages,
        activePageId: resolvedActiveId,
        widgets: activeW,
        updatedAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem(localKey, JSON.stringify(payload));
      } catch {}
      setDoc(
        doc(db, 'admin_ai_workspaces', workspaceDocId),
        sanitizeData({
          hospital_id: tenantId,
          user_id: userId,
          ...payload,
        }),
        { merge: true }
      ).catch(() => {});
    },
    [localKey, workspaceDocId, tenantId, userId]
  );

  // Persist widgets of the currently active page
  const persistWidgets = useCallback(
    (nextWidgets: StudioWidget[]) => {
      const currentPages = pagesRef.current;
      const curId = activePageIdRef.current || currentPages[0]?.id || 'page-main';
      if (currentPages.length === 0) {
        persistPages(
          [{ id: 'page-main', name: 'Page Principale', widgets: nextWidgets, createdAt: new Date().toISOString() }],
          'page-main'
        );
        return;
      }
      persistPages(
        currentPages.map((p) => (p.id === curId ? { ...p, widgets: nextWidgets } : p)),
        curId
      );
    },
    [persistPages]
  );

  const createEmptyPage = useCallback(
    (name?: string) => {
      const nextNum = pagesRef.current.length + 1;
      const newPage: StudioPage = {
        id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: (name || '').trim() || `Page ${nextNum}`,
        widgets: [],
        createdAt: new Date().toISOString(),
      };
      persistPages([...pagesRef.current, newPage], newPage.id);
      setTargetWidgetId(null);
      setEditingPageId(newPage.id);
      setEditingPageName(newPage.name);
    },
    [persistPages]
  );

  const renamePage = useCallback(
    (pageId: string, newName: string) => {
      const clean = newName.trim();
      if (!clean) {
        setEditingPageId(null);
        return;
      }
      persistPages(
        pagesRef.current.map((p) => (p.id === pageId ? { ...p, name: clean } : p)),
        activePageIdRef.current
      );
      setEditingPageId(null);
    },
    [persistPages]
  );

  const deletePage = useCallback(
    (pageId: string) => {
      if (pagesRef.current.length <= 1) return;
      const remaining = pagesRef.current.filter((p) => p.id !== pageId);
      const nextActive =
        activePageIdRef.current === pageId ? remaining[0].id : activePageIdRef.current;
      setTargetWidgetId(null);
      persistPages(remaining, nextActive);
    },
    [persistPages]
  );

  const placePendingWidgetOnExistingPage = useCallback(
    (targetPageId: string) => {
      const toPlace = pendingWidgetsRef.current;
      if (toPlace.length === 0) return;
      const nextPages = pagesRef.current.map((p) =>
        p.id === targetPageId
          ? {
              ...p,
              widgets: [
                ...p.widgets,
                ...toPlace.map((w, i) => ({ ...w, order: p.widgets.length + i })),
              ],
            }
          : p
      );
      persistPages(nextPages, targetPageId);
      setTargetWidgetId(toPlace[toPlace.length - 1].id);
      pendingWidgetsRef.current = [];
      setPendingWidgets([]);
    },
    [persistPages]
  );

  const placePendingWidgetOnNewPage = useCallback(
    (pageName: string) => {
      const toPlace = pendingWidgetsRef.current;
      if (toPlace.length === 0) return;
      const cleanName = pageName.trim() || toPlace[0].title.slice(0, 28) || `Page ${pagesRef.current.length + 1}`;
      const newPage: StudioPage = {
        id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: cleanName,
        widgets: toPlace.map((w, i) => ({ ...w, order: i })),
        createdAt: new Date().toISOString(),
      };
      persistPages([...pagesRef.current, newPage], newPage.id);
      setTargetWidgetId(toPlace[toPlace.length - 1].id);
      pendingWidgetsRef.current = [];
      setPendingWidgets([]);
    },
    [persistPages]
  );

  // Always subscribe to active entities used by widgets + pending floating widgets + core entities
  const activeEntities = useMemo<LiveQueryEntity[]>(() => {
    const set = new Set<LiveQueryEntity>(['factures', 'visites', 'hospitalisations', 'pharmacie_stock', 'labo_examens', 'soins', 'personnel']);
    widgets.forEach((w) => {
      if (w.querySpec?.entity) set.add(w.querySpec.entity);
      w.secondarySpecs?.forEach((s) => set.add(s.spec.entity));
    });
    pendingWidgets.forEach((pw) => {
      if (pw.querySpec?.entity) set.add(pw.querySpec.entity);
    });
    return Array.from(set);
  }, [widgets, pendingWidgets]);

  // Economical auto-packing layout:
  // - Consecutive KPIs are grouped into a single compact horizontal strip (2..6 per row on one line!)
  // - Consecutive charts/tables/summaries pack cleanly 2 or 3 per row (6+6 or 4+4+4)
  // - Composite boards take full 12-column width
  const layoutSections = useMemo(() => {
    type Section =
      | { kind: 'kpi_strip'; items: StudioWidget[] }
      | { kind: 'grid_run'; items: { widget: StudioWidget; span: StudioColSpan }[] };

    const sections: Section[] = [];
    let i = 0;
    while (i < widgets.length) {
      const w = widgets[i];
      if (w.type === 'kpi_single') {
        const kpiRun: StudioWidget[] = [];
        while (i < widgets.length && widgets[i].type === 'kpi_single') {
          kpiRun.push(widgets[i]);
          i++;
        }
        sections.push({ kind: 'kpi_strip', items: kpiRun });
      } else if (w.colSpan === 12) {
        sections.push({ kind: 'grid_run', items: [{ widget: w, span: 12 }] });
        i++;
      } else {
        // Pack consecutive charts, tables, summary_boards, text_boards, and squeezed composites economically (2 or 3 per row!)
        const run: StudioWidget[] = [];
        while (
          i < widgets.length &&
          widgets[i].type !== 'kpi_single' &&
          widgets[i].colSpan !== 12
        ) {
          run.push(widgets[i]);
          i++;
        }
        const packed: { widget: StudioWidget; span: StudioColSpan }[] = [];
        let r = 0;
        while (r < run.length) {
          const rem = run.length - r;
          if (rem === 1) {
            packed.push({ widget: run[r], span: 12 });
            r += 1;
          } else if (rem === 2 || rem === 4) {
            // 2 per row (6 + 6)
            packed.push({ widget: run[r], span: 6 });
            packed.push({ widget: run[r + 1], span: 6 });
            r += 2;
          } else {
            // 3 per row (4 + 4 + 4) — handles 3, 5 (3+2), 6 (3+3), 7 (3+2+2), etc.
            packed.push({ widget: run[r], span: 4 });
            packed.push({ widget: run[r + 1], span: 4 });
            packed.push({ widget: run[r + 2], span: 4 });
            r += 3;
          }
        }
        sections.push({ kind: 'grid_run', items: packed });
      }
    }
    return sections;
  }, [widgets]);

  const { collectionsData, lastUpdated } = useStudioLiveCollections(tenantId, activeEntities);

  const targetWidget = useMemo(
    () => widgets.find((w) => w.id === targetWidgetId) || null,
    [widgets, targetWidgetId]
  );

  // Newly AI-created widgets accumulate in the Floating Staging Tray so multi-widget turns (e.g. 4 KPIs) NEVER overwrite each other!
  const createWidget = useCallback(
    (w: Omit<StudioWidget, 'id' | 'order' | 'createdAt' | 'updatedAt'>): StudioWidget => {
      const now = new Date().toISOString();
      const safeTitle =
        (typeof w.title === 'string' && w.title.trim()) ||
        (w.type === 'chart' ? 'Graphique Live' : w.type === 'table' ? 'Tableau Live' : 'Indicateur Live');
      const created: StudioWidget = {
        ...w,
        title: safeTitle,
        id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        order: widgetsRef.current.length + pendingWidgetsRef.current.length,
        createdAt: now,
        updatedAt: now,
      };
      const nextPending = [...pendingWidgetsRef.current, created];
      pendingWidgetsRef.current = nextPending;
      setPendingWidgets(nextPending);
      // Clear any old background canvas target so follow-ups ("make it a donut chart") immediately edit the newly created floating card!
      setTargetWidgetId(null);
      return created;
    },
    []
  );

  const placePendingWidget = useCallback(
    (insertIndex: number, singleId?: string) => {
      const currentList = pendingWidgetsRef.current;
      if (currentList.length === 0) return;
      const toPlace = singleId ? currentList.filter((w) => w.id === singleId) : currentList;
      if (toPlace.length === 0) return;
      const remaining = singleId ? currentList.filter((w) => w.id !== singleId) : [];

      const next = [...widgetsRef.current];
      const clamped = Math.max(0, Math.min(next.length, insertIndex));
      next.splice(clamped, 0, ...toPlace);
      persistWidgets(next);
      setTargetWidgetId(toPlace[toPlace.length - 1].id);
      pendingWidgetsRef.current = remaining;
      setPendingWidgets(remaining);
    },
    [persistWidgets]
  );

  const updateWidget = useCallback(
    (id: string, patch: Partial<StudioWidget>) => {
      const now = new Date().toISOString();
      // Support live-editing / converting any Floating Generated Widget right before it is placed!
      if (pendingWidgetsRef.current.some((pw) => pw.id === id)) {
        const updated = pendingWidgetsRef.current.map((pw) =>
          pw.id === id ? { ...pw, ...patch, updatedAt: now } : pw
        );
        pendingWidgetsRef.current = updated;
        setPendingWidgets(updated);
        return;
      }
      persistWidgets(
        widgetsRef.current.map((w) => (w.id === id ? { ...w, ...patch, updatedAt: now } : w))
      );
    },
    [persistWidgets]
  );

  const moveResizeWidget = useCallback(
    (id: string, colSpan?: StudioColSpan, position?: 'top' | 'bottom' | 'up' | 'down') => {
      if (pendingWidgetsRef.current.some((pw) => pw.id === id)) {
        if (colSpan) {
          const updated = pendingWidgetsRef.current.map((pw) =>
            pw.id === id ? { ...pw, colSpan, updatedAt: new Date().toISOString() } : pw
          );
          pendingWidgetsRef.current = updated;
          setPendingWidgets(updated);
        }
        return;
      }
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
      if (pendingWidgetsRef.current.some((pw) => pw.id === id)) {
        const remaining = pendingWidgetsRef.current.filter((pw) => pw.id !== id);
        pendingWidgetsRef.current = remaining;
        setPendingWidgets(remaining);
        return;
      }
      if (targetWidgetId === id) setTargetWidgetId(null);
      persistWidgets(widgetsRef.current.filter((w) => w.id !== id));
    },
    [targetWidgetId, persistWidgets]
  );

  const cycleWidgetWidth = useCallback(
    (id: string) => {
      const next = widgetsRef.current.map((w) => {
        if (w.id !== id) return w;
        const nextSpan: StudioColSpan = w.colSpan === 12 ? 6 : w.colSpan === 6 ? 4 : 12;
        return { ...w, colSpan: nextSpan, updatedAt: new Date().toISOString() };
      });
      persistWidgets(next);
    },
    [persistWidgets]
  );

  const handleDropOn = (targetId: string, side: 'left' | 'right' = 'left') => {
    if (!draggedId) return;
    const now = new Date().toISOString();

    // Case 1: Dropping a floating newly-created AI widget onto the left/right side of a canvas card
    // Squeezes both side-by-side so they admit each other without replacing the target!
    if (pendingWidgetsRef.current.some((pw) => pw.id === draggedId)) {
      const currentList = pendingWidgetsRef.current;
      const dropped = currentList.find((pw) => pw.id === draggedId);
      if (!dropped) return;
      const remaining = currentList.filter((pw) => pw.id !== draggedId);

      const next = [...widgetsRef.current];
      const toIdx = next.findIndex((w) => w.id === targetId);
      if (toIdx === -1) {
        next.push(dropped);
      } else {
        const target = next[toIdx];
        const squeezedTarget: StudioWidget =
          target.type !== 'kpi_single' && target.colSpan === 12
            ? { ...target, colSpan: 6, updatedAt: now }
            : target;
        const squeezedDropped: StudioWidget =
          dropped.type !== 'kpi_single' && dropped.colSpan === 12
            ? { ...dropped, colSpan: 6, updatedAt: now }
            : dropped;
        next[toIdx] = squeezedTarget;
        const insertAt = side === 'right' ? toIdx + 1 : toIdx;
        next.splice(insertAt, 0, squeezedDropped);
      }
      persistWidgets(next);
      setTargetWidgetId(dropped.id);
      pendingWidgetsRef.current = remaining;
      setPendingWidgets(remaining);
      setDraggedId(null);
      return;
    }

    if (draggedId === targetId) return;

    // Case 2: Dragging an existing widget onto the left/right side of another widget
    // Both widgets squeeze (e.g. 12 -> 6) and sit side-by-side instead of replacing each other!
    const list = [...widgetsRef.current];
    const fromIdx = list.findIndex((w) => w.id === draggedId);
    if (fromIdx === -1) return;
    const [rawMoved] = list.splice(fromIdx, 1);

    const toIdx = list.findIndex((w) => w.id === targetId);
    if (toIdx === -1) {
      list.push(rawMoved);
    } else {
      const rawTarget = list[toIdx];
      let moved = rawMoved;
      let target = rawTarget;

      // Squeeze both non-KPI widgets so they share the same row cleanly
      if (moved.type !== 'kpi_single' && target.type !== 'kpi_single') {
        const movedSpan: StudioColSpan = moved.colSpan >= 12 ? 6 : moved.colSpan;
        const targetSpan: StudioColSpan = target.colSpan >= 12 ? 6 : target.colSpan;
        if (movedSpan + targetSpan > 12) {
          moved = { ...moved, colSpan: 6, updatedAt: now };
          target = { ...target, colSpan: 6, updatedAt: now };
        } else {
          if (movedSpan !== moved.colSpan) moved = { ...moved, colSpan: movedSpan, updatedAt: now };
          if (targetSpan !== target.colSpan) target = { ...target, colSpan: targetSpan, updatedAt: now };
        }
      }

      list[toIdx] = target;
      const insertAt = side === 'right' ? toIdx + 1 : toIdx;
      list.splice(insertAt, 0, moved);
    }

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
      // Include all active floating preview widgets in the orchestrator's live awareness so follow-ups ("make it a donut chart", "add filters") edit the floating card first!
      const currentPendingList = pendingWidgetsRef.current;
      const allLiveWidgets = [...widgetsRef.current, ...currentPendingList];
      const effectiveTarget =
        currentPendingList.length > 0
          ? currentPendingList[currentPendingList.length - 1]
          : targetWidget;

      const res = await runStudioAiTurn({
        prompt: text,
        history: priorHistory,
        tenantId,
        hospitalName,
        widgets: allLiveWidgets,
        targetWidget: effectiveTarget,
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
        whatsappDeliveries: res.whatsappDeliveries,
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
      {/* Compact Studio Multi-Page Tabs & Status Bar (Top Board button removed) */}
      <div
        className={`px-3.5 py-2 rounded-2xl border flex flex-wrap items-center justify-between gap-2 ${
          isDark
            ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.17] shadow-[0_8px_22px_-6px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.22)]'
            : 'bg-white border-slate-300/85 shadow-[0_6px_18px_-6px_rgba(15,23,42,0.07),inset_0_1px_0_#ffffff]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25 font-extrabold">
            <Radio size={11} className="animate-pulse" />
            <span>Studio Live</span>
          </span>

          {/* Multi-Page Switcher Tabs with Inline Rename */}
          <div
            data-guide-title="Onglets Multi-Pages Studio IA"
            data-guide-desc="Basculez entre vos différentes pages de tableau de bord, double-cliquez sur un onglet pour le renommer ou cliquez sur + Page pour en créer une nouvelle."
            className="flex flex-wrap items-center gap-1 pl-1"
          >
            {pages.map((p) => {
              const isActive = p.id === (activePage?.id || activePageId);
              const isEditing = editingPageId === p.id;
              return (
                <div
                  key={p.id}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border text-[11px] font-bold transition-all ${
                    isActive
                      ? 'bg-[#0078d4] text-white border-[#0078d4] shadow-xs'
                      : isDark
                      ? 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.09]'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        renamePage(p.id, editingPageName);
                      }}
                      className="inline-flex items-center gap-1"
                    >
                      <input
                        type="text"
                        value={editingPageName}
                        onChange={(e) => setEditingPageName(e.target.value)}
                        autoFocus
                        onBlur={() => renamePage(p.id, editingPageName)}
                        className="w-28 px-1.5 py-0.5 rounded bg-white/95 text-slate-900 text-[11px] font-bold outline-none"
                      />
                      <button type="submit" className="p-0.5 hover:opacity-80 cursor-pointer" title="Valider">
                        <Check size={11} />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePageId(p.id);
                          setTargetWidgetId(null);
                          persistPages(pagesRef.current, p.id);
                        }}
                        onDoubleClick={() => {
                          setEditingPageId(p.id);
                          setEditingPageName(p.name);
                        }}
                        className="cursor-pointer truncate max-w-[140px]"
                        title="Cliquer pour ouvrir • Double-cliquer pour renommer"
                      >
                        {p.name} ({p.widgets.length})
                      </button>
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPageId(p.id);
                            setEditingPageName(p.name);
                          }}
                          className="p-0.5 opacity-80 hover:opacity-100 cursor-pointer"
                          title="Renommer cette page"
                        >
                          <Pencil size={10} />
                        </button>
                      )}
                      {pages.length > 1 && (
                        <button
                          type="button"
                          onClick={() => deletePage(p.id)}
                          className="p-0.5 opacity-70 hover:opacity-100 hover:text-rose-200 cursor-pointer"
                          title="Supprimer cette page"
                        >
                          <X size={10} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => createEmptyPage()}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl border border-dashed text-[11px] font-bold cursor-pointer transition-colors ${
                isDark
                  ? 'border-white/15 text-zinc-400 hover:text-white hover:border-sky-400/50'
                  : 'border-slate-300 text-slate-500 hover:text-slate-900 hover:border-blue-400'
              }`}
              title="Créer une nouvelle page Studio"
            >
              <Plus size={11} />
              <span>Page</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-400 hidden lg:inline">
            MAJ {lastUpdated.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
          <button
            type="button"
            onClick={() => persistWidgets(buildClonedStandardWidgets())}
            data-guide-title="Réinitialiser la Page Studio"
            data-guide-desc="Restaure les widgets standards (Recettes, Passages, Lits, Labo, Graphique & Stock) sur la page active."
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border text-[11px] font-bold cursor-pointer ${
              isDark ? 'bg-white/5 border-white/12 text-slate-300 hover:text-white' : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
            title="Réinitialiser cette page avec les widgets standards"
          >
            <RotateCcw size={11} />
            <span>Réinitialiser</span>
          </button>
        </div>
      </div>

      {/* Freely Draggable Floating Staging Tray for Newly AI-Created Widget(s) / Global Container */}
      {pendingWidgets.length > 0 && (
        <div
          ref={floatCardRef}
          style={
            floatingPos
              ? { left: `${floatingPos.x}px`, top: `${floatingPos.y}px` }
              : { left: '50%', top: '84px', transform: 'translateX(-50%)' }
          }
          className={`fixed z-[65] w-[calc(100vw-2rem)] ${
            pendingWidgets.length > 1 || pendingWidgets.some((w) => w.type === 'composite_board' || w.type === 'table')
              ? 'max-w-[780px]'
              : 'max-w-[520px]'
          } max-h-[84vh] overflow-y-auto custom-scrollbar rounded-2xl border border-[#3b9eff]/70 p-3 shadow-[0_24px_60px_-10px_rgba(0,0,0,0.45)] backdrop-blur-xl ${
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
              <span>
                {pendingWidgets.length > 1
                  ? `${pendingWidgets.length} widgets prêts — Glissez ou placez-les tous ensemble`
                  : pendingWidgets[0].type === 'composite_board'
                  ? 'Conteneur Global prêt — Choisissez où le placer'
                  : 'Widget prêt — Glissez ou choisissez la page'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                pendingWidgetsRef.current = [];
                setPendingWidgets([]);
              }}
              className="p-1 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
              title="Tout fermer"
            >
              <X size={14} />
            </button>
          </div>

          <div className={pendingWidgets.length > 1 ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : 'space-y-2.5'}>
            {pendingWidgets.map((pw) => (
              <div key={pw.id} className="relative">
                {pendingWidgets.length > 1 && (
                  <button
                    type="button"
                    onClick={() => deleteWidget(pw.id)}
                    title="Retirer ce widget de la sélection"
                    className="absolute top-2 right-2 z-10 p-1 rounded-lg bg-slate-900/10 hover:bg-rose-500/20 text-slate-500 hover:text-rose-500 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
                <StudioWidgetCard
                  widget={pw}
                  collectionsData={collectionsData}
                  isTargeted={false}
                  isDark={isDark}
                  isFloatingPreview
                  onTarget={() => {}}
                  onMove={() => {}}
                  onDelete={() => deleteWidget(pw.id)}
                  onDragStart={(id) => setDraggedId(id)}
                  onDropOn={() => {}}
                />
              </div>
            ))}
          </div>

          {/* Multi-Page Placement Choices */}
          <div className={`mt-3 pt-2.5 border-t space-y-2.5 px-1 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
            {/* Choice 1: Place on current page */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold text-slate-500 dark:text-zinc-400">
                Sur cette page ({activePage?.name || 'Actuelle'}) :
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

            {/* Choice 2: Place on an existing other page (when at least one other page exists) */}
            {otherPages.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-slate-500 dark:text-zinc-400">
                  <FolderOpen size={11} />
                  <span>Autre page existante :</span>
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {otherPages.map((op) => (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => placePendingWidgetOnExistingPage(op.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                        isDark
                          ? 'bg-white/5 border-white/12 text-sky-300 hover:bg-blue-600 hover:text-white'
                          : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-600 hover:text-white'
                      }`}
                    >
                      {op.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Choice 3: Create a new page with editable name & place it there */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                placePendingWidgetOnNewPage(newPageNameDraft);
              }}
              className="flex flex-wrap items-center gap-1.5"
            >
              <input
                type="text"
                value={newPageNameDraft}
                onChange={(e) => setNewPageNameDraft(e.target.value)}
                placeholder="Nom de la nouvelle page..."
                className={`flex-1 min-w-[150px] h-8 px-2.5 rounded-lg text-xs font-semibold border outline-none ${
                  isDark
                    ? 'bg-[#1f1f21] border-white/15 text-white placeholder:text-zinc-500 focus:border-sky-400'
                    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-blue-500'
                }`}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer shrink-0"
              >
                <FilePlus2 size={12} />
                <span>Créer nouvelle page & placer</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 12-Column Auto-Balanced Live Widget Canvas */}
      {widgets.length === 0 ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (draggedId && pendingWidgetsRef.current.some((pw) => pw.id === draggedId)) {
              placePendingWidget(0, draggedId);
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
        <div
          data-guide-title="Canevas Live 12 Colonnes (Studio IA)"
          data-guide-desc="Glissez-déposez vos widgets pour les réorganiser, cliquez sur Cibler (🎯) pour modifier un widget via l'IA (couleurs, filtres, conversion en carte/tableau/graphique)."
          className="space-y-3"
        >
          {layoutSections.map((sec, sIdx) => {
            if (sec.kind === 'kpi_strip') {
              const count = sec.items.length;
              const kpiGridCols =
                count === 1
                  ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                  : count === 2
                  ? 'grid-cols-2'
                  : count === 3
                  ? 'grid-cols-2 lg:grid-cols-3'
                  : count === 4
                  ? 'grid-cols-2 lg:grid-cols-4'
                  : count === 5
                  ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
                  : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6';
              return (
                <div key={`kpi-strip-${sIdx}`} className={`grid ${kpiGridCols} gap-3 items-stretch`}>
                  {sec.items.map((w) => (
                    <StudioWidgetCard
                      key={w.id}
                      widget={w}
                      inKpiStrip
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
              );
            }

            return (
              <div key={`grid-run-${sIdx}`} className="grid grid-cols-12 gap-3 items-stretch">
                {sec.items.map(({ widget: w, span }) => (
                  <StudioWidgetCard
                    key={w.id}
                    widget={w}
                    effectiveColSpan={span}
                    collectionsData={collectionsData}
                    isTargeted={targetWidgetId === w.id}
                    isDark={isDark}
                    onTarget={(widget) =>
                      setTargetWidgetId((prev) => (prev === widget.id ? null : widget.id))
                    }
                    onMove={(id, dir) => moveResizeWidget(id, undefined, dir)}
                    onToggleWidth={cycleWidgetWidth}
                    onDelete={deleteWidget}
                    onDragStart={setDraggedId}
                    onDropOn={handleDropOn}
                  />
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Floating Unconstrained AI Assistant */}
      <StudioFloatingAssistant
        hospitalName={hospitalName}
        isDark={isDark}
        targetWidget={pendingWidgets.length > 0 ? pendingWidgets[pendingWidgets.length - 1] : targetWidget}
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
