import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Sparkles,
  Send,
  X,
  Minimize2,
  Maximize2,
  Crosshair,
  FileDown,
  Loader2,
  Trash2,
  BarChart3,
  CheckCircle2,
  Database,
  Move,
  MessageCircle,
  AlertTriangle,
  FileText,
} from 'lucide-react';
import {
  StudioChatMessage,
  StudioWidget,
} from '../../src/types/studioWorkspace';
import { downloadStudioDocument } from '../../src/utils/liveQueryEngine';
import { RichAiMessageRenderer } from '../ai/RichAiMessageRenderer';

interface StudioFloatingAssistantProps {
  hospitalName: string;
  isDark: boolean;
  targetWidget: StudioWidget | null;
  onClearTarget: () => void;
  messages: StudioChatMessage[];
  onClearMessages: () => void;
  isThinking: boolean;
  activePrompt?: string;
  onSendPrompt: (text: string) => void;
}

const SUGGESTIONS = [
  'Quel service a généré le plus de recettes ?',
  'Ajoute un graphique donut des examens labo',
  'Génère un rapport PDF des recettes du mois',
  'Envoie le rapport PDF des recettes du mois sur WhatsApp au directeur',
  'Exporte le stock pharmacie en Excel',
];

export const StudioFloatingAssistant: React.FC<StudioFloatingAssistantProps> = ({
  hospitalName,
  isDark,
  targetWidget,
  onClearTarget,
  messages,
  onClearMessages,
  isThinking,
  activePrompt = '',
  onSendPrompt,
}) => {
  const POS_STORAGE_KEY = 'smart_hosto_studio_ai_float_state_v1';
  const [isOpen, setIsOpen] = useState<boolean>(() => {
    try {
      const saved = sessionStorage.getItem(POS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.isOpen === 'boolean') return parsed.isOpen;
      }
    } catch {}
    return true;
  });
  const [isWide, setIsWide] = useState<boolean>(() => {
    try {
      const saved = sessionStorage.getItem(POS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.isWide === 'boolean') return parsed.isWide;
      }
    } catch {}
    return false;
  });
  const [input, setInput] = useState('');
  const [loadingStepIdx, setLoadingStepIdx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [waShareDocId, setWaShareDocId] = useState<string | null>(null);
  const [waShareRecipient, setWaShareRecipient] = useState<string>('');
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 24 };
    try {
      const saved = sessionStorage.getItem(POS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
          return { x: parsed.x, y: parsed.y };
        }
      }
    } catch {}
    const w = Math.min(400, window.innerWidth - 32);
    const h = Math.min(560, Math.round(window.innerHeight * 0.82));
    return {
      x: Math.max(16, window.innerWidth - w - 20),
      y: Math.max(16, window.innerHeight - h - 20),
    };
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ x: pos.x, y: pos.y, isOpen, isWide }));
    } catch {}
  }, [pos.x, pos.y, isOpen, isWide]);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);
  const didDragRef = useRef(false);

  const clampPos = useCallback((x: number, y: number, el?: HTMLElement | null) => {
    if (typeof window === 'undefined') return { x, y };
    const rect = el?.getBoundingClientRect();
    const fallbackW = isOpen ? (isWide ? Math.min(540, window.innerWidth - 32) : Math.min(400, window.innerWidth - 32)) : 210;
    const fallbackH = isOpen ? Math.min(560, Math.round(window.innerHeight * 0.82)) : 48;
    const elW = rect?.width || fallbackW;
    const elH = rect?.height || fallbackH;
    const margin = 12;
    return {
      x: Math.max(margin, Math.min(window.innerWidth - elW - margin, x)),
      y: Math.max(margin, Math.min(window.innerHeight - elH - margin, y)),
    };
  }, [isOpen, isWide]);

  useEffect(() => {
    const syncViewport = () => {
      setPos((prev) => clampPos(prev.x, prev.y, containerRef.current));
    };
    const raf = window.requestAnimationFrame(syncViewport);
    window.addEventListener('resize', syncViewport);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncViewport);
    };
  }, [clampPos]);

  const handleDragPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      // Allow clicking header action buttons without triggering a drag
      const targetEl = e.target as HTMLElement | null;
      if (isOpen && targetEl?.closest('button')) return;
      if (e.button !== 0) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const originX = pos.x;
      const originY = pos.y;
      didDragRef.current = false;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!didDragRef.current && Math.hypot(dx, dy) > 4) {
          didDragRef.current = true;
          setIsDragging(true);
        }
        if (didDragRef.current) {
          setPos(clampPos(originX + dx, originY + dy, containerRef.current));
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setIsDragging(false);
        window.setTimeout(() => {
          didDragRef.current = false;
        }, 60);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [pos.x, pos.y, isOpen, clampPos]
  );

  const loadingSteps = React.useMemo(() => {
    const q = String(activePrompt || '').toLowerCase();
    if (/(whatsapp|whtsapp|whtaspp|whats app)/i.test(q)) {
      return [
        { title: 'Résolution du destinataire WhatsApp...', desc: 'Vérification du répertoire du personnel et du numéro cible' },
        { title: 'Préparation du contenu / document...', desc: 'Assemblage du rapport ou message formaté depuis les données live' },
        { title: 'Transmission via WhatsApp Business...', desc: 'Envoi sécurisé et journalisation dans le fil WhatsApp' },
      ];
    }
    if (/(pdf|excel|xlsx|word|docx|csv|rapport|export|télécharge)/i.test(q)) {
      return [
        { title: 'Lecture de la base temps réel...', desc: 'Collecte des données certifiées de l’établissement' },
        { title: 'Consolidation des indicateurs...', desc: 'Vérification des montants, volumes et statuts' },
        { title: 'Mise en forme du rapport...', desc: 'Préparation de votre document téléchargeable' },
      ];
    }
    if (/(filtr|filter)/i.test(q)) {
      return [
        { title: 'Analyse des colonnes du tableau...', desc: 'Détection des catégories et valeurs temps réel' },
        { title: 'Activation des filtres interactifs...', desc: 'Configuration des contrôles de filtrage sur le widget' },
        { title: 'Mise à jour du widget...', desc: 'Application instantanée sur votre canevas' },
      ];
    }
    if (/(graphique|diagramme|donut|anneau|camembert|courbe|barre|tableau|kpi|widget|ajoute|crée|cree|create|add|chart)/i.test(q)) {
      return [
        { title: 'Interrogation de la base de données...', desc: 'Récupération des chiffres réels en direct' },
        { title: 'Calcul de la répartition...', desc: 'Agrégation et contrôle de cohérence des données' },
        { title: 'Création du diagramme...', desc: 'Assemblage de votre visualisation interactive' },
      ];
    }
    return [
      { title: 'Lecture du snapshot temps réel...', desc: 'Synchronisation avec les données de l’établissement' },
      { title: 'Analyse en cours...', desc: 'Croisement des indicateurs cliniques et financiers' },
      { title: 'Rédaction de la réponse...', desc: 'Finalisation de la synthèse pour votre direction' },
    ];
  }, [activePrompt]);

  useEffect(() => {
    if (!isThinking) {
      setLoadingStepIdx(0);
      return;
    }
    setLoadingStepIdx(0);
    const t1 = window.setTimeout(() => setLoadingStepIdx(1), 1100);
    const t2 = window.setTimeout(() => setLoadingStepIdx(2), 2500);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isThinking, activePrompt]);

  useEffect(() => {
    if (targetWidget && !isOpen) {
      setIsOpen(true);
    }
  }, [targetWidget]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isThinking, isOpen]);

  const submit = (text?: string) => {
    const val = (text ?? input).trim();
    if (!val || isThinking) return;
    onSendPrompt(val);
    if (!text) setInput('');
  };

  const content = !isOpen ? (
      <button
        ref={(el) => { containerRef.current = el; }}
        type="button"
        onPointerDown={handleDragPointerDown}
        onClick={() => {
          if (didDragRef.current) return;
          setIsOpen(true);
        }}
        style={{ left: pos.x, top: pos.y, touchAction: 'none' }}
        title="Cliquer pour ouvrir ou glisser pour déplacer dans n'importe quel coin"
        className={`fixed z-[80] h-12 px-4 rounded-xl bg-gradient-to-r from-[#0078d4] to-[#2899f5] hover:from-[#106ebe] hover:to-[#3b9eff] text-white font-semibold text-xs shadow-[0_12px_30px_-6px_rgba(0,120,212,0.55)] border border-white/20 flex items-center gap-2 select-none ${
          isDragging ? 'cursor-grabbing scale-[1.03]' : 'cursor-grab hover:scale-[1.02] transition-transform'
        }`}
      >
        <Move size={13} className="opacity-80 shrink-0" />
        <Sparkles size={16} />
        <span>Assistant Studio IA</span>
        {targetWidget && (
          <span className="px-1.5 py-0.5 rounded-md bg-white/20 text-[10px]">
            1 ciblé
          </span>
        )}
      </button>
  ) : (
    <div
      ref={(el) => { containerRef.current = el; }}
      style={{ left: pos.x, top: pos.y }}
      className={`fixed z-[80] flex flex-col rounded-2xl border shadow-[0_24px_60px_-10px_rgba(0,0,0,0.48)] overflow-hidden ${
        isDragging ? 'select-none' : 'transition-[width] duration-200'
      } ${
        isWide ? 'w-[calc(100vw-2rem)] sm:w-[540px]' : 'w-[calc(100vw-2rem)] sm:w-[400px]'
      } h-[560px] max-h-[82vh] ${
        isDark
          ? 'bg-[#242426]/98 border-white/[0.1] text-zinc-100 backdrop-blur-xl'
          : 'bg-white/98 border-slate-200 text-slate-900 backdrop-blur-xl'
      }`}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handleDragPointerDown}
        style={{ touchAction: 'none' }}
        data-guide-title="Assistant Studio IA Flottant & Déplaçable"
        data-guide-desc="Glissez cette barre pour déplacer l'assistant dans n'importe quel coin de l'écran. Posez vos questions live, générez des rapports PDF/Excel ou créez/modifiez vos widgets."
        title="Glisser cette barre pour déplacer l'assistant vers n'importe quel coin de l'écran"
        className={`px-4 py-3 bg-gradient-to-r from-[#0067d5] to-[#0078d4] text-white flex items-center justify-between gap-2 shrink-0 select-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Sparkles size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-black tracking-tight truncate">Assistant Studio IA</p>
              <Move size={11} className="opacity-75 shrink-0" />
            </div>
            <p className="text-[10px] text-blue-100 truncate">Live DB • {hospitalName}</p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClearMessages}
              title="Effacer la conversation"
              className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsWide((v) => !v)}
            title={isWide ? 'Réduire la largeur' : 'Agrandir la largeur'}
            className="hidden sm:inline-flex p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
          >
            {isWide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            title="Réduire en bulle"
            className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Chat Stream */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 custom-scrollbar">
        {messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 leading-relaxed">
              Discutez librement, interrogez vos chiffres en direct, exportez un document (<strong>PDF, Excel, Word, CSV</strong>), <strong>envoyez messages ou rapports sur WhatsApp</strong> (staff ou numéro), ou créez/modifiez vos widgets.
            </p>
            <div className="space-y-1.5">
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => submit(s)}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-white/5 border-white/10 text-slate-200 hover:border-blue-400/50'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-400 hover:bg-blue-50/40'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                  m.role === 'user'
                    ? 'bg-[#0078d4] text-white border-[#3b9eff]/40'
                    : isDark
                    ? 'bg-[#2b2b2e] border-white/[0.08] text-zinc-100'
                    : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              >
                {m.targetWidgetTitle && m.role === 'user' && (
                  <div className="mb-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/20 text-[10px] font-extrabold">
                    <Crosshair size={10} /> @Widget: {m.targetWidgetTitle}
                  </div>
                )}

                {m.role === 'user' ? (
                  <div className="whitespace-pre-wrap font-medium">{m.content}</div>
                ) : (
                  <RichAiMessageRenderer content={m.content} isDark={isDark} compact />
                )}

                {/* Human-friendly action badges (Diagramme créé, Document généré, WhatsApp envoyé, etc.) */}
                {m.toolBadges && m.toolBadges.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {m.toolBadges.map((b, i) => {
                      const isDiagram = /diagramme|indicateur|tableau|bloc/i.test(b);
                      const isWhatsApp = /whatsapp/i.test(b);
                      const isFail = /échec|echec|erreur/i.test(b);
                      return (
                        <span
                          key={i}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10.5px] font-bold ${
                            isFail
                              ? 'bg-rose-500/14 border-rose-500/30 text-rose-600 dark:text-rose-300'
                              : isWhatsApp
                              ? 'bg-emerald-500/18 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                              : 'bg-emerald-500/14 border-emerald-500/25 text-emerald-600 dark:text-emerald-300'
                          }`}
                        >
                          {isFail ? (
                            <AlertTriangle size={11} className="shrink-0" />
                          ) : isWhatsApp ? (
                            <MessageCircle size={11} className="shrink-0" />
                          ) : isDiagram ? (
                            <BarChart3 size={11} className="shrink-0" />
                          ) : (
                            <CheckCircle2 size={11} className="shrink-0" />
                          )}
                          <span>{b}</span>
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* WhatsApp Business Delivery Status Cards */}
                {m.whatsappDeliveries && m.whatsappDeliveries.length > 0 && (
                  <div className="mt-2.5 space-y-2">
                    {m.whatsappDeliveries.map((del) => (
                      <div
                        key={del.id}
                        className={`p-2.5 rounded-2xl border flex items-start justify-between gap-2.5 shadow-xs ${
                          del.success
                            ? isDark
                              ? 'bg-emerald-950/35 border-emerald-500/30'
                              : 'bg-emerald-50/85 border-emerald-200'
                            : isDark
                            ? 'bg-rose-950/35 border-rose-500/30'
                            : 'bg-rose-50/85 border-rose-200'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                              del.success
                                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                                : 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                            }`}
                          >
                            {del.success ? <MessageCircle size={15} /> : <AlertTriangle size={15} />}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11.5px] font-black text-slate-900 dark:text-white truncate">
                                {del.recipientName}
                              </span>
                              {del.recipientRole && (
                                <span className="px-1.5 py-0.2 rounded-md bg-slate-500/15 text-[9.5px] font-bold text-slate-600 dark:text-slate-300 uppercase">
                                  {del.recipientRole}
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              WhatsApp • {del.phone} • {del.sentAt}
                            </p>
                            {del.type === 'document' && del.filename && (
                              <p className="text-[10.5px] font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 truncate max-w-full">
                                <FileText size={11} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                                <span className="truncate">{del.filename}</span>
                              </p>
                            )}
                            {del.type === 'message' && del.previewText && (
                              <p className="text-[10.5px] text-slate-600 dark:text-slate-300 line-clamp-2 italic">
                                « {del.previewText} »
                              </p>
                            )}
                            {!del.success && del.error && (
                              <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-300">
                                {del.error}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[9.5px] font-black uppercase ${
                              del.success
                                ? 'bg-emerald-600 text-white'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            {del.success ? 'Envoyé ✓' : 'Échec'}
                          </span>
                          {del.success && del.templateSent && (
                            <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                              Modèle 24h ✓
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Interactive Download + Quick WhatsApp Share Card */}
                {m.document && (
                  <div
                    className={`mt-3 p-3 rounded-2xl border space-y-2.5 shadow-xs ${
                      isDark
                        ? 'bg-[#0b1222] border-blue-400/30'
                        : 'bg-white border-blue-200/90'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-xl text-[10px] font-black uppercase flex items-center justify-center shrink-0 ${
                            m.document.format === 'pdf'
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/25'
                              : m.document.format === 'xlsx' || m.document.format === 'csv'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25'
                              : 'bg-blue-500/15 text-blue-600 dark:text-sky-300 border border-blue-500/25'
                          }`}
                        >
                          {m.document.format}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[11.5px] font-black truncate text-slate-900 dark:text-white">
                            {m.document.title}
                          </p>
                          <p className="text-[10px] text-slate-400 font-semibold truncate">
                            {m.document.periodLabel || 'Données live'}
                            {m.document.rows?.length ? ` • ${m.document.rows.length} lignes` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (waShareDocId === m.document!.id) {
                              setWaShareDocId(null);
                            } else {
                              setWaShareDocId(m.document!.id);
                              setWaShareRecipient('');
                            }
                          }}
                          title="Envoyer ce document sur WhatsApp (staff ou numéro)"
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors border ${
                            waShareDocId === m.document.id
                              ? 'bg-emerald-600 text-white border-emerald-500'
                              : isDark
                              ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          <MessageCircle size={13} />
                          <span className="hidden sm:inline">WhatsApp</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadStudioDocument(m.document!)}
                          className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                        >
                          <FileDown size={13} />
                          <span>Télécharger</span>
                        </button>
                      </div>
                    </div>

                    {waShareDocId === m.document.id && (
                      <div
                        className={`pt-2 border-t flex items-center gap-1.5 ${
                          isDark ? 'border-white/10' : 'border-slate-200/80'
                        }`}
                      >
                        <input
                          type="text"
                          value={waShareRecipient}
                          onChange={(e) => setWaShareRecipient(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && waShareRecipient.trim() && !isThinking) {
                              e.preventDefault();
                              const target = waShareRecipient.trim();
                              setWaShareDocId(null);
                              setWaShareRecipient('');
                              submit(`Envoie le document "${m.document!.title}" sur WhatsApp à ${target}`);
                            }
                          }}
                          placeholder="Nom du staff (ex: caissier) ou numéro (+237...)"
                          className={`flex-1 h-8 px-2.5 rounded-lg text-[11px] font-medium border outline-none ${
                            isDark
                              ? 'bg-[#1b2436] border-white/15 text-white placeholder:text-slate-400 focus:border-emerald-400'
                              : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500'
                          }`}
                        />
                        <button
                          type="button"
                          disabled={!waShareRecipient.trim() || isThinking}
                          onClick={() => {
                            const target = waShareRecipient.trim();
                            if (!target || isThinking) return;
                            setWaShareDocId(null);
                            setWaShareRecipient('');
                            submit(`Envoie le document "${m.document!.title}" sur WhatsApp à ${target}`);
                          }}
                          className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Send size={11} />
                          <span>Envoyer</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {isThinking && (
          <div className="flex justify-start">
            <div
              className={`max-w-[92%] rounded-2xl px-3.5 py-3 border flex items-start gap-2.5 ${
                isDark
                  ? 'bg-[#141f34] border-blue-400/25 text-slate-100'
                  : 'bg-blue-50/80 border-blue-200/90 text-slate-800'
              }`}
            >
              <div className="w-7 h-7 rounded-xl bg-blue-600/15 text-blue-600 dark:text-sky-300 flex items-center justify-center shrink-0 mt-0.5">
                {loadingStepIdx === 0 ? (
                  <Database size={14} className="animate-pulse" />
                ) : (
                  <Loader2 size={14} className="animate-spin" />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-extrabold text-blue-600 dark:text-sky-300">
                    {loadingSteps[Math.min(loadingStepIdx, loadingSteps.length - 1)].title}
                  </span>
                </div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-snug">
                  {loadingSteps[Math.min(loadingStepIdx, loadingSteps.length - 1)].desc}
                </p>
                <div className="h-1 w-36 rounded-full bg-blue-500/15 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full transition-all duration-700"
                    style={{ width: `${loadingStepIdx === 0 ? 35 : loadingStepIdx === 1 ? 68 : 90}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input Area with Active @Widget Context Chip */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={`p-3 border-t space-y-2 shrink-0 ${
          isDark ? 'bg-[#1f1f21] border-white/[0.07]' : 'bg-slate-50 border-slate-200'
        }`}
      >
        {targetWidget && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-blue-600/15 border border-blue-500/30 text-blue-600 dark:text-sky-300 text-[11px] font-extrabold">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Crosshair size={12} />
              <span>@Widget: {targetWidget.title}</span>
            </span>
            <button
              type="button"
              onClick={onClearTarget}
              className="p-0.5 hover:bg-blue-500/20 rounded cursor-pointer"
              title="Retirer la cible"
            >
              <X size={12} />
            </button>
          </div>
        )}

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              targetWidget
                ? `Modifier "${targetWidget.title}" (ex: passe en donut, 100%)...`
                : 'Question live, rapport PDF/Excel, envoi WhatsApp ou widget...'
            }
            className={`flex-1 h-10 px-3 rounded-lg text-xs font-medium border outline-none ${
              isDark
                ? 'bg-[#2c2c2f] border-white/[0.09] text-white placeholder:text-zinc-400 focus:border-[#60cdff]'
                : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-[#0078d4]'
            }`}
          />
          <button
            type="submit"
            disabled={!input.trim() || isThinking}
            className="h-10 w-10 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 disabled:opacity-50 cursor-pointer"
          >
            <Send size={15} />
          </button>
        </div>
      </form>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
};
