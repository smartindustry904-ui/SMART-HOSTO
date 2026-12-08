import React, { useEffect, useState, useCallback, useRef } from 'react';
import { X, ChevronLeft, ChevronRight, Eye, EyeOff, HelpCircle, RotateCcw } from 'lucide-react';
import { useGuideOverlay } from '../../contexts/GuideOverlayContext';

interface GuideItem {
  id: string;
  index: number;
  title: string;
  description: string;
  isStaticChrome: boolean;
  rect: { top: number; left: number; width: number; height: number };
}

function isElementVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 18 || rect.height < 18) return false;
  if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
    return false;
  }
  return true;
}

function scanUsefulElements(): { allItems: Omit<GuideItem, 'index'>[]; pageSignature: string } {
  const found: Omit<GuideItem, 'index'>[] = [];
  const usedCenters: { x: number; y: number }[] = [];

  const isTooClose = (rect: DOMRect) => {
    const cx = rect.left + Math.min(rect.width, 160) / 2;
    const cy = rect.top + Math.min(rect.height, 44) / 2;
    return usedCenters.some((p) => Math.hypot(p.x - cx, p.y - cy) < 26);
  };

  const addCandidate = (el: HTMLElement, title: string, description: string, idPrefix: string) => {
    if (el.closest('[data-guide-overlay-ui="true"]')) return;
    if (!isElementVisible(el)) return;
    const rect = el.getBoundingClientRect();
    if (isTooClose(rect)) return;
    const isStaticChrome = Boolean(
      el.closest('aside, nav, header, .fluent-rail, .micro-header-compact') ||
        el.getAttribute('data-guide-static') === 'true'
    );
    usedCenters.push({
      x: rect.left + Math.min(rect.width, 160) / 2,
      y: rect.top + Math.min(rect.height, 44) / 2,
    });
    found.push({
      id: `${idPrefix}-${found.length}`,
      title,
      description,
      isStaticChrome,
      rect: {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      },
    });
  };

  // 1. Priority: Explicit functional annotations via data-guide-title + data-guide-desc
  const explicitEls = Array.from(document.querySelectorAll<HTMLElement>('[data-guide-title]'));
  explicitEls.forEach((el) => {
    const title = el.getAttribute('data-guide-title') || '';
    const desc = el.getAttribute('data-guide-desc') || '';
    if (title && desc) {
      addCandidate(el, title, desc, 'explicit');
    }
  });

  // 2. Smart auto-detection ONLY for modules that do not yet have explicit data-guide-title tags
  // Strictly skips <header>, <nav>, <aside>, and MicroHeader navigation buttons
  if (found.length === 0) {
    // Search inputs
    document
      .querySelectorAll<HTMLInputElement>('main input[type="search"], main input[placeholder*="Recherch"], main input[placeholder*="Filtrer"]')
      .forEach((el) => {
        if (el.closest('header, nav, aside, .micro-header-compact')) return;
        if (found.length >= 8) return;
        addCandidate(
          el,
          'Recherche & Filtrage Rapide',
          el.placeholder || 'Filtre instantanément la liste affichée par nom, dossier ou référence.',
          'search'
        );
      });

    // Charts
    document.querySelectorAll<HTMLElement>('.recharts-wrapper').forEach((el) => {
      if (found.length >= 8) return;
      addCandidate(
        el,
        'Graphique Analytique',
        'Visualisation temps réel des volumes, recettes ou indicateurs du module sur la période active.',
        'chart'
      );
    });

    // Data Tables
    document.querySelectorAll<HTMLElement>('main table').forEach((el) => {
      if (found.length >= 8) return;
      const wrapper = (el.closest('div') as HTMLElement) || el;
      addCandidate(
        wrapper,
        'Tableau Opérationnel',
        'Liste interactive des dossiers actifs. Cliquez sur une ligne pour ouvrir la fiche ou exécuter une action.',
        'table'
      );
    });

    // Primary functional action buttons strictly outside nav/header/aside
    document.querySelectorAll<HTMLButtonElement>('main button').forEach((btn) => {
      if (found.length >= 8) return;
      if (btn.closest('header, nav, aside, .micro-header-compact, [role="tablist"]')) return;
      const text = (btn.innerText || '').trim().replace(/\s+/g, ' ');
      if (!text || text.length < 4 || text.length > 42) return;
      const cls = btn.className || '';
      const isPrimary =
        cls.includes('bg-blue-600') ||
        cls.includes('bg-emerald-600') ||
        cls.includes('bg-rose-600') ||
        cls.includes('bg-indigo-600') ||
        cls.includes('bg-teal-600');
      if (!isPrimary) return;
      const desc =
        btn.getAttribute('title') ||
        `Déclenche l'action « ${text} » dans le module actif.`;
      addCandidate(btn, text, desc, 'action');
    });
  }

  const pageSignature = found
    .filter((f) => !f.isStaticChrome)
    .map((f) => f.title)
    .sort()
    .join('|');

  return {
    allItems: found.slice(0, 40),
    pageSignature,
  };
}

export const InteractiveGuideOverlay: React.FC = () => {
  const { isGuideActive, closeGuide } = useGuideOverlay();
  const [items, setItems] = useState<GuideItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [showAllLabels, setShowAllLabels] = useState<boolean>(false);
  const [skippedStaticCount, setSkippedStaticCount] = useState<number>(0);

  // Track static chrome elements (Sidebar, Top Tabs) already viewed on prior pages so navigating pages keeps the journey fluid
  const seenStaticKeysRef = useRef<Set<string>>(new Set());
  const currentPageStaticKeysRef = useRef<Set<string>>(new Set());
  const lastPageSignatureRef = useRef<string>('');

  const rescan = useCallback(() => {
    const { allItems, pageSignature } = scanUsefulElements();

    // Detect page/tab transition: mark previously visible static chrome elements as already seen
    if (lastPageSignatureRef.current && pageSignature && pageSignature !== lastPageSignatureRef.current) {
      currentPageStaticKeysRef.current.forEach((k) => seenStaticKeysRef.current.add(k));
      setActiveIndex(0);
    }

    if (pageSignature) {
      lastPageSignatureRef.current = pageSignature;
    }

    const staticKeysNow = new Set<string>();
    allItems.forEach((it) => {
      if (it.isStaticChrome) staticKeysNow.add(it.title);
    });
    currentPageStaticKeysRef.current = staticKeysNow;

    const unseenItems = allItems.filter(
      (it) => !(it.isStaticChrome && seenStaticKeysRef.current.has(it.title))
    );
    const hasFreshContent = unseenItems.length > 0;
    const finalRaw = hasFreshContent ? unseenItems : allItems;
    const skipped = hasFreshContent ? allItems.length - unseenItems.length : 0;

    setSkippedStaticCount(skipped);
    const numbered = finalRaw.map((item, idx) => ({ ...item, index: idx + 1 }));
    setItems(numbered);
    setActiveIndex((prev) => (numbered.length === 0 ? 0 : Math.min(prev, numbered.length - 1)));
  }, []);

  useEffect(() => {
    if (!isGuideActive) {
      seenStaticKeysRef.current.clear();
      currentPageStaticKeysRef.current.clear();
      lastPageSignatureRef.current = '';
      setSkippedStaticCount(0);
      return;
    }
    rescan();

    const onUpdate = () => rescan();
    window.addEventListener('resize', onUpdate);
    window.addEventListener('scroll', onUpdate, true);
    const interval = window.setInterval(rescan, 700);

    return () => {
      window.removeEventListener('resize', onUpdate);
      window.removeEventListener('scroll', onUpdate, true);
      window.clearInterval(interval);
    };
  }, [isGuideActive, rescan]);

  if (!isGuideActive) return null;

  const activeItem = items[activeIndex] || null;

  return (
    <div
      data-guide-overlay-ui="true"
      className="fixed inset-0 z-[90] pointer-events-none select-none print:hidden"
    >
      {/* Subtle highlight frame around currently focused functional element */}
      {activeItem && (
        <div
          className="fixed rounded-2xl border-2 border-rose-500 shadow-[0_0_0_4px_rgba(225,29,72,0.18)] transition-all duration-200 pointer-events-none"
          style={{
            top: Math.max(4, activeItem.rect.top - 4),
            left: Math.max(4, activeItem.rect.left - 4),
            width: activeItem.rect.width + 8,
            height: activeItem.rect.height + 8,
          }}
        />
      )}

      {/* Numbered Callout Badges anchored to each functional element */}
      {items.map((item, idx) => {
        const isSelected = idx === activeIndex;
        const pinTop = Math.max(8, Math.min(window.innerHeight - 36, item.rect.top - 10));
        const pinLeft = Math.max(8, Math.min(window.innerWidth - 36, item.rect.left + Math.min(item.rect.width - 14, 16)));
        const placeCardBelow = pinTop < window.innerHeight * 0.62;
        const placeCardLeft = pinLeft > window.innerWidth * 0.62;

        return (
          <div
            key={item.id}
            className="fixed pointer-events-auto"
            style={{ top: pinTop, left: pinLeft, zIndex: isSelected ? 95 : 92 }}
          >
            <button
              type="button"
              onClick={() => setActiveIndex(idx)}
              onMouseEnter={() => setActiveIndex(idx)}
              className={`w-7 h-7 rounded-full font-black text-xs flex items-center justify-center border-2 border-white shadow-lg transition-transform cursor-pointer ${
                isSelected
                  ? 'bg-rose-600 text-white scale-115 ring-4 ring-rose-500/30'
                  : 'bg-slate-900 text-white hover:bg-rose-600 hover:scale-110'
              }`}
            >
              {item.index}
            </button>

            {/* Compact label pill in "Tout afficher" screenshot mode */}
            {showAllLabels && !isSelected && (
              <div
                className={`absolute ${placeCardLeft ? 'right-8' : 'left-8'} top-0.5 px-2.5 py-1 rounded-lg bg-slate-900/95 text-white text-[11px] font-bold whitespace-nowrap shadow-xl border border-white/15`}
              >
                {item.title}
              </div>
            )}

            {/* Detailed functional description card for the active badge */}
            {isSelected && (
              <div
                className={`absolute ${placeCardBelow ? 'top-9' : 'bottom-9'} ${
                  placeCardLeft ? 'right-0' : 'left-0'
                } w-72 sm:w-80 rounded-2xl bg-slate-950/95 text-white border border-rose-400/40 p-3.5 shadow-2xl backdrop-blur-md`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-black text-rose-300">
                    <span className="w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center">
                      {item.index}
                    </span>
                    {item.title}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">
                    {idx + 1} / {items.length}
                  </span>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed font-medium">
                  {item.description}
                </p>
              </div>
            )}
          </div>
        );
      })}

      {/* Compact Floating Control Bar (bottom-right) */}
      <div className="fixed bottom-5 right-5 z-[98] pointer-events-auto flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-950/95 text-white border border-white/15 shadow-2xl backdrop-blur-md">
        <HelpCircle size={15} className="text-rose-400 shrink-0" />
        <span className="text-xs font-extrabold">
          Guide ({items.length})
        </span>

        {items.length > 1 && (
          <div className="flex items-center gap-1 pl-2 border-l border-white/15">
            <button
              type="button"
              onClick={() => setActiveIndex((prev) => (prev - 1 + items.length) % items.length)}
              className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
              title="Élément précédent"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              onClick={() => setActiveIndex((prev) => (prev + 1) % items.length)}
              className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
              title="Élément suivant"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}

        {skippedStaticCount > 0 && (
          <button
            type="button"
            onClick={() => {
              seenStaticKeysRef.current.clear();
              setSkippedStaticCount(0);
              rescan();
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border bg-white/5 border-white/15 text-sky-300 hover:text-white transition-colors cursor-pointer"
            title="Réafficher aussi les éléments de navigation déjà vus"
          >
            <RotateCcw size={11} />
            <span className="hidden sm:inline">Tout revoir (+{skippedStaticCount})</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowAllLabels((v) => !v)}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
            showAllLabels
              ? 'bg-rose-600/25 border-rose-400/50 text-rose-200'
              : 'bg-white/5 border-white/15 text-slate-300 hover:text-white'
          }`}
          title="Afficher simultanément tous les titres (idéal pour captures d'écran)"
        >
          {showAllLabels ? <EyeOff size={12} /> : <Eye size={12} />}
          <span className="hidden sm:inline">{showAllLabels ? 'Masquer titres' : 'Tous les titres'}</span>
        </button>

        <button
          type="button"
          onClick={closeGuide}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-extrabold cursor-pointer"
          title="Quitter le Guide (Échap)"
        >
          <X size={12} />
          <span>Fermer</span>
        </button>
      </div>
    </div>
  );
};
