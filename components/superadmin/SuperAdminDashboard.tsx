import React, { useState, useMemo } from 'react';
import {
  Building2,
  ShieldCheck,
  Clock,
  AlertTriangle,
  Users,
  TrendingUp,
  DollarSign,
  Calendar,
  CreditCard,
  CheckCircle2,
  BarChart3,
  ArrowRight,
  ExternalLink,
  Sparkles,
  Plus,
  Activity
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import { SAAS_PLANS, SaaSPlanId } from '../../src/config/plans';
import { ClinicTenant, SubscriptionInvoice } from '../../pages/ControlCenter';

interface SuperAdminDashboardProps {
  clinics: ClinicTenant[];
  plans?: Record<string, any>;
  invoices: SubscriptionInvoice[];
  superAdminsCount: number;
  totalHospitalUsersCount: number;
  theme?: 'light' | 'dark';
  onInspectTenant?: (clinic: ClinicTenant) => void;
  onNavigateToTab: (tabId: string) => void;
}

type TimeFilter = 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_YEAR' | 'CUSTOM' | 'ALL';

const PLAN_ACCENTS: Record<
  string,
  { bar: string; lightBadge: string; darkBadge: string; ring: string }
> = {
  DEMO: {
    bar: 'bg-slate-500',
    lightBadge: 'bg-slate-100 text-slate-700 border-slate-300',
    darkBadge: 'bg-slate-500/20 text-slate-200 border-slate-400/35',
    ring: 'hover:border-slate-400'
  },
  BASIC: {
    bar: 'bg-blue-600',
    lightBadge: 'bg-blue-50 text-blue-700 border-blue-200',
    darkBadge: 'bg-blue-500/20 text-blue-200 border-blue-400/35',
    ring: 'hover:border-blue-400'
  },
  STANDARD: {
    bar: 'bg-indigo-600',
    lightBadge: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    darkBadge: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35',
    ring: 'hover:border-indigo-400'
  },
  PREMIUM: {
    bar: 'bg-emerald-600',
    lightBadge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    darkBadge: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35',
    ring: 'hover:border-emerald-400'
  },
  ENTERPRISE: {
    bar: 'bg-rose-600',
    lightBadge: 'bg-rose-50 text-rose-700 border-rose-200',
    darkBadge: 'bg-rose-500/20 text-rose-200 border-rose-400/35',
    ring: 'hover:border-rose-400'
  }
};

export const SuperAdminDashboard: React.FC<SuperAdminDashboardProps> = ({
  clinics,
  plans = SAAS_PLANS,
  invoices,
  superAdminsCount,
  totalHospitalUsersCount,
  theme = 'light',
  onInspectTenant,
  onNavigateToTab
}) => {
  const isDark = theme === 'dark';

  const effectivePlans = useMemo(() => ({ ...SAAS_PLANS, ...(plans || {}) }), [plans]);
  const totalUserSeatCapacity = useMemo(() => {
    return clinics.reduce((sum, c) => sum + (Number(c.quotas?.maxUsers) || 5), 0);
  }, [clinics]);

  const [timeFilter, setTimeFilter] = useState<TimeFilter>('THIS_YEAR');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  // 1. Structures Status Breakdown
  const totalClinics = clinics.length;

  const isExpired = (endDateStr?: string, status?: string) => {
    if (status === 'EXPIRED') return true;
    if (!endDateStr) return false;
    const end = new Date(endDateStr);
    return !isNaN(end.getTime()) && end.getTime() < now.getTime();
  };

  const isExpiringSoon = (endDateStr?: string, daysLimit = 30) => {
    if (!endDateStr) return false;
    const end = new Date(endDateStr);
    if (isNaN(end.getTime())) return false;
    const diffDays = (end.getTime() - now.getTime()) / (1000 * 3600 * 24);
    return diffDays > 0 && diffDays <= daysLimit;
  };

  const activeClinics = useMemo(() => {
    return clinics.filter(c => c.status === 'ACTIVE' && !isExpired(c.licenseEnd, c.status));
  }, [clinics]);

  const expiredClinics = useMemo(() => {
    return clinics.filter(c => isExpired(c.licenseEnd, c.status));
  }, [clinics]);

  const expiringSoonClinics = useMemo(() => {
    return clinics.filter(c => isExpiringSoon(c.licenseEnd, 30));
  }, [clinics]);

  // 2. Financial Calculations with Time Filters
  const dateRange = useMemo(() => {
    let start: Date | null = null;
    let end: Date | null = null;

    if (timeFilter === 'THIS_MONTH') {
      start = new Date(currentYear, currentMonth, 1);
      end = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59);
    } else if (timeFilter === 'LAST_MONTH') {
      start = new Date(currentYear, currentMonth - 1, 1);
      end = new Date(currentYear, currentMonth, 0, 23, 59, 59);
    } else if (timeFilter === 'THIS_YEAR') {
      start = new Date(currentYear, 0, 1);
      end = new Date(currentYear, 11, 31, 23, 59, 59);
    } else if (timeFilter === 'CUSTOM') {
      if (customStartDate) start = new Date(customStartDate);
      if (customEndDate) end = new Date(customEndDate + 'T23:59:59');
    }
    return { start, end };
  }, [timeFilter, customStartDate, customEndDate, currentYear, currentMonth]);

  const filteredInvoices = useMemo(() => {
    return invoices.filter(inv => {
      const invDate = new Date(inv.paidDate || inv.dueDate || inv.createdAt || '');
      if (isNaN(invDate.getTime())) return true;
      if (dateRange.start && invDate < dateRange.start) return false;
      if (dateRange.end && invDate > dateRange.end) return false;
      return true;
    });
  }, [invoices, dateRange]);

  const totalRevenueCollected = useMemo(() => {
    return filteredInvoices
      .filter(inv => inv.status === 'PAID')
      .reduce((acc, inv) => acc + (Number(inv.amount) || 0), 0);
  }, [filteredInvoices]);

  const totalPendingInvoiced = useMemo(() => {
    return filteredInvoices
      .filter(inv => inv.status === 'PENDING' || inv.status === 'OVERDUE')
      .reduce((acc, inv) => acc + (Number(inv.amount) || 0), 0);
  }, [filteredInvoices]);

  const collectionRate = useMemo(() => {
    const total = totalRevenueCollected + totalPendingInvoiced;
    if (total <= 0) return totalRevenueCollected > 0 ? 100 : 0;
    return Math.round((totalRevenueCollected / total) * 100);
  }, [totalRevenueCollected, totalPendingInvoiced]);

  const activeRatio = totalClinics > 0 ? Math.round((activeClinics.length / totalClinics) * 100) : 0;
  const seatOccupancy = totalUserSeatCapacity > 0
    ? Math.min(100, Math.round((totalHospitalUsersCount / totalUserSeatCapacity) * 100))
    : 0;

  // 3. Distribution of Subscriptions by License Tier
  const planDistribution = useMemo(() => {
    const counts: Record<string, number> = {
      DEMO: 0,
      BASIC: 0,
      STANDARD: 0,
      PREMIUM: 0,
      ENTERPRISE: 0
    };
    clinics.forEach(c => {
      const p = (c.licenseType || 'STANDARD').toUpperCase();
      if (counts[p] !== undefined) counts[p]++;
      else counts[p] = (counts[p] || 0) + 1;
    });
    return counts;
  }, [clinics]);

  // 4. 6-Month Revenue Trend for Interactive Bar Chart
  const monthlyRevenueSeries = useMemo(() => {
    const months: Array<{ key: string; label: string; encaisse: number; attente: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(currentYear, currentMonth - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
      months.push({
        key,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        encaisse: 0,
        attente: 0
      });
    }
    const indexByKey = new Map(months.map((m, idx) => [m.key, idx]));
    invoices.forEach(inv => {
      const d = new Date(inv.paidDate || inv.dueDate || inv.createdAt || '');
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const idx = indexByKey.get(key);
      if (idx === undefined) return;
      const amt = Number(inv.amount) || 0;
      if (inv.status === 'PAID') months[idx].encaisse += amt;
      else if (inv.status === 'PENDING' || inv.status === 'OVERDUE') months[idx].attente += amt;
    });
    return months;
  }, [invoices, currentYear, currentMonth]);

  const hasChartData = monthlyRevenueSeries.some(m => m.encaisse > 0 || m.attente > 0);

  // 5. Recent Payment Transactions
  const recentPayments = useMemo(() => {
    return [...invoices]
      .sort(
        (a, b) =>
          new Date(b.paidDate || b.dueDate || '').getTime() -
          new Date(a.paidDate || a.dueDate || '').getTime()
      )
      .slice(0, 6);
  }, [invoices]);

  const formatFCFA = (val: number) => `${val.toLocaleString('fr-FR')} FCFA`;

  // Shared surface tokens for crisp, non-faded Light & Dark modes
  const cardSurface = isDark
    ? 'bg-gradient-to-b from-[#272b3a] to-[#202330] border border-white/[0.15] shadow-[0_14px_32px_-8px_rgba(0,0,0,0.58),inset_0_1px_0_0_rgba(255,255,255,0.2)]'
    : 'bg-gradient-to-b from-white to-[#fafcff] border border-slate-200/95 shadow-[0_10px_28px_-8px_rgba(15,23,42,0.09),inset_0_1px_0_0_#ffffff]';

  const insetSurface = isDark
    ? 'bg-[#1a1d28] border border-white/[0.11]'
    : 'bg-[#f6f8fc] border border-slate-200/90';

  const textPrimary = isDark ? 'text-white' : 'text-slate-900';
  const textSecondary = isDark ? 'text-slate-300' : 'text-slate-600';
  const textMuted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* EXECUTIVE HERO COMMAND BAR */}
      <div
        className={`relative overflow-hidden rounded-[1.5rem] px-5 py-4 sm:px-6 sm:py-5 transition-all ${cardSurface}`}
      >
        {/* Subtle Decorative Specular Accent Glow */}
        <div
          className={`pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl ${
            isDark ? 'bg-rose-500/15' : 'bg-indigo-500/10'
          }`}
        />

        <div className="relative flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-rose-500 via-rose-600 to-indigo-600 flex items-center justify-center text-white shadow-[0_10px_24px_-4px_rgba(225,29,72,0.42),inset_0_1px_0_0_rgba(255,255,255,0.4)] sa-keep-white shrink-0">
              <BarChart3 size={22} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={`text-lg sm:text-xl font-black tracking-tight ${textPrimary}`}>
                  Synthèse de l'Activité Commerciale
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                    isDark
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Cockpit Exécutif Live
                </span>
              </div>
              <p className={`text-xs font-medium mt-0.5 ${textSecondary}`}>
                Pilotage temps réel de <strong className={textPrimary}>{totalClinics}</strong> structure{totalClinics > 1 ? 's' : ''} multi-tenant,{' '}
                <strong className={textPrimary}>{totalHospitalUsersCount}</strong> utilisateurs actifs et{' '}
                <strong className={textPrimary}>{invoices.length}</strong> facture{invoices.length > 1 ? 's' : ''} SaaS.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Quick CTA Buttons */}
            <button
              type="button"
              onClick={() => onNavigateToTab('USERS')}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-indigo-600 hover:from-rose-500 hover:to-indigo-500 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-[0_8px_18px_-4px_rgba(225,29,72,0.4)] transition-all cursor-pointer sa-keep-white"
            >
              <Plus size={14} />
              <span>Structures</span>
            </button>

            {/* Segmented Temporal Filters */}
            <div
              className={`flex flex-wrap items-center gap-1 p-1 rounded-2xl border ${
                isDark
                  ? 'bg-[#171a24] border-white/12'
                  : 'bg-slate-100/90 border-slate-200/90'
              }`}
            >
              {(
                [
                  { id: 'THIS_MONTH', label: 'Ce mois' },
                  { id: 'LAST_MONTH', label: 'Mois -1' },
                  { id: 'THIS_YEAR', label: 'Année' },
                  { id: 'ALL', label: 'Tout' },
                  { id: 'CUSTOM', label: 'Dates' }
                ] as Array<{ id: TimeFilter; label: string }>
              ).map(btn => {
                const active = timeFilter === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setTimeFilter(btn.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      active
                        ? 'bg-gradient-to-b from-rose-500 to-rose-600 text-white shadow-[0_4px_12px_rgba(225,29,72,0.35)] sa-keep-white'
                        : isDark
                        ? 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* CUSTOM DATE SELECTOR IF ACTIVE */}
      {timeFilter === 'CUSTOM' && (
        <div className={`flex flex-wrap items-center gap-4 px-5 py-3.5 rounded-2xl ${cardSurface}`}>
          <div className="flex items-center gap-2">
            <Calendar size={14} className="text-rose-500" />
            <span className={`text-xs font-bold ${textSecondary}`}>Du :</span>
            <input
              type="date"
              value={customStartDate}
              onChange={e => setCustomStartDate(e.target.value)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold border focus:outline-none focus:border-rose-500 ${
                isDark
                  ? 'bg-[#171a24] border-white/15 text-white'
                  : 'bg-white border-slate-300 text-slate-900'
              }`}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-xs font-bold ${textSecondary}`}>Au :</span>
            <input
              type="date"
              value={customEndDate}
              onChange={e => setCustomEndDate(e.target.value)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold border focus:outline-none focus:border-rose-500 ${
                isDark
                  ? 'bg-[#171a24] border-white/15 text-white'
                  : 'bg-white border-slate-300 text-slate-900'
              }`}
            />
          </div>
        </div>
      )}

      {/* TOP ROW: 4 SCULPTED HIGH-CONTRAST KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1. Total Structures */}
        <div
          onClick={() => onNavigateToTab('USERS')}
          className={`relative overflow-hidden rounded-[1.4rem] p-5 group cursor-pointer transition-all duration-200 hover:-translate-y-0.5 ${cardSurface} ${
            isDark ? 'hover:border-blue-400/50' : 'hover:border-blue-300'
          }`}
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-blue-500 via-indigo-500 to-sky-400" />
          <div className="flex justify-between items-start">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-[0_8px_18px_-4px_rgba(37,99,235,0.45)] sa-keep-white">
              <Building2 size={21} />
            </div>
            <span
              className={`text-xs font-bold flex items-center gap-1 transition-colors ${
                isDark ? 'text-slate-300 group-hover:text-blue-300' : 'text-slate-500 group-hover:text-blue-700'
              }`}
            >
              Gérer <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
          <p className={`text-[11px] uppercase font-black tracking-wider mt-4 ${textMuted}`}>
            Structures Enregistrées
          </p>
          <div className="flex items-baseline gap-2.5 mt-1">
            <h3 className={`text-3xl font-black tabular-nums ${textPrimary}`}>{totalClinics}</h3>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${
                isDark
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {activeClinics.length} actives
            </span>
          </div>
          <div className="mt-3.5">
            <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-white/10' : 'bg-slate-200/80'}`}>
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500 transition-all duration-500"
                style={{ width: `${activeRatio}%` }}
              />
            </div>
            <div className={`mt-1.5 flex items-center justify-between text-[11px] font-semibold ${textMuted}`}>
              <span>Taux d'activité parc</span>
              <span className={isDark ? 'text-blue-300 font-bold' : 'text-blue-700 font-bold'}>{activeRatio}%</span>
            </div>
          </div>
        </div>

        {/* 2. Active vs Expired Licenses */}
        <div
          onClick={() => onNavigateToTab('LICENSES')}
          className={`relative overflow-hidden rounded-[1.4rem] p-5 group cursor-pointer transition-all duration-200 hover:-translate-y-0.5 ${cardSurface} ${
            isDark ? 'hover:border-emerald-400/50' : 'hover:border-emerald-300'
          }`}
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-400" />
          <div className="flex justify-between items-start">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-[0_8px_18px_-4px_rgba(16,185,129,0.45)] sa-keep-white">
              <ShieldCheck size={21} />
            </div>
            <span
              className={`text-xs font-bold flex items-center gap-1 transition-colors ${
                isDark ? 'text-slate-300 group-hover:text-emerald-300' : 'text-slate-500 group-hover:text-emerald-700'
              }`}
            >
              Licences <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
          <p className={`text-[11px] uppercase font-black tracking-wider mt-4 ${textMuted}`}>
            Licences Actives
          </p>
          <div className="flex items-baseline gap-2.5 mt-1">
            <h3 className={`text-3xl font-black tabular-nums ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
              {activeClinics.length}
            </h3>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${
                expiredClinics.length > 0
                  ? isDark
                    ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                  : isDark
                  ? 'bg-white/10 text-slate-300 border-white/15'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {expiredClinics.length} expirée{expiredClinics.length > 1 ? 's' : ''}
            </span>
          </div>
          <div
            className={`mt-3.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 border ${
              expiringSoonClinics.length > 0
                ? isDark
                  ? 'bg-amber-500/12 text-amber-300 border-amber-400/30'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
                : isDark
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-400/25'
                : 'bg-emerald-50/70 text-emerald-700 border-emerald-200/80'
            }`}
          >
            <Clock size={13} className="shrink-0" />
            <span className="truncate">
              {expiringSoonClinics.length > 0
                ? `${expiringSoonClinics.length} expirent sous 30 jours`
                : 'Aucune échéance urgente (< 30 j)'}
            </span>
          </div>
        </div>

        {/* 3. Chiffre d'Affaires Encaissé */}
        <div
          onClick={() => onNavigateToTab('FINANCES')}
          className={`relative overflow-hidden rounded-[1.4rem] p-5 group cursor-pointer transition-all duration-200 hover:-translate-y-0.5 ${cardSurface} ${
            isDark ? 'hover:border-rose-400/50' : 'hover:border-rose-300'
          }`}
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-rose-500 via-pink-500 to-orange-400" />
          <div className="flex justify-between items-start">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 text-white flex items-center justify-center shadow-[0_8px_18px_-4px_rgba(225,29,72,0.45)] sa-keep-white">
              <DollarSign size={21} />
            </div>
            <span
              className={`text-xs font-bold flex items-center gap-1 transition-colors ${
                isDark ? 'text-slate-300 group-hover:text-rose-300' : 'text-slate-500 group-hover:text-rose-700'
              }`}
            >
              Finances <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
          <p className={`text-[11px] uppercase font-black tracking-wider mt-4 ${textMuted}`}>
            CA Abonnements Encaissé
          </p>
          <div className="flex items-baseline gap-1.5 mt-1">
            <h3 className={`text-2xl font-black tabular-nums ${textPrimary}`}>
              {totalRevenueCollected.toLocaleString('fr-FR')}
            </h3>
            <span className={`text-xs font-black ${isDark ? 'text-rose-300' : 'text-rose-600'}`}>FCFA</span>
          </div>
          <div className="mt-3.5">
            <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-white/10' : 'bg-slate-200/80'}`}>
              <div
                className="h-full rounded-full bg-gradient-to-r from-rose-500 to-pink-500 transition-all duration-500"
                style={{ width: `${collectionRate}%` }}
              />
            </div>
            <div className={`mt-1.5 flex items-center justify-between text-[11px] font-semibold ${textMuted}`}>
              <span>En attente :</span>
              <span className={isDark ? 'text-amber-300 font-bold' : 'text-amber-700 font-bold'}>
                {totalPendingInvoiced.toLocaleString('fr-FR')} FCFA
              </span>
            </div>
          </div>
        </div>

        {/* 4. Utilisateurs Plateforme & Sièges */}
        <div
          onClick={() => onNavigateToTab('USERS')}
          className={`relative overflow-hidden rounded-[1.4rem] p-5 group cursor-pointer transition-all duration-200 hover:-translate-y-0.5 ${cardSurface} ${
            isDark ? 'hover:border-violet-400/50' : 'hover:border-violet-300'
          }`}
        >
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-violet-500 via-purple-500 to-fuchsia-400" />
          <div className="flex justify-between items-start">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500 to-purple-600 text-white flex items-center justify-center shadow-[0_8px_18px_-4px_rgba(124,58,237,0.45)] sa-keep-white">
              <Users size={21} />
            </div>
            <span
              className={`text-xs font-bold flex items-center gap-1 transition-colors ${
                isDark ? 'text-slate-300 group-hover:text-violet-300' : 'text-slate-500 group-hover:text-violet-700'
              }`}
            >
              Comptes <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
          <p className={`text-[11px] uppercase font-black tracking-wider mt-4 ${textMuted}`}>
            Comptes & Sièges Licences
          </p>
          <div className="flex items-baseline gap-2 mt-1">
            <h3 className={`text-3xl font-black tabular-nums ${textPrimary}`}>{totalHospitalUsersCount}</h3>
            <span className={`text-xs font-bold ${isDark ? 'text-violet-300' : 'text-violet-700'}`}>
              / {totalUserSeatCapacity} sièges
            </span>
          </div>
          <div className="mt-3.5">
            <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-white/10' : 'bg-slate-200/80'}`}>
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 to-purple-500 transition-all duration-500"
                style={{ width: `${seatOccupancy}%` }}
              />
            </div>
            <div className={`mt-1.5 flex items-center justify-between text-[11px] font-semibold ${textMuted}`}>
              <span>+{superAdminsCount} Super Admin{superAdminsCount > 1 ? 's' : ''}</span>
              <span className={isDark ? 'text-emerald-300 font-bold' : 'text-emerald-700 font-bold'}>
                {seatOccupancy}% occupé
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* SECOND ROW: INTERACTIVE REVENUE CHART + EXPIRING WATCHLIST */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Monthly Revenue Analytics (2 cols) */}
        <div className={`lg:col-span-2 rounded-[1.5rem] p-5 sm:p-6 ${cardSurface}`}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-3">
              <div
                className={`p-2.5 rounded-xl border ${
                  isDark
                    ? 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                }`}
              >
                <TrendingUp size={19} />
              </div>
              <div>
                <h3 className={`text-base font-black ${textPrimary}`}>
                  Dynamique des Revenus SaaS (6 derniers mois)
                </h3>
                <p className={`text-xs ${textSecondary}`}>
                  Comparatif mensuel entre abonnements encaissés et factures en attente (FCFA)
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                <span className={textSecondary}>Encaissé</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                <span className={textSecondary}>En attente</span>
              </span>
            </div>
          </div>

          {hasChartData ? (
            <div className="h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyRevenueSeries} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: isDark ? '#cbd5e1' : '#475569', fontSize: 12, fontWeight: 700 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={58}
                    tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 11, fontWeight: 600 }}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)' }}
                    contentStyle={{
                      backgroundColor: isDark ? '#1e2230' : '#ffffff',
                      borderColor: isDark ? 'rgba(255,255,255,0.16)' : '#cbd5e1',
                      borderRadius: '14px',
                      boxShadow: '0 12px 28px rgba(15,23,42,0.16)',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: isDark ? '#f8fafc' : '#0f172a'
                    }}
                    formatter={(val: any, name: any) => [
                      formatFCFA(Number(val) || 0),
                      name === 'encaisse' ? 'Encaissé' : 'En attente'
                    ]}
                  />
                  <Bar dataKey="encaisse" name="encaisse" fill="#10b981" radius={[8, 8, 0, 0]} maxBarSize={32} />
                  <Bar dataKey="attente" name="attente" fill="#f59e0b" radius={[8, 8, 0, 0]} maxBarSize={32} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className={`h-[210px] rounded-2xl flex flex-col items-center justify-center text-center px-6 ${insetSurface}`}>
              <Activity size={34} className={isDark ? 'text-indigo-400/70 mb-2' : 'text-indigo-500/70 mb-2'} />
              <p className={`text-sm font-bold ${textPrimary}`}>En attente des premiers encaissements SaaS</p>
              <p className={`text-xs mt-1 max-w-md ${textMuted}`}>
                Dès qu'un règlement de licence sera enregistré dans Paramètres Financiers, le graphique mensuel se remplira automatiquement en temps réel.
              </p>
              <button
                type="button"
                onClick={() => onNavigateToTab('FINANCES')}
                className="mt-3 px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer sa-keep-white"
              >
                Enregistrer un encaissement →
              </button>
            </div>
          )}
        </div>

        {/* Expiring Soon Watchlist (1 col) */}
        <div className={`rounded-[1.5rem] p-5 sm:p-6 flex flex-col justify-between ${cardSurface}`}>
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div
                className={`p-2.5 rounded-xl border ${
                  isDark
                    ? 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                <AlertTriangle size={19} />
              </div>
              <div>
                <h3 className={`text-base font-black ${textPrimary}`}>Échéances à Proximité</h3>
                <p className={`text-xs ${textSecondary}`}>Licences arrivant à terme sous 30 jours</p>
              </div>
            </div>

            {expiringSoonClinics.length === 0 ? (
              <div className={`text-center py-8 px-4 rounded-2xl ${insetSurface}`}>
                <CheckCircle2
                  size={36}
                  className={`mx-auto mb-2 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}
                />
                <p className={`text-xs font-extrabold ${textPrimary}`}>
                  Toutes les licences actives sont à jour
                </p>
                <p className={`text-[11px] mt-1 ${textMuted}`}>
                  Aucune structure n'arrive à expiration dans les 30 prochains jours.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
                {expiringSoonClinics.map(c => {
                  const end = new Date(c.licenseEnd);
                  const diffDays = Math.ceil((end.getTime() - now.getTime()) / (1000 * 3600 * 24));
                  return (
                    <div
                      key={c.id}
                      className={`p-3 rounded-2xl flex items-center justify-between border ${
                        isDark
                          ? 'bg-[#1a1d28] border-amber-400/30'
                          : 'bg-amber-50/70 border-amber-200'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <p className={`text-xs font-extrabold truncate ${textPrimary}`}>{c.name}</p>
                        <p className={`text-[11px] truncate ${textMuted}`}>
                          {c.city}, {c.country} • {c.licenseType}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            isDark
                              ? 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                              : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}
                        >
                          {diffDays} jour{diffDays > 1 ? 's' : ''}
                        </span>
                        <p className={`text-[10px] mt-0.5 font-mono font-bold ${textMuted}`}>{c.licenseEnd}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigateToTab('FINANCES')}
            className={`w-full mt-4 py-2.5 rounded-xl text-xs font-extrabold transition-all text-center border cursor-pointer ${
              isDark
                ? 'bg-white/[0.06] hover:bg-white/[0.12] text-white border-white/15'
                : 'bg-slate-100 hover:bg-slate-200/80 text-slate-800 border-slate-200'
            }`}
          >
            Voir transactions & renouvellements →
          </button>
        </div>
      </div>

      {/* THIRD ROW: PLAN DISTRIBUTION MATRIX */}
      <div className={`rounded-[1.5rem] p-5 sm:p-6 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-xl border ${
                isDark
                  ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}
            >
              <Sparkles size={19} />
            </div>
            <div>
              <h3 className={`text-base font-black ${textPrimary}`}>
                Répartition des Abonnements par Formule
              </h3>
              <p className={`text-xs ${textSecondary}`}>
                Distribution contractuelle et capacité de sièges par niveau de licence
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToTab('LICENSES')}
            className={`text-xs font-extrabold transition-colors cursor-pointer ${
              isDark ? 'text-rose-300 hover:text-rose-200' : 'text-rose-600 hover:text-rose-700'
            }`}
          >
            Gérer le catalogue des licences →
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          {Object.keys(effectivePlans).map(planKey => {
            const plan =
              effectivePlans[planKey as SaaSPlanId] || SAAS_PLANS[planKey as SaaSPlanId] || SAAS_PLANS.STANDARD;
            const count = planDistribution[planKey] || 0;
            const percentage = totalClinics > 0 ? Math.round((count / totalClinics) * 100) : 0;
            const accent = PLAN_ACCENTS[planKey] || PLAN_ACCENTS.STANDARD;

            return (
              <div
                key={planKey}
                className={`p-4 rounded-2xl flex flex-col justify-between transition-all ${insetSurface} ${accent.ring}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1 mb-2.5">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider border ${
                        isDark ? accent.darkBadge : accent.lightBadge
                      }`}
                    >
                      {plan.id}
                    </span>
                    <span
                      className={`text-[10px] font-extrabold ${
                        isDark ? 'text-emerald-300' : 'text-emerald-700'
                      }`}
                    >
                      ≤{plan.max_users || 5} util.
                    </span>
                  </div>
                  <p className={`text-xs font-bold line-clamp-1 ${textPrimary}`}>
                    {(plan.label || plan.id).split('(')[0]}
                  </p>
                  <p className={`text-[11px] font-semibold mt-0.5 ${textMuted}`}>
                    {Number(plan.monthlyPriceFCFA || 0).toLocaleString('fr-FR')} FCFA/mois
                  </p>
                </div>

                <div className="mt-4">
                  <div className="flex items-baseline justify-between">
                    <span className={`text-2xl font-black tabular-nums ${textPrimary}`}>{count}</span>
                    <span className={`text-[11px] font-extrabold ${textSecondary}`}>{percentage}%</span>
                  </div>
                  <div className={`w-full h-2 rounded-full mt-2 overflow-hidden ${isDark ? 'bg-white/10' : 'bg-slate-200'}`}>
                    <div
                      className={`${accent.bar} h-full rounded-full transition-all duration-500`}
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* FOURTH ROW: QUICK STRUCTURES PORTFOLIO STRIP */}
      {clinics.length > 0 && (
        <div className={`rounded-[1.5rem] p-5 sm:p-6 ${cardSurface}`}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <div
                className={`p-2.5 rounded-xl border ${
                  isDark
                    ? 'bg-blue-500/15 text-blue-300 border-blue-400/30'
                    : 'bg-blue-50 text-blue-700 border-blue-200'
                }`}
              >
                <Building2 size={19} />
              </div>
              <div>
                <h3 className={`text-base font-black ${textPrimary}`}>
                  Structures Hospitalières Connectées
                </h3>
                <p className={`text-xs ${textSecondary}`}>
                  Accès direct à l'inspection multi-tenant et suivi d'utilisation par établissement
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateToTab('USERS')}
              className={`text-xs font-extrabold cursor-pointer ${
                isDark ? 'text-blue-300 hover:text-blue-200' : 'text-blue-700 hover:text-blue-800'
              }`}
            >
              Voir toutes les structures ({clinics.length}) →
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {clinics.slice(0, 6).map(clinic => {
              const expired = isExpired(clinic.licenseEnd, clinic.status);
              const seatsUsed = clinic.usage?.activeUsers || 1;
              const seatsMax = clinic.quotas?.maxUsers || 15;
              const pct = Math.min(100, Math.round((seatsUsed / Math.max(1, seatsMax)) * 100));
              const accent = PLAN_ACCENTS[(clinic.licenseType || 'STANDARD').toUpperCase()] || PLAN_ACCENTS.STANDARD;

              return (
                <div
                  key={clinic.id}
                  className={`p-4 rounded-2xl flex flex-col justify-between transition-all ${insetSurface} ${
                    isDark ? 'hover:border-white/25' : 'hover:border-indigo-300 hover:shadow-sm'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase border ${
                          isDark ? accent.darkBadge : accent.lightBadge
                        }`}
                      >
                        {clinic.licenseType || 'STANDARD'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-black ${
                          expired
                            ? isDark
                              ? 'text-rose-300'
                              : 'text-rose-700'
                            : isDark
                            ? 'text-emerald-300'
                            : 'text-emerald-700'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${expired ? 'bg-rose-500' : 'bg-emerald-500'}`}
                        />
                        {expired ? 'EXPIRÉE' : clinic.status}
                      </span>
                    </div>
                    <h4 className={`text-sm font-extrabold truncate ${textPrimary}`}>{clinic.name}</h4>
                    <p className={`text-xs truncate ${textMuted}`}>
                      {clinic.city || 'Ville'}{clinic.country ? `, ${clinic.country}` : ''}
                    </p>
                  </div>

                  <div className="mt-3.5 pt-3 border-t border-slate-200/70 dark:border-white/10">
                    <div className="flex items-center justify-between text-[11px] font-bold mb-1.5">
                      <span className={textMuted}>Sièges utilisés</span>
                      <span className={textPrimary}>
                        {seatsUsed} / {seatsMax}
                      </span>
                    </div>
                    <div className={`w-full h-1.5 rounded-full overflow-hidden mb-3 ${isDark ? 'bg-white/10' : 'bg-slate-200'}`}>
                      <div className={`${accent.bar} h-full rounded-full`} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[10.5px] font-mono ${textMuted}`}>
                        Fin : {clinic.licenseEnd || 'Illimité'}
                      </span>
                      {onInspectTenant && (
                        <button
                          type="button"
                          onClick={() => onInspectTenant(clinic)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold flex items-center gap-1 transition-all cursor-pointer border ${
                            isDark
                              ? 'bg-rose-500/15 hover:bg-rose-600 text-rose-200 hover:text-white border-rose-400/30'
                              : 'bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border-rose-200'
                          }`}
                        >
                          <span>Inspecter</span>
                          <ExternalLink size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* FIFTH ROW: RECENT SUBSCRIPTION INVOICES & PAYMENTS */}
      <div className={`rounded-[1.5rem] p-5 sm:p-6 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-xl border ${
                isDark
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              <CreditCard size={19} />
            </div>
            <div>
              <h3 className={`text-base font-black ${textPrimary}`}>
                Derniers Encaissements & Factures SaaS
              </h3>
              <p className={`text-xs ${textSecondary}`}>
                Historique consolidé des règlements d'abonnements hospitaliers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToTab('FINANCES')}
            className={`text-xs font-extrabold transition-colors cursor-pointer ${
              isDark ? 'text-rose-300 hover:text-rose-200' : 'text-rose-600 hover:text-rose-700'
            }`}
          >
            Consulter toutes les transactions ({invoices.length}) →
          </button>
        </div>

        {recentPayments.length === 0 ? (
          <div className={`text-center py-10 px-4 rounded-2xl ${insetSurface}`}>
            <CreditCard size={36} className={`mx-auto mb-2 ${textMuted}`} />
            <p className={`text-xs font-extrabold ${textPrimary}`}>
              Aucune transaction d'abonnement enregistrée pour l'instant.
            </p>
            <p className={`text-[11px] mt-1 ${textMuted}`}>
              Créez votre première structure ou enregistrez un encaissement dans Paramètres Financiers.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr
                  className={`border-b text-[11px] font-black uppercase tracking-wider ${
                    isDark
                      ? 'border-white/12 text-slate-300 bg-white/[0.03]'
                      : 'border-slate-200 text-slate-600 bg-slate-50/90'
                  }`}
                >
                  <th className="py-3 pl-3 rounded-tl-xl">Réf / Facture</th>
                  <th className="py-3">Structure Cliente</th>
                  <th className="py-3">Formule</th>
                  <th className="py-3">Date</th>
                  <th className="py-3">Statut</th>
                  <th className="py-3 text-right pr-3 rounded-tr-xl">Montant</th>
                </tr>
              </thead>
              <tbody
                className={`divide-y text-xs ${
                  isDark ? 'divide-white/10' : 'divide-slate-200/80'
                }`}
              >
                {recentPayments.map(inv => {
                  const isPaid = inv.status === 'PAID';
                  const isOverdue = inv.status === 'OVERDUE';
                  return (
                    <tr
                      key={inv.id}
                      className={`transition-colors ${
                        isDark ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50/90'
                      }`}
                    >
                      <td className={`py-3.5 pl-3 font-mono font-bold ${textSecondary}`}>
                        {inv.id}
                      </td>
                      <td className={`py-3.5 font-extrabold ${textPrimary}`}>
                        {inv.clinicName}
                      </td>
                      <td className="py-3.5">
                        <span
                          className={`px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                            isDark
                              ? 'bg-white/10 text-slate-200 border-white/15'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {inv.plan}
                        </span>
                      </td>
                      <td className={`py-3.5 font-medium ${textMuted}`}>
                        {inv.paidDate || inv.dueDate || 'N/A'}
                      </td>
                      <td className="py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border ${
                            isPaid
                              ? isDark
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : isOverdue
                              ? isDark
                                ? 'bg-rose-500/20 text-rose-300 border-rose-400/35'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                              : isDark
                              ? 'bg-amber-500/20 text-amber-300 border-amber-400/35'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {isPaid ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                          {isPaid ? 'PAYÉ' : isOverdue ? 'EN RETARD' : 'EN ATTENTE'}
                        </span>
                      </td>
                      <td className={`py-3.5 text-right pr-3 font-black tabular-nums ${textPrimary}`}>
                        {formatFCFA(Number(inv.amount) || 0)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
