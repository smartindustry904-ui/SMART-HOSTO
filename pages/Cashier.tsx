import React, { useState, useEffect, useMemo, useRef } from 'react';
import { CreditCard, DollarSign, ArrowUpRight, Printer, Search, Calendar, Landmark, CheckCircle2, Edit3, X, Calculator, Wallet, Clock, FileText, Home, Loader2, Check, ArrowLeft, Lock, Unlock, ShieldAlert, Award, AlertCircle, Smartphone, Banknote, TestTube, Stethoscope, Syringe, Activity, RotateCcw } from 'lucide-react';
import { PaymentRequest, CashierTransaction, PaymentStatus, TransactionFacturation, AvoirPatient, DettePatient, ParametresCaisse, CashierSession, Patient, Role } from '../types';
import { formatPatientFullName } from '../src/patientUtils';
import { db, sanitizeData } from '../src/firebase';
import { doc, updateDoc, setDoc, collection, query, where, getDocs, writeBatch, onSnapshot } from 'firebase/firestore';
import { FacturationTool } from './tools/FacturationTool';
import { DebtManagement } from './cashier/DebtManagement';
import { Breadcrumbs } from '../components/common/Breadcrumbs';
import { MedicalStatusBadge } from '../components/common/MedicalStatusBadge';
import { MicroHeader } from '../components/common/MicroHeader';
import { Avatar } from '../components/common/Avatar';

import { useSettings } from '../hooks/useSettings';
import { PrintReceiptModal, PrintableReceiptData } from '../components/common/PrintReceiptModal';
import { LambdaConversionModal } from '../components/common/LambdaConversionModal';
import { AdminInvoiceAdjustmentModal, AdminAdjustmentTarget } from '../components/cashier/AdminInvoiceAdjustmentModal';
import { TicketsPharmacieQueue } from '../components/cashier/TicketsPharmacieQueue';
import { printElementDirectly } from '../src/utils/print';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../src/utils/tenant';
import {
  buildPrintableReceiptFromPharmacyTicket,
  markPharmacyTicketPrinted,
  PHARMACIE_TICKET_READY_EVENT,
  TicketPharmacie,
  useTicketsPharmacie,
} from '../src/utils/ticketsPharmacie';
import { syncInpatientProRataBilling } from '../src/utils/hospitalisation';
import {
  logPartnerReceivableIfApplicable,
  normalizeToPartnerModuleCode,
  resolvePatientPartnerAndPricing,
} from '../src/utils/partenairesEngine';

interface CashierProps {
  user: any;
  paymentRequests: PaymentRequest[];
  setPaymentRequests: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  cashierTransactions: CashierTransaction[];
  setCashierTransactions: React.Dispatch<React.SetStateAction<CashierTransaction[]>>;
  transactionsFacturation: TransactionFacturation[];
  setTransactionsFacturation: React.Dispatch<React.SetStateAction<TransactionFacturation[]>>;
  avoirsPatient: AvoirPatient[];
  setAvoirsPatient: React.Dispatch<React.SetStateAction<AvoirPatient[]>>;
  dettesPatient: DettePatient[];
  setDettesPatient: React.Dispatch<React.SetStateAction<DettePatient[]>>;
  parametresCaisse: ParametresCaisse;
  activeTab: 'dashboard' | 'facturation' | 'pending' | 'daily' | 'dettes' | 'pharmacy_tickets';
  setActiveTab: (tab: 'dashboard' | 'facturation' | 'pending' | 'daily' | 'dettes' | 'pharmacy_tickets') => void;
  onBackToDashboard: () => void;
  theme?: 'light' | 'dark';
}

export const formatDateTime = (dateInput?: string | number | Date): string => {
  if (!dateInput) return '-';
  try {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return String(dateInput);
  }
};

export const isPharmacyOrMedication = (pr: any): boolean => {
  const source = (pr.sourceModule || pr.requestingService || pr.source || '').trim().toLowerCase();
  const type = (pr.type || '').trim().toLowerCase();

  // If the request contains lab exams or consultation fees, it belongs in Caisse, NOT exclusive pharmacy
  const hasLabOrConsultOrSoin = (pr.items || []).some((it: any) => {
    const n = (it.name || it.libelle || '').toLowerCase();
    return n.includes('consultation') || n.includes('examen') || n.includes('lab') || n.includes('analyse') || n.includes('soin');
  }) || type === 'laboratoire' || type === 'consultation' || type === 'soins';

  if (hasLabOrConsultOrSoin) return false;

  if (source === 'pharmacie' || source === 'pharmacy' || source.includes('pharmaci')) return true;
  if (type === 'ordonnance' || type === 'medication' || type === 'pharmacie' || type === 'medicament' || type === 'prescription' || type === 'vente_directe') return true;

  if (pr.items && Array.isArray(pr.items) && pr.items.length > 0) {
    const allAreMeds = pr.items.every((it: any) => {
      const itSource = (it.source || '').toLowerCase();
      const itName = (it.name || it.libelle || '').toLowerCase();
      return itSource === 'pharmacie' || itName.startsWith('ordonnance') || itName.includes('médicament') || itName.includes('medicament');
    });
    if (allAreMeds) return true;
  }
  return false;
};

const Cashier: React.FC<CashierProps> = ({ 
  user, 
  paymentRequests, 
  setPaymentRequests, 
  cashierTransactions, 
  setCashierTransactions,
  transactionsFacturation,
  setTransactionsFacturation,
  avoirsPatient,
  setAvoirsPatient,
  dettesPatient,
  setDettesPatient,
  parametresCaisse,
  activeTab,
  setActiveTab,
  onBackToDashboard,
  theme = 'light'
}) => {
  const { establishment } = useSettings();
  const activeTenantId = useMemo(() => {
    const tid = getActiveTenantId(user, establishment);
    if (tid === 'ALL') {
      const estId = establishment?.tenantId || (establishment as any)?.hospital_id || (establishment as any)?.clinicId || (establishment as any)?.id;
      return (estId && estId !== 'ALL') ? String(estId).trim() : 'default_hospital';
    }
    return tid;
  }, [user, establishment]);

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const { tickets: pharmacyTickets, unprintedCount: unprintedPharmacyCount } = useTicketsPharmacie(activeTenantId);
  const [activePharmacyTicket, setActivePharmacyTicket] = useState<TicketPharmacie | null>(null);
  const [incomingPharmacyBanner, setIncomingPharmacyBanner] = useState<TicketPharmacie | null>(null);
  const seenPharmacyTicketIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (seenPharmacyTicketIdsRef.current === null) {
      if (pharmacyTickets.length > 0) {
        seenPharmacyTicketIdsRef.current = new Set(pharmacyTickets.map((t) => `${t.id}:${t.statut_impression}`));
      }
      return;
    }
    const newlyReady = pharmacyTickets.find(
      (t) => t.statut_impression === 'A_IMPRIMER' && !seenPharmacyTicketIdsRef.current!.has(`${t.id}:${t.statut_impression}`)
    );
    seenPharmacyTicketIdsRef.current = new Set(pharmacyTickets.map((t) => `${t.id}:${t.statut_impression}`));
    if (newlyReady) {
      setIncomingPharmacyBanner(newlyReady);
    }
  }, [pharmacyTickets]);

  useEffect(() => {
    const onTicketReady = (e: Event) => {
      const ticket = (e as CustomEvent<TicketPharmacie>).detail;
      if (!ticket || !belongsToTenant(ticket, activeTenantId)) return;
      if (ticket.statut_impression === 'A_IMPRIMER') {
        setIncomingPharmacyBanner(ticket);
      }
    };
    window.addEventListener(PHARMACIE_TICKET_READY_EVENT, onTicketReady);
    return () => window.removeEventListener(PHARMACIE_TICKET_READY_EVENT, onTicketReady);
  }, [activeTenantId]);
  const [selectedRequest, setSelectedRequest] = useState<PaymentRequest | null>(null);
  const [paymentAmount, setPaymentAmount] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CARD' | 'MOBILE_MONEY' | 'TRANSFER' | 'CHECK'>('CASH');
  const [isProcessing, setIsProcessing] = useState(false);
  const [notification, setNotification] = useState<{message: string, type: 'success' | 'error'} | null>(null);
  const [adminAdjustTarget, setAdminAdjustTarget] = useState<AdminAdjustmentTarget | null>(null);

  const canAdminAdjustInvoices = useMemo(() => {
    if (!user) return false;
    const r = String(user.role || '').toUpperCase().trim();
    const rolesArr: string[] = Array.isArray(user.roles) ? user.roles : [];
    return (
      r === Role.ADMIN ||
      r === Role.SUPER_ADMIN ||
      r === 'ADMIN' ||
      r === 'SUPER_ADMIN' ||
      r === 'ADMINISTRATEUR' ||
      r === 'DIRECTEUR' ||
      rolesArr.includes('role_admin') ||
      rolesArr.includes('role_super_admin') ||
      (user as any).isMainAdmin === true
    );
  }, [user]);

  // New Search & Filter states
  const [pendingSearchQuery, setPendingSearchQuery] = useState('');
  const [expandedPatientKeys, setExpandedPatientKeys] = useState<Record<string, boolean>>({});
  const [selectedLineIdsByPatient, setSelectedLineIdsByPatient] = useState<Record<string, Record<string, boolean>>>({});
  const [dailySearchQuery, setDailySearchQuery] = useState('');
  const [dailyFilterMethod, setDailyFilterMethod] = useState<string>('ALL');
  const [dailyPeriodFilter, setDailyPeriodFilter] = useState<'ALL' | 'TODAY' | 'YESTERDAY' | 'WEEK' | 'MONTH' | 'CUSTOM'>('ALL');
  const [dailyCustomDate, setDailyCustomDate] = useState<string>(() => new Date().toISOString().split('T')[0]);

  // Cashier Shift Management States
  const [activeSession, setActiveSession] = useState<CashierSession | null>(null);
  const [showOpenSessionModal, setShowOpenSessionModal] = useState(false);
  const [showCloseSessionModal, setShowCloseSessionModal] = useState(false);
  const [closedSessionReport, setClosedSessionReport] = useState<CashierSession | null>(null);
  const [initialFloatInput, setInitialFloatInput] = useState('0');
  const [actualCashInput, setActualCashInput] = useState('');

  // Reset opening cash float to 0 every time the Ouverture de Session modal opens
  useEffect(() => {
    if (showOpenSessionModal) {
      setInitialFloatInput('0');
    }
  }, [showOpenSessionModal]);

  // Live real-time patients synchronization for name resolution and credit blocking enforcement
  const [patientsList, setPatientsList] = useState<Patient[]>([]);
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'patients'), snapshot => {
      const allPatients = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Patient));
      setPatientsList(allPatients.filter(p => belongsToTenant(p, activeTenantId)));
    }, err => {
      console.warn("Could not sync patients in Cashier:", err);
    });
    return () => unsub();
  }, [activeTenantId]);

  // Automated Daily Pro-Rata Inpatient Billing Engine:
  // Keeps every ongoing hospitalization stay's daily line (`Frais d'hospitalisation (X jours x Tarif)`)
  // synchronized in the patient's Caisse folio automatically.
  useEffect(() => {
    const qActiveStays = query(collection(db, 'inpatient_records'), where('status', '==', 'admitted'));
    const unsub = onSnapshot(qActiveStays, (snap) => {
      snap.docs.forEach((recDoc) => {
        const record = { id: recDoc.id, ...recDoc.data() } as any;
        if (!belongsToTenant(record, activeTenantId)) return;
        const existingPr = paymentRequests.find(p => p.id === `HOSP-STAY-${record.id}`);
        syncInpatientProRataBilling({
          record,
          user,
          establishment,
          existingPaymentRequest: existingPr,
        }).catch(err => console.warn('Daily pro-rata inpatient billing sync error:', err));
      });
    }, (err) => {
      console.warn('Snapshot error inpatient_records pro-rata billing:', err);
    });
    return () => unsub();
  }, [activeTenantId]);

  // Auto-sync unbilled Hospitalisation nursing_acts into grouped payment_requests (with quantity multiplier)
  useEffect(() => {
    const qHospActs = query(collection(db, 'nursing_acts'), where('source', '==', 'HOSPITALISATION'));
    const unsub = onSnapshot(qHospActs, (snap) => {
      const grouped = new Map<string, Array<{ id: string; data: any }>>();

      snap.docs.forEach((actDoc) => {
        const d = actDoc.data() as any;
        if (!belongsToTenant(d, activeTenantId)) return;
        const pSt = String(d.paymentStatus || '').toUpperCase();
        const unitP = Number(d.unitPrice ?? d.price ?? 0);
        if (
          pSt === 'PENDING' &&
          !d.paymentRequestId &&
          !d.billedAtPrescription &&
          !d.isPaid &&
          unitP > 0 &&
          String(d.status || '').toUpperCase() !== 'CANCELLED'
        ) {
          const groupKey = `${d.patientId || ''}__${d.hospitalisation_id || ''}__${
            d.prescriptionGroupId || `${d.actName || d.actType || 'Soin'}__${String(d.createdAt || '').slice(0, 16)}`
          }`;
          const list = grouped.get(groupKey) || [];
          list.push({ id: actDoc.id, data: d });
          grouped.set(groupKey, list);
        }
      });

      grouped.forEach((groupDocs) => {
        if (groupDocs.length === 0) return;
        const first = groupDocs[0];
        const d = first.data;
        const totalQty = groupDocs.length;
        const unitP = Number(d.unitPrice ?? d.price ?? 0);
        const totalAmt = unitP * totalQty;
        const reqId = `REQ-SOIN-GRP-${first.id}`;

        (async () => {
          const evalRes = await resolvePatientPartnerAndPricing({
            tenantId: activeTenantId,
            patientId: d.patientId || '',
            visiteId: d.visite_id || '',
            moduleCode: 'HOSPITALISATION',
            prixInitial: totalAmt,
            acteId: d.actId || undefined,
            acteLabel: d.actName || d.actType || undefined,
          });
          const pPricing = evalRes.pricing;
          const finalNet = pPricing ? pPricing.net_a_payer_patient : totalAmt;

          await setDoc(doc(db, 'payment_requests', reqId), sanitizeData(stampTenantData({
            id: reqId,
            patientId: d.patientId || '',
            patientDme: d.patientDme || d.patientId || '',
            patientName: d.patientName || 'Patient Hospitalisé',
            requestingService: 'Hospitalisation',
            sourceModule: 'Inpatient',
            type: 'SOIN',
            visite_id: d.visite_id || '',
            hospitalisation_id: d.hospitalisation_id || '',
            items: [{
              id: d.actId || first.id,
              name: totalQty > 1 ? `${d.actName || d.actType || 'Soin Hospitalisation'} (${totalQty}x)` : (d.actName || d.actType || 'Soin Hospitalisation'),
              quantity: totalQty,
              unitPrice: unitP,
              totalPrice: totalAmt
            }],
            totalAmount: finalNet,
            amountPaid: 0,
            status: finalNet <= 0 ? 'PAID' : 'PENDING',
            ...(pPricing
              ? {
                  partenaire_id: pPricing.partenaire_id,
                  partenaire_nom: pPricing.partenaire_nom,
                  partenaire_code: pPricing.partenaire_code,
                  partenaire_matricule: evalRes.matricule || '',
                  mode_avantage: pPricing.mode_avantage,
                  partenaire_module_code: 'HOSPITALISATION',
                  prix_unitaire_initial: pPricing.prix_unitaire_initial,
                  taux_avantage_applique: pPricing.taux_avantage_applique,
                  montant_avantage: pPricing.montant_avantage,
                  net_a_payer_patient: pPricing.net_a_payer_patient,
                }
              : {}),
            createdAt: d.createdAt || new Date().toISOString(),
            createdBy: d.prescribedBy || 'Hospitalisation',
            createdById: d.prescribedById || ''
          }, user, establishment)), { merge: true }).catch(() => {});
        })();

        groupDocs.forEach((itemDoc) => {
          updateDoc(doc(db, 'nursing_acts', itemDoc.id), {
            paymentRequestId: reqId,
            billedAtPrescription: true
          }).catch(() => {});
        });
      });
    }, () => {});
    return () => unsub();
  }, [activeTenantId, user, establishment]);

  const patientsMap = useMemo(() => {
    const map = new Map<string, Patient>();
    patientsList.forEach(p => {
      if (p.id) map.set(p.id, p);
      if ((p as any).patientId) map.set((p as any).patientId, p);
      if ((p as any).ipd) map.set((p as any).ipd, p);
    });
    return map;
  }, [patientsList]);

  // Real-time active open session subscription for this cashier
  useEffect(() => {
    const q = query(
      collection(db, 'cashier_sessions'),
      where('cashierId', '==', user.id || 'cashier-1'),
      where('status', '==', 'OPEN')
    );
    const unsub = onSnapshot(q, (snap) => {
      if (!snap.empty) {
        const sData = snap.docs[0].data() as CashierSession;
        setActiveSession({ ...sData, id: snap.docs[0].id });
      } else {
        setActiveSession(null);
      }
    }, (err) => {
      console.warn("Snapshot error cashier_sessions:", err);
    });
    return () => unsub();
  }, [user.id]);

  // Open Session Handler: Start clean valid caisse session
  const handleOpenSession = async () => {
    const floatNum = parseFloat(initialFloatInput) || 0;
    const newSession: CashierSession = {
      id: `SES-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      cashierId: user.id || 'cashier-1',
      cashierName: user.name || 'Caissier',
      openedAt: new Date().toISOString(),
      initialFloat: floatNum,
      status: 'OPEN',
      totalCash: 0,
      totalMobileMoney: 0,
      totalCard: 0,
      totalTransfer: 0,
      totalCheck: 0,
      totalAvance: 0,
      totalCollected: 0
    };

    try {
      // Optimistically update local session state immediately (0ms delay)
      setActiveSession(newSession);
      setInitialFloatInput('0');
      setShowOpenSessionModal(false);
      showNotification("Session de caisse ouverte avec succès.", "success");

      const sRef1 = doc(db, 'cashier_sessions', newSession.id);
      const sRef2 = doc(db, 'caisse_sessions', newSession.id);
      const stampedSession = stampTenantData(newSession, user, establishment);
      Promise.all([
        setDoc(sRef1, sanitizeData(stampedSession)),
        setDoc(sRef2, sanitizeData(stampedSession))
      ]).catch(err => {
        console.warn("Background session open sync warning:", err);
      });
    } catch (err) {
      console.error("Error opening session:", err);
      showNotification("Échec de l'ouverture de session.", "error");
    }
  };

  // Calculate Shift totals from session transactions strictly bound to this session_id
  const sessionTransactions = useMemo(() => {
    if (!activeSession) return [];

    return cashierTransactions.filter(tx => {
      if (tx.status === 'CANCELLED') return false;
      // Keep direct Pharmacy counter sales isolated in Tickets Pharmacie (zero Caisse accounting overlap)
      if (
        String(tx.id || '').startsWith('TX-PHARM-') ||
        String((tx as any).sourceModule || '').toLowerCase() === 'pharmacie'
      ) {
        return false;
      }

      // STRICT SESSION BINDING: Transactions must be tied directly to this activeSession.id
      const matchesSession = tx.sessionId === activeSession.id || 
                             (tx as any).caisseSessionId === activeSession.id;
      return matchesSession;
    });
  }, [activeSession, cashierTransactions]);

  // Active Debts calculations for KPI and badges
  const activeDebtsList = useMemo(() => {
    return (dettesPatient || []).filter(d => d.status !== 'PAID' && (d.montantRestant || 0) > 0);
  }, [dettesPatient]);

  const totalActiveDebt = useMemo(() => {
    return activeDebtsList.reduce((sum, d) => sum + (d.montantRestant || 0), 0);
  }, [activeDebtsList]);

  const activeDebtsCount = activeDebtsList.length;

  const shiftTotals = useMemo(() => {
    let totalCash = 0;
    let totalMobileMoney = 0;
    let totalCard = 0;
    let totalTransfer = 0;
    let totalCheck = 0;
    let totalAvance = 0; // Value of transactions made with user avance (avoir patient)
    let totalAvanceGeneree = 0;
    let countAvanceTx = 0;

    sessionTransactions.forEach(tx => {
      // 1. Check if user avance/avoir was used in this transaction
      const avanceUsed = Number((tx as any).avoirUtilise) || Number((tx as any).montantAvoirApplique) || 0;
      if (avanceUsed > 0) {
        totalAvance += avanceUsed;
        countAvanceTx++;
      }

      const surplusSaved = Number((tx as any).surplusConserve) || Number((tx as any).surplusGenere) || 0;
      if (surplusSaved > 0) {
        totalAvanceGeneree += surplusSaved;
      }

      // 2. Net monetary amount entering the caisse for this transaction
      const amount = (tx as any).amount !== undefined && !isNaN(Number((tx as any).amount))
        ? Number((tx as any).amount)
        : (tx as any).montantPaye !== undefined && !isNaN(Number((tx as any).montantPaye))
        ? (Number((tx as any).montantPaye) - (Number((tx as any).monnaieRendue) || 0))
        : Number((tx as any).totalGeneral) || 0;

      const method = String(tx.paymentMethod || (tx as any).modePaiement || 'CASH').toUpperCase();
      switch (method) {
        case 'CASH':
        case 'ESPECES':
          totalCash += amount;
          break;
        case 'MOBILE_MONEY':
          totalMobileMoney += amount;
          break;
        case 'CARD':
        case 'CARTE':
          totalCard += amount;
          break;
        case 'TRANSFER':
        case 'VIREMENT':
          totalTransfer += amount;
          break;
        case 'CHECK':
        case 'CHEQUE':
          totalCheck += amount;
          break;
        case 'AVANCE':
        case 'AVOIR':
          // If transaction was paid purely by avance and not already counted via avoirUtilise
          if (avanceUsed === 0 && amount > 0) {
            totalAvance += amount;
            countAvanceTx++;
          }
          break;
        default:
          totalCash += amount;
      }
    });

    // Total general turnover of prestations settled during the shift
    const totalCollected = totalCash + totalMobileMoney + totalCard + totalTransfer + totalCheck + totalAvance;
    // Physical cash in hand is strictly the net cash amount entered in the caisse drawer (avance is an accounting deduction)
    const expectedCashInHand = totalCash;

    return {
      totalCash,
      totalMobileMoney,
      totalCard,
      totalTransfer,
      totalCheck,
      totalAvance,
      totalAvanceGeneree,
      countAvanceTx,
      totalCollected,
      expectedCashInHand
    };
  }, [sessionTransactions]);

  // Strict Anti-Fraud Close Session Handler:
  // The amount is strictly the amount entered daily within a valid caisse session (no variance, certified reconciliation)
  const handleCloseSession = async () => {
    if (!activeSession) return;

    const drawerCashExpected = (activeSession.initialFloat || 0) + shiftTotals.totalCash;

    const closedSession: CashierSession = {
      ...activeSession,
      closedAt: new Date().toISOString(),
      status: 'CLOSED',
      totalCash: shiftTotals.totalCash,
      totalMobileMoney: shiftTotals.totalMobileMoney,
      totalCard: shiftTotals.totalCard,
      totalTransfer: shiftTotals.totalTransfer,
      totalCheck: shiftTotals.totalCheck,
      totalAvance: shiftTotals.totalAvance,
      totalCollected: shiftTotals.totalCollected,
      expectedFinalFloat: drawerCashExpected,
      actualCashInHand: drawerCashExpected, // Strictly synced to drawer physical cash + float
      difference: 0
    };

    try {
      // Optimistically update local session state immediately (0ms delay)
      setClosedSessionReport(closedSession);
      setActiveSession(null);
      setShowCloseSessionModal(false);
      showNotification("Clôture de caisse validée et bordereau officiel généré.", "success");

      const sRef1 = doc(db, 'cashier_sessions', activeSession.id);
      const sRef2 = doc(db, 'caisse_sessions', activeSession.id);
      const stampedClosedSession = stampTenantData(closedSession, user, establishment);
      Promise.all([
        setDoc(sRef1, sanitizeData(stampedClosedSession), { merge: true }),
        setDoc(sRef2, sanitizeData(stampedClosedSession), { merge: true })
      ]).catch(err => {
        console.warn("Background session close sync warning:", err);
      });
    } catch (err) {
      console.error("Error closing session:", err);
      showNotification("Erreur lors de la clôture de caisse.", "error");
    }
  };

  const showNotification = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 3000);
  };

  const pendingRequestsSorted = useMemo(() => {
    const prMap = new Map<string, PaymentRequest>();

    // 1. Index all acts/items that have ALREADY been paid for each patient
    const patientPaidItemNames = new Map<string, Set<string>>();
    paymentRequests.forEach(pr => {
      const statusUpper = (pr.status || '').toUpperCase();
      const isPaid = statusUpper === 'PAID' || statusUpper === 'SOLDE' || statusUpper === 'PAYE' || (pr as any).isPaid === true;
      if (isPaid && pr.patientId) {
        const pKey = String(pr.patientId).trim().toLowerCase();
        if (!patientPaidItemNames.has(pKey)) {
          patientPaidItemNames.set(pKey, new Set());
        }
        (pr.items || []).forEach((it: any) => {
          if (it.name) {
            const raw = it.name.trim().toLowerCase();
            patientPaidItemNames.get(pKey)!.add(raw);
            patientPaidItemNames.get(pKey)!.add(raw.replace(/^examen\s*(lab\s*)?:\s*/i, '').trim());
            patientPaidItemNames.get(pKey)!.add(raw.replace(/^ordonnance\s*:\s*/i, '').trim());
          }
        });
      }
    });

    // 2. Track seen pending item signatures to prevent duplicate pending rows
    const seenPendingItemSignatures = new Set<string>();

    paymentRequests.forEach(pr => {
      // Strictly exclude any items where source === 'Pharmacie' or exclusive medications
      if (isPharmacyOrMedication(pr)) return;
      
      // STRICT FILTER: Strictly filter out paid, settled or cancelled invoices from active billing queue
      const statusUpper = (pr.status || '').toUpperCase();
      const paymentStatusUpper = ((pr as any).payment_status || '').toUpperCase();
      if (
        statusUpper === 'PAID' || 
        statusUpper === 'SOLDE' || 
        statusUpper === 'PAYE' || 
        statusUpper === 'COMPLETED' || 
        statusUpper === 'CANCELLED' || 
        statusUpper === 'DELIVERED' ||
        statusUpper === 'PAID_PENDING_PICKUP'
      ) return;

      if (
        paymentStatusUpper === 'PAID' || 
        paymentStatusUpper === 'SOLDE' || 
        paymentStatusUpper === 'PAYE' ||
        paymentStatusUpper === 'COMPLETED'
      ) return;

      if ((pr as any).isPaid === true || (pr as any).paid === true) return;

      // Only PENDING or PARTIAL statuses enter the billing queue
      if (pr.status !== 'PENDING' && pr.status !== 'PARTIAL') return;
      
      const remaining = (pr.totalAmount || 0) - (pr.amountPaid || 0);
      if (remaining <= 0) return;
      if ((pr as any).resteAPayer !== undefined && Number((pr as any).resteAPayer) <= 0) return;

      // If all items in this pending request were already paid in a previous transaction, ignore it!
      const pKey = String(pr.patientId || '').trim().toLowerCase();
      const paidItemsForPatient = patientPaidItemNames.get(pKey);
      if (paidItemsForPatient && pr.items && pr.items.length > 0) {
        const allItemsAlreadyPaid = pr.items.every((it: any) => {
          const raw = (it.name || '').trim().toLowerCase();
          const clean = raw.replace(/^examen\s*(lab\s*)?:\s*/i, '').replace(/^ordonnance\s*:\s*/i, '').trim();
          return paidItemsForPatient.has(raw) || paidItemsForPatient.has(clean);
        });
        if (allItemsAlreadyPaid) {
          return; // Skip: this request was already fully paid in another transaction!
        }
      }

      // Deduplicate pending requests with identical patient, total, and items
      const itemsSig = (pr.items || [])
        .map((it: any) => (it.name || '').trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join('__');
      const sigKey = `${pKey}__${pr.totalAmount}__${itemsSig}`;
      if (itemsSig && seenPendingItemSignatures.has(sigKey)) {
        return; // Skip duplicate pending request
      }
      seenPendingItemSignatures.add(sigKey);

      if (!prMap.has(pr.id)) {
        prMap.set(pr.id, pr);
      }
    });

    let filtered = Array.from(prMap.values());
    if (pendingSearchQuery) {
      const q = pendingSearchQuery.toLowerCase();
      filtered = filtered.filter(pr => 
        (pr.patientName || '').toLowerCase().includes(q) || 
        (pr.id || '').toLowerCase().includes(q) ||
        (pr.sourceModule || '').toLowerCase().includes(q)
      );
    }

    return filtered.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }, [paymentRequests, pendingSearchQuery]);

  // Patient-Level Billing Aggregator (groups all EN_ATTENTE_CAISSE / PENDING requests by canonical patient)
  const groupedPendingPatients = useMemo(() => {
    const groups = new Map<string, {
      canonicalKey: string;
      patientId: string;
      allPatientIds: string[];
      patientObj: Patient | null;
      patientName: string;
      isCreditBlocked: boolean;
      requests: PaymentRequest[];
      modules: string[];
      totalGlobal: number;
      latestCreatedAt: string;
    }>();

    const resolveCanonical = (pr: PaymentRequest) => {
      const rawIds = [pr.patientId, (pr as any).patientDme, (pr as any).dmeId].filter(Boolean).map(String);
      for (const id of rawIds) {
        const pt = patientsMap.get(id);
        if (pt) {
          const pPatId = (pt as any).patientId || pt.id;
          return {
            key: String(pPatId).replace(/^(PAT|DME)-/i, 'CANON-'),
            pt,
            aliases: Array.from(new Set([pt.id, pPatId, (pt as any).dmeId, ...rawIds].filter(Boolean))) as string[],
          };
        }
      }
      const firstId = rawIds[0] || pr.patientName || pr.id;
      const key = /^(PAT|DME)-/i.test(firstId)
        ? firstId.replace(/^(PAT|DME)-/i, 'CANON-')
        : firstId;
      return { key, pt: null, aliases: rawIds };
    };

    pendingRequestsSorted.forEach((pr) => {
      const { key, pt, aliases } = resolveCanonical(pr);
      const rem = Math.max(0, Number((pr as any).remainingAmount ?? ((pr.totalAmount || 0) - (pr.amountPaid || 0))));
      const modLabel =
        pr.type === 'LABORATOIRE' ? 'Laboratoire'
        : pr.type === 'CONSULTATION' ? 'Consultation'
        : pr.type === 'HOSPITALISATION' ? 'Hospitalisation'
        : pr.type === 'PHARMACIE' ? 'Pharmacie'
        : pr.type === 'SOIN' ? 'Soins'
        : (pr.sourceModule || pr.requestingService || pr.type || 'Prestation');

      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          canonicalKey: key,
          patientId: (pt as any)?.patientId || pr.patientId || aliases[0] || '',
          allPatientIds: aliases,
          patientObj: pt,
          patientName: formatPatientFullName(pt, pr.patientName),
          isCreditBlocked: pt ? (pt.creditBlocked === true || pt.allowCredit === false) : false,
          requests: [pr],
          modules: [modLabel],
          totalGlobal: rem,
          latestCreatedAt: pr.createdAt || '',
        });
      } else {
        existing.requests.push(pr);
        existing.totalGlobal += rem;
        existing.allPatientIds = Array.from(new Set([...existing.allPatientIds, ...aliases]));
        if (!existing.modules.includes(modLabel)) existing.modules.push(modLabel);
        if (String(pr.createdAt || '') > String(existing.latestCreatedAt || '')) {
          existing.latestCreatedAt = pr.createdAt || existing.latestCreatedAt;
        }
      }
    });

    return Array.from(groups.values()).sort(
      (a, b) => new Date(b.latestCreatedAt || 0).getTime() - new Date(a.latestCreatedAt || 0).getTime()
    );
  }, [pendingRequestsSorted, patientsMap]);

  const handleOpenGroupCheckout = (requestsToPay: PaymentRequest[], group: { patientId: string; patientName: string; allPatientIds: string[] }) => {
    if (requestsToPay.length === 0) return;
    if (requestsToPay.length === 1) {
      handleOpenPayment(requestsToPay[0]);
      return;
    }
    const totalRemaining = requestsToPay.reduce(
      (sum, r) => sum + Math.max(0, Number((r as any).remainingAmount ?? ((r.totalAmount || 0) - (r.amountPaid || 0)))),
      0
    );

    let summedGross = 0;
    let summedPartnerAdvantage = 0;
    let firstPartnerMeta: any = null;

    const flattenedItems = requestsToPay.flatMap((r) => {
      const rAny: any = r;
      const reqPartnerRate = Number(rAny.taux_avantage_applique || 0);
      const reqPartnerAdv = Number(rAny.montant_avantage || 0);
      if (rAny.partenaire_id && !firstPartnerMeta) {
        firstPartnerMeta = {
          partenaire_id: rAny.partenaire_id,
          partenaire_nom: rAny.partenaire_nom,
          partenaire_matricule: rAny.partenaire_matricule,
          mode_avantage: rAny.mode_avantage || rAny.mode_avantage_partenaire,
        };
      }

      if (r.items && r.items.length > 0) {
        const reqItemsGross = r.items.reduce(
          (s: number, it: any) =>
            s + Number(it.totalPrice ?? (Number(it.unitPrice ?? it.price ?? 0) * Number(it.quantity || 1))),
          0
        );
        return r.items.map((it: any, idx: number) => {
          const qty = Math.max(1, Number(it.quantity || 1));
          const grossLine = Number(it.grossTotal ?? it.totalPrice ?? (Number(it.unitPrice ?? it.price ?? 0) * qty));
          const unitP = Number(it.unitPrice ?? it.price ?? Math.round(grossLine / qty));
          const lineAdv =
            it.partnerAdvantage !== undefined
              ? Number(it.partnerAdvantage)
              : reqPartnerAdv > 0 && reqItemsGross > 0
                ? Math.round((grossLine / reqItemsGross) * reqPartnerAdv)
                : 0;
          const netLine = Math.max(0, grossLine - lineAdv);
          summedGross += grossLine;
          summedPartnerAdvantage += lineAdv;
          return {
            ...it,
            id: it.id || `${r.id}-${idx}`,
            name: `${it.name || r.type || 'Prestation'}`,
            quantity: qty,
            unitPrice: unitP,
            grossTotal: grossLine,
            partnerRate: it.partnerRate ?? (lineAdv > 0 ? reqPartnerRate : 0),
            partnerAdvantage: lineAdv,
            netTotal: netLine,
            totalPrice: netLine,
            source: r.requestingService || r.sourceModule || r.type || 'Caisse',
          };
        });
      }

      const fallbackGross = Number(rAny.prix_unitaire_initial || r.totalAmount || 0);
      const fallbackNet = Math.max(0, fallbackGross - reqPartnerAdv);
      summedGross += fallbackGross;
      summedPartnerAdvantage += reqPartnerAdv;
      return [{
        id: r.id,
        name: r.type || r.requestingService || 'Prestation médicale',
        quantity: 1,
        unitPrice: fallbackGross,
        grossTotal: fallbackGross,
        partnerRate: reqPartnerRate,
        partnerAdvantage: reqPartnerAdv,
        netTotal: fallbackNet,
        totalPrice: fallbackNet,
        source: r.requestingService || r.sourceModule || r.type || 'Caisse',
      }];
    });

    const effectivePartnerRate =
      summedGross > 0 && summedPartnerAdvantage > 0
        ? Math.round((summedPartnerAdvantage / summedGross) * 100)
        : 0;

    const aggregatedReq: any = {
      id: requestsToPay[0].id,
      patientId: group.patientId,
      patientName: group.patientName,
      allPatientIds: group.allPatientIds,
      visite_id: requestsToPay.find(r => r.visite_id)?.visite_id || '',
      type: 'FACTURE_GROUPEE',
      sourceModule: 'Caisse Unifiée',
      requestingService: 'Multi-services',
      items: flattenedItems,
      totalAmount: totalRemaining,
      amountPaid: 0,
      remainingAmount: totalRemaining,
      ...(firstPartnerMeta && summedPartnerAdvantage > 0
        ? {
            ...firstPartnerMeta,
            prix_unitaire_initial: summedGross,
            taux_avantage_applique: effectivePartnerRate,
            montant_avantage: summedPartnerAdvantage,
            net_a_payer_patient: Math.max(0, summedGross - summedPartnerAdvantage),
          }
        : {}),
      status: 'PENDING',
      createdAt: requestsToPay[0].createdAt || new Date().toISOString(),
      isAggregatedGroup: true,
      aggregatedRequests: requestsToPay,
    };
    handleOpenPayment(aggregatedReq);
  };

  const dailyTransactionsFiltered = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(now.getDate() - 1);
    const yesterdayStr = yesterdayDate.toISOString().split('T')[0];
    const weekAgoTs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const monthPrefix = todayStr.slice(0, 7); // YYYY-MM

    const txMap = new Map<string, CashierTransaction>();
    cashierTransactions.forEach(tx => {
      if (String(tx.status || '').toUpperCase() === 'CANCELLED') return;
      // Keep direct Pharmacy counter sales isolated in Tickets Pharmacie (not in Caisse Dashboard or Historique Transactions)
      if (
        String(tx.id || '').startsWith('TX-PHARM-') ||
        String((tx as any).sourceModule || '').toLowerCase() === 'pharmacie'
      ) {
        return;
      }
      const rawDate = String(tx.date || (tx as any).createdAt || '');
      let matchesPeriod = true;
      if (dailyPeriodFilter === 'TODAY') {
        matchesPeriod = rawDate.startsWith(todayStr);
      } else if (dailyPeriodFilter === 'YESTERDAY') {
        matchesPeriod = rawDate.startsWith(yesterdayStr);
      } else if (dailyPeriodFilter === 'WEEK') {
        const ts = new Date(rawDate).getTime();
        matchesPeriod = !Number.isNaN(ts) && ts >= weekAgoTs;
      } else if (dailyPeriodFilter === 'MONTH') {
        matchesPeriod = rawDate.startsWith(monthPrefix);
      } else if (dailyPeriodFilter === 'CUSTOM' && dailyCustomDate) {
        matchesPeriod = rawDate.startsWith(dailyCustomDate);
      }
      if (matchesPeriod && !txMap.has(tx.id)) {
        txMap.set(tx.id, tx);
      }
    });

    let filtered = Array.from(txMap.values());

    if (dailySearchQuery) {
      const q = dailySearchQuery.toLowerCase();
      filtered = filtered.filter(tx => 
        (tx.id || '').toLowerCase().includes(q) || 
        (tx.cashierName || (tx as any).caissierName || '').toLowerCase().includes(q) ||
        (tx.paymentRequestId || '').toLowerCase().includes(q) ||
        ((tx as any).patientName || '').toLowerCase().includes(q) ||
        ((tx as any).patientId || '').toLowerCase().includes(q)
      );
    }

    if (dailyFilterMethod !== 'ALL') {
      filtered = filtered.filter(tx => (tx.paymentMethod || (tx as any).modePaiement) === dailyFilterMethod);
    }

    return filtered.sort((a, b) => new Date(b.date || (b as any).createdAt || 0).getTime() - new Date(a.date || (a as any).createdAt || 0).getTime());
  }, [cashierTransactions, dailySearchQuery, dailyFilterMethod, dailyPeriodFilter, dailyCustomDate]);

  const [selectedTransactionDetail, setSelectedTransactionDetail] = useState<any | null>(null);
  const [useAvoir, setUseAvoir] = useState(false);
  const [includeExistingDebt, setIncludeExistingDebt] = useState(false);
  const [surplusAction, setSurplusAction] = useState<'AVANCE' | 'RENDRE' | null>(null);
  const [adminRemiseMode, setAdminRemiseMode] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [adminRemiseInput, setAdminRemiseInput] = useState<string>('');
  const [adminRemiseReason, setAdminRemiseReason] = useState<string>('');

  useEffect(() => {
    setAdminRemiseInput('');
    setAdminRemiseReason('');
    setAdminRemiseMode('AMOUNT');
  }, [selectedRequest?.id]);

  const totalAvoirDispo = useMemo(() => {
    if (!selectedRequest) return 0;
    return avoirsPatient
      .filter(a => a.patientId === selectedRequest.patientId && a.status === 'AVAILABLE')
      .reduce((sum, a) => sum + (a.montant || 0), 0);
  }, [selectedRequest, avoirsPatient]);

  const totalDetteEnCours = useMemo(() => {
    if (!selectedRequest) return 0;
    return dettesPatient
      .filter(d => d.patientId === selectedRequest.patientId && d.status === 'PENDING')
      .reduce((sum, d) => sum + (d.montantRestant || 0), 0);
  }, [selectedRequest, dettesPatient]);

  const remainingDue = (selectedRequest?.totalAmount || 0) - (selectedRequest?.amountPaid || 0);
  const rawAdminRemiseVal = Math.max(0, parseFloat(adminRemiseInput) || 0);
  const adminRemiseAmount = canAdminAdjustInvoices
    ? adminRemiseMode === 'PERCENT'
      ? Math.round((Math.max(0, remainingDue) * Math.min(100, rawAdminRemiseVal)) / 100)
      : Math.min(Math.max(0, remainingDue), rawAdminRemiseVal)
    : 0;
  const remainingDueAfterRemise = Math.max(0, remainingDue - adminRemiseAmount);
  const detteAInclure = includeExistingDebt ? totalDetteEnCours : 0;
  const netTotalToPay = remainingDueAfterRemise + detteAInclure;
  
  const montantAvoirApplique = useAvoir ? Math.min(totalAvoirDispo, netTotalToPay) : 0;
  const netToPay = Math.max(0, netTotalToPay - montantAvoirApplique);
  
  const remis = parseFloat(paymentAmount) || 0;
  const surplus = Math.max(0, remis - netToPay);
  const resteAPayer = Math.max(0, netToPay - remis);

  const monnaieRendueValue = surplusAction === 'RENDRE' ? surplus : 0;
  const surplusGenereValue = surplusAction === 'AVANCE' ? surplus : 0;

  // Selected patient object & credit blocking status from real-time patients collection
  const [showLambdaModal, setShowLambdaModal] = useState(false);

  const selectedPatientObj = useMemo(() => {
    if (!selectedRequest?.patientId) return null;
    return patientsMap.get(selectedRequest.patientId) || null;
  }, [selectedRequest, patientsMap]);

  const isLambdaPatient = useMemo(() => {
    if (!selectedRequest) return false;
    if (selectedPatientObj && selectedPatientObj.isLambda === false && (selectedPatientObj as any).patientStatus === 'REGISTERED') {
      return false;
    }
    const pName = (selectedRequest.patientName || '').toUpperCase();
    const pId = (selectedRequest.patientId || '').toUpperCase();
    if (pId.includes('LAMBDA') || pId === 'PATIENT-COMPTANT' || pName.includes('LAMBDA') || pName.includes('ANONYME')) {
      return true;
    }
    if (!selectedPatientObj) return false;
    return Boolean(
      selectedPatientObj.isLambda === true ||
      (selectedPatientObj as any).isAnonymous === true ||
      (selectedPatientObj as any).patientStatus === 'LAMBDA' ||
      (selectedPatientObj.lastName || '').toUpperCase() === 'LAMBDA'
    );
  }, [selectedRequest, selectedPatientObj]);

  const isCreditBlocked = useMemo(() => {
    if (!selectedPatientObj) return false;
    return selectedPatientObj.creditBlocked === true || selectedPatientObj.allowCredit === false;
  }, [selectedPatientObj]);

  // Auto-adjust paymentAmount when useAvoir or includeExistingDebt is toggled
  useEffect(() => {
    if (selectedRequest) {
      const remaining = selectedRequest.totalAmount - (selectedRequest.amountPaid || 0);
      const totalToPay = remaining + (includeExistingDebt ? totalDetteEnCours : 0);
      const toPay = useAvoir ? Math.max(0, totalToPay - totalAvoirDispo) : totalToPay;
      setPaymentAmount(toPay.toString());
    }
  }, [useAvoir, includeExistingDebt, selectedRequest, totalAvoirDispo, totalDetteEnCours]);

  const handleOpenPayment = (request: PaymentRequest) => {
    if (!activeSession) {
      showNotification("Session de caisse fermée ! Veuillez ouvrir une session pour pouvoir enregistrer un paiement.", "error");
      setShowOpenSessionModal(true);
      return;
    }
    setSelectedRequest(request);
    setShowPaymentModal(true);
    const remaining = request.totalAmount - (request.amountPaid || 0);
    setPaymentAmount(remaining.toString());
    setPaymentMethod('CASH');
    setUseAvoir(false);
    setIncludeExistingDebt(false);
    setSurplusAction(null);

    // Auto-apply patient's active Partenaire advantage if this PENDING request doesn't yet have partner pricing attached
    const alreadyHasPartner = Boolean((request as any).partenaire_id && Number((request as any).montant_avantage || 0) > 0);
    const isAggregated = Array.isArray((request as any).aggregatedRequests) && (request as any).aggregatedRequests.length > 0;
    if (!alreadyHasPartner && !isAggregated && request.status === 'PENDING' && Number(request.amountPaid || 0) === 0 && request.patientId) {
      const patientRec = patientsMap.get(request.patientId);
      const gross = Number((request as any).prix_unitaire_initial || request.totalAmount || 0);
      if (gross > 0) {
        const modCode = normalizeToPartnerModuleCode(
          (request as any).partenaire_module_code || request.type || request.requestingService || (request as any).sourceModule
        );
        const singleItem = Array.isArray(request.items) && request.items.length === 1 ? request.items[0] : null;
        resolvePatientPartnerAndPricing({
          tenantId: activeTenantId,
          patientId: request.patientId,
          visiteId: (request as any).visite_id || '',
          patientRecord: patientRec,
          moduleCode: modCode,
          prixInitial: gross,
          acteId: (singleItem as any)?.acte_id || (singleItem as any)?.actId || singleItem?.id,
          acteLabel: singleItem?.name,
        }).then(({ pricing, matricule }) => {
          if (!pricing || pricing.montant_avantage <= 0) return;
          const enriched: any = {
            ...request,
            partenaire_id: pricing.partenaire_id,
            partenaire_nom: pricing.partenaire_nom,
            partenaire_code: pricing.partenaire_code,
            partenaire_matricule: matricule || '',
            mode_avantage: pricing.mode_avantage,
            partenaire_module_code: modCode,
            prix_unitaire_initial: pricing.prix_unitaire_initial,
            taux_avantage_applique: pricing.taux_avantage_applique,
            montant_avantage: pricing.montant_avantage,
            net_a_payer_patient: pricing.net_a_payer_patient,
            totalAmount: pricing.net_a_payer_patient,
          };
          setSelectedRequest((prev) => (prev && prev.id === request.id ? enriched : prev));
          setPaymentAmount(String(pricing.net_a_payer_patient));
          updateDoc(doc(db, 'payment_requests', request.id), sanitizeData({
            partenaire_id: pricing.partenaire_id,
            partenaire_nom: pricing.partenaire_nom,
            partenaire_code: pricing.partenaire_code,
            partenaire_matricule: matricule || '',
            mode_avantage: pricing.mode_avantage,
            partenaire_module_code: modCode,
            prix_unitaire_initial: pricing.prix_unitaire_initial,
            taux_avantage_applique: pricing.taux_avantage_applique,
            montant_avantage: pricing.montant_avantage,
            net_a_payer_patient: pricing.net_a_payer_patient,
            totalAmount: pricing.net_a_payer_patient,
          })).catch(() => {});
        }).catch(() => {});
      }
    }
  };

  const processPayment = async () => {
    if (!selectedRequest || isProcessing) return;
    if (!activeSession) {
      showNotification("Session de caisse fermée ! Veuillez ouvrir une session de caisse.", "error");
      setShowOpenSessionModal(true);
      return;
    }

    if (isLambdaPatient && resteAPayer > 0) {
      setShowLambdaModal(true);
      return;
    }

    if (isLambdaPatient && surplusAction === 'AVANCE') {
      showNotification("Opération refusée : Un patient Lambda ne peut pas générer d'avance / avoir. Veuillez rendre la monnaie ou convertir le patient.", "error");
      return;
    }

    if (isCreditBlocked && resteAPayer > 0) {
      showNotification("Opération refusée : Le crédit de ce patient est verrouillé par la Comptabilité. Tout paiement partiel ou création de dette est strictement interdit.", "error");
      return;
    }

    if (surplus > 0 && !surplusAction) {
      showNotification("Veuillez choisir obligatoirement le traitement du surplus (Remboursement ou Avoir).", "error");
      return;
    }

    // Strict Financial Integrity Guard: prohibit ghost / unlinked payments without verified billing lines
    const aggCheck: PaymentRequest[] | undefined = (selectedRequest as any).aggregatedRequests;
    const verifiedRequestsToSettle = (aggCheck && aggCheck.length > 0) ? aggCheck : [selectedRequest];
    const hasValidPatient = Boolean(selectedRequest.patientId && String(selectedRequest.patientId).trim() !== '');
    const hasVerifiedBillingLines = verifiedRequestsToSettle.every(
      r => Boolean(r.id) && (Number(r.totalAmount) > 0 || (Array.isArray(r.items) && r.items.length > 0))
    );
    if (!hasValidPatient || !hasVerifiedBillingLines) {
      showNotification("Audit Caisse : encaissement refusé — aucune ligne de facturation clinique vérifiée liée à ce dossier patient.", "error");
      return;
    }

    setIsProcessing(true);

    try {
      const transactionId = `TX-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      
      // The actual amount that stays in the drawer and is applied to the current request
      const appliedCash = remis - monnaieRendueValue - surplusGenereValue;
      const totalAppliedToRequest = appliedCash + montantAvoirApplique + adminRemiseAmount;
      
      const newPaid = (selectedRequest.amountPaid || 0) + Math.min(remainingDue, totalAppliedToRequest);
      const newStatus: PaymentStatus = newPaid >= selectedRequest.totalAmount ? 'PAID' : 'PARTIAL';

      // Build detailed itemized lignes so every single paid prestation prints individually on the 80mm receipt
      const reqPartnerRateTop = Number((selectedRequest as any).taux_avantage_applique || 0);
      const reqPartnerAdvTop = Number((selectedRequest as any).montant_avantage || 0);
      const rawSourceItems = Array.isArray(selectedRequest.items) && selectedRequest.items.length > 0
        ? selectedRequest.items
        : [{
            id: selectedRequest.id,
            name: (selectedRequest as any).motif || selectedRequest.requestingService || selectedRequest.type || 'Prestation médicale',
            quantity: 1,
            unitPrice: Number((selectedRequest as any).prix_unitaire_initial || selectedRequest.totalAmount || 0),
            totalPrice: Number(selectedRequest.totalAmount || 0),
          }];
      const sumRawItemsGross = rawSourceItems.reduce(
        (s: number, it: any) =>
          s + Number(it.grossTotal ?? it.totalPrice ?? (Number(it.unitPrice ?? it.price ?? 0) * Number(it.quantity || 1))),
        0
      );
      const itemizedLignes = rawSourceItems.map((it: any, idx: number) => {
        const qty = Math.max(1, Number(it.quantity || 1));
        const grossLine = Number(it.grossTotal ?? it.totalPrice ?? (Number(it.unitPrice ?? it.price ?? 0) * qty));
        const unitP = Number(it.unitPrice ?? it.price ?? Math.round(grossLine / qty));
        const lineAdv =
          it.partnerAdvantage !== undefined
            ? Number(it.partnerAdvantage)
            : reqPartnerAdvTop > 0 && sumRawItemsGross > 0
              ? Math.round((grossLine / sumRawItemsGross) * reqPartnerAdvTop)
              : 0;
        const netLine = it.netTotal !== undefined ? Number(it.netTotal) : Math.max(0, grossLine - lineAdv);
        return {
          id: it.id || `line-${idx}`,
          libelle: it.formattedLineLabel || it.name || 'Prestation médicale',
          designation: it.formattedLineLabel || it.name || 'Prestation médicale',
          name: it.formattedLineLabel || it.name || 'Prestation médicale',
          subLabel: it.selectedUnitLabel
            ? `Cond.: ${it.selectedUnitLabel}${it.totalBaseUnits ? ` (${it.totalBaseUnits})` : ''}`
            : (it.subLabel || undefined),
          quantite: qty,
          quantity: qty,
          prixUnitaire: unitP,
          unitPrice: unitP,
          grossTotal: grossLine,
          partnerRate: it.partnerRate ?? (lineAdv > 0 ? reqPartnerRateTop : 0),
          partnerAdvantage: lineAdv,
          netTotal: netLine,
          montantTotal: netLine,
          totalPrice: netLine,
          source: it.source || selectedRequest.requestingService || selectedRequest.sourceModule || selectedRequest.type,
        };
      });
      const settledRequestIds = verifiedRequestsToSettle.map((r) => r.id);

      const newTransaction: any = {
        id: transactionId,
        paymentRequestId: selectedRequest.id,
        paymentRequestIds: settledRequestIds,
        visite_id: selectedRequest.visite_id || verifiedRequestsToSettle.find(r => r.visite_id)?.visite_id || '',
        patientId: selectedRequest.patientId,
        patientName: formatPatientFullName(selectedPatientObj, selectedRequest.patientName),
        date: new Date().toISOString(),
        amount: remis - monnaieRendueValue, // Net cash entering the caisse
        montantPaye: remis,
        avoirUtilise: montantAvoirApplique,
        totalDu: Math.max(0, (selectedRequest.totalAmount || 0) - adminRemiseAmount),
        totalGeneral: Number((selectedRequest as any).prix_unitaire_initial || sumRawItemsGross || selectedRequest.totalAmount),
        ...(adminRemiseAmount > 0
          ? {
              remiseAdminAmount: adminRemiseAmount,
              remiseAdminMode: adminRemiseMode,
              remiseAdminReason: adminRemiseReason.trim() || 'Remise accordée par Admin',
              remiseAdminBy: user.name,
            }
          : {}),
        detteIncluse: detteAInclure,
        reliquatDuAvant: remainingDue,
        surplusGenere: surplusGenereValue,
        monnaieRendue: monnaieRendueValue,
        detteCreee: resteAPayer,
        paymentMethod: paymentMethod,
        department: selectedRequest.requestingService || selectedRequest.sourceModule || 'Caisse',
        lignes: itemizedLignes,
        items: itemizedLignes,
        user_id: user.id,
        cashier_id: user.id,
        cashier_name: user.name,
        cashierId: user.id,
        cashierName: user.name,
        sessionId: activeSession.id,
        caisseSessionId: activeSession.id,
        status: 'VALIDATED',
        ...((selectedRequest as any).partenaire_id
          ? {
              partenaire_id: (selectedRequest as any).partenaire_id,
              partenaire_nom: (selectedRequest as any).partenaire_nom,
              partenaire_matricule: (selectedRequest as any).partenaire_matricule,
              mode_avantage: (selectedRequest as any).mode_avantage || (selectedRequest as any).mode_avantage_partenaire,
              prix_unitaire_initial: (selectedRequest as any).prix_unitaire_initial || sumRawItemsGross,
              taux_avantage_applique: (selectedRequest as any).taux_avantage_applique,
              montant_avantage: (selectedRequest as any).montant_avantage,
              net_a_payer_patient: (selectedRequest as any).net_a_payer_patient,
            }
          : {}),
      };

      const batch = writeBatch(db);

      // 1. Update PaymentRequest(s) in Firebase (supports single or aggregated patient checkout)
      const aggReqs: PaymentRequest[] | undefined = (selectedRequest as any).aggregatedRequests;
      const aggUpdatesMap = new Map<string, { amountPaid: number; remainingAmount: number; status: PaymentStatus }>();
      if (aggReqs && aggReqs.length > 0) {
        let poolToApply = Math.max(0, newPaid);
        for (const sub of aggReqs) {
          const subTotal = Number(sub.totalAmount || 0);
          const subPrevPaid = Number(sub.amountPaid || 0);
          const subRem = Math.max(0, subTotal - subPrevPaid);
          const applied = Math.min(subRem, poolToApply);
          poolToApply -= applied;
          const subNewPaid = subPrevPaid + applied;
          const subNewRem = Math.max(0, subTotal - subNewPaid);
          const subStatus: PaymentStatus = subNewRem <= 0 ? 'PAID' : subNewPaid > 0 ? 'PARTIAL' : 'PENDING';
          aggUpdatesMap.set(sub.id, { amountPaid: subNewPaid, remainingAmount: subNewRem, status: subStatus });
          batch.update(doc(db, 'payment_requests', sub.id), sanitizeData({
            amountPaid: subNewPaid,
            remainingAmount: subNewRem,
            status: subStatus,
            ...(adminRemiseAmount > 0
              ? {
                  remiseAdminAmount: adminRemiseAmount,
                  remiseAdminReason: adminRemiseReason.trim() || 'Remise accordée par Admin',
                  remiseAdminBy: user.name,
                }
              : {}),
            user_id: user.id,
            cashier_id: user.id,
            cashier_name: user.name,
            updatedAt: new Date().toISOString()
          }));
        }
      } else {
        const prRef = doc(db, 'payment_requests', selectedRequest.id);
        batch.update(prRef, sanitizeData({
          amountPaid: newPaid,
          status: newStatus,
          ...(adminRemiseAmount > 0
            ? {
                remiseAdminAmount: adminRemiseAmount,
                remiseAdminReason: adminRemiseReason.trim() || 'Remise accordée par Admin',
                remiseAdminBy: user.name,
              }
            : {}),
          user_id: user.id,
          cashier_id: user.id,
          cashier_name: user.name,
          updatedAt: new Date().toISOString()
        }));
      }

      // 2. Save Transaction in Firebase
      const txRef = doc(db, 'cashier_transactions', newTransaction.id);
      batch.set(txRef, sanitizeData(stampTenantData(newTransaction, user, establishment)));

      // 3. Handle Avoir Usage
      if (montantAvoirApplique > 0) {
        let restantAUtiliser = montantAvoirApplique;
        const patientAvoirs = avoirsPatient
          .filter(a => a.patientId === selectedRequest.patientId && a.status === 'AVAILABLE')
          .sort((a, b) => new Date(a.dateCreation).getTime() - new Date(b.dateCreation).getTime());

        for (const av of patientAvoirs) {
          if (restantAUtiliser <= 0) break;
          const toUse = Math.min(av.montant, restantAUtiliser);
          const avRef = doc(db, 'avoirs_patient', av.id);
          if (toUse >= av.montant) {
            batch.update(avRef, { status: 'USED', updatedAt: new Date().toISOString() });
          } else {
            batch.update(avRef, { montant: av.montant - toUse, updatedAt: new Date().toISOString() });
          }
          restantAUtiliser -= toUse;
        }
      }

      // 4. Handle New Surplus (Advance)
      if (surplusAction === 'AVANCE' && surplus > 0) {
        const newAvoir: AvoirPatient = {
          id: `AV-${Date.now()}`,
          patientId: selectedRequest.patientId,
          montant: surplus,
          dateCreation: new Date().toISOString(),
          transactionSourceId: transactionId,
          status: 'AVAILABLE'
        };
        const newAvoirRef = doc(db, 'avoirs_patient', newAvoir.id);
        batch.set(newAvoirRef, sanitizeData(stampTenantData(newAvoir, user, establishment)));
      }

      // 5. Handle Debt inclusion settlement & New Debt
      if (includeExistingDebt) {
        const patientDettes = dettesPatient.filter(d => d.patientId === selectedRequest.patientId && d.status === 'PENDING');
        for (const d of patientDettes) {
          const detteRef = doc(db, 'dettes_patient', d.id);
          batch.update(detteRef, { 
            montantRestant: 0, 
            status: 'PAID', 
            updatedAt: new Date().toISOString() 
          });
        }
      }

      if (resteAPayer > 0) {
        const newDette: DettePatient = {
          id: `DT-${Date.now()}`,
          patientId: selectedRequest.patientId,
          patientName: formatPatientFullName(selectedPatientObj, selectedRequest.patientName),
          montantInitial: resteAPayer,
          montantRestant: resteAPayer,
          dateCreation: new Date().toISOString(),
          transactionSourceId: transactionId,
          status: 'PENDING'
        };
        const newDetteRef = doc(db, 'dettes_patient', newDette.id);
        batch.set(newDetteRef, sanitizeData(stampTenantData(newDette, user, establishment)));
      }

      // Optimistically update local states immediately (0ms delay)
      if (aggUpdatesMap.size > 0) {
        setPaymentRequests(prev =>
          prev.map(pr => {
            const upd = aggUpdatesMap.get(pr.id);
            return upd ? { ...pr, ...upd } : pr;
          })
        );
      } else {
        setPaymentRequests(prev =>
          prev.map(pr =>
            pr.id === selectedRequest.id
              ? { ...pr, amountPaid: newPaid, status: newStatus }
              : pr
          )
        );
      }
      setCashierTransactions(prev => [newTransaction, ...prev.filter(t => t.id !== newTransaction.id)]);

      // Log Créances Partenaires automatically when mode_avantage === 'PRISE_EN_CHARGE'
      const partnerReqsToLog = (aggReqs && aggReqs.length > 0 ? aggReqs : [selectedRequest]).filter(
        (r: any) => r?.partenaire_id && r?.mode_avantage === 'PRISE_EN_CHARGE' && Number(r?.montant_avantage || 0) > 0
      );
      partnerReqsToLog.forEach((pr: any) => {
        logPartnerReceivableIfApplicable({
          tenantId: activeTenantId,
          partenaireId: pr.partenaire_id,
          partenaireNom: pr.partenaire_nom,
          modeAvantage: pr.mode_avantage,
          patientId: pr.patientId,
          patientName: formatPatientFullName(selectedPatientObj, pr.patientName),
          partenaireMatricule: pr.partenaire_matricule,
          visiteId: pr.visite_id,
          paymentRequestId: pr.id,
          transactionId,
          moduleCode: pr.partenaire_module_code || pr.sourceModule || pr.type,
          serviceLabel: pr.requestingService || pr.type || 'Prestation',
          montantBrut: Number(pr.prix_unitaire_initial || pr.totalAmount || 0),
          tauxAvantage: Number(pr.taux_avantage_applique || 0),
          montantPartenaire: Number(pr.montant_avantage || 0),
          netPatient: Number(pr.net_a_payer_patient ?? pr.totalAmount ?? 0),
        });
      });

      if (surplusAction === 'AVANCE' && surplus > 0) {
        setAvoirsPatient(prev => [
          {
            id: `AV-${Date.now()}`,
            patientId: selectedRequest.patientId,
            montant: surplus,
            dateCreation: new Date().toISOString(),
            transactionSourceId: transactionId,
            status: 'AVAILABLE'
          },
          ...prev
        ]);
      }

      if (includeExistingDebt) {
        setDettesPatient(prev =>
          prev.map(d =>
            d.patientId === selectedRequest.patientId && d.status === 'PENDING'
              ? { ...d, montantRestant: 0, status: 'PAID' as const }
              : d
          )
        );
      }

      if (resteAPayer > 0) {
        setDettesPatient(prev => [
          {
            id: `DT-${Date.now()}`,
            patientId: selectedRequest.patientId,
            patientName: formatPatientFullName(selectedPatientObj, selectedRequest.patientName),
            montantInitial: resteAPayer,
            montantRestant: resteAPayer,
            dateCreation: new Date().toISOString(),
            transactionSourceId: transactionId,
            status: 'PENDING'
          },
          ...prev
        ]);
      }

      showNotification("Encaissement validé avec succès.");
      setShowPaymentModal(false);
      setSelectedRequest(null);
      setIsProcessing(false);
      setSelectedTransactionDetail(newTransaction);

      // Commit core writes to local IndexedDB cache + background Firestore sync
      batch.commit().catch(err => {
        console.warn("Background payment batch sync warning:", err);
      });

      // 6. Clear financial status across all modules (Discharges, Queues, Lab Requests, Prescriptions, Patients & Duplicate Invoices)
      if (newStatus === 'PAID' || newPaid > 0 || resteAPayer === 0) {
        const targetPatientIds = Array.from(new Set([
          selectedRequest.patientId,
          (selectedRequest as any).dmeId,
          (selectedRequest as any).patientDocId,
          ...((selectedRequest as any).allPatientIds || []),
          selectedPatientObj?.id,
          (selectedPatientObj as any)?.patientId,
          (selectedPatientObj as any)?.dmeId,
        ].filter(Boolean)));

        (async () => {
          try {
            const bgBatch = writeBatch(db);
            let hasUpdates = false;
            const paidItemNames = (selectedRequest.items || []).map((it: any) => (it.name || '').trim().toLowerCase());

            for (const pid of targetPatientIds) {
              // A. Clear discharges_waiting
              const q = query(collection(db, 'discharges_waiting'), where('patientId', '==', pid));
              const snaps = await getDocs(q);
              for (const dSnap of snaps.docs) {
                bgBatch.update(doc(db, 'discharges_waiting', dSnap.id), sanitizeData({ financialClearance: true }));
                hasUpdates = true;
              }

              // B. Clear service_queues
              const qSq = query(collection(db, 'service_queues'), where('patientId', '==', pid));
              const sqSnaps = await getDocs(qSq);
              for (const sqDoc of sqSnaps.docs) {
                bgBatch.update(doc(db, 'service_queues', sqDoc.id), { paymentStatus: 'SOLDE', ticketStatut: 'PAYE' });
                hasUpdates = true;
              }

              const qSqDme = query(collection(db, 'service_queues'), where('dmeId', '==', pid));
              const sqDmeSnaps = await getDocs(qSqDme);
              for (const sqDoc of sqDmeSnaps.docs) {
                bgBatch.update(doc(db, 'service_queues', sqDoc.id), { paymentStatus: 'SOLDE', ticketStatut: 'PAYE' });
                hasUpdates = true;
              }

              // C. Clear lab_requests: mark as paid so laboratory knows fees are settled
              const qLab = query(collection(db, 'lab_requests'), where('patientId', '==', pid));
              const labSnaps = await getDocs(qLab);
              for (const labDoc of labSnaps.docs) {
                const labData = labDoc.data();
                if (labData.status === 'en attente' || labData.status === 'payé' || labData.billingStatus === 'pending' || !labData.isPaid) {
                  bgBatch.update(doc(db, 'lab_requests', labDoc.id), { 
                    status: (labData.status === 'prélèvement fait' || labData.status === 'terminé' || labData.status === 'validé') ? labData.status : 'en attente', 
                    billingStatus: 'paid', 
                    isPaid: true, 
                    paymentStatus: 'PAID',
                    paidAt: new Date().toISOString() 
                  });
                  hasUpdates = true;
                }
              }

              // D. Clear pending_prescriptions payment status
              const qPresc = query(collection(db, 'pending_prescriptions'), where('patientId', '==', pid));
              const prescSnaps = await getDocs(qPresc);
              for (const prescDoc of prescSnaps.docs) {
                bgBatch.update(doc(db, 'pending_prescriptions', prescDoc.id), { 
                  paymentStatus: 'PAID', 
                  isPaid: true, 
                  paidAt: new Date().toISOString() 
                });
                hasUpdates = true;
              }

              // D2. Granular nursing_acts payment sync: mark ONLY the exact settled paymentRequestIds as PAID
              const paidReqIds = new Set<string>(
                (verifiedRequestsToSettle.length > 0 ? verifiedRequestsToSettle : [selectedRequest]).map((r: any) => String(r.id))
              );
              const qActs = query(collection(db, 'nursing_acts'), where('patientId', '==', pid));
              const actSnaps = await getDocs(qActs);
              for (const actDoc of actSnaps.docs) {
                const aData = actDoc.data() as any;
                const reqType = String(selectedRequest.type || '').toUpperCase();
                const matchesReq = aData.paymentRequestId
                  ? paidReqIds.has(String(aData.paymentRequestId))
                  : reqType === 'HOSPITALISATION' || reqType === 'SOIN';
                if (matchesReq && !aData.isPaid && String(aData.paymentStatus || '').toUpperCase() !== 'PAID') {
                  bgBatch.update(doc(db, 'nursing_acts', actDoc.id), {
                    paymentStatus: 'PAID',
                    isPaid: true,
                    billingStatus: 'paid',
                    paidAt: new Date().toISOString()
                  });
                  hasUpdates = true;
                }
              }

              // E. Clear patient record in 'patients' collection
              try {
                const ptRef = doc(db, 'patients', pid);
                bgBatch.update(ptRef, {
                  paymentStatus: 'PAID',
                  ticketStatut: 'PAYE',
                  lastPaymentAt: new Date().toISOString()
                });
                hasUpdates = true;
              } catch (_) {}

              // F. Resolve and mark any duplicate/redundant pending payment requests for this patient with the same items
              const qDup = query(collection(db, 'payment_requests'), where('patientId', '==', pid));
              const dupSnaps = await getDocs(qDup);
              const duplicatePrIdsToClear: string[] = [];

              for (const dupDoc of dupSnaps.docs) {
                if (dupDoc.id === selectedRequest.id) continue;
                const dData = dupDoc.data();
                const dStatus = (dData.status || '').toUpperCase();
                if (dStatus === 'PENDING' || dStatus === 'PARTIAL') {
                  const dItems = (dData.items || []).map((it: any) => (it.name || '').trim().toLowerCase());
                  const isSubsetOrEqual = dItems.length > 0 && dItems.every((name: string) => 
                    paidItemNames.includes(name) || paidItemNames.some(pName => pName.includes(name) || name.includes(pName))
                  );
                  if (isSubsetOrEqual) {
                    bgBatch.update(doc(db, 'payment_requests', dupDoc.id), {
                      status: 'PAID',
                      amountPaid: dData.totalAmount || 0,
                      isPaid: true,
                      isDuplicateResolved: true,
                      updatedAt: new Date().toISOString()
                    });
                    hasUpdates = true;
                    duplicatePrIdsToClear.push(dupDoc.id);
                  }
                }
              }

              if (duplicatePrIdsToClear.length > 0) {
                setPaymentRequests(prev => prev.map(pr => 
                  duplicatePrIdsToClear.includes(pr.id) 
                    ? { ...pr, status: 'PAID', amountPaid: pr.totalAmount || 0 }
                    : pr
                ));
              }
            }

            if (hasUpdates) {
              await bgBatch.commit();
            }
          } catch (bgErr) {
            console.warn("Background queue/discharge clearance sync warning:", bgErr);
          }
        })();
      }
    } catch (e) {
      console.error("Error processing payment in Firebase transaction: ", e);
      showNotification("Échec de la transaction : aucune modification n'a été enregistrée.", 'error');
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: "L'encaissement a échoué. Aucun changement n'a été effectué.", type: 'error' }
      }));
    } finally {
      setIsProcessing(false);
    }
  };

  const getTxAmount = (tx: any) => {
    // Total amount credited to the invoice
    if (tx.montantPaye !== undefined && tx.montantPaye !== null) {
      return (tx.montantPaye || 0) - (tx.surplusGenere || 0) - (tx.monnaieRendue || 0) + (tx.avoirUtilise || 0);
    }
    return Number(tx.totalAmount ?? tx.netAPayer ?? tx.amountPaid ?? tx.amount ?? 0);
  };

  const getTxPatientName = (tx: any) => {
    const pId = tx.patientId || '';
    const resolvedPatient = patientsMap.get(pId);
    if (resolvedPatient) {
      return formatPatientFullName(resolvedPatient, tx.patientName);
    }
    if (tx.patientName) return formatPatientFullName(null, tx.patientName);
    const pr = paymentRequests.find(p => p.id === tx.paymentRequestId);
    if (pr) {
      const prPatient = patientsMap.get(pr.patientId);
      return formatPatientFullName(prPatient, pr.patientName);
    }
    return 'Patient Anonyme / Non renseigné';
  };

  const formatCashierReceipt = (tx: any): PrintableReceiptData => {
    const rawDate = tx.date || (tx as any).createdAt;
    const d = rawDate ? new Date(rawDate) : new Date();
    const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('fr-FR') : new Date().toLocaleDateString('fr-FR');
    const timeStr = !isNaN(d.getTime()) ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';

    // Resolve itemized prestations from tx.lignes -> tx.items -> linked paymentRequests (for historical records)
    let rawLines: any[] = [];
    let linkedPartnerMeta: any = null;
    if (Array.isArray(tx.lignes) && tx.lignes.length > 0) {
      rawLines = tx.lignes;
    } else if (Array.isArray(tx.items) && tx.items.length > 0) {
      rawLines = tx.items;
    } else {
      const lookupIds = new Set<string>([
        ...(Array.isArray(tx.paymentRequestIds) ? tx.paymentRequestIds : []),
        ...(tx.paymentRequestId ? [tx.paymentRequestId] : []),
      ]);
      const matchedReqs = (paymentRequests || []).filter((pr) => lookupIds.has(pr.id));
      if (matchedReqs.length > 0) {
        matchedReqs.forEach((pr) => {
          const prAny: any = pr;
          if (prAny.partenaire_id && !linkedPartnerMeta) linkedPartnerMeta = prAny;
          const rPartnerAdv = Number(prAny.montant_avantage || 0);
          const rPartnerRate = Number(prAny.taux_avantage_applique || 0);
          if (Array.isArray(pr.items) && pr.items.length > 0) {
            const prGross = pr.items.reduce(
              (s: number, it: any) => s + Number(it.totalPrice ?? (Number(it.unitPrice ?? it.price ?? 0) * Number(it.quantity || 1))),
              0
            );
            pr.items.forEach((it: any, idx: number) => {
              const qty = Math.max(1, Number(it.quantity || 1));
              const grossLine = Number(it.grossTotal ?? it.totalPrice ?? (Number(it.unitPrice ?? it.price ?? 0) * qty));
              const advLine = rPartnerAdv > 0 && prGross > 0 ? Math.round((grossLine / prGross) * rPartnerAdv) : 0;
              rawLines.push({
                id: it.id || `${pr.id}-${idx}`,
                name: it.formattedLineLabel || it.name || pr.type || 'Prestation médicale',
                subLabel: it.selectedUnitLabel ? `Cond.: ${it.selectedUnitLabel}` : it.subLabel,
                quantity: qty,
                unitPrice: Number(it.unitPrice ?? it.price ?? Math.round(grossLine / qty)),
                grossTotal: grossLine,
                partnerRate: it.partnerRate ?? (advLine > 0 ? rPartnerRate : 0),
                partnerAdvantage: it.partnerAdvantage ?? advLine,
                netTotal: Math.max(0, grossLine - advLine),
                totalPrice: Math.max(0, grossLine - advLine),
                source: pr.requestingService || pr.type,
              });
            });
          } else {
            const grossLine = Number(prAny.prix_unitaire_initial || pr.totalAmount || 0);
            rawLines.push({
              id: pr.id,
              name: prAny.motif || pr.requestingService || pr.type || 'Prestation médicale',
              quantity: 1,
              unitPrice: grossLine,
              grossTotal: grossLine,
              partnerRate: rPartnerRate,
              partnerAdvantage: rPartnerAdv,
              netTotal: Math.max(0, grossLine - rPartnerAdv),
              totalPrice: Math.max(0, grossLine - rPartnerAdv),
              source: pr.requestingService || pr.type,
            });
          }
        });
      }
    }

    const items: Array<{
      id?: string;
      name: string;
      subLabel?: string;
      quantity: number;
      unitPrice: number;
      grossTotal: number;
      partnerRate?: number;
      partnerAdvantage?: number;
      netTotal: number;
      totalPrice: number;
      category?: string;
    }> = rawLines.length > 0
      ? rawLines.map((l: any, idx: number) => {
          const qty = Math.max(1, Number(l.quantite ?? l.quantity ?? 1));
          const netVal = Number(l.netTotal ?? l.montantTotal ?? l.totalPrice ?? 0);
          const advVal = Number(l.partnerAdvantage ?? l.montant_avantage ?? 0);
          const grossVal = Number(l.grossTotal ?? (advVal > 0 ? netVal + advVal : netVal));
          const unitP = Number(l.prixUnitaire ?? l.unitPrice ?? Math.round(grossVal / qty));
          return {
            id: l.id || `item-${idx}`,
            name: l.libelle || l.designation || l.name || 'Prestation médicale',
            subLabel: l.subLabel || (l.selectedUnitLabel ? `Cond.: ${l.selectedUnitLabel}` : undefined),
            quantity: qty,
            unitPrice: unitP,
            grossTotal: grossVal,
            partnerRate: Number(l.partnerRate ?? l.taux_avantage_applique ?? 0) || undefined,
            partnerAdvantage: advVal > 0 ? advVal : undefined,
            netTotal: netVal,
            totalPrice: netVal,
            category: l.source || l.category,
          };
        })
      : [{
          name: tx.description || 'Prestation médicale / Encaissement',
          quantity: 1,
          unitPrice: getTxAmount(tx),
          grossTotal: getTxAmount(tx),
          netTotal: getTxAmount(tx),
          totalPrice: getTxAmount(tx),
        }];

    const summedGross = items.reduce((s, it) => s + Number(it.grossTotal ?? it.totalPrice ?? 0), 0);
    const total = tx.totalDu !== undefined ? Number(tx.totalDu) : (tx.totalGeneral !== undefined ? Number(tx.totalGeneral) : getTxAmount(tx));
    const paid = tx.montantPaye !== undefined ? Number(tx.montantPaye) : (tx.amount !== undefined ? Number(tx.amount) : getTxAmount(tx));
    const partnerAdvTotal = Number(tx.montant_avantage ?? tx.partAssurance ?? linkedPartnerMeta?.montant_avantage ?? 0);
    const remiseAdminVal = Number(tx.remiseAdminAmount || 0);
    const totalDiscountVal = partnerAdvTotal + remiseAdminVal;
    const partnerName = tx.partenaire_nom || tx.assuranceNom || linkedPartnerMeta?.partenaire_nom || '';
    const partnerRate = Number(tx.taux_avantage_applique ?? linkedPartnerMeta?.taux_avantage_applique ?? 0);
    const partnerMode = tx.mode_avantage || tx.mode_avantage_partenaire || linkedPartnerMeta?.mode_avantage || '';
    const partnerLbl =
      partnerAdvTotal > 0
        ? `${partnerMode === 'PRISE_EN_CHARGE' ? 'Prise en charge' : 'Avantage Partenaire'}${partnerName ? ` ${partnerName}` : ''}${partnerRate > 0 ? ` (-${partnerRate}%)` : ''}`.trim()
        : '';
    const adminRemiseLbl =
      remiseAdminVal > 0
        ? `Remise Admin${tx.remiseAdminReason ? ` (${tx.remiseAdminReason})` : ''}`
        : '';
    const discountLabel = [partnerLbl, adminRemiseLbl].filter(Boolean).join(' + ') || undefined;
    const grossSubtotal = Number(tx.prix_unitaire_initial || tx.totalGeneral || summedGross || (total + totalDiscountVal));

    return {
      id: tx.id || `REC-${Date.now()}`,
      date: dateStr,
      time: timeStr,
      type: /pharmac/i.test(tx.sourceModule || '') ? 'VENTE_PHARMACIE' : 'RECU_ENCAISSEMENT',
      patientName: getTxPatientName(tx),
      patientId: tx.patientId || tx.patientNumber || tx.patientDossierNumber,
      dmeId: tx.patientDossierNumber || tx.patientId,
      patientPhone: tx.patientPhone,
      department: tx.department || tx.sourceModule || 'Caisse Centrale',
      operatorName: tx.pharmacist_name || tx.cashier_name || tx.cashierName || tx.caissierName || user?.name || 'Caissier Principal',
      operatorId: tx.pharmacist_id || tx.cashier_id || tx.cashierId || tx.user_id || user?.id,
      operatorRole: /pharmac/i.test(tx.sourceModule || '') ? 'Pharmacie Officine' : 'Caisse Centrale',
      staffRoleLabel: /pharmac/i.test(tx.sourceModule || '') ? 'Pharmacien(e)' : 'Caissier(e)',
      paymentMethod: tx.paymentMethod || 'ESPÈCES',
      items,
      subtotal: grossSubtotal,
      insuranceCoverage: totalDiscountVal,
      insuranceName: partnerName || undefined,
      discountLabel,
      previousDebt: Number(tx.detteIncluse || 0) || undefined,
      totalAmount: total,
      amountPaid: paid,
      changeGiven: Number(tx.monnaieRendue || 0),
      creditApplied: Number(tx.avoirUtilise || 0),
      newDebt: Number(tx.detteCreee || 0),
      newAdvance: Number(tx.surplusGenere || 0),
      isPaid: true
    };
  };

  return (
    <div className={`h-screen md:h-[calc(100vh-8px)] flex flex-col overflow-hidden p-3 sm:p-5 font-sans ${theme === 'dark' ? 'bg-transparent text-zinc-100' : 'bg-transparent text-slate-900'}`}>
      {/* Notifications Toast */}
      {notification && (
        <div className={`fixed top-5 right-5 z-[200] px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-top-5 transition-all ${
          notification.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        }`}>
          {notification.type === 'success' ? <CheckCircle2 size={18} /> : <X size={18} />}
          <p className="font-bold text-xs">{notification.message}</p>
        </div>
      )}

      <MicroHeader
        icon={CreditCard}
        breadcrumbs={[
          { label: 'Caisse', onClick: () => setActiveTab('dashboard') },
          { 
            label: activeTab === 'dashboard' ? 'Tableau de Bord' :
                   activeTab === 'facturation' ? 'Facturation' : 
                   activeTab === 'pending' ? 'En Attente' : 
                   activeTab === 'pharmacy_tickets' ? 'Tickets Pharmacie' :
                   activeTab === 'dettes' ? 'Gestion des Dettes' : 'Historique Transactions',
            active: true
          }
        ]}
        onHomeClick={onBackToDashboard}
        onBackClick={activeTab !== 'dashboard' ? () => setActiveTab('dashboard') : undefined}
        user={{ name: user?.name || 'Caissier' }}
        theme={theme}
        actions={
          <div className="flex items-center gap-2">
            <div className="hidden md:flex items-center gap-1.5 overflow-x-auto">
              {[
                { id: 'dashboard', label: 'Dashboard', guideTitle: 'Tableau de Bord Caisse', guideDesc: 'État du shift actif, recettes du jour, factures en attente et dettes patients.' },
                { id: 'facturation', label: 'Facturation', guideTitle: 'Facturation Directe & Actes', guideDesc: 'Crée et encaisse directement une facture pour consultations, soins, labo ou prestations.' },
                { id: 'pending', label: `Attente (${pendingRequestsSorted.length})`, guideTitle: 'Factures en Attente d’Encaissement', guideDesc: 'Dossiers transmis par l’Accueil, les Consultations, le Labo et la Pharmacie en attente de règlement.' },
                { id: 'pharmacy_tickets', label: `🖨️ Tickets Pharmacie (${unprintedPharmacyCount})`, guideTitle: 'File d’Impression Tickets Pharmacie', guideDesc: 'Tickets 80mm des ventes et délivrances Pharmacie à imprimer sur l’imprimante de Caisse.' },
                { id: 'dettes', label: `Dettes (${activeDebtsCount})`, guideTitle: 'Gestion des Dettes & Impayés', guideDesc: 'Suivi des soldes restants dus par les patients avec encaissement partiel ou total.' },
                { id: 'daily', label: 'Historique Transactions', guideTitle: 'Historique des Transactions & Reçus', guideDesc: 'Historique complet des transactions encaissées avec réimpression des reçus et arrêtés.' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  data-guide-title={tab.guideTitle}
                  data-guide-desc={tab.guideDesc}
                  className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-all cursor-pointer ${
                    activeTab === tab.id
                      ? tab.id === 'dettes'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : tab.id === 'pending'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-blue-600 text-white shadow-xs'
                      : theme === 'dark'
                      ? 'bg-slate-800/80 border border-slate-700/80 text-slate-300 hover:bg-slate-800'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeSession ? (
              <div
                data-guide-title="Shift de Caisse Actif"
                data-guide-desc="Affiche le fond de caisse ouvert. Cliquez sur Clôturer pour compter la caisse et générer le bordereau officiel."
                className={`flex items-center gap-2 px-2.5 py-1 rounded-xl border ${
                theme === 'dark' ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-emerald-50 border-emerald-200'
              }`}>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className={`text-xs font-bold tabular-nums ${theme === 'dark' ? 'text-emerald-400' : 'text-emerald-700'}`}>
                  Ouverte ({activeSession.initialFloat.toLocaleString()} F)
                </span>
                <button
                  onClick={() => { setActualCashInput(''); setShowCloseSessionModal(true); }}
                  className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-[11px] rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Lock size={11} /> Clôturer
                </button>
              </div>
            ) : (
              <div
                data-guide-title="Ouverture de Caisse"
                data-guide-desc="Démarrez votre prise de poste en saisissant le fond de caisse initial afin d'autoriser les encaissements."
                className={`flex items-center gap-2 px-2.5 py-1 rounded-xl border ${
                theme === 'dark' ? 'bg-amber-500/10 border-amber-500/30' : 'bg-amber-50 border-amber-200'
              }`}>
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                <span className={`text-xs font-bold ${theme === 'dark' ? 'text-amber-400' : 'text-amber-700'}`}>Fermée</span>
                <button
                  onClick={() => setShowOpenSessionModal(true)}
                  className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Unlock size={11} /> Ouvrir
                </button>
              </div>
            )}
          </div>
        }
      />

      <main className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          {/* Active Session Status / Quick Shift Management Hero */}
          <div
            data-guide-title="Bandeau de Prise de Poste Caisse"
            data-guide-desc="Résumé en temps réel de votre session de caisse active, de l'agent connecté et des totaux encaissés."
            className={`p-6 rounded-[28px] border transition-all ${
            activeSession 
              ? 'bg-gradient-to-r from-emerald-950/90 via-slate-900 to-slate-900 text-white border-emerald-500/40 shadow-xl' 
              : 'bg-gradient-to-r from-amber-950/90 via-slate-900 to-slate-900 text-white border-amber-500/40 shadow-xl'
          }`}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  {activeSession ? (
                    <span className="inline-flex items-center gap-2 px-3 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded-full text-xs font-black uppercase tracking-wider">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Session Caisse Active
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-2 px-3 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-full text-xs font-black uppercase tracking-wider">
                      <Lock size={12} className="text-amber-400" />
                      Session Fermée (Prise de Poste Requise)
                    </span>
                  )}
                  {activeSession && (
                    <span className="font-mono text-xs text-slate-400 font-bold">
                      ID: {activeSession.id}
                    </span>
                  )}
                </div>
                <h2 className="text-2xl font-black tracking-tight">
                  {activeSession ? (
                    <>Shift actif : <span className="text-emerald-400">{activeSession.cashierName || user.name}</span></>
                  ) : (
                    <>Caisse Centrale Prête pour Prise de Poste</>
                  )}
                </h2>
                <p className="text-xs text-slate-300 font-medium max-w-2xl leading-relaxed">
                  {activeSession ? (
                    <>
                      Ouverte à <strong className="text-white">{formatDateTime(activeSession.openedAt)}</strong> avec un fond initial de <strong className="text-emerald-400">{(activeSession.initialFloat || 0).toLocaleString()} {establishment.currency}</strong>. Tous les encaissements et règlements validés sont automatiquement liés à cette session.
                    </>
                  ) : (
                    <>
                      Aucun encaissement ne peut être validé tant que la session de caisse n'est pas ouverte. Ouvrez une session pour comptabiliser les encaissements, facturations et règlements de dettes.
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {activeSession ? (
                  <>
                    <button
                      onClick={() => setActiveTab('facturation')}
                      className="px-5 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer shadow-lg shadow-emerald-600/30"
                    >
                      <Calculator size={16} /> Encaisser une Facture
                    </button>
                    <button
                      onClick={() => { setActualCashInput(''); setShowCloseSessionModal(true); }}
                      className="px-5 py-3 bg-rose-600 hover:bg-rose-500 text-white rounded-2xl text-xs font-black transition-all flex items-center gap-2 cursor-pointer shadow-lg shadow-rose-600/30"
                    >
                      <Lock size={16} /> Clôturer la Session
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setShowOpenSessionModal(true)}
                    className="px-6 py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-sm font-black transition-all flex items-center gap-2 cursor-pointer shadow-xl shadow-emerald-600/30"
                  >
                    <Unlock size={18} /> Ouvrir une Session de Caisse
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* ULTRA-COMPACT CAISSE KPI DASHBOARD */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card 1: Recettes Session / Statut Caisse */}
            <div
              id="caisse-kpi-recettes"
              onClick={activeSession ? () => setActiveTab('daily') : () => setShowOpenSessionModal(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  activeSession ? setActiveTab('daily') : setShowOpenSessionModal(true);
                }
              }}
              className="p-3 bg-white rounded-2xl border border-slate-200/80 hover:border-emerald-400 hover:shadow-xs hover:bg-emerald-50/20 transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <div className={`w-8 h-8 rounded-xl ${activeSession ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'} flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform`}>
                    <Landmark size={15} />
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
                    {activeSession ? "Recettes Session" : "Statut Caisse"}
                  </span>
                </div>
                <ArrowUpRight size={13} className="text-slate-300 group-hover:text-emerald-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>
              <div className="mt-1">
                <div className="text-lg font-black text-slate-900 font-mono tracking-tight leading-tight truncate">
                  {activeSession 
                    ? shiftTotals.totalCollected.toLocaleString() + ' ' + establishment.currency
                    : "Fermée"}
                </div>
                <p className="text-[10px] font-semibold text-slate-500 truncate mt-0.5">
                  {activeSession 
                    ? `${sessionTransactions.length} paiement(s) validé(s)${shiftTotals.totalMobileMoney > 0 ? ` • MoMo: ${shiftTotals.totalMobileMoney.toLocaleString()} F` : ''}` 
                    : "Cliquer pour ouvrir la caisse"}
                </p>
              </div>
            </div>

            {/* Card 2: Espèces au Tiroir / Fond de Caisse */}
            <div
              id="caisse-kpi-tiroir"
              onClick={() => activeSession ? setShowCloseSessionModal(true) : setShowOpenSessionModal(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  activeSession ? setShowCloseSessionModal(true) : setShowOpenSessionModal(true);
                }
              }}
              className="p-3 bg-white rounded-2xl border border-slate-200/80 hover:border-blue-400 hover:shadow-xs hover:bg-blue-50/20 transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                    <Wallet size={15} />
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
                    {activeSession ? "Espèces au Tiroir" : "Fond de Caisse"}
                  </span>
                </div>
                <ArrowUpRight size={13} className="text-slate-300 group-hover:text-blue-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>
              <div className="mt-1">
                <div className="text-lg font-black text-slate-900 font-mono tracking-tight leading-tight truncate">
                  {activeSession 
                    ? ((activeSession.initialFloat || 0) + shiftTotals.totalCash).toLocaleString() + ' ' + establishment.currency
                    : "0 " + establishment.currency}
                </div>
                <p className="text-[10px] font-semibold text-slate-500 truncate mt-0.5">
                  {activeSession 
                    ? `Fond: ${(activeSession.initialFloat || 0).toLocaleString()} F • Espèces: ${shiftTotals.totalCash.toLocaleString()} F`
                    : "Aucun tiroir ouvert"}
                </p>
              </div>
            </div>

            {/* Card 3: Factures en Attente */}
            <div
              id="caisse-kpi-attente"
              onClick={() => setActiveTab('pending')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('pending');
                }
              }}
              className="p-3 bg-white rounded-2xl border border-slate-200/80 hover:border-rose-400 hover:shadow-xs hover:bg-rose-50/20 transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform">
                    <Clock size={15} />
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
                    Factures en Attente
                  </span>
                </div>
                <ArrowUpRight size={13} className="text-slate-300 group-hover:text-rose-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>
              <div className="mt-1">
                <div className="text-lg font-black text-rose-600 font-mono tracking-tight leading-tight truncate">
                  {pendingRequestsSorted.length.toString().padStart(2, '0')}
                </div>
                <p className="text-[10px] font-semibold text-slate-500 truncate mt-0.5">
                  Demandes prêtes à régler
                </p>
              </div>
            </div>

            {/* Card 4: Dettes & Créances */}
            <div
              id="caisse-kpi-dettes"
              onClick={() => setActiveTab('dettes')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('dettes');
                }
              }}
              className="p-3 bg-white rounded-2xl border border-slate-200/80 hover:border-amber-400 hover:shadow-xs hover:bg-amber-50/20 transition-all cursor-pointer group flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform">
                    <AlertCircle size={15} />
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
                    Dettes & Créances
                  </span>
                </div>
                <ArrowUpRight size={13} className="text-slate-300 group-hover:text-amber-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>
              <div className="mt-1">
                <div className="text-lg font-black text-amber-600 font-mono tracking-tight leading-tight truncate">
                  {totalActiveDebt.toLocaleString()} <span className="text-xs font-bold text-slate-500">{establishment.currency}</span>
                </div>
                <p className="text-[10px] font-semibold text-slate-500 truncate mt-0.5">
                  {activeDebtsCount} créance(s) en cours
                </p>
              </div>
            </div>
          </div>

          {/* Real Transactions Table for Dashboard */}
          <div className="bg-white rounded-[32px] border border-slate-200/60 shadow-sm overflow-hidden">
            <div className="p-8 border-b border-slate-100 flex justify-between items-center">
              <div>
                <h3 className="text-xl font-black text-slate-900">5 Dernières Transactions</h3>
                <p className="text-sm text-slate-500 font-medium">Flux financier récent (5 dernières opérations)</p>
              </div>
              <button 
                onClick={() => setActiveTab('daily')}
                className="px-4 py-2 bg-slate-900 text-white rounded-xl hover:bg-emerald-600 transition-colors text-xs font-bold uppercase tracking-wider flex items-center gap-2"
              >
                Voir l'historique <ArrowUpRight size={14} />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/50 text-[10px] uppercase tracking-[0.2em] text-slate-400 font-black">
                    <th className="px-8 py-4">ID Transaction</th>
                    <th className="px-8 py-4">Date & Heure</th>
                    <th className="px-8 py-4">Patient</th>
                    <th className="px-8 py-4">Mode</th>
                    <th className="px-8 py-4 text-right">Montant</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {dailyTransactionsFiltered.slice(0, 5).map(tx => (
                    <tr 
                      key={tx.id} 
                      className="hover:bg-slate-50/50 transition-colors cursor-pointer group"
                      onClick={() => setSelectedTransactionDetail(tx)}
                    >
                      <td className="px-8 py-4">
                        <span className="font-mono text-xs font-bold text-slate-400 group-hover:text-emerald-600 transition-colors">{tx.id}</span>
                      </td>
                      <td className="px-8 py-4">
                        <span className="text-sm font-bold text-slate-700 font-mono">{formatDateTime(tx.date || (tx as any).createdAt)}</span>
                      </td>
                      <td className="px-8 py-4">
                        <span className="text-sm font-black text-slate-900">{getTxPatientName(tx)}</span>
                      </td>
                      <td className="px-8 py-4">
                        <span className={`px-2 py-1 rounded text-[10px] font-black uppercase ${
                          tx.paymentMethod === 'CASH' ? 'bg-emerald-50 text-emerald-600' :
                          tx.paymentMethod === 'CARD' ? 'bg-blue-50 text-blue-600' :
                          'bg-amber-50 text-amber-600'
                        }`}>
                          {tx.paymentMethod || 'N/A'}
                        </span>
                      </td>
                      <td className="px-8 py-4 text-right">
                        <span className="text-sm font-black text-emerald-600">+{(getTxAmount(tx)).toLocaleString()} F</span>
                      </td>
                    </tr>
                  ))}
                  {dailyTransactionsFiltered.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-8 py-12 text-center text-slate-400 font-medium">
                        Aucune transaction enregistrée aujourd'hui.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {activeTab === 'facturation' && (
        <div className="bg-white rounded-[32px] border border-slate-200/60 shadow-sm overflow-hidden min-h-[calc(100vh-250px)]">
          <FacturationTool 
            user={user}
            paymentRequests={paymentRequests}
            setPaymentRequests={setPaymentRequests}
            transactions={transactionsFacturation}
            setTransactions={setTransactionsFacturation}
            avoirs={avoirsPatient}
            setAvoirs={setAvoirsPatient}
            dettes={dettesPatient}
            setDettes={setDettesPatient}
            parametres={parametresCaisse}
            activeSession={activeSession}
          />
        </div>
      )}

      {activeTab === 'pending' && (
        <div className="bg-white rounded-[32px] border border-slate-200/60 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <h3 className="font-bold text-xs uppercase tracking-[0.2em] text-slate-500 flex items-center gap-2">
                <FileText size={16} /> Demandes de paiement en attente
              </h3>
              <span className="bg-rose-100 text-rose-700 font-bold px-3 py-1 rounded-full text-xs">
                {pendingRequestsSorted.length} attente(s)
              </span>
            </div>

            <div className="relative w-full md:w-96">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input 
                type="text" 
                placeholder="Rechercher un patient ou ID..." 
                value={pendingSearchQuery}
                onChange={(e) => setPendingSearchQuery(e.target.value)}
                className="w-full pl-12 pr-4 py-3 bg-white border border-slate-200 rounded-2xl focus:ring-2 focus:ring-emerald-500 outline-none font-bold transition-all text-sm"
              />
            </div>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-[0.15em] text-slate-500 font-black border-b border-slate-200/60">
                  <th className="px-5 py-4">Patient</th>
                  <th className="px-5 py-4">Services concernés</th>
                  <th className="px-5 py-4">Factures en attente</th>
                  <th className="px-5 py-4 text-right">Total Global à Payer</th>
                  <th className="px-5 py-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groupedPendingPatients.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-20 text-center">
                      <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                        <Check size={32} className="text-emerald-500" />
                      </div>
                      <h3 className="text-xl font-black text-slate-900 mb-1">Aucune demande trouvée</h3>
                      <p className="text-sm text-slate-500">{pendingSearchQuery ? "Ajustez vos critères de recherche." : "Il n'y a aucune demande de paiement en attente."}</p>
                    </td>
                  </tr>
                ) : (
                  groupedPendingPatients.map((group) => {
                    const isExpanded = Boolean(expandedPatientKeys[group.canonicalKey]);
                    const selectedMap = selectedLineIdsByPatient[group.canonicalKey] || {};
                    const selectedReqs = group.requests.filter(r => selectedMap[r.id]);
                    const selectedSum = selectedReqs.reduce(
                      (s, r) => s + Math.max(0, Number((r as any).remainingAmount ?? ((r.totalAmount || 0) - (r.amountPaid || 0)))),
                      0
                    );

                    return (
                      <React.Fragment key={group.canonicalKey}>
                        <tr
                          onClick={() =>
                            setExpandedPatientKeys(prev => ({
                              ...prev,
                              [group.canonicalKey]: !prev[group.canonicalKey],
                            }))
                          }
                          className="hover:bg-slate-50/90 transition-colors cursor-pointer group"
                        >
                          <td className="px-5 py-4">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-black text-sm text-slate-900">{group.patientName}</span>
                              {group.isCreditBlocked && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-black text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                                  <Lock size={10} /> Crédit Bloqué
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-medium text-slate-400 font-mono">
                              ID: {group.patientId} • {formatDateTime(group.latestCreatedAt)}
                            </div>
                          </td>
                          <td className="px-5 py-4">
                            <div className="flex flex-wrap gap-1.5">
                              {group.modules.map((mod) => (
                                <span
                                  key={mod}
                                  className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider bg-blue-50 text-blue-700 border border-blue-200"
                                >
                                  {mod}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-5 py-4">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold">
                              {group.requests.length} facture{group.requests.length > 1 ? 's' : ''}
                              <span className="text-[10px] text-blue-600 underline ml-1">
                                {isExpanded ? 'Masquer' : 'Voir détail'}
                              </span>
                            </span>
                          </td>
                          <td className="px-5 py-4 text-right whitespace-nowrap">
                            <span className="font-black text-base text-rose-600 font-mono">
                              {group.totalGlobal.toLocaleString()} {establishment.currency}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleOpenGroupCheckout(group.requests, group)}
                                disabled={isProcessing}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider shadow-sm transition-all inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <CreditCard size={14} />
                                Tout Encaisser
                              </button>
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (() => {
                          const isHospiReq = (pr: any) =>
                            Boolean(pr.hospitalisation_id) ||
                            pr.sourceModule === 'Inpatient' ||
                            /hospitalis/i.test(String(pr.requestingService || pr.type || ''));
                          const hospiReqs = group.requests.filter(isHospiReq);
                          const outpatientReqs = group.requests.filter((r) => !isHospiReq(r));
                          const hospiTotal = hospiReqs.reduce(
                            (sum, r) => sum + Math.max(0, Number((r as any).remainingAmount ?? ((r.totalAmount || 0) - (r.amountPaid || 0)))),
                            0
                          );
                          const selectedHospiReqs = hospiReqs.filter((r) => Boolean(selectedMap[r.id]));
                          const selectedHospiSum = selectedHospiReqs.reduce(
                            (sum, r) => sum + Math.max(0, Number((r as any).remainingAmount ?? ((r.totalAmount || 0) - (r.amountPaid || 0)))),
                            0
                          );
                          const selectedOutpatientReqs = outpatientReqs.filter((r) => Boolean(selectedMap[r.id]));
                          const selectedOutpatientSum = selectedOutpatientReqs.reduce(
                            (sum, r) => sum + Math.max(0, Number((r as any).remainingAmount ?? ((r.totalAmount || 0) - (r.amountPaid || 0)))),
                            0
                          );
                          const hospiRoomLabel = (() => {
                            const withLoc = hospiReqs.find((r: any) => r.roomName || r.bedName || r.locationBadge) as any;
                            if (!withLoc) return '';
                            if (withLoc.roomName || withLoc.bedName) {
                              return `${withLoc.roomName || 'Chambre'} / ${withLoc.bedName || 'Lit'}`;
                            }
                            return String(withLoc.locationBadge || '');
                          })();

                          const renderLineRow = (pr: PaymentRequest) => {
                            const rem = Math.max(0, Number((pr as any).remainingAmount ?? ((pr.totalAmount || 0) - (pr.amountPaid || 0))));
                            const isChecked = Boolean(selectedMap[pr.id]);
                            const itemsLabel = (pr.items || []).map((i: any) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`).join(', ') || pr.type;
                            return (
                              <div key={pr.id} className="py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
                                <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() =>
                                      setSelectedLineIdsByPatient(prev => ({
                                        ...prev,
                                        [group.canonicalKey]: {
                                          ...(prev[group.canonicalKey] || {}),
                                          [pr.id]: !isChecked,
                                        },
                                      }))
                                    }
                                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                  />
                                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                                    {pr.type || pr.sourceModule || 'CAISSE'}
                                  </span>
                                  <span className="font-bold text-slate-800 truncate">{itemsLabel}</span>
                                </label>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <span className="font-mono font-black text-slate-900">
                                    {rem.toLocaleString()} {establishment.currency}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={() => handleOpenPayment(pr)}
                                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50"
                                  >
                                    Payer ce soin
                                  </button>
                                </div>
                              </div>
                            );
                          };

                          return (
                            <tr className="bg-slate-50/70">
                              <td colSpan={5} className="px-5 py-3.5 space-y-3">
                                {/* SECTION A: ISOLATED HOSPITALISATION GENERAL BILL (Facture Générale d'Hospitalisation) */}
                                {hospiReqs.length > 0 && (
                                  <div className="bg-indigo-50/50 rounded-2xl border-2 border-indigo-200 p-3.5 space-y-2.5 shadow-2xs">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/70 pb-2">
                                      <div>
                                        <span className="text-xs font-black uppercase tracking-wider text-indigo-950 block">
                                          Facture Générale d&apos;Hospitalisation{hospiRoomLabel ? ` — ${hospiRoomLabel}` : ''} ({hospiReqs.length} ligne{hospiReqs.length > 1 ? 's' : ''})
                                        </span>
                                        <span className="text-[10.5px] font-semibold text-indigo-700">
                                          Cochez un ou plusieurs soins pour un paiement sélectif, ou réglez toute l&apos;hospitalisation.
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2">
                                        {selectedHospiReqs.length > 0 && (
                                          <button
                                            type="button"
                                            onClick={() => handleOpenGroupCheckout(selectedHospiReqs, group)}
                                            disabled={isProcessing}
                                            className="px-3 py-1.5 bg-slate-900 hover:bg-indigo-700 text-white rounded-xl text-[10.5px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                                          >
                                            <CheckCircle2 size={12} />
                                            Payer la sélection ({selectedHospiSum.toLocaleString()} {establishment.currency})
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => handleOpenGroupCheckout(hospiReqs, group)}
                                          disabled={isProcessing}
                                          className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[10.5px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                                        >
                                          <CreditCard size={12} />
                                          Tout régler — Hospitalisation ({hospiTotal.toLocaleString()} {establishment.currency})
                                        </button>
                                      </div>
                                    </div>
                                    <div className="bg-white rounded-xl border border-indigo-100 px-3 divide-y divide-slate-100">
                                      {hospiReqs.map(renderLineRow)}
                                    </div>
                                  </div>
                                )}

                                {/* SECTION B: NON-HOSPITALISATION / OUTPATIENT CHARGES */}
                                {outpatientReqs.length > 0 && (
                                  <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5 shadow-2xs">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                                      <span className="text-xs font-black uppercase tracking-wider text-slate-700">
                                        {hospiReqs.length > 0 ? 'Autres Prestations (Ambulatoire / Consultation / Labo / Pharma)' : 'Détail unifié des prestations impayées'} ({outpatientReqs.length})
                                      </span>
                                      {selectedOutpatientReqs.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenGroupCheckout(selectedOutpatientReqs, group)}
                                          disabled={isProcessing}
                                          className="px-3 py-1.5 bg-slate-900 hover:bg-emerald-600 text-white rounded-xl text-[10.5px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                                        >
                                          <CheckCircle2 size={12} />
                                          Payer la sélection ({selectedOutpatientSum.toLocaleString()} {establishment.currency})
                                        </button>
                                      )}
                                    </div>
                                    <div className="divide-y divide-slate-100">
                                      {outpatientReqs.map(renderLineRow)}
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })()}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Non-intrusive incoming Pharmacy Ticket banner */}
      {incomingPharmacyBanner && (
        <div className="mb-3 px-4 py-2.5 rounded-2xl bg-teal-50 border border-teal-200 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="px-2 py-0.5 rounded-full bg-teal-600 text-white font-black uppercase text-[10px]">
              Nouveau Ticket Pharmacie
            </span>
            <span className="font-mono font-black text-slate-900">#{incomingPharmacyBanner.id}</span>
            <span className="font-semibold text-slate-700">
              — {incomingPharmacyBanner.patientName || 'Vente Directe'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActivePharmacyTicket(incomingPharmacyBanner);
                setIncomingPharmacyBanner(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black cursor-pointer"
            >
              <Printer size={13} />
              <span>Imprimer (80mm)</span>
            </button>
            <button
              type="button"
              onClick={() => setIncomingPharmacyBanner(null)}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'pharmacy_tickets' && (
        <TicketsPharmacieQueue
          tickets={pharmacyTickets}
          currency={establishment.currency || 'FCFA'}
          onPrintTicket={(ticket) => setActivePharmacyTicket(ticket)}
        />
      )}

      {activeTab === 'daily' && (
        <div className="bg-white rounded-[32px] border border-slate-200/60 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-100 bg-slate-50/50 flex flex-col gap-6">
            <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
              <div>
                <h3 className="font-bold text-xs uppercase tracking-[0.2em] text-slate-500 flex items-center gap-2">
                  <Landmark size={16} />
                  {dailyPeriodFilter === 'ALL'
                    ? 'Journal Général des Transactions'
                    : dailyPeriodFilter === 'TODAY'
                    ? "Journal des Transactions d'Aujourd'hui"
                    : dailyPeriodFilter === 'YESTERDAY'
                    ? "Journal des Transactions d'Hier"
                    : dailyPeriodFilter === 'WEEK'
                    ? 'Transactions — 7 Derniers Jours'
                    : dailyPeriodFilter === 'MONTH'
                    ? 'Transactions — Mois en Cours'
                    : `Transactions du ${dailyCustomDate.split('-').reverse().join('/')}`}
                  <span className="ml-1 px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[10px] font-black">
                    {dailyTransactionsFiltered.length}
                  </span>
                </h3>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  {[
                    { id: 'ALL', label: 'Toutes' },
                    { id: 'TODAY', label: "Aujourd'hui" },
                    { id: 'YESTERDAY', label: 'Hier' },
                    { id: 'WEEK', label: '7 jours' },
                    { id: 'MONTH', label: 'Ce mois' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setDailyPeriodFilter(p.id as any)}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                        dailyPeriodFilter === p.id
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1">
                    <Calendar size={13} className="text-slate-400" />
                    <input
                      type="date"
                      value={dailyCustomDate}
                      onChange={(e) => {
                        setDailyCustomDate(e.target.value);
                        setDailyPeriodFilter('CUSTOM');
                      }}
                      title="Filtrer par date précise"
                      className="text-[11px] font-bold text-slate-700 outline-none bg-transparent cursor-pointer"
                    />
                  </div>
                </div>
              </div>
              <div className="text-left sm:text-right bg-emerald-50 px-6 py-3 rounded-2xl border border-emerald-100 shrink-0">
                <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest mb-1">Total Encaissé</p>
                <p className="font-black text-2xl text-emerald-700">{(dailyTransactionsFiltered.reduce((sum, tx) => sum + (getTxAmount(tx)), 0)).toLocaleString()} <span className="text-sm">{establishment.currency}</span></p>
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-4">
              <div className="relative flex-1">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input 
                  type="text" 
                  placeholder="Rechercher par ID, caissier, patient..." 
                  value={dailySearchQuery}
                  onChange={(e) => setDailySearchQuery(e.target.value)}
                  className="w-full pl-12 pr-4 py-3 bg-white border border-slate-200 rounded-2xl focus:ring-2 focus:ring-emerald-500 outline-none font-bold transition-all text-sm"
                />
              </div>
              <div className="flex gap-2 overflow-x-auto pb-2 md:pb-0">
                {['ALL', 'CASH', 'CARD', 'MOBILE_MONEY'].map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setDailyFilterMethod(mode)}
                    className={`px-4 py-3 rounded-2xl text-xs font-bold border transition-all whitespace-nowrap ${
                      dailyFilterMethod === mode 
                      ? 'bg-slate-900 text-white border-slate-900 shadow-lg' 
                      : 'bg-white text-slate-500 border-slate-100 hover:border-slate-300'
                    }`}
                  >
                    {mode === 'ALL' ? 'Toutes les méthodes' : mode === 'CASH' ? 'Espèces' : mode === 'CARD' ? 'Carte' : 'Mobile'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-[0.15em] text-slate-500 font-black border-b border-slate-200/60">
                  <th className="px-6 py-4">Date & Heure</th>
                  <th className="px-6 py-4">ID Transaction</th>
                  <th className="px-6 py-4">Patient</th>
                  <th className="px-6 py-4">Caissier</th>
                  <th className="px-6 py-4">Mode</th>
                  <th className="px-6 py-4 text-right">Montant</th>
                  <th className="px-6 py-4 text-center">Reçu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dailyTransactionsFiltered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-20 text-center">
                      <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                        <Wallet size={32} className="text-slate-400" />
                      </div>
                      <h3 className="text-xl font-black text-slate-900 mb-1">Aucun mouvement trouvé</h3>
                      <p className="text-sm text-slate-500">{dailySearchQuery || dailyFilterMethod !== 'ALL' || dailyPeriodFilter !== 'ALL' ? "Ajustez vos filtres de date ou de recherche." : "Aucun encaissement enregistré pour le moment."}</p>
                    </td>
                  </tr>
                ) : (
                  dailyTransactionsFiltered.map((tx) => (
                    <tr 
                      key={tx.id} 
                      className="hover:bg-slate-50/80 transition-colors cursor-pointer group"
                      onClick={() => setSelectedTransactionDetail(tx)}
                    >
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <Calendar size={14} className="text-emerald-600 shrink-0" />
                          <span className="font-mono text-xs font-bold text-slate-800 bg-emerald-50/80 border border-emerald-100 px-2.5 py-1 rounded-lg">
                            {formatDateTime(tx.date || (tx as any).createdAt)}
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="font-mono text-xs font-bold text-slate-600 px-2 py-1 bg-slate-100 rounded-md uppercase">
                          {tx.id}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="font-black text-sm text-slate-900 group-hover:text-emerald-600 transition-colors">
                          {getTxPatientName(tx)}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="text-xs font-medium text-slate-600">
                          {tx.cashierName || (tx as any).caissierName || user.name}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider ${
                          (tx.paymentMethod || (tx as any).modePaiement) === 'CASH' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                          (tx.paymentMethod || (tx as any).modePaiement) === 'CARD' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                          'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}>
                          {tx.paymentMethod || (tx as any).modePaiement || 'ESPÈCES'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right whitespace-nowrap">
                        <span className="font-black text-sm text-emerald-600">
                          +{(getTxAmount(tx)).toLocaleString()} {establishment.currency}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button 
                          className="w-9 h-9 inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-all border border-slate-200 cursor-pointer"
                          onClick={() => setSelectedTransactionDetail(tx)}
                          title="Voir les détails / Imprimer le reçu"
                        >
                          <Printer size={16} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'dettes' && (
        <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto">
          <DebtManagement
            user={user}
            activeSession={activeSession}
            dettesPatient={dettesPatient}
            onOpenSessionRequest={() => setShowOpenSessionModal(true)}
            onPaymentProcessed={(tx) => {
              if (setCashierTransactions) {
                setCashierTransactions(prev => [tx, ...prev]);
              }
              showNotification(`Règlement de dette de ${tx.amount.toLocaleString()} FCFA validé et crédité à la session de caisse.`, 'success');
            }}
            theme={theme}
          />
        </div>
      )}

      {/* Isolated 80mm Ticket Pharmacie Print Modal (zero Caisse accounting impact) */}
      {activePharmacyTicket && (
        <PrintReceiptModal
          receipt={buildPrintableReceiptFromPharmacyTicket(
            activePharmacyTicket,
            user?.name || user?.username || 'Agent de Caisse'
          )}
          establishment={establishment}
          initialFormat="THERMAL_80MM"
          disableAutoWhatsApp
          onClose={() => setActivePharmacyTicket(null)}
          onAfterPrint={() => {
            markPharmacyTicketPrinted(activePharmacyTicket, user, activeTenantId).catch(() => {});
          }}
        />
      )}

      {/* Transaction Details Modal (Dual format: Supermarché 80mm & A4 Standard) */}
      {selectedTransactionDetail && (
        <PrintReceiptModal
          receipt={formatCashierReceipt(selectedTransactionDetail)}
          establishment={establishment}
          onClose={() => setSelectedTransactionDetail(null)}
          onAdminAdjust={
            canAdminAdjustInvoices
              ? () => {
                  const tx = selectedTransactionDetail;
                  const linkedPr = paymentRequests.find((p) => p.id === (tx as any).paymentRequestId);
                  setSelectedTransactionDetail(null);
                  setAdminAdjustTarget({
                    mode: 'transaction',
                    transaction: tx,
                    paymentRequest: linkedPr,
                  });
                }
              : undefined
          }
        />
      )}

      {/* Redesigned Elegant Encaissement Modal */}
      {showPaymentModal && selectedRequest && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-hidden animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl animate-in zoom-in-95 duration-200 border border-slate-200/90 flex flex-col max-h-[92vh] overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-emerald-600 rounded-xl shadow-xs flex items-center justify-center text-white shrink-0">
                  <Calculator size={18} />
                </div>
                <div>
                  <h2 className="text-base font-black tracking-tight text-slate-900">Encaissement de Facture</h2>
                  <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider font-mono">Demande {selectedRequest.id}</p>
                </div>
              </div>
              <button 
                onClick={() => !isProcessing && setShowPaymentModal(false)} 
                disabled={isProcessing}
                className="w-8 h-8 flex items-center justify-center hover:bg-slate-200/70 rounded-xl text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                title="Fermer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="overflow-y-auto custom-scrollbar flex-1 p-5 space-y-3.5">
              {isCreditBlocked && (
                <div className="p-3 bg-rose-50 border border-rose-300 rounded-2xl flex items-start gap-2.5 shadow-2xs animate-in fade-in">
                  <ShieldAlert className="text-rose-600 shrink-0 mt-0.5" size={18} />
                  <div className="min-w-0">
                    <p className="text-xs font-black text-rose-800 uppercase tracking-wide flex items-center gap-1.5">
                      <Lock size={12} /> Interdiction de Crédit (Comptabilité)
                    </p>
                    <p className="text-[11px] text-rose-700 mt-0.5 font-medium leading-relaxed">
                      Aucun paiement partiel ni création de dette n'est autorisé. Paiement intégral exigé ({netToPay.toLocaleString()} {establishment.currency}).
                    </p>
                  </div>
                </div>
              )}

              {/* Patient Banner */}
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[8px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Patient bénéficiaire</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-black text-sm text-slate-900 truncate">{formatPatientFullName(selectedPatientObj, selectedRequest.patientName)}</p>
                    {isCreditBlocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[8.5px] font-black bg-rose-100 text-rose-800 border border-rose-200">
                        <Lock size={9} /> Crédit Bloqué
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[9.5px] font-bold text-slate-600 bg-white px-2.5 py-1 rounded-lg border border-slate-200/80 inline-block uppercase tracking-wider shadow-2xs">
                    {selectedRequest.type} • {selectedRequest.sourceModule}
                  </span>
                </div>
              </div>

              {/* Détail des Actes & Examens Facturés */}
              {selectedRequest.items && selectedRequest.items.length > 0 && (
                <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <FileText size={13} className="text-slate-600" />
                      Détail des Actes & Examens Facturés ({selectedRequest.items.length})
                    </p>
                    {(selectedRequest.practitionerName || selectedRequest.requestedBy) && (
                      <span className="text-[10px] font-bold text-slate-500">
                        Prescripteur: <span className="text-slate-800 font-black">{selectedRequest.practitionerName || selectedRequest.requestedBy}</span>
                      </span>
                    )}
                  </div>
                  <div className="divide-y divide-slate-200/60 bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-2xs">
                    {selectedRequest.items.map((it: any, idx: number) => {
                      const itemTotal = it.totalPrice || ((it.unitPrice || 0) * (it.quantity || 1)) || 0;
                      return (
                        <div key={idx} className="px-3 py-2 flex items-center justify-between text-xs hover:bg-slate-50/60 transition-colors">
                          <div className="flex items-center gap-2 min-w-0 pr-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">{it.name || 'Acte sans libellé'}</p>
                              {it.quantity > 1 && (
                                <p className="text-[10px] text-slate-400 font-mono">
                                  Qté: {it.quantity} × {(it.unitPrice || 0).toLocaleString()} {establishment.currency}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono font-black text-slate-900">
                            {itemTotal.toLocaleString()} <span className="text-[10px] font-bold text-slate-400">{establishment.currency}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Partner / Convention Pricing Breakdown Banner */}
              {(selectedRequest as any).partenaire_id && (
                <div className="p-3 bg-indigo-50/80 rounded-2xl border border-indigo-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-black uppercase">
                      Partenaire : {(selectedRequest as any).partenaire_nom}
                    </span>
                    <span className="text-[10px] font-bold text-indigo-700">
                      {(selectedRequest as any).mode_avantage === 'PRISE_EN_CHARGE'
                        ? 'Prise en charge (Créance Partenaire)'
                        : 'Remise Directe'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
                    <span className="text-slate-600">
                      Brut : <strong>{Number((selectedRequest as any).prix_unitaire_initial || 0).toLocaleString()} {establishment.currency}</strong>
                    </span>
                    <span className="font-black text-indigo-700">
                      -{Number((selectedRequest as any).taux_avantage_applique || 0)}% (-{Number((selectedRequest as any).montant_avantage || 0).toLocaleString()} {establishment.currency})
                    </span>
                    <span className="font-black text-emerald-700">
                      Net Patient : {Number((selectedRequest as any).net_a_payer_patient ?? selectedRequest.totalAmount ?? 0).toLocaleString()} {establishment.currency}
                    </span>
                  </div>
                </div>
              )}

              {/* Amount Breakdown Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 bg-white rounded-2xl border border-slate-200 shadow-2xs">
                  <p className="text-[8.5px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Montant Facturé</p>
                  <p className="font-black text-base text-slate-900">{(selectedRequest.totalAmount || 0).toLocaleString()} <span className="text-[10px] font-bold text-slate-400">{establishment.currency}</span></p>
                </div>
                <div className="p-3 bg-rose-50/70 rounded-2xl border border-rose-100 flex justify-between items-start">
                  <div>
                    <p className="text-[8.5px] font-bold text-rose-500 uppercase tracking-wider mb-0.5">Reliquat Dû</p>
                    <p className="font-black text-base text-rose-600">{remainingDue.toLocaleString()} <span className="text-[10px] font-bold text-rose-400">{establishment.currency}</span></p>
                  </div>
                  {totalDetteEnCours > 0 && (
                    <div className="flex flex-col items-end gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <input 
                          type="checkbox" 
                          id="inc-debt-modal"
                          checked={includeExistingDebt}
                          onChange={(e) => setIncludeExistingDebt(e.target.checked)}
                          className="w-3.5 h-3.5 rounded text-rose-600 focus:ring-rose-500 border-rose-300"
                        />
                        <label htmlFor="inc-debt-modal" className="text-[9px] font-black text-rose-600 uppercase cursor-pointer tracking-tight">+ Dettes</label>
                      </div>
                      <span className="text-[8px] font-bold text-rose-400 italic">({totalDetteEnCours.toLocaleString()} F)</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Avoir Patient */}
              {totalAvoirDispo > 0 && (
                <div className="p-3 bg-emerald-50/80 rounded-2xl border border-emerald-100 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <input 
                      type="checkbox" 
                      id="use-avoir"
                      checked={useAvoir}
                      onChange={(e) => setUseAvoir(e.target.checked)}
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-emerald-300"
                    />
                    <label htmlFor="use-avoir" className="cursor-pointer">
                      <p className="text-xs font-black text-emerald-800 tracking-tight uppercase">Utiliser l'avoir disponible</p>
                      <p className="text-[9px] font-bold text-emerald-600 font-mono">SOLDE: {totalAvoirDispo.toLocaleString()} {establishment.currency}</p>
                    </label>
                  </div>
                  <div className="text-right">
                    <span className="font-black text-emerald-700 text-sm">-{montantAvoirApplique.toLocaleString()} F</span>
                  </div>
                </div>
              )}

              {/* Admin-Only Remise / Réduction Exceptionnelle */}
              {canAdminAdjustInvoices && remainingDue > 0 && (
                <div className="p-3 bg-amber-50/90 rounded-2xl border border-amber-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-amber-900 uppercase tracking-wider">
                      🏷️ Remise Admin sur Facture
                    </span>
                    <div className="inline-flex rounded-lg bg-white border border-amber-200 p-0.5 text-[10px] font-black">
                      <button
                        type="button"
                        onClick={() => setAdminRemiseMode('AMOUNT')}
                        className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                          adminRemiseMode === 'AMOUNT' ? 'bg-amber-600 text-white' : 'text-amber-800 hover:bg-amber-50'
                        }`}
                      >
                        {establishment.currency}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdminRemiseMode('PERCENT')}
                        className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                          adminRemiseMode === 'PERCENT' ? 'bg-amber-600 text-white' : 'text-amber-800 hover:bg-amber-50'
                        }`}
                      >
                        %
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={0}
                      max={adminRemiseMode === 'PERCENT' ? 100 : remainingDue}
                      placeholder={adminRemiseMode === 'PERCENT' ? 'Ex: 20 (%)' : `Ex: 2000 (${establishment.currency})`}
                      value={adminRemiseInput}
                      onChange={(e) => setAdminRemiseInput(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-black text-slate-900 outline-none focus:border-amber-500 font-mono"
                    />
                    <input
                      type="text"
                      placeholder="Motif (ex: Cas social, Geste...)"
                      value={adminRemiseReason}
                      onChange={(e) => setAdminRemiseReason(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                    />
                  </div>
                  {adminRemiseAmount > 0 && (
                    <div className="flex items-center justify-between text-[11px] font-black text-amber-800 pt-0.5">
                      <span>Réduction appliquée :</span>
                      <span className="font-mono">-{adminRemiseAmount.toLocaleString()} {establishment.currency}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Net à Encaisser Banner */}
              <div className="p-4 bg-slate-900 rounded-2xl text-white flex justify-between items-center shadow-md relative overflow-hidden">
                <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/10 rounded-full blur-xl pointer-events-none" />
                <div>
                  <p className="text-[8.5px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Net à Encaisser</p>
                  <h3 className="text-2xl font-black text-emerald-400 font-mono tracking-tight">{netToPay.toLocaleString()} <span className="text-xs font-bold text-slate-400 font-sans">{establishment.currency}</span></h3>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[8px] font-bold text-slate-400 uppercase tracking-wider mb-0.5">Total Global</p>
                  <p className="text-xs font-bold text-slate-300 font-mono">{netTotalToPay.toLocaleString()} F</p>
                </div>
              </div>

              {/* Montant Remis & Quick Presets */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center px-0.5">
                  <label className="text-[9px] font-black text-slate-500 uppercase tracking-wider">Montant remis par le patient</label>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setPaymentAmount(netToPay.toString())}
                      className="text-[9px] font-black uppercase text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded-lg border border-emerald-200 transition-colors cursor-pointer"
                    >
                      Exact ({netToPay.toLocaleString()})
                    </button>
                    {netToPay > 0 && [5000, 10000, 20000].filter(amt => amt >= netToPay && amt !== netToPay).slice(0, 2).map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setPaymentAmount(amt.toString())}
                        className="text-[9px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-1.5 py-0.5 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                      >
                        {amt.toLocaleString()} F
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative group">
                  <Wallet className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-emerald-600 transition-colors" size={18} />
                  <input 
                    type="number" 
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    placeholder="0"
                    className="w-full pl-10 pr-14 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 font-black text-lg text-slate-900 transition-all font-mono"
                    disabled={isProcessing}
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-bold text-xs text-slate-400">{establishment.currency}</span>
                </div>
              </div>

              {/* Moyen de Paiement */}
              <div className="space-y-1.5">
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-wider px-0.5">Mode de règlement</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'CASH', label: 'Espèces', icon: Banknote },
                    { id: 'CARD', label: 'Carte Bancaire', icon: CreditCard },
                    { id: 'MOBILE_MONEY', label: 'Mobile Money', icon: Smartphone }
                  ].map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPaymentMethod(id as any)}
                      disabled={isProcessing}
                      className={`py-2 px-2.5 rounded-xl font-bold text-xs transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                        paymentMethod === id 
                        ? 'bg-slate-900 text-white border-slate-900 shadow-sm' 
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <Icon size={14} className={paymentMethod === id ? 'text-emerald-400' : 'text-slate-400'} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Surplus & Reste Warnings */}
              {(surplus > 0 || resteAPayer > 0) && (
                <div className="space-y-2 animate-in fade-in slide-in-from-top-1">
                  {surplus > 0 && (
                    <div className="p-3 bg-blue-50/90 border border-blue-200 rounded-2xl space-y-2">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-blue-800 font-bold uppercase tracking-wider text-[9px]">
                          Monnaie à rendre (Surplus)
                        </span>
                        <span className="font-black text-sm text-blue-900 font-mono">+{surplus.toLocaleString()} {establishment.currency}</span>
                      </div>
                      
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSurplusAction('RENDRE')}
                          className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                            surplusAction === 'RENDRE' 
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs' 
                              : 'bg-white text-blue-600 border-blue-200 hover:bg-blue-50'
                          }`}
                        >
                          Rendre Monnaie
                        </button>
                        <button
                          type="button"
                          disabled={isLambdaPatient}
                          onClick={() => !isLambdaPatient && setSurplusAction('AVANCE')}
                          title={isLambdaPatient ? "Avance verrouillée pour les patients Lambda" : "Mettre le surplus en avoir patient"}
                          className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all ${
                            isLambdaPatient
                              ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                              : surplusAction === 'AVANCE' 
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs cursor-pointer' 
                                : 'bg-white text-emerald-600 border-emerald-200 hover:bg-emerald-50 cursor-pointer'
                          }`}
                        >
                          {isLambdaPatient ? '🔒 Avance (Lambda)' : 'Mettre en Avoir'}
                        </button>
                      </div>
                      {!surplusAction && (
                        <p className="text-[9px] text-blue-600 font-semibold italic text-center animate-pulse">Choisissez l'affectation du surplus</p>
                      )}
                    </div>
                  )}

                  {resteAPayer > 0 && remis > 0 && (
                    isLambdaPatient ? (
                      <button
                        type="button"
                        onClick={() => setShowLambdaModal(true)}
                        className="w-full p-2.5 rounded-xl flex justify-between items-center text-xs bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 transition-colors cursor-pointer"
                        title="Les patients Lambda ne peuvent pas avoir de dette. Cliquez pour convertir en Patient Enregistré."
                      >
                        <div className="flex items-center gap-1.5 text-left">
                          <Lock size={14} className="text-amber-600 shrink-0" />
                          <span className="text-[9px] font-black uppercase tracking-wider">
                            Mettre en Dette (Verrouillé — Patient Lambda)
                          </span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-amber-600 text-white text-[9px] font-black uppercase">
                          Convertir ({resteAPayer.toLocaleString()} F)
                        </span>
                      </button>
                    ) : (
                      <div className={`p-2.5 rounded-xl flex justify-between items-center text-xs ${
                        isCreditBlocked ? 'bg-rose-100 border border-rose-300 text-rose-900' : 'bg-rose-50 border border-rose-100 text-rose-700'
                      }`}>
                        <div className="flex items-center gap-1.5">
                          {isCreditBlocked && <Lock size={14} className="text-rose-600 shrink-0" />}
                          <span className="text-[9px] font-black uppercase tracking-wider">
                            {isCreditBlocked ? 'Reste non autorisé (Crédit bloqué)' : 'Reste à payer (Dette)'}
                          </span>
                        </div>
                        <span className="font-black text-sm text-rose-700 font-mono">{resteAPayer.toLocaleString()} F</span>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Modal Sticky Footer */}
            <div className="p-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div>
                {canAdminAdjustInvoices && !(selectedRequest as any).isAggregatedGroup && (
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      const prToAdjust = selectedRequest;
                      setShowPaymentModal(false);
                      setAdminAdjustTarget({
                        mode: 'payment_request',
                        paymentRequest: prToAdjust,
                      });
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 font-black text-xs transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Admin : Annuler la facture ou retirer des articles individuels"
                  >
                    <RotateCcw size={13} />
                    <span>Annuler / Retirer articles</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowPaymentModal(false)}
                disabled={isProcessing}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer"
              >
                Fermer
              </button>
              <button 
                onClick={processPayment}
                disabled={(!paymentAmount && !useAvoir) || isProcessing || (isCreditBlocked && resteAPayer > 0) || (isLambdaPatient && resteAPayer > 0)}
                className={`py-2.5 px-5 rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm ${
                  (isCreditBlocked || isLambdaPatient) && resteAPayer > 0
                    ? 'bg-rose-600 text-white cursor-not-allowed opacity-90'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20 disabled:opacity-50 disabled:cursor-not-allowed'
                }`}
              >
                {isProcessing ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Traitement...</span>
                  </>
                ) : (isCreditBlocked || isLambdaPatient) && resteAPayer > 0 ? (
                  <>
                    <Lock size={14} />
                    <span>{isLambdaPatient ? 'Paiement intégral requis (Lambda)' : 'Paiement intégral requis'}</span>
                  </>
                ) : (
                  <>
                    <span>Valider l'encaissement</span>
                    <ArrowUpRight size={16} />
                  </>
                )}
              </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <LambdaConversionModal
        isOpen={showLambdaModal}
        onClose={() => setShowLambdaModal(false)}
        patient={selectedPatientObj}
        patientId={selectedRequest?.patientId}
        patientName={selectedRequest?.patientName}
        user={user}
        establishment={establishment}
        onConverted={async (updatedPatient) => {
          if (selectedRequest) {
            const fullName = `${updatedPatient.firstName} ${updatedPatient.lastName}`.trim();
            setSelectedRequest(prev => prev ? { ...prev, patientId: updatedPatient.id, patientName: fullName } : null);
            try {
              await updateDoc(doc(db, 'payment_requests', selectedRequest.id), sanitizeData({
                patientId: updatedPatient.id,
                patientName: fullName
              })).catch(() => {});
            } catch {}
          }
          showNotification(`✓ Patient converti en Enregistré (${updatedPatient.firstName} ${updatedPatient.lastName}). La mise en dette est maintenant autorisée.`, 'success');
        }}
      />
      {/* Modal 1: Open Session (Anti-Fraud: Fond initial alloué par le superviseur, fixe et verrouillé) */}
      {showOpenSessionModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[150] flex items-center justify-center p-4">
          <div className="bg-white rounded-[32px] max-w-lg w-full p-8 shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-center pb-6 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-emerald-50 text-emerald-600 rounded-2xl">
                  <Unlock size={24} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-900">Ouverture de Session Caisse</h3>
                  <p className="text-xs text-slate-500 font-medium">Prise de poste caissier & allocation superviseur</p>
                </div>
              </div>
              <button onClick={() => setShowOpenSessionModal(false)} className="p-2 hover:bg-slate-100 rounded-full text-slate-400">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-6 py-6">
              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-100 space-y-3">
                <div className="flex justify-between text-xs font-bold text-slate-500">
                  <span>Caissier :</span>
                  <span className="text-slate-900 font-black">{user.name}</span>
                </div>
                <div className="flex justify-between text-xs font-bold text-slate-500">
                  <span>Horodatage d'ouverture :</span>
                  <span className="text-slate-900 font-mono font-bold">{formatDateTime(new Date())}</span>
                </div>
                <div className="flex justify-between text-xs font-bold text-slate-500 pt-2 border-t border-slate-200/60">
                  <span>Périmètre comptable :</span>
                  <span className="text-emerald-700 font-bold">Session Caisse Journalière Active</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
                  Fond de Caisse Initial (Espèces au tiroir)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    value={initialFloatInput}
                    onChange={(e) => setInitialFloatInput(e.target.value)}
                    placeholder="0"
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl font-black text-xl text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:bg-white outline-none transition-all"
                  />
                  <span className="absolute right-5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                    {establishment.currency}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Initialisé à 0 {establishment.currency} par défaut — modifiable si un fond de caisse initial est alloué au tiroir.
                </p>
              </div>

              <div className="p-4 bg-emerald-50 border border-emerald-200/60 rounded-2xl text-xs text-emerald-800 space-y-1">
                <p className="font-bold">Démarrage immédiat des encaissements</p>
                <p className="text-emerald-700">
                  Tous les paiements validés par ce poste seront automatiquement comptabilisés dans cette session de caisse jusqu'à sa clôture officielle.
                </p>
              </div>
            </div>

            <div className="flex gap-4 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowOpenSessionModal(false)}
                className="flex-1 py-4 font-bold text-slate-600 hover:bg-slate-100 rounded-2xl transition-colors"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleOpenSession}
                className="flex-1 py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-2xl shadow-lg shadow-emerald-600/20 transition-all flex items-center justify-center gap-2"
              >
                <Unlock size={18} />
                Démarrer la Session
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Close Session (Strict Anti-Fraud: Verrouillé & Sans Saisie Manuelle) */}
      {showCloseSessionModal && activeSession && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[150] flex items-center justify-center p-4">
          <div className="bg-white rounded-[32px] max-w-2xl w-full p-8 shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center pb-6 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-rose-50 text-rose-600 rounded-2xl">
                  <Lock size={24} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-900">Clôture de Caisse & Réconciliation Certifiée</h3>
                  <p className="text-xs text-slate-500 font-medium">Bordereau officiel sécurisé — Anti-Fraude</p>
                </div>
              </div>
              <button onClick={() => setShowCloseSessionModal(false)} className="p-2 hover:bg-slate-100 rounded-full text-slate-400">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-6 py-6">
              {/* Anti-Fraud Banner */}
              <div className="p-4 bg-amber-50 border border-amber-200/80 rounded-2xl flex items-start gap-3">
                <ShieldAlert className="text-amber-600 shrink-0 mt-0.5" size={20} />
                <div className="text-xs text-amber-900 space-y-1">
                  <p className="font-bold">Protocole de Sécurité Financière Anti-Fraude Activé</p>
                  <p className="text-amber-700">
                    Les montants sont calculés automatiquement et verrouillés. Aucune avance ni variance manuelle. 
                    Le total correspond strictement à la somme des encaissements validés aujourd'hui en base de données pour la session <span className="font-mono font-bold">{activeSession.id}</span>.
                  </p>
                </div>
              </div>

              {/* Summary Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-100">
                  <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Total Prestations Réglées</p>
                  <p className="font-black text-xl text-emerald-700">{shiftTotals.totalCollected.toLocaleString()} F</p>
                  <span className="text-[10px] text-emerald-600 font-medium">{sessionTransactions.length} paiement(s) validé(s)</span>
                </div>
                <div className="bg-blue-50 p-4 rounded-2xl border border-blue-100">
                  <p className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">Espèces Encaissées</p>
                  <p className="font-black text-xl text-blue-700">{shiftTotals.totalCash.toLocaleString()} F</p>
                  <span className="text-[10px] text-blue-600 font-medium">Flux liquide physique</span>
                </div>
                <div className="bg-purple-50 p-4 rounded-2xl border border-purple-100">
                  <p className="text-[10px] font-bold text-purple-600 uppercase tracking-wider">Règlements par Avance</p>
                  <p className="font-black text-xl text-purple-700">{shiftTotals.totalAvance.toLocaleString()} F</p>
                  <span className="text-[10px] text-purple-600 font-medium">{shiftTotals.countAvanceTx} utilisation(s) d'avance</span>
                </div>
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Modes Électroniques</p>
                  <p className="font-black text-xl text-slate-800">{(shiftTotals.totalMobileMoney + shiftTotals.totalCard + shiftTotals.totalTransfer + shiftTotals.totalCheck).toLocaleString()} F</p>
                  <span className="text-[10px] text-slate-400 font-medium">Mobile Money, Carte, Banque</span>
                </div>
              </div>

              {/* Payment Methods Breakdown */}
              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-100 space-y-3">
                <div className="flex justify-between items-center border-b border-slate-200/60 pb-2">
                  <span className="text-xs font-black text-slate-900 uppercase tracking-wider">
                    Ventilation Certifiée des Règlements & Encaissements
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">Synchronisé BD</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-bold text-slate-600">
                  <div className="flex justify-between p-2.5 bg-white rounded-xl border border-slate-100">
                    <span>Espèces Physiques :</span>
                    <span className="text-slate-900 font-black">{shiftTotals.totalCash.toLocaleString()} F</span>
                  </div>
                  <div className="flex justify-between p-2.5 bg-purple-50/80 rounded-xl border border-purple-200/80">
                    <span className="text-purple-900 font-bold flex items-center gap-1.5">
                      <Wallet size={13} className="text-purple-600" />
                      Règlement par Avance (Avoir Patient) :
                    </span>
                    <span className="text-purple-950 font-black">{shiftTotals.totalAvance.toLocaleString()} F</span>
                  </div>
                  <div className="flex justify-between p-2.5 bg-white rounded-xl border border-slate-100">
                    <span>Mobile Money :</span>
                    <span className="text-slate-900 font-black">{shiftTotals.totalMobileMoney.toLocaleString()} F</span>
                  </div>
                  <div className="flex justify-between p-2.5 bg-white rounded-xl border border-slate-100">
                    <span>Carte Bancaire :</span>
                    <span className="text-slate-900 font-black">{shiftTotals.totalCard.toLocaleString()} F</span>
                  </div>
                  <div className="flex justify-between p-2.5 bg-white rounded-xl border border-slate-100">
                    <span>Virement :</span>
                    <span className="text-slate-900 font-black">{shiftTotals.totalTransfer.toLocaleString()} F</span>
                  </div>
                  <div className="flex justify-between p-2.5 bg-white rounded-xl border border-slate-100">
                    <span>Chèque :</span>
                    <span className="text-slate-900 font-black">{shiftTotals.totalCheck.toLocaleString()} F</span>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between font-black text-sm text-slate-900">
                  <span>TOTAL GÉNÉRAL COLLECTÉ & RÉGLÉ :</span>
                  <span className="text-emerald-600 font-black text-base">{shiftTotals.totalCollected.toLocaleString()} {establishment.currency}</span>
                </div>
              </div>

              {/* Physical Cash Handover Box (Strict read-only certified calculation) */}
              <div className="p-6 bg-slate-900 rounded-2xl text-white space-y-3 shadow-lg border border-slate-800">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold uppercase tracking-widest text-slate-300">
                    Espèces Physiques Encaissées à Remettre au Gestionnaire
                  </span>
                  <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-400 text-[10px] font-bold uppercase rounded-full border border-emerald-500/30 flex items-center gap-1">
                    <Lock size={10} /> Verrouillé
                  </span>
                </div>
                <div className="flex items-baseline justify-between pt-1">
                  <div className="text-3xl font-black text-white">
                    {shiftTotals.totalCash.toLocaleString()} <span className="text-sm font-bold text-slate-400">{establishment.currency}</span>
                  </div>
                  <div className="text-right text-xs text-slate-400">
                    {sessionTransactions.length} transaction(s) en session active
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-800">
                  Montant exact des espèces physiques reçues en caisse. Les règlements par avance patient ({shiftTotals.totalAvance.toLocaleString()} F) sont imputés sur les crédits préexistants des patients sans impact sur le tiroir-caisse physique.
                </p>
              </div>
            </div>

            <div className="flex gap-4 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCloseSessionModal(false)}
                className="flex-1 py-4 font-bold text-slate-600 hover:bg-slate-100 rounded-2xl transition-colors"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleCloseSession}
                className="flex-1 py-4 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-2xl shadow-lg shadow-rose-600/20 transition-all flex items-center justify-center gap-2"
              >
                <Lock size={18} />
                Valider la Clôture & Imprimer le Bilan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Printable Shift Report */}
      {closedSessionReport && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[160] flex items-center justify-center p-4">
          <div id="closed-session-report-printable" className="bg-white rounded-[32px] max-w-xl w-full p-8 shadow-2xl border border-slate-100 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-center pb-6 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-emerald-50 text-emerald-600 rounded-2xl">
                  <Printer size={24} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-900">Rapport Clôture de Caisse</h3>
                  <p className="text-xs text-slate-500 font-medium">Bilan imprimable de fin de shift</p>
                </div>
              </div>
              <button onClick={() => setClosedSessionReport(null)} className="p-2 hover:bg-slate-100 rounded-full text-slate-400 no-print">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4 py-6 border-b border-slate-100 text-sm font-medium text-slate-700">
              <div className="text-center pb-4 border-b border-slate-100">
                <p className="font-black text-lg text-slate-900">{establishment.name}</p>
                <p className="text-xs text-slate-500">{establishment.address} • {establishment.phone}</p>
                <p className="text-xs font-bold text-emerald-600 mt-1 uppercase tracking-wider">Rapport Officiel Clôture Caisse</p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>Caissier : <span className="font-bold text-slate-900">{closedSessionReport.cashierName}</span></div>
                <div>ID Session : <span className="font-mono font-bold text-slate-900">{closedSessionReport.id}</span></div>
                <div>Date & Heure Ouverture : <span className="font-mono font-bold text-slate-900">{formatDateTime(closedSessionReport.openedAt)}</span></div>
                <div>Date & Heure Clôture : <span className="font-mono font-bold text-slate-900">{formatDateTime(closedSessionReport.closedAt)}</span></div>
              </div>

              <div className="bg-slate-50 p-4 rounded-2xl space-y-2 text-xs">
                <div className="flex justify-between">
                  <span>Recettes Espèces :</span>
                  <span className="font-bold">{closedSessionReport.totalCash.toLocaleString()} {establishment.currency}</span>
                </div>
                <div className="flex justify-between text-purple-900 bg-purple-50/70 p-2 rounded-xl border border-purple-100">
                  <span className="font-bold">Règlements par Avance (Avoir Patient) :</span>
                  <span className="font-black">{(closedSessionReport.totalAvance || 0).toLocaleString()} {establishment.currency}</span>
                </div>
                <div className="flex justify-between">
                  <span>Recettes Mobile Money :</span>
                  <span className="font-bold">{closedSessionReport.totalMobileMoney.toLocaleString()} {establishment.currency}</span>
                </div>
                <div className="flex justify-between">
                  <span>Recettes Carte & Autres :</span>
                  <span className="font-bold">{(closedSessionReport.totalCard + closedSessionReport.totalTransfer + closedSessionReport.totalCheck).toLocaleString()} {establishment.currency}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 font-black text-slate-900">
                  <span>Total des Prestations Réglées :</span>
                  <span className="text-emerald-600 font-black">{closedSessionReport.totalCollected.toLocaleString()} {establishment.currency}</span>
                </div>
                <div className="flex justify-between pt-1 font-bold text-slate-800">
                  <span>Total Espèces Remises au Gestionnaire :</span>
                  <span className="font-black text-slate-900">{closedSessionReport.actualCashInHand?.toLocaleString()} {establishment.currency}</span>
                </div>
                <div className="flex justify-between font-black pt-2 border-t border-slate-200 text-emerald-700">
                  <span>Statut Réconciliation Anti-Fraude :</span>
                  <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded text-[10px] uppercase font-mono">0 F d'écart • Conforme BD (Session Valide)</span>
                </div>
              </div>
            </div>

            <div className="flex gap-4 pt-4 no-print">
              <button
                type="button"
                onClick={() => setClosedSessionReport(null)}
                className="flex-1 py-4 font-bold text-slate-600 hover:bg-slate-100 rounded-2xl transition-colors cursor-pointer"
              >
                Fermer
              </button>
              <button
                type="button"
                onClick={() => printElementDirectly('closed-session-report-printable', { format: 'A4', title: 'Bilan Cloture Caisse' })}
                className="flex-1 py-4 bg-slate-900 hover:bg-emerald-600 text-white font-black rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer size={18} />
                Imprimer le Rapport
              </button>
            </div>
          </div>
        </div>
      )}
      <AdminInvoiceAdjustmentModal
        isOpen={Boolean(adminAdjustTarget)}
        target={adminAdjustTarget}
        user={user}
        tenantId={activeTenantId}
        currency={establishment.currency || 'FCFA'}
        onClose={() => setAdminAdjustTarget(null)}
        onSuccess={(summary) => {
          if (summary.prId) {
            setPaymentRequests((prev) =>
              prev.map((p) =>
                p.id === summary.prId
                  ? summary.action === 'full_cancel'
                    ? { ...p, status: 'CANCELLED' as any, amountPaid: 0 }
                    : {
                        ...p,
                        items: summary.remainingItems,
                        totalAmount: summary.newTotal,
                        amountPaid: Math.min(Number(p.amountPaid || 0), summary.newTotal),
                      }
                  : p
              )
            );
          }
          if (summary.txId) {
            setCashierTransactions((prev) =>
              prev.map((t) =>
                t.id === summary.txId
                  ? summary.action === 'full_cancel'
                    ? { ...t, status: 'CANCELLED' as any }
                    : {
                        ...t,
                        items: summary.remainingItems,
                        totalGeneral: summary.newTotal,
                        totalDu: summary.newTotal,
                        montantPaye: summary.newTotal,
                        reliquatDuAvant: summary.newTotal,
                      }
                  : t
              )
            );
          }
          const extras: string[] = [];
          if (summary.restoredMedCount > 0) extras.push(`${summary.restoredMedCount} médicament(s) remis en stock`);
          if (summary.updatedLabCount > 0) extras.push(`${summary.updatedLabCount} demande(s) Labo mise(s) à jour`);
          if (summary.updatedNursingCount > 0) extras.push(`${summary.updatedNursingCount} soin(s) annulé(s)`);
          const extraText = extras.length > 0 ? ` • ${extras.join(', ')}` : '';
          showNotification(
            summary.action === 'full_cancel'
              ? `Facture annulée${summary.refundedAmount > 0 ? ` (${summary.refundedAmount.toLocaleString()} ${establishment.currency} déduits/remboursés)` : ''}${extraText}`
              : `Facture ajustée à ${summary.newTotal.toLocaleString()} ${establishment.currency}${extraText}`,
            'success'
          );
        }}
      />
      </main>
    </div>
  );
};

export default Cashier;

