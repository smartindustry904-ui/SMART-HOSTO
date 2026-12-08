
import React, { useMemo } from 'react';
import { Users, Clock, CheckCircle, AlertCircle, Calendar, MessageSquare, ArrowRight } from 'lucide-react';
import StatCard from './StatCard';

interface ReceptionDashboardProps {
  theme: 'light' | 'dark';
  patients: any[];
  globalWaitingQueue: any[];
  patientsToDischarge: any[];
  paymentRequests?: any[];
  appointments?: any[];
  onOpenRdv?: (filter?: 'TO_VALIDATE' | 'TODAY' | 'UPCOMING' | 'WHATSAPP' | 'ALL') => void;
  children?: React.ReactNode;
  onFilterClick?: (filterType: string) => void;
  activeFilter?: string;
}

const ReceptionDashboard: React.FC<ReceptionDashboardProps> = ({ 
  theme, 
  patients = [], 
  globalWaitingQueue = [], 
  patientsToDischarge = [],
  paymentRequests = [],
  appointments = [],
  onOpenRdv,
  children,
  onFilterClick,
  activeFilter
}) => {
  const rdvSummary = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    const toValidate = (appointments || [])
      .filter(a => a.status === 'AWAITING_VALIDATION')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const upcoming = (appointments || [])
      .filter(a => a.status !== 'CANCELLED' && a.status !== 'COMPLETED' && (!a.date || a.date >= today || a.status === 'AWAITING_VALIDATION'))
      .sort((a, b) => {
        if (a.status === 'AWAITING_VALIDATION' && b.status !== 'AWAITING_VALIDATION') return -1;
        if (a.status !== 'AWAITING_VALIDATION' && b.status === 'AWAITING_VALIDATION') return 1;
        return String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || ''));
      });
    const waPending = upcoming.filter(
      a =>
        (a.source === 'WHATSAPP_INTERACTIVE' || a.source === 'WHATSAPP' || a.channel === 'WHATSAPP') &&
        (a.status === 'PENDING' || a.status === 'SCHEDULED' || a.status === 'AWAITING_VALIDATION')
    );
    return { toValidate, upcoming, waPending };
  }, [appointments]);

  const stats = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    const admissionCount = paymentRequests.filter(pr => 
      (pr.sourceModule === 'Reception' || pr.sourceModule === 'RECEPTION') && 
      pr.createdAt?.startsWith(today)
    ).length;
    
    const todayPatients = patients.filter(p => p.createdAt?.startsWith(today)).length;
    const waitingCount = globalWaitingQueue.filter(q => q.status === 'waiting' || q.status === 'waiting_triage').length;
    const dischargeCount = patientsToDischarge.length;
    const emergencyCount = globalWaitingQueue.filter(q => (q.priority === 'critique' || q.priority === 'urgent') && (q.status === 'waiting' || q.status === 'waiting_triage')).length;

    return [
      {
        id: 'admissions',
        title: "Admissions Aujourd'hui",
        value: admissionCount.toString().padStart(2, '0'),
        change: todayPatients > 0 ? `+${todayPatients} Nouveaux` : undefined,
        icon: Users,
        color: "bg-blue-600",
        subtext: "Flux total du jour",
        onClick: onFilterClick ? () => onFilterClick('admissions') : undefined,
        active: activeFilter === 'admissions',
        guideTitle: "Admissions Aujourd'hui",
        guideDesc: "Total des admissions enregistrées aujourd'hui (+ nombre de nouveaux dossiers DME créés). Cliquez pour filtrer la liste en dessous."
      },
      {
        id: 'waiting',
        title: "En Attente (Global)",
        value: waitingCount.toString().padStart(2, '0'),
        change: undefined,
        icon: Clock,
        color: "bg-amber-500",
        subtext: "En salle d'attente",
        onClick: onFilterClick ? () => onFilterClick('waiting') : undefined,
        active: activeFilter === 'waiting',
        guideTitle: "Patients en Attente (Global)",
        guideDesc: "Nombre total de patients actuellement en salle d'attente ou en attente de triage. Cliquez pour ouvrir la file d'attente."
      },
      {
        id: 'discharges',
        title: "Sorties à Valider",
        value: dischargeCount.toString().padStart(2, '0'),
        change: undefined,
        icon: CheckCircle,
        color: "bg-emerald-600",
        subtext: "Administratif",
        onClick: onFilterClick ? () => onFilterClick('discharges') : undefined,
        active: activeFilter === 'discharges',
        guideTitle: "Sorties Administratives à Valider",
        guideDesc: "Nombre de dossiers patients prêts pour la sortie administrative et l'édition de quittance. Cliquez pour ouvrir l'onglet Sorties."
      },
      {
        id: 'emergencies',
        title: "Urgences Signalées",
        value: emergencyCount.toString().padStart(2, '0'),
        change: undefined,
        icon: AlertCircle,
        color: "bg-rose-600",
        subtext: "Prioritaire",
        onClick: onFilterClick ? () => onFilterClick('emergencies') : undefined,
        active: activeFilter === 'emergencies',
        guideTitle: "Urgences Signalées",
        guideDesc: "Compteur temps réel des patients en attente marqués prioritaires ou critiques. Cliquez pour filtrer les cas urgents."
      }
    ];
  }, [patients, globalWaitingQueue, patientsToDischarge, paymentRequests, onFilterClick, activeFilter]);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((stat, i) => (
          <StatCard key={stat.title || `stat-${i}`} {...stat} theme={theme} />
        ))}
      </div>

      {/* Live Appointments & WhatsApp Bookings Strip for Reception */}
      {rdvSummary.upcoming.length > 0 && (
        <div
          data-guide-title="Rendez-vous & Réservations WhatsApp"
          data-guide-desc="Aperçu en direct des 4 prochains rendez-vous planifiés ou reçus via WhatsApp (badge À valider ou WhatsApp). Cliquez sur une carte pour l'ouvrir."
          className={`p-5 rounded-2xl border shadow-xs ${
          theme === 'dark' ? 'bg-[#111827] border-slate-800' : 'bg-white border-slate-200'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Calendar size={17} />
              </div>
              <div>
                <h3 className={`text-sm font-black tracking-tight flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                  <span>Rendez-vous & Réservations WhatsApp à venir ({rdvSummary.upcoming.length})</span>
                  {rdvSummary.waPending.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                      <MessageSquare size={10} /> {rdvSummary.waPending.length} WhatsApp
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Cliquez pour effectuer le check-in Accueil ou envoyer un rappel WhatsApp au patient.
                </p>
              </div>
            </div>
            <div
              data-guide-title="Actions Rapides Rendez-vous & Check-in"
              data-guide-desc="Permet de valider immédiatement les demandes WhatsApp en attente ou d'ouvrir le guichet Check-in pour admettre un patient arrivé."
              className="flex items-center gap-2"
            >
              {rdvSummary.toValidate.length > 0 && onOpenRdv && (
                <button
                  type="button"
                  onClick={() => onOpenRdv('TO_VALIDATE')}
                  className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-xs animate-pulse"
                >
                  <MessageSquare size={12} />
                  <span>Valider ({rdvSummary.toValidate.length})</span>
                </button>
              )}
              {rdvSummary.waPending.length > 0 && rdvSummary.toValidate.length === 0 && onOpenRdv && (
                <button
                  type="button"
                  onClick={() => onOpenRdv('WHATSAPP')}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <MessageSquare size={12} />
                  <span>Voir WhatsApp</span>
                </button>
              )}
              {onOpenRdv && (
                <button
                  type="button"
                  onClick={() => onOpenRdv('UPCOMING')}
                  className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <span>Ouvrir Check-in</span>
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {rdvSummary.upcoming.slice(0, 4).map((rdv: any) => {
              const isWa = rdv.source === 'WHATSAPP_INTERACTIVE' || rdv.source === 'WHATSAPP' || rdv.channel === 'WHATSAPP';
              const needsVal = rdv.status === 'AWAITING_VALIDATION';
              return (
                <div
                  key={rdv.id}
                  onClick={() => onOpenRdv?.(needsVal ? 'TO_VALIDATE' : isWa ? 'WHATSAPP' : 'UPCOMING')}
                  className={`p-3 rounded-xl border cursor-pointer transition-all hover:scale-[1.01] ${
                    needsVal
                      ? theme === 'dark'
                        ? 'bg-amber-950/25 border-amber-500/40 hover:border-amber-400'
                        : 'bg-amber-50/70 border-amber-300 hover:border-amber-500'
                      : isWa
                      ? theme === 'dark'
                        ? 'bg-emerald-950/20 border-emerald-800/60 hover:border-emerald-500'
                        : 'bg-emerald-50/50 border-emerald-200 hover:border-emerald-400'
                      : theme === 'dark'
                      ? 'bg-slate-900/60 border-slate-800 hover:border-blue-500'
                      : 'bg-slate-50 border-slate-200 hover:border-blue-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[10px] font-black font-mono text-slate-500">
                      {rdv.date} • {rdv.time || '--:--'}
                    </span>
                    {needsVal ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-black uppercase">
                        À valider
                      </span>
                    ) : isWa ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-black uppercase">
                        WhatsApp
                      </span>
                    ) : null}
                  </div>
                  <div className={`text-xs font-black truncate ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
                    {rdv.patient}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {rdv.department || rdv.speciality || rdv.reason || 'Consultation'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {children && (
        <div className="mt-6">
          {children}
        </div>
      )}
    </div>
  );
};

export default ReceptionDashboard;
