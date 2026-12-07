import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Calendar, CheckCheck, MessageSquare, Stethoscope, UserCheck, X, ArrowUpRight } from 'lucide-react';
import { collection, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../../src/firebase';
import { getActiveTenantId, belongsToTenant } from '../../src/utils/tenant';
import { Role } from '../../types';

interface HospitalNotificationsBellProps {
  user?: any;
  theme?: 'light' | 'dark';
}

export const HospitalNotificationsBell: React.FC<HospitalNotificationsBellProps> = ({
  user,
  theme = 'light'
}) => {
  const isDark = theme === 'dark';
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Array<any>>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const activeTenantId = useMemo(() => getActiveTenantId(user, null), [user]);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'notifications'),
      snap => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as any) }))
          .filter(n => belongsToTenant(n, activeTenantId))
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
          .slice(0, 30);
        setItems(list);
      },
      () => {}
    );
    return () => unsub();
  }, [activeTenantId]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        btnRef.current &&
        !btnRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const unreadItems = useMemo(() => items.filter(n => n.read !== true), [items]);
  const unreadCount = unreadItems.length;

  const markRead = async (id: string) => {
    try {
      await setDoc(doc(db, 'notifications', id), { read: true, readAt: new Date().toISOString() }, { merge: true });
    } catch {}
  };

  const markAllRead = async () => {
    try {
      await Promise.all(
        unreadItems.slice(0, 20).map(n =>
          setDoc(doc(db, 'notifications', n.id), { read: true, readAt: new Date().toISOString() }, { merge: true })
        )
      );
    } catch {}
  };

  const navigateForNotification = (n: any, target?: 'RECEPTION' | 'DOCTOR') => {
    markRead(n.id);
    setOpen(false);
    const needsAccueilValidation = n.type === 'WHATSAPP_RDV_REQUEST' || Boolean(n.requiresAccueilValidation);
    const userRole = String(user?.role || '').toUpperCase();
    const chosen =
      target ||
      (needsAccueilValidation
        ? 'RECEPTION'
        : userRole.includes('MEDECIN') || userRole.includes('DOCTOR')
        ? 'DOCTOR'
        : 'RECEPTION');

    if (chosen === 'DOCTOR') {
      window.dispatchEvent(
        new CustomEvent('change-module', {
          detail: { module: Role.DOCTOR, tab: 'APPOINTMENTS' }
        })
      );
      window.dispatchEvent(new CustomEvent('change-consultation-tab', { detail: 'APPOINTMENTS' }));
    } else {
      window.dispatchEvent(
        new CustomEvent('change-module', {
          detail: { module: Role.RECEPTION, tab: 'rdv' }
        })
      );
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('open-reception-rdv', {
            detail: needsAccueilValidation ? { filter: 'TO_VALIDATE' } : undefined
          })
        );
      }, 90);
    }
  };

  const formatTime = (iso?: string) => {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
      if (diffMin < 1) return "À l'instant";
      if (diffMin < 60) return `Il y a ${diffMin} min`;
      if (diffMin < 1440) return `Il y a ${Math.floor(diffMin / 60)}h`;
      return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen(v => !v)}
        title="Notifications hospitalières & RDV WhatsApp en temps réel"
        className={`relative inline-flex items-center justify-center w-8 h-8 rounded-xl border transition-all cursor-pointer shrink-0 ${
          unreadCount > 0
            ? isDark
              ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
            : isDark
            ? 'bg-zinc-900 border-white/15 text-zinc-300 hover:text-white hover:bg-zinc-800'
            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
        }`}
      >
        <Bell size={14} className={unreadCount > 0 ? 'animate-pulse' : ''} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center shadow-sm">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            className={`fixed top-14 right-4 z-[9999] w-[360px] max-w-[calc(100vw-2rem)] rounded-3xl border shadow-2xl overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150 ${
              isDark ? 'bg-[#111827] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div
              className={`px-4 py-3 border-b flex items-center justify-between ${
                isDark ? 'border-slate-800 bg-slate-900/80' : 'border-slate-100 bg-slate-50/80'
              }`}
            >
              <div className="flex items-center gap-2">
                <Bell size={15} className="text-emerald-600" />
                <span className="text-xs font-black uppercase tracking-wider">Notifications Temps Réel</span>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 text-[10px] font-black">
                    {unreadCount} non lue{unreadCount > 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    title="Tout marquer comme lu"
                    className="text-[10px] font-bold text-emerald-600 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck size={12} />
                    <span>Tout lire</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {items.length === 0 ? (
                <div className="py-12 px-6 text-center text-xs text-slate-400">
                  Aucune notification récente pour cet établissement.
                </div>
              ) : (
                items.map(n => {
                  const isUnread = n.read !== true;
                  const needsValidation = n.type === 'WHATSAPP_RDV_REQUEST' || Boolean(n.requiresAccueilValidation);
                  const isWhatsAppRdv =
                    needsValidation ||
                    n.type === 'WHATSAPP_RDV' ||
                    n.type === 'WHATSAPP_RDV_CANCELLED' ||
                    n.source === 'WHATSAPP_INTERACTIVE' ||
                    n.module === 'WhatsApp';
                  const isAppointmentNotif = isWhatsAppRdv || Boolean(n.rdvId) || n.category === 'APPOINTMENT';

                  return (
                    <div
                      key={n.id}
                      onClick={() => (isAppointmentNotif ? navigateForNotification(n) : markRead(n.id))}
                      className={`p-3.5 transition-colors cursor-pointer ${
                        isUnread
                          ? needsValidation
                            ? isDark
                              ? 'bg-amber-950/25 hover:bg-amber-950/40'
                              : 'bg-amber-50/70 hover:bg-amber-50'
                            : isDark
                            ? 'bg-emerald-950/25 hover:bg-emerald-950/40'
                            : 'bg-emerald-50/50 hover:bg-emerald-50'
                          : isDark
                          ? 'hover:bg-slate-800/40'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                            needsValidation
                              ? 'bg-amber-500 text-white'
                              : isWhatsAppRdv
                              ? 'bg-emerald-600 text-white'
                              : isAppointmentNotif
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {isWhatsAppRdv ? (
                            <MessageSquare size={14} />
                          ) : isAppointmentNotif ? (
                            <Calendar size={14} />
                          ) : (
                            <Bell size={14} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10px] font-black uppercase tracking-wider ${
                                needsValidation
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {needsValidation
                                ? 'À valider (Accueil)'
                                : isWhatsAppRdv
                                ? 'WhatsApp RDV'
                                : n.module || 'Système'}
                            </span>
                            <span className="text-[10px] text-slate-400">{formatTime(n.createdAt)}</span>
                          </div>
                          <p className="text-xs font-semibold leading-snug mt-0.5 break-words">{n.message}</p>

                          {isAppointmentNotif && (
                            <div className="flex items-center gap-2 mt-2">
                              {needsValidation ? (
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    navigateForNotification(n, 'RECEPTION');
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black flex items-center gap-1 cursor-pointer"
                                >
                                  <UserCheck size={11} />
                                  <span>Valider & Confirmer à l'Accueil</span>
                                  <ArrowUpRight size={10} />
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      navigateForNotification(n, 'RECEPTION');
                                    }}
                                    className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                                  >
                                    <UserCheck size={11} />
                                    <span>Accueil</span>
                                    <ArrowUpRight size={10} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      navigateForNotification(n, 'DOCTOR');
                                    }}
                                    className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                                  >
                                    <Stethoscope size={11} />
                                    <span>Médecin</span>
                                    <ArrowUpRight size={10} />
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        {isUnread && <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 mt-1.5" />}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default HospitalNotificationsBell;
