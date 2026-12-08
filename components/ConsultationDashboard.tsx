
import React, { useMemo } from 'react';
import { Users, Clock, Calendar, Activity, CheckCircle, Lock, Zap, MessageSquare } from 'lucide-react';
import StatCard from './StatCard';

interface ConsultationDashboardProps {
  theme: 'light' | 'dark';
  waitingQueue: any[];
  appointments: any[];
  hospitalizedCount?: number;
  paymentRequests?: any[];
  onNavigateMenu?: (menu: string) => void;
  onStartConsultation?: (patient: any) => void;
}

const ConsultationDashboard: React.FC<ConsultationDashboardProps> = ({ 
  theme, 
  waitingQueue = [], 
  appointments = [],
  hospitalizedCount = 0,
  paymentRequests = [],
  onNavigateMenu,
  onStartConsultation
}) => {
  const checkPatientIsPaid = (patient: any): boolean => {
    if (!patient) return false;
    const pStatus = (patient.paymentStatus || '').toUpperCase();
    if (['SOLDE', 'PAID', 'PAYE', 'PAYÉ', 'VALIDE', 'EXONERE', 'ASSURANCE', 'PEC', 'ADVANCE', 'PARTIAL', 'TIERS_PAYANT', 'PRIS_EN_CHARGE'].includes(pStatus)) {
      return true;
    }
    const tStatus = (patient.ticketStatut || '').toUpperCase();
    if (['PAYE', 'PAYÉ', 'VALIDE', 'SOLDE', 'OK'].includes(tStatus)) {
      return true;
    }
    if (patient.hospitalizedOrigin || patient.isExempt || patient.fee === 0 || patient.emergencyBypass) {
      return true;
    }
    const pid = patient.id || patient.patientId || patient.dmeId;
    const pName = `${patient.lastName || ''} ${patient.firstName || ''}`.trim().toLowerCase();

    if (paymentRequests && paymentRequests.length > 0) {
      const hasPaid = paymentRequests.some(pr => {
        const matchesPatient = (pid && (pr.patientId === pid || (pr as any).dmeId === pid)) ||
          (pName.length > 3 && pr.patientName && pr.patientName.toLowerCase().includes(pName));
        const isHandled = pr.status === 'PAID' || pr.status === 'VALIDATED' || ((pr.amountPaid || 0) >= (pr.totalAmount || 0) && (pr.totalAmount || 0) > 0) || (pr.amountPaid || 0) > 0;
        return matchesPatient && isHandled;
      });
      if (hasPaid) return true;
    }
    return false;
  };
  const activeAppointments = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    return (appointments || [])
      .filter(a => a.status !== 'CANCELLED' && a.status !== 'AWAITING_VALIDATION' && (!a.date || a.date >= today || a.status === 'CHECKED_IN' || a.status === 'IN_PROGRESS'))
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || '')));
  }, [appointments]);

  const stats = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    const queueCount = waitingQueue.length;
    const todayApps = activeAppointments.filter(a => a.date === today && a.status !== 'COMPLETED').length;
    const whatsappUpcomingCount = activeAppointments.filter(
      a => (a.source === 'WHATSAPP_INTERACTIVE' || a.source === 'WHATSAPP' || a.channel === 'WHATSAPP') && a.status !== 'COMPLETED'
    ).length;
    const inProgressCount = waitingQueue.filter(q => q.status === 'in_consultation').length;

    return [
      {
        title: "Patients en Attente",
        value: queueCount.toString().padStart(2, '0'),
        change: queueCount > 5 ? "+2" : undefined,
        icon: Users,
        color: "bg-amber-500",
        subtext: "Salle d'attente",
        onClick: () => onNavigateMenu?.('WAITING_ROOM')
      },
      {
        title: "Hospitalisés",
        value: hospitalizedCount.toString().padStart(2, '0'),
        icon: Activity,
        color: "bg-blue-600",
        subtext: "Patients admis",
        onClick: () => onNavigateMenu?.('WAITING_ROOM')
      },
      {
        title: "Rendez-vous Jour",
        value: todayApps.toString().padStart(2, '0'),
        change: whatsappUpcomingCount > 0 ? `${whatsappUpcomingCount} WhatsApp` : undefined,
        icon: Calendar,
        color: "bg-indigo-600",
        subtext: `${activeAppointments.filter(a => a.status !== 'COMPLETED').length} à venir`,
        onClick: () => onNavigateMenu?.('APPOINTMENTS')
      },
      {
        title: "En Consultation",
        value: inProgressCount.toString().padStart(2, '0'),
        icon: CheckCircle,
        color: "bg-emerald-600",
        subtext: "Aujourd'hui",
        onClick: () => onNavigateMenu?.('WAITING_ROOM')
      }
    ];
  }, [waitingQueue, activeAppointments, hospitalizedCount, onNavigateMenu]);

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      <div
        className={`flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-2xl border ${
          theme === 'dark'
            ? 'bg-gradient-to-b from-[#2f2f34] to-[#26262a] border-white/[0.14] text-zinc-100'
            : 'bg-gradient-to-b from-white to-[#fafbfe] border-slate-200/90 text-slate-900 shadow-xs'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center bg-gradient-to-br from-[#2899f5] to-[#005fb8] text-white shadow-xs">
            <Activity size={16} />
          </span>
          <div className="min-w-0">
            <h2 className={`text-sm font-bold tracking-tight truncate leading-tight ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>
              Tableau de Bord Consultation
            </h2>
            <p className={`text-[11px] truncate ${theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'}`}>
              Gestion de l'activité clinique et suivi des files d'attente
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((stat, i) => (
          <StatCard key={i} {...stat} theme={theme} />
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className={`p-8 rounded-[40px] border ${theme === 'dark' ? 'bg-[#0f172a] border-white/10' : 'bg-white border-slate-100 shadow-sm'}`}>
            <div className="flex justify-between items-center mb-6">
              <h3 className={`text-xl font-black ${theme === 'dark' ? 'text-white' : 'text-slate-950'} uppercase tracking-tight flex items-center gap-3`}>
                  <Clock className="text-amber-500" /> Prochains en attente
              </h3>
              <button onClick={() => onNavigateMenu?.('WAITING_ROOM')} className="text-[10px] font-black text-amber-500 uppercase hover:underline cursor-pointer">
                Voir tout
              </button>
            </div>
            <div className="space-y-4">
                {waitingQueue.slice(0, 5).map((q, i) => {
                    const isPaid = checkPatientIsPaid(q);
                    const isEmergency = q.priority === 'critique' || q.priority === 'urgent';
                    const isBlocked = !isPaid && !isEmergency;

                    return (
                    <div 
                      key={i} 
                      onClick={() => {
                        if (isBlocked) {
                          onNavigateMenu?.('WAITING_ROOM');
                        } else if (onStartConsultation) {
                          onStartConsultation(q);
                        } else {
                          onNavigateMenu?.('WAITING_ROOM');
                        }
                      }}
                      className={`flex items-center justify-between p-4 rounded-2xl transition-all cursor-pointer hover:scale-[1.01] ${
                        isBlocked 
                          ? (theme === 'dark' ? 'bg-white/5 opacity-70 border border-dashed border-amber-500/30' : 'bg-slate-50 opacity-80 border border-dashed border-amber-300')
                          : (theme === 'dark' ? 'bg-white/5 hover:bg-white/10' : 'bg-slate-50 hover:bg-amber-50/60')
                      }`}
                    >
                        <div className="flex items-center gap-4">
                            <div className="w-10 h-10 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 font-bold">
                                {i + 1}
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                  <p className={`font-bold ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{q.lastName} {q.firstName}</p>
                                  {isBlocked && (
                                    <span className="text-[9px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded flex items-center gap-1 border border-amber-200">
                                      <Lock size={10} /> Caisse requise
                                    </span>
                                  )}
                                  {isEmergency && !isPaid && (
                                    <span className="text-[9px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded flex items-center gap-1 border border-rose-200 animate-pulse">
                                      <Zap size={10} /> Urgence Bypass
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 font-medium uppercase tracking-wider">{q.motifLabel || q.motif}</p>
                            </div>
                        </div>
                        <div className="text-right">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest ${
                                q.priority === 'critique' ? 'bg-rose-500 text-white' :
                                q.priority === 'urgent' ? 'bg-amber-500 text-white' :
                                'bg-emerald-500/10 text-emerald-500'
                            }`}>
                                {q.priority || 'Normal'}
                            </span>
                        </div>
                    </div>
                  );
                })}
                {waitingQueue.length === 0 && (
                    <p className="text-center py-10 text-slate-400 font-bold uppercase text-xs">Salle d'attente vide</p>
                )}
            </div>
        </div>

        <div className={`p-8 rounded-[40px] border ${theme === 'dark' ? 'bg-[#0f172a] border-white/10' : 'bg-white border-slate-100 shadow-sm'}`}>
            <div className="flex justify-between items-center mb-6">
              <h3 className={`text-xl font-black ${theme === 'dark' ? 'text-white' : 'text-slate-950'} uppercase tracking-tight flex items-center gap-3`}>
                  <Calendar className="text-blue-600" /> Prochains RDV & WhatsApp
              </h3>
              <button onClick={() => onNavigateMenu?.('APPOINTMENTS')} className="text-[10px] font-black text-blue-600 uppercase hover:underline cursor-pointer">
                Voir tout
              </button>
            </div>
            <div className="space-y-4">
                {activeAppointments.filter(a => a.status !== 'COMPLETED').slice(0, 6).map((a, i) => {
                  const isWa = a.source === 'WHATSAPP_INTERACTIVE' || a.source === 'WHATSAPP' || a.channel === 'WHATSAPP';
                  const isCheckedIn = a.status === 'CHECKED_IN' || a.status === 'IN_PROGRESS' || Boolean(a.checkedInAt);
                  return (
                    <div 
                      key={a.id || i} 
                      onClick={() => onNavigateMenu?.('APPOINTMENTS')}
                      className={`flex items-center justify-between gap-3 p-4 rounded-2xl transition-all cursor-pointer hover:scale-[1.01] ${theme === 'dark' ? 'bg-white/5 hover:bg-white/10' : 'bg-slate-50 hover:bg-blue-50/60'}`}
                    >
                        <div className="flex items-center gap-4 min-w-0">
                            <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                              isWa ? 'bg-emerald-500/15 text-emerald-600' : 'bg-blue-600/10 text-blue-600'
                            }`}>
                                {isWa ? <MessageSquare size={17} /> : <Clock size={18} />}
                            </div>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p className={`font-bold truncate ${theme === 'dark' ? 'text-white' : 'text-slate-900'}`}>{a.patient}</p>
                                  {isWa && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-black uppercase">
                                      WhatsApp
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 font-medium truncate">
                                  {a.date} • {a.time || '--:--'} {a.department || a.speciality ? `• ${a.department || a.speciality}` : ''}
                                </p>
                            </div>
                        </div>
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                            a.status === 'IN_PROGRESS'
                              ? 'bg-indigo-500/15 text-indigo-600'
                              : isCheckedIn
                              ? 'bg-emerald-500/15 text-emerald-600'
                              : 'bg-amber-500/15 text-amber-700'
                        }`}>
                            {a.status === 'IN_PROGRESS' ? 'En cours' : isCheckedIn ? 'Présent (Accueil)' : 'Attendu Accueil'}
                        </span>
                    </div>
                  );
                })}
                {activeAppointments.filter(a => a.status !== 'COMPLETED').length === 0 && (
                    <p className="text-center py-10 text-slate-400 font-bold uppercase text-xs">Aucun rendez-vous à venir</p>
                )}
            </div>
        </div>
      </div>

      {/* New Hospitalized Patients Section */}
      <div 
        onClick={() => onNavigateMenu?.('WAITING_ROOM')}
        className={`p-8 rounded-[40px] border transition-all cursor-pointer hover:scale-[1.005] ${theme === 'dark' ? 'bg-[#0f172a] border-white/10 hover:border-white/20' : 'bg-white border-slate-100 shadow-sm hover:border-blue-200'}`}
      >
        <h3 className={`text-xl font-black ${theme === 'dark' ? 'text-white' : 'text-slate-950'} mb-6 uppercase tracking-tight flex items-center gap-3`}>
            <Activity className="text-rose-500" /> Patients Hospitalisés en cours
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* We'll need to pass hospitalizedQueue to Dashboard if we want to show details, 
               but for now we can show a summary or count. 
               Actually, let's just keep the count in stats and maybe add a small list if we had the data.
            */}
            {hospitalizedCount > 0 ? (
                <div className="col-span-full">
                    <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'} font-medium`}>
                        Il y a actuellement <span className="font-bold text-blue-600">{hospitalizedCount}</span> patients hospitalisés nécessitant un suivi.
                    </p>
                </div>
            ) : (
                <p className="col-span-full text-center py-10 text-slate-400 font-bold uppercase text-xs italic">Aucun patient hospitalisé</p>
            )}
        </div>
      </div>
    </div>
  );
};

export default ConsultationDashboard;
