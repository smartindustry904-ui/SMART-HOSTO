import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Send,
  RefreshCw,
  FileDown,
  FileText,
  Copy,
  Check,
  Trash2,
  BarChart3,
  AlertTriangle,
  BedDouble,
  Coins,
  FlaskConical,
  Loader2,
  Database,
} from 'lucide-react';
import {
  LiveHospitalBiSnapshot,
  BiChatMessage,
  fetchLiveHospitalBiSnapshot,
  askHospitalBiAnalyst,
  exportBiReportToPdf,
  exportBiReportToWord,
  fmtFCFA,
} from '../../src/utils/hospitalBiAnalyst';

interface HospitalBiAnalystPanelProps {
  tenantId: string;
  hospitalName: string;
  userName?: string;
  theme?: 'light' | 'dark';
  geminiApiKey?: string;
}

const QUICK_PROMPTS = [
  {
    id: 'exec',
    label: 'Synthèse Direction',
    icon: BarChart3,
    prompt:
      "Fais-moi une synthèse exécutive complète de l'établissement (activité clinique, recettes, occupation des lits et 3 priorités immédiates).",
  },
  {
    id: 'finance',
    label: 'Analyse Financière & Impayés',
    icon: Coins,
    prompt:
      'Analyse nos recettes (aujourd’hui, 7j, 30j), la répartition par service et caissier, les impayés en attente et le solde net.',
  },
  {
    id: 'stock',
    label: 'Audit Labo & Ruptures Stock',
    icon: FlaskConical,
    prompt:
      'Audite le plateau technique : examens laboratoire en attente, top examens, et liste précise des médicaments en rupture ou seuil bas à commander.',
  },
  {
    id: 'hosp',
    label: 'Rapport Hospitalisation & Urgences',
    icon: BedDouble,
    prompt:
      "Analyse l'occupation des lits, les patients hospitalisés, la charge des urgences (Tri Rouge) et la ponctualité SLA des soins infirmiers.",
  },
  {
    id: 'doc',
    label: 'Générer Rapport Officiel',
    icon: FileText,
    prompt:
      "Rédige un rapport de gestion hospitalière officiel complet prêt pour la direction générale et le conseil d'administration (avec chiffres clés, risques et plan d'action).",
  },
];

function renderMarkdownBlocks(content: string): React.ReactNode {
  const lines = content.split('\n');
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={idx} className="h-2" />;

    const renderInline = (text: string) => {
      const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
      return parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <strong key={i} className="font-extrabold text-slate-900 dark:text-white">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
          return (
            <code key={i} className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-white/10 font-mono text-[11px]">
              {part.slice(1, -1)}
            </code>
          );
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <em key={i} className="italic opacity-80">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      });
    };

    if (trimmed.startsWith('## ')) {
      return (
        <h3 key={idx} className="text-sm sm:text-base font-black text-blue-700 dark:text-sky-300 mt-2 mb-1 pb-1 border-b border-slate-200/70 dark:border-white/10">
          {trimmed.replace(/^##\s+/, '')}
        </h3>
      );
    }
    if (trimmed.startsWith('### ')) {
      return (
        <h4 key={idx} className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100 mt-2.5 mb-0.5">
          {trimmed.replace(/^###\s+/, '')}
        </h4>
      );
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
      return (
        <div key={idx} className="flex items-start gap-2 pl-1 text-xs sm:text-[13px] leading-relaxed">
          <span className="text-blue-500 font-black mt-0.5">•</span>
          <span>{renderInline(trimmed.replace(/^[-•]\s+/, ''))}</span>
        </div>
      );
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const m = trimmed.match(/^(\d+\.)\s+(.*)$/);
      return (
        <div key={idx} className="flex items-start gap-2 pl-1 text-xs sm:text-[13px] leading-relaxed">
          <span className="text-emerald-600 dark:text-emerald-400 font-black shrink-0">{m?.[1]}</span>
          <span>{renderInline(m?.[2] || trimmed)}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="text-xs sm:text-[13px] leading-relaxed">
        {renderInline(trimmed)}
      </p>
    );
  });
}

export const HospitalBiAnalystPanel: React.FC<HospitalBiAnalystPanelProps> = ({
  tenantId,
  hospitalName,
  userName,
  theme = 'light',
  geminiApiKey,
}) => {
  const isDark = theme === 'dark';
  const [snapshot, setSnapshot] = useState<LiveHospitalBiSnapshot | null>(null);
  const [loadingSnap, setLoadingSnap] = useState<boolean>(true);
  const [messages, setMessages] = useState<BiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadSnapshot = async () => {
    setLoadingSnap(true);
    try {
      const data = await fetchLiveHospitalBiSnapshot(tenantId, hospitalName);
      setSnapshot(data);
    } finally {
      setLoadingSnap(false);
    }
  };

  useEffect(() => {
    if (tenantId) {
      loadSnapshot();
    }
  }, [tenantId, hospitalName]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, thinking]);

  const handleSend = async (customPrompt?: string, reportTitle?: string) => {
    const text = (customPrompt ?? input).trim();
    if (!text || thinking) return;

    const userMsg: BiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!customPrompt) setInput('');
    setThinking(true);

    try {
      // Refresh live snapshot if not yet loaded
      const activeSnap =
        snapshot || (await fetchLiveHospitalBiSnapshot(tenantId, hospitalName));
      if (!snapshot) setSnapshot(activeSnap);

      const res = await askHospitalBiAnalyst(text, nextHistory, activeSnap, userName, geminiApiKey);
      const aiMsg: BiChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.text,
        timestamp: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        engine: res.engine,
        modelUsed: res.modelUsed,
        reportTitle: reportTitle || text.slice(0, 48),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } finally {
      setThinking(false);
    }
  };

  const handleCopy = (msg: BiChatMessage) => {
    navigator.clipboard?.writeText(msg.content).catch(() => {});
    setCopiedId(msg.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div
      className={`flex flex-col flex-1 min-h-0 h-full overflow-hidden ${
        isDark ? 'bg-[#0c131d] text-slate-100' : 'bg-slate-50/70 text-slate-900'
      }`}
    >
      {/* 1. Live Hospital BI Data Context Strip */}
      <div
        data-guide-title="Données Live Connectées (BI)"
        data-guide-desc="Indicateurs temps réel de votre établissement injectés directement dans l'Analyste BI IA avant chaque réponse ou rapport."
        className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
          isDark ? 'bg-[#111b2a] border-white/10' : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25 font-extrabold">
            <Database size={12} />
            <span>Données Live • {hospitalName}</span>
          </span>
          {snapshot && (
            <>
              <span className="px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-sky-300 font-bold tabular-nums">
                Recettes 30j : {fmtFCFA(snapshot.finance.revenue30d)}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-bold tabular-nums">
                Cycles actifs : {snapshot.clinical.activeVisitCycles}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-teal-500/10 text-teal-700 dark:text-teal-300 font-bold tabular-nums">
                Lits : {snapshot.clinical.bedsOccupied}/{snapshot.clinical.bedsTotal} ({snapshot.clinical.occupancyRatePct}%)
              </span>
              {snapshot.diagnosticsAndStock.outOfStockItems.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/12 text-rose-600 dark:text-rose-300 font-bold tabular-nums">
                  <AlertTriangle size={11} />
                  {snapshot.diagnosticsAndStock.outOfStockItems.length} rupture(s)
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={loadSnapshot}
            disabled={loadingSnap}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
              isDark
                ? 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200/80'
            }`}
            title="Recharger les données temps réel depuis Firestore"
          >
            <RefreshCw size={12} className={loadingSnap ? 'animate-spin' : ''} />
            <span>Actualiser</span>
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              title="Nouvelle discussion"
            >
              <Trash2 size={12} />
              <span>Effacer</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Quick BI Analysis & Report Chips */}
      <div
        data-guide-title="Modèles de Rapports & Analyses IA"
        data-guide-desc="Déclenche en 1 clic une analyse financière, un audit des stocks/labo, un suivi hospitalisation ou un rapport officiel exportable en PDF/Word."
        className={`px-4 py-2 border-b flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 ${
          isDark ? 'bg-[#0e1624] border-white/10' : 'bg-slate-50 border-slate-200/80'
        }`}
      >
        {QUICK_PROMPTS.map((qp) => {
          const Icon = qp.icon;
          return (
            <button
              key={qp.id}
              type="button"
              disabled={thinking}
              onClick={() => handleSend(qp.prompt, qp.label)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all shrink-0 cursor-pointer disabled:opacity-50 ${
                isDark
                  ? 'bg-[#162235] border-white/12 text-slate-200 hover:border-blue-400/50 hover:text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700 shadow-2xs'
              }`}
            >
              <Icon size={13} className="text-blue-500 shrink-0" />
              <span>{qp.label}</span>
            </button>
          );
        })}
      </div>

      {/* 3. Chat & Report Stream */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 custom-scrollbar">
        {messages.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/25">
              <Sparkles size={26} />
            </div>
            <h3 className="text-base sm:text-lg font-black tracking-tight">
              Analyste BI IA — {hospitalName}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              Posez n'importe quelle question sur vos recettes, impayés, ruptures de stock, activité des médecins, occupation des lits ou demandez la génération d'un **rapport officiel PDF / Word** basé sur vos données temps réel.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-4 py-3 border ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                    : isDark
                    ? 'bg-[#131d2e] border-white/12 text-slate-200 shadow-md'
                    : 'bg-white border-slate-200 text-slate-800 shadow-xs'
                }`}
              >
                {msg.role === 'user' ? (
                  <p className="text-xs sm:text-sm font-semibold whitespace-pre-wrap">{msg.content}</p>
                ) : (
                  <div className="space-y-1">
                    {renderMarkdownBlocks(msg.content)}

                    {/* Export & Share Bar on every BI Analyst response */}
                    <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-slate-400">
                        {msg.engine === 'nemotron'
                          ? `⚡ NVIDIA Nemotron (${(msg.modelUsed || 'nemotron-3.5-super-vl-120b-a12b').split('/').pop()})`
                          : msg.engine === 'gemini'
                          ? '✨ Gemini BI Live'
                          : '📊 Moteur BI Temps Réel'}{' '}
                        • {msg.timestamp}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            exportBiReportToPdf(msg.reportTitle || 'Rapport BI', msg.content, hospitalName)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-500/12 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 border border-rose-500/25 cursor-pointer"
                        >
                          <FileDown size={12} />
                          <span>PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            exportBiReportToWord(msg.reportTitle || 'Rapport BI', msg.content, hospitalName)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-500/12 text-blue-600 dark:text-blue-300 hover:bg-blue-500/20 border border-blue-500/25 cursor-pointer"
                        >
                          <FileText size={12} />
                          <span>Word</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(msg)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/15 cursor-pointer"
                        >
                          {copiedId === msg.id ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                          <span>{copiedId === msg.id ? 'Copié' : 'Copier'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {thinking && (
          <div className="flex justify-start">
            <div
              className={`inline-flex items-center gap-2.5 px-4 py-2.5 rounded-2xl border text-xs font-bold ${
                isDark ? 'bg-[#131d2e] border-white/12 text-sky-300' : 'bg-white border-slate-200 text-blue-700'
              }`}
            >
              <Loader2 size={15} className="animate-spin" />
              <span>Analyse des données temps réel & rédaction du rapport...</span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* 4. Prompt Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        data-guide-title="Discussion avec l'Analyste BI IA"
        data-guide-desc="Demandez une synthèse, une analyse financière, un audit de stock ou un rapport complet sur mesure à partir des données live."
        className={`p-3 border-t flex items-end gap-2 shrink-0 ${
          isDark ? 'bg-[#111b2a] border-white/10' : 'bg-white border-slate-200'
        }`}
      >
        <textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder="Ex: Génère un rapport financier des 30 derniers jours avec nos priorités de recouvrement..."
          className={`flex-1 resize-none rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-medium border outline-none transition-all ${
            isDark
              ? 'bg-[#0a101a] border-white/15 text-white placeholder:text-slate-500 focus:border-blue-400'
              : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500'
          }`}
        />
        <button
          type="submit"
          disabled={!input.trim() || thinking}
          className="h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Send size={14} />
          <span className="hidden sm:inline">Analyser</span>
        </button>
      </form>
    </div>
  );
};
