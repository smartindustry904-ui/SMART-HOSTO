import React, { useState, useMemo, useEffect } from 'react';
import { Search, Plus, Trash2, Printer, CreditCard, DollarSign, User, FileText, AlertTriangle, CheckCircle, ShoppingCart, X, Loader2, Lock, AlertCircle } from 'lucide-react';
import { db, sanitizeData } from '../../src/firebase';
import { doc, updateDoc, collection, setDoc, query, where, getDocs, writeBatch, onSnapshot } from 'firebase/firestore';
import { PaymentRequest, LigneFacturation, TransactionFacturation, AvoirPatient, DettePatient, HistoriqueFinancierPatient, ParametresCaisse, Patient } from '../../types';
import { useSettings } from '../../hooks/useSettings';
import { PrintReceiptModal, PrintableReceiptData } from '../../components/common/PrintReceiptModal';
import { formatPatientFullName } from '../../src/patientUtils';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';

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
  if (source === 'pharmacie' || source === 'pharmacy' || source.includes('pharmaci')) return true;
  if (type === 'ordonnance' || type === 'medication' || type === 'pharmacie' || type === 'medicament' || type === 'prescription') return true;
  if (pr.items && Array.isArray(pr.items)) {
    const hasMed = pr.items.some((it: any) => {
      const itSource = (it.source || '').toLowerCase();
      const itName = (it.name || it.libelle || '').toLowerCase();
      return itSource === 'pharmacie' || itName.startsWith('ordonnance') || itName.includes('médicament');
    });
    if (hasMed) return true;
  }
  return false;
};

interface FacturationToolProps {
  user: any;
  paymentRequests: PaymentRequest[];
  setPaymentRequests: React.Dispatch<React.SetStateAction<PaymentRequest[]>>;
  transactions: TransactionFacturation[];
  setTransactions: React.Dispatch<React.SetStateAction<TransactionFacturation[]>>;
  avoirs: AvoirPatient[];
  setAvoirs: React.Dispatch<React.SetStateAction<AvoirPatient[]>>;
  dettes: DettePatient[];
  setDettes: React.Dispatch<React.SetStateAction<DettePatient[]>>;
  parametres: ParametresCaisse;
  activeSession?: any;
}

export const FacturationTool: React.FC<FacturationToolProps> = ({
  user,
  paymentRequests,
  setPaymentRequests,
  transactions,
  setTransactions,
  avoirs,
  setAvoirs,
  dettes,
  setDettes,
  parametres,
  activeSession
}) => {
  const { establishment } = useSettings();
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [lignes, setLignes] = useState<LigneFacturation[]>([]);
  const [montantRemis, setMontantRemis] = useState<string>('');
  const [hasEditedMontantRemis, setHasEditedMontantRemis] = useState<boolean>(false);
  const [modePaiement, setModePaiement] = useState<'CASH' | 'CARD' | 'MOBILE_MONEY' | 'TRANSFER' | 'CHECK' | 'OTHER'>('CASH');
  const [useAvoir, setUseAvoir] = useState<boolean>(Boolean(parametres?.applicationAutoAvoir));
  const [includeExistingDebt, setIncludeExistingDebt] = useState<boolean>(false);
  const [surplusAction, setSurplusAction] = useState<'AVANCE' | 'RENDRE'>('RENDRE');
  const [patientSearchQuery, setPatientSearchQuery] = useState('');
  const [showPatientResults, setShowPatientResults] = useState(false);


  // Pour l'ajout direct
  const [newItemLibelle, setNewItemLibelle] = useState('');
  const [newItemPrix, setNewItemPrix] = useState('');
  const [newItemQte, setNewItemQte] = useState('1');

  // Reçu
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastTransaction, setLastTransaction] = useState<TransactionFacturation | null>(null);

  // Historique patient (strict active session isolation)
  const [patientsList, setPatientsList] = useState<Patient[]>([]);
  useEffect(() => {
    const activeTenantId = getActiveTenantId();
    const unsub = onSnapshot(collection(db, 'patients'), snapshot => {
      setPatientsList(
        snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() } as Patient))
          .filter(p => belongsToTenant(p, activeTenantId))
      );
    });
    return () => unsub();
  }, []);

  const selectedPatientObj = useMemo(() => {
    if (!selectedPatientId) return null;
    return patientsList.find(p =>
      p.id === selectedPatientId ||
      (p as any).patientId === selectedPatientId ||
      (p as any).dmeId === selectedPatientId ||
      (p as any).ipd === selectedPatientId
    ) || null;
  }, [patientsList, selectedPatientId]);

  // All ID aliases belonging to the selected canonical patient (prevents split-ID missing invoices)
  const selectedPatientAliases = useMemo(() => {
    const set = new Set<string>();
    if (selectedPatientId) set.add(String(selectedPatientId));
    if (selectedPatientObj) {
      [selectedPatientObj.id, (selectedPatientObj as any).patientId, (selectedPatientObj as any).dmeId, (selectedPatientObj as any).ipd]
        .filter(Boolean)
        .forEach(id => set.add(String(id)));
    }
    return set;
  }, [selectedPatientId, selectedPatientObj]);

  const isCreditBlocked = selectedPatientObj ? (selectedPatientObj.creditBlocked === true || selectedPatientObj.allowCredit === false) : false;

  const patientAvoirs = useMemo(
    () => avoirs.filter(a => selectedPatientAliases.has(String(a.patientId)) && a.status === 'AVAILABLE'),
    [avoirs, selectedPatientAliases]
  );
  const patientDettes = useMemo(
    () => dettes.filter(d => selectedPatientAliases.has(String(d.patientId)) && (d.status === 'PENDING' || d.status === 'PARTIAL')),
    [dettes, selectedPatientAliases]
  );
  
  const totalAvoirDispo = patientAvoirs.reduce((sum, a) => sum + a.montant, 0);
  const totalDetteEnCours = patientDettes.reduce((sum, d) => sum + d.montantRestant, 0);

  // STRICT DEDUPLICATION + INNER JOIN: Group strictly by canonical patient_id and ONLY include patients
  // who possess at least one active billable line item (EN_ATTENTE_CAISSE / PENDING / PARTIAL), pending debt, or recent billing history.
  const uniquePatients = useMemo(() => {
    // 1. Build alias -> Patient lookup from patients collection
    const aliasToPatient = new Map<string, Patient>();
    patientsList.forEach(p => {
      [p.id, (p as any).patientId, (p as any).dmeId, (p as any).ipd]
        .filter(Boolean)
        .forEach(id => aliasToPatient.set(String(id), p));
    });

    const resolveCanonical = (rawId?: string, fallbackName?: string) => {
      const idStr = String(rawId || '').trim();
      const pt = idStr ? aliasToPatient.get(idStr) : undefined;
      if (pt) {
        const primaryId = String((pt as any).patientId || pt.id);
        const key = primaryId.replace(/^(PAT|DME)-/i, 'CANON-');
        const aliases = Array.from(new Set([pt.id, (pt as any).patientId, (pt as any).dmeId, (pt as any).ipd, idStr].filter(Boolean).map(String)));
        return {
          key,
          primaryId,
          name: formatPatientFullName(pt, fallbackName),
          isBlocked: pt.creditBlocked === true || pt.allowCredit === false,
          phone: pt.phone,
          ipd: (pt as any).ipd,
          aliases,
        };
      }
      const key = /^(PAT|DME)-/i.test(idStr) ? idStr.replace(/^(PAT|DME)-/i, 'CANON-') : idStr;
      return {
        key,
        primaryId: idStr,
        name: fallbackName || idStr,
        isBlocked: false,
        phone: undefined,
        ipd: undefined,
        aliases: idStr ? [idStr] : [],
      };
    };

    const grouped = new Map<string, {
      canonicalKey: string;
      id: string;
      allIds: string[];
      name: string;
      isBlocked: boolean;
      phone?: string;
      ipd?: string;
      pendingCount: number;
      pendingTotal: number;
      hasRecentHistory: boolean;
    }>();

    const ensureEntry = (rawId?: string, fallbackName?: string) => {
      if (!rawId) return null;
      const info = resolveCanonical(rawId, fallbackName);
      if (!info.key) return null;
      let entry = grouped.get(info.key);
      if (!entry) {
        entry = {
          canonicalKey: info.key,
          id: info.primaryId,
          allIds: info.aliases,
          name: info.name,
          isBlocked: info.isBlocked,
          phone: info.phone,
          ipd: info.ipd,
          pendingCount: 0,
          pendingTotal: 0,
          hasRecentHistory: false,
        };
        grouped.set(info.key, entry);
      } else {
        entry.allIds = Array.from(new Set([...entry.allIds, ...info.aliases]));
      }
      return entry;
    };

    // INNER JOIN source 1: Active billable payment_requests (EN_ATTENTE_CAISSE / PENDING / PARTIAL)
    paymentRequests.forEach(pr => {
      if (!pr.patientId || isPharmacyOrMedication(pr)) return;
      const statusUpper = (pr.status || '').toUpperCase();
      const paymentStatusUpper = ((pr as any).payment_status || '').toUpperCase();
      const isPaidOrClosed =
        statusUpper === 'PAID' || statusUpper === 'SOLDE' || statusUpper === 'PAYE' ||
        statusUpper === 'COMPLETED' || statusUpper === 'CANCELLED' || statusUpper === 'DELIVERED' ||
        statusUpper === 'PAID_PENDING_PICKUP' ||
        paymentStatusUpper === 'PAID' || paymentStatusUpper === 'SOLDE' || paymentStatusUpper === 'PAYE' ||
        (pr as any).isPaid === true || (pr as any).paid === true ||
        (pr.amountPaid && pr.amountPaid >= pr.totalAmount) ||
        ((pr as any).resteAPayer !== undefined && Number((pr as any).resteAPayer) <= 0);

      const hasBillableLines = Array.isArray(pr.items) ? pr.items.length > 0 : Number(pr.totalAmount || 0) > 0;
      if (!hasBillableLines) return;

      const entry = ensureEntry(pr.patientId, pr.patientName);
      if (!entry) return;
      if (!isPaidOrClosed) {
        const rem = Math.max(0, Number((pr as any).remainingAmount ?? ((pr.totalAmount || 0) - (pr.amountPaid || 0))));
        entry.pendingCount += 1;
        entry.pendingTotal += rem;
      } else {
        entry.hasRecentHistory = true;
      }
    });

    // INNER JOIN source 2: Active pending debts
    dettes.forEach(dt => {
      if (!dt.patientId || (dt.status !== 'PENDING' && dt.status !== 'PARTIAL')) return;
      const entry = ensureEntry(dt.patientId, dt.patientName);
      if (entry) {
        entry.pendingCount += 1;
        entry.pendingTotal += Number(dt.montantRestant || 0);
      }
    });

    // INNER JOIN source 3: Recent billing transactions (last 30 days)
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    transactions.forEach(tx => {
      if (!tx.patientId) return;
      const ts = tx.date ? new Date(tx.date).getTime() : 0;
      if (ts >= thirtyDaysAgo) {
        const entry = ensureEntry(tx.patientId, tx.patientName);
        if (entry) entry.hasRecentHistory = true;
      }
    });

    // Strictly return ONLY patients with at least 1 active billable item or recent billing history (zero empty ghost rows!)
    return Array.from(grouped.values())
      .filter(p => p.pendingCount > 0 || p.hasRecentHistory)
      .sort((a, b) => b.pendingTotal - a.pendingTotal || a.name.localeCompare(b.name));
  }, [patientsList, paymentRequests, transactions, dettes]);

  const filteredPatients = useMemo(() => {
    if (!patientSearchQuery) return [];
    const lowerQ = patientSearchQuery.toLowerCase();
    return uniquePatients.filter(p =>
      p.name.toLowerCase().includes(lowerQ) ||
      p.id.toLowerCase().includes(lowerQ) ||
      p.allIds.some(alias => alias.toLowerCase().includes(lowerQ))
    );
  }, [patientSearchQuery, uniquePatients]);

  // Calculs précis - strict zero-sum for already paid items
  const sousTotalPrestations = lignes
    .filter(l => !l.isPaid)
    .reduce((sum, l) => sum + (Number(l.montantTotal) || 0), 0);
  const detteAInclure = includeExistingDebt ? totalDetteEnCours : 0;
  const totalFactureGlobal = sousTotalPrestations + detteAInclure;
  
  const montantAvoirApplique = useAvoir ? Math.min(totalFactureGlobal, totalAvoirDispo) : 0;
  const netAPayer = Math.max(0, totalFactureGlobal - montantAvoirApplique);

  useEffect(() => {
    setHasEditedMontantRemis(false);
  }, [selectedPatientId]);

  useEffect(() => {
    if (!hasEditedMontantRemis) {
      setMontantRemis(netAPayer > 0 ? String(netAPayer) : '');
    }
  }, [netAPayer, hasEditedMontantRemis]);
  
  const remis = Number(montantRemis) || 0;
  const resteAPayer = Math.max(0, netAPayer - remis);
  const surplus = Math.max(0, remis - netAPayer);

  const monnaieRendue = surplusAction === 'RENDRE' ? surplus : 0;
  const avanceGeneree = surplusAction === 'AVANCE' ? surplus : 0;

  // Validation
  const canValidate = useMemo(() => {
    if (!activeSession) return false;
    const unpaidLignes = lignes.filter(l => !l.isPaid);
    if (unpaidLignes.length === 0 && !includeExistingDebt) return false;
    // Enforce explicit overpayment choice: if surplus > 0, surplusAction MUST be selected
    if (surplus > 0 && !surplusAction) return false;

    if (remis >= netAPayer) return true;
    
    // Credit lock enforcement: If debt is blocked, no partial payment/debt is permitted!
    if (isCreditBlocked) return false;

    // Paiement partiel (only block if explicitly disabled with === false)
    if (parametres.paiementPartielAutorise === false) return false;
    if (parametres.detteAutorisee === false) return false;
    
    // Vérification seuil dette (si on n'inclut pas la dette déjà existante, elle compte quand même dans le total)
    const nouvelleDetteTotale = (includeExistingDebt ? 0 : totalDetteEnCours) + resteAPayer;
    const maxDebt = Number(parametres.seuilDetteMax ?? 50000);
    if (nouvelleDetteTotale > maxDebt) {
      const rUpper = String(user?.role || '').toUpperCase();
      const isAdminRole = rUpper === 'ADMIN' || rUpper === 'SUPER_ADMIN' || rUpper === 'ADMINISTRATEUR';
      const hasPermission = isAdminRole || (parametres.permissions?.autoriserDette || []).includes(user.role);
      if (!hasPermission) return false;
    }
    
    return true;
  }, [activeSession, lignes, remis, netAPayer, parametres, totalDetteEnCours, resteAPayer, user.role, includeExistingDebt, surplus, surplusAction, isCreditBlocked]);

  // Chargement des demandes pour le patient sélectionné (tous alias ID fusionnés) avec Strict Filtering des Items Déjà Payés
  useEffect(() => {
    if (!selectedPatientId) {
      setLignes([]);
      return;
    }
    
    // STRICT FILTER: Match all canonical ID aliases and exclude any request that is PAID / SOLDE / COMPLETED / CANCELLED / DELIVERED
    const patientRequests = paymentRequests.filter(pr => {
      if (!selectedPatientAliases.has(String(pr.patientId || ''))) return false;
      if (isPharmacyOrMedication(pr)) return false;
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
      ) return false;
      if (
        paymentStatusUpper === 'PAID' || 
        paymentStatusUpper === 'SOLDE' || 
        paymentStatusUpper === 'PAYE' ||
        paymentStatusUpper === 'COMPLETED'
      ) return false;
      if ((pr as any).isPaid === true || (pr as any).paid === true) return false;
      if (pr.amountPaid && pr.amountPaid >= pr.totalAmount) return false;
      if ((pr as any).resteAPayer !== undefined && Number((pr as any).resteAPayer) <= 0) return false;
      return true;
    });
    
    const pendingMap = new Map<string, LigneFacturation>();

    patientRequests.forEach(pr => {
      (pr.items || []).forEach((item, idx) => {
        const itemStatus = ((item as any).status || '').toUpperCase();
        const itemPaymentStatus = ((item as any).payment_status || '').toUpperCase();
        const isItemPaid = 
          itemStatus === 'PAID' || itemStatus === 'SOLDE' || itemStatus === 'PAYE' ||
          itemPaymentStatus === 'PAID' || itemPaymentStatus === 'SOLDE' || itemPaymentStatus === 'PAYE' ||
          (item as any).isPaid === true;

        // STRICT FILTER: Paid items must absolutely not appear in the active Lignes de facturation grid!
        if (isItemPaid) return;

        const cleanLibelle = (item.name || '').trim();
        if (!cleanLibelle) return;
        
        const source = pr.sourceModule || pr.requestingService || 'Consultation';
        const itemQty = item.quantity || 1;
        const unitPrice = item.unitPrice || (itemQty > 0 ? Math.round((item.totalPrice || 0) / itemQty) : item.totalPrice) || 0;

        // Key for consolidating legitimate duplicate items into a single row with incremented quantity
        const pendingKey = `${cleanLibelle.toLowerCase()}__${source.toLowerCase()}`;
        if (pendingMap.has(pendingKey)) {
          const existing = pendingMap.get(pendingKey)!;
          existing.quantite += itemQty;
          existing.montantTotal = existing.prixUnitaire * existing.quantite;
          existing.originalPrice = existing.montantTotal;
          if (pr.id && existing.paymentRequestIds && !existing.paymentRequestIds.includes(pr.id)) {
            existing.paymentRequestIds.push(pr.id);
          }
        } else {
          pendingMap.set(pendingKey, {
            id: `PENDING-${pr.id}-${item.id || idx}`,
            libelle: cleanLibelle,
            source: source,
            quantite: itemQty,
            prixUnitaire: unitPrice,
            montantTotal: unitPrice * itemQty,
            originalPrice: unitPrice * itemQty,
            paymentRequestId: pr.id,
            paymentRequestIds: [pr.id],
            isPaid: false,
            date: pr.createdAt || new Date().toISOString(),
            createdAt: pr.createdAt || new Date().toISOString()
          });
        }
      });
    });
    
    setLignes(Array.from(pendingMap.values()));
  }, [selectedPatientId, selectedPatientAliases, paymentRequests]);

  const handleRemoveLigne = (id: string) => {
    // Only allow removing unpaid lines
    setLignes(lignes.filter(l => l.id !== id || l.isPaid));
  };

  const [isProcessing, setIsProcessing] = useState(false);
  const handleValidate = async () => {
    if (!canValidate || !selectedPatientId || isProcessing) return;
    if (!activeSession) {
      alert("⚠️ Caisse Fermée ! Veuillez ouvrir une session de caisse avant de valider un encaissement.");
      return;
    }

    // Strict Financial Integrity Guard: every settled line must come from a verified clinical payment_request (or verified debt)
    const unpaidLignesCheck = lignes.filter(l => !l.isPaid);
    const verifiedPrIds = [...new Set(unpaidLignesCheck.flatMap(l => l.paymentRequestIds || [l.paymentRequestId]).filter(Boolean))] as string[];
    const hasVerifiedDebtSettlement = includeExistingDebt && patientDettes.length > 0;
    if (verifiedPrIds.length === 0 && !hasVerifiedDebtSettlement) {
      alert("🔒 Audit Caisse : encaissement refusé — aucune ligne de facturation clinique vérifiée liée à une visite active.");
      return;
    }
    setIsProcessing(true);
    try {

    const txFormat = parametres?.technique?.formatTransaction || 'TX-CMM-YYYYMMDD-XXXX';
    const transactionId = txFormat.replace('YYYYMMDD', new Date().toISOString().split('T')[0].replace(/-/g, '')).replace('XXXX', Math.floor(Math.random() * 10000).toString().padStart(4, '0'));

    const resolvedPatientName = formatPatientFullName(selectedPatientObj, patientSearchQuery || selectedPatientId);
    const linkedVisiteId = paymentRequests.find(p => verifiedPrIds.includes(p.id) && p.visite_id)?.visite_id || '';

    const nouvelleTransaction: any = {
      id: transactionId,
      visite_id: linkedVisiteId,
      patientId: selectedPatientId,
      patientName: resolvedPatientName,
      date: new Date().toISOString(),
      lignes: [...lignes],
      sousTotal: sousTotalPrestations,
      detteIncluse: detteAInclure,
      totalFacture: totalFactureGlobal,
      totalGeneral: netAPayer,
      amount: remis - monnaieRendue, // Net cash entering the caisse applied to this transaction
      montantPaye: remis,
      avoirUtilise: montantAvoirApplique,
      surplusConserve: avanceGeneree,
      monnaieRendue: monnaieRendue,
      detteCreee: resteAPayer,
      modePaiement,
      user_id: user?.id || 'agent',
      cashier_id: user?.id || 'agent',
      cashier_name: user?.name || 'Caissier Principal',
      caissierId: user?.id || 'agent',
      caissierName: user?.name || 'Caissier Principal',
      cashierId: user?.id || 'agent',
      cashierName: user?.name || 'Caissier Principal',
      sessionId: activeSession?.id || null,
      caisseSessionId: activeSession?.id || null,
      status: 'VALIDATED'
    };

    const batch = writeBatch(db);

    // 1. Transaction record
    const txRef = doc(db, 'cashier_transactions', transactionId);
    batch.set(txRef, sanitizeData(stampTenantData(nouvelleTransaction, user, establishment)));

    // 2. Used Avoir
    if (montantAvoirApplique > 0) {
      let restantAUtiliser = montantAvoirApplique;
      const pAvoirs = avoirs
        .filter(a => a.patientId === selectedPatientId && a.status === 'AVAILABLE')
        .sort((a, b) => new Date(a.dateCreation).getTime() - new Date(b.dateCreation).getTime());

      for (const av of pAvoirs) {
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

    // 3. New Avoir (surplus)
    if (avanceGeneree > 0 && parametres?.avoirPatientAutorise !== false) {
      const newAvoir: AvoirPatient = {
        id: `AV-${Date.now()}`,
        patientId: selectedPatientId,
        montant: avanceGeneree,
        dateCreation: new Date().toISOString(),
        transactionSourceId: transactionId,
        status: 'AVAILABLE'
      };
      const avRef = doc(db, 'avoirs_patient', newAvoir.id);
      batch.set(avRef, sanitizeData(stampTenantData(newAvoir, user, establishment)));
    }

    // 4. Settled Dettes or New Dette
    if (includeExistingDebt) {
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
        patientId: selectedPatientId,
        patientName: resolvedPatientName,
        montantInitial: resteAPayer,
        montantRestant: resteAPayer,
        dateCreation: new Date().toISOString(),
        transactionSourceId: transactionId,
        status: 'PENDING'
      };
      const detteRef = doc(db, 'dettes_patient', newDette.id);
      batch.set(detteRef, sanitizeData(stampTenantData(newDette, user, establishment)));
    }

    // 5. PaymentRequests - only process unpaid items/requests
    const unpaidLignes = lignes.filter(l => !l.isPaid);
    const prIds = [...new Set(unpaidLignes.flatMap(l => l.paymentRequestIds || [l.paymentRequestId]).filter(Boolean))] as string[];
    for (const pr of prIds) {
      const prData = paymentRequests.find(p => p.id === pr);
      if (prData) {
        const prRef = doc(db, 'payment_requests', pr);
        batch.update(prRef, {
          status: 'PAID',
          amountPaid: prData.totalAmount,
          user_id: user?.id || 'agent',
          cashier_id: user?.id || 'agent',
          cashier_name: user?.name || 'Caissier Principal',
          updatedAt: new Date().toISOString()
        });
        try {
          const actSnap = await getDocs(query(collection(db, 'nursing_acts'), where('paymentRequestId', '==', pr)));
          actSnap.docs.forEach((aDoc) => {
            batch.update(doc(db, 'nursing_acts', aDoc.id), {
              isPaid: true,
              paymentStatus: 'PAID',
              payment_status: 'PAYE',
              paidAt: new Date().toISOString(),
            });
          });
        } catch {}
      }
    }

    // 6. Discharge clearance update if applicable
    try {
      const dischargeSnap = await getDocs(query(collection(db, 'discharges_waiting'), where('id', '==', selectedPatientId)));
      if (!dischargeSnap.empty) {
        const dischargeRef = doc(db, 'discharges_waiting', selectedPatientId);
        batch.update(dischargeRef, {
          financialClearance: true,
          financialClearedAt: new Date().toISOString(),
          clearedBy: user.name
        });
      }
    } catch (err) {
      console.warn("Could not check discharge clearance:", err);
    }

    // 7. Update active service_queues to SOLDE so consultation firewall unlocks instantly
    try {
      const currentPatientRequests = paymentRequests.filter(pr => pr.patientId === selectedPatientId || (pr as any).dmeId === selectedPatientId);
      const targetPatientIds = [
        selectedPatientId,
        ...currentPatientRequests.map(pr => pr.patientId),
        ...currentPatientRequests.map(pr => (pr as any).dmeId)
      ].filter(Boolean);
      const uniqueTargetIds = [...new Set(targetPatientIds)];

      for (const pid of uniqueTargetIds) {
        const qSq = query(collection(db, 'service_queues'), where('patientId', '==', pid));
        const sqSnaps = await getDocs(qSq);
        for (const sqDoc of sqSnaps.docs) {
          const sqRef = doc(db, 'service_queues', sqDoc.id);
          batch.update(sqRef, { paymentStatus: 'SOLDE', ticketStatut: 'PAYE', updatedAt: new Date().toISOString() });
        }

        const qSqDme = query(collection(db, 'service_queues'), where('dmeId', '==', pid));
        const sqDmeSnaps = await getDocs(qSqDme);
        for (const sqDoc of sqDmeSnaps.docs) {
          const sqRef = doc(db, 'service_queues', sqDoc.id);
          batch.update(sqRef, { paymentStatus: 'SOLDE', ticketStatut: 'PAYE', updatedAt: new Date().toISOString() });
        }
      }
    } catch (sqErr) {
      console.warn("Could not batch update service_queues:", sqErr);
    }

    // Commit all writes atomically!
    await batch.commit();

    // Reset UI
    setLignes([]);
    setMontantRemis('');
    setLastTransaction(nouvelleTransaction);
    setShowReceipt(true);
    window.dispatchEvent(new CustomEvent('app-notification', { 
      detail: { message: 'Facturation validée avec succès !', type: 'success' }
    }));
    } catch (e) {
       console.error("Facturation error", e);
       window.dispatchEvent(new CustomEvent('app-notification', { 
         detail: { message: "Échec de la transaction : l'opération a été annulée et aucun paiement n'a été enregistré.", type: 'error' }
       }));
    } finally {
       setIsProcessing(false);
    }
  };

  const formatFacturationReceipt = (tx: TransactionFacturation): PrintableReceiptData => {
    const d = tx.date ? new Date(tx.date) : new Date();
    const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('fr-FR') : new Date().toLocaleDateString('fr-FR');
    const timeStr = !isNaN(d.getTime()) ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';

    const items = (tx.lignes || []).map((l, idx) => ({
      id: `item-${idx}`,
      name: l.libelle,
      quantity: l.quantite,
      unitPrice: l.prixUnitaire,
      totalPrice: l.montantTotal,
      category: l.source
    }));

    return {
      id: tx.id,
      date: dateStr,
      time: timeStr,
      type: 'RECU_ENCAISSEMENT',
      patientName: tx.patientName,
      patientId: tx.patientId,
      dmeId: tx.patientId,
      operatorName: (tx as any).cashier_name || tx.caissierName || (tx as any).cashierName || user?.name || 'Caissier Principal',
      operatorId: (tx as any).cashier_id || tx.caissierId || (tx as any).user_id || user?.id,
      operatorRole: 'Caisse Centrale',
      staffRoleLabel: 'Caissier(e)',
      paymentMethod: tx.modePaiement || 'ESPÈCES',
      items,
      subtotal: tx.sousTotal,
      insuranceCoverage: 0,
      previousDebt: tx.detteIncluse || 0,
      totalAmount: tx.totalGeneral,
      amountPaid: tx.montantPaye,
      changeGiven: tx.monnaieRendue || 0,
      creditApplied: tx.avoirUtilise || 0,
      newDebt: tx.detteCreee || 0,
      newAdvance: tx.surplusConserve || 0,
      isPaid: true,
      footer: establishment?.invoiceFooter
    };
  };

  return (
    <div className="flex flex-col h-full bg-slate-50">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 p-6 flex-1 overflow-hidden">
        
        {/* Colonne Gauche: Lignes de facturation */}
        <div className="lg:col-span-2 flex flex-col gap-6 overflow-hidden">
          
          {/* Zone 1: Identification Patient */}
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 shrink-0">
            <div className="flex items-center gap-4 mb-4">
              <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center">
                <User size={24} />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-black text-slate-900">Identification Patient</h2>
                <p className="text-sm text-slate-500">Sélectionnez un patient pour consolider ses factures</p>
              </div>
              <div className="w-1/2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input 
                    type="text" 
                    placeholder="Rechercher un patient (Nom ou ID)..." 
                    value={patientSearchQuery}
                    onChange={(e) => {
                      setPatientSearchQuery(e.target.value);
                      setShowPatientResults(true);
                      if (!e.target.value) {
                         setSelectedPatientId('');
                         setLignes([]);
                      }
                    }}
                    onFocus={() => setShowPatientResults(true)}
                    className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none font-bold transition-all text-sm"
                  />
                  {selectedPatientId && !showPatientResults && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 bg-emerald-100 text-emerald-700 px-2 py-1 rounded text-xs font-bold flex items-center gap-1">
                      <CheckCircle size={12} /> {selectedPatientId}
                    </div>
                  )}
                  {showPatientResults && filteredPatients.length > 0 && (
                    <div className="absolute top-full left-0 right-0 mt-2 bg-white rounded-xl shadow-xl border border-slate-200 max-h-60 overflow-y-auto z-50">
                      {filteredPatients.map(p => (
                        <div 
                          key={p.canonicalKey}
                          className="px-4 py-3 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 flex justify-between items-center gap-3"
                          onClick={() => {
                            setSelectedPatientId(p.id);
                            setPatientSearchQuery(p.name);
                            setShowPatientResults(false);
                          }}
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-slate-900 block truncate">{p.name}</span>
                            <span className="text-[11px] font-mono text-slate-400">{p.id}</span>
                          </div>
                          <div className="shrink-0 text-right">
                            {p.pendingCount > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-black">
                                {p.pendingCount} facture{p.pendingCount > 1 ? 's' : ''} • {p.pendingTotal.toLocaleString()} F
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500 text-[10px] font-bold">
                                Soldé (récent)
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {showPatientResults && patientSearchQuery && filteredPatients.length === 0 && (
                    <div className="absolute top-full left-0 right-0 mt-2 bg-white rounded-xl shadow-xl border border-slate-200 p-4 text-center z-50 text-sm text-slate-500">
                      Aucun patient trouvé.
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Zone 2: Lignes de facturation */}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 flex flex-col flex-1 overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
              <h3 className="font-bold text-slate-900 flex items-center gap-2">
                <FileText size={18} className="text-blue-600" />
                Lignes de facturation
              </h3>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
              {lignes.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 p-6">
                  <ShoppingCart size={48} className="mb-4 opacity-20" />
                  <p className="mb-6 font-bold">Aucune ligne de facturation en cours</p>
                  
                  {/* Recent Factures */}
                  <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                    <div className="p-3 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
                       <h4 className="text-xs font-black uppercase tracking-widest text-slate-500">Factures Récentes</h4>
                       <span className="bg-blue-100 text-blue-700 text-[10px] px-2 py-0.5 rounded-full font-bold">{transactions.length}</span>
                    </div>
                    <div className="max-h-48 overflow-y-auto">
                      {transactions.slice().sort((a,b) => new Date(b.createdAt || b.date).getTime() - new Date(a.createdAt || a.date).getTime()).slice(0, 5).map(tx => (
                        <div key={tx.id} className="p-3 border-b border-slate-50 last:border-0 hover:bg-slate-50 flex justify-between items-center cursor-pointer transition-colors" onClick={() => {
                           setLastTransaction(tx);
                           setShowReceipt(true);
                        }}>
                          <div>
                            <p className="text-sm font-bold text-slate-900">{tx.patientId || 'Client'}</p>
                            <p className="text-[10px] text-slate-500 font-mono">{(tx.createdAt || tx.date) ? formatDateTime(tx.createdAt || tx.date) : 'N/A'}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm font-black text-emerald-600">{(tx.montantTotal || 0).toLocaleString()} CFA</p>
                            <span className="text-[9px] uppercase font-bold text-slate-400 border border-slate-200 px-1.5 py-0.5 rounded">{tx.modePaiement}</span>
                          </div>
                        </div>
                      ))}
                      {transactions.length === 0 && (
                        <p className="text-xs text-center text-slate-400 py-4">Aucune facture récente</p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-widest text-slate-400 border-b border-slate-100">
                      <th className="pb-3 font-black">Date & Heure</th>
                      <th className="pb-3 font-black">Libellé</th>
                      <th className="pb-3 font-black">Source</th>
                      <th className="pb-3 font-black text-right">Qte</th>
                      <th className="pb-3 font-black text-right">P.U</th>
                      <th className="pb-3 font-black text-right">Total</th>
                      <th className="pb-3 font-black text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {lignes.map(ligne => (
                      <tr 
                        key={ligne.id} 
                        className={ligne.isPaid ? "bg-slate-50/80 hover:bg-slate-100/60 transition-colors border-l-2 border-emerald-400" : "hover:bg-slate-50/70 transition-colors"}
                      >
                        <td className="py-3 px-2 text-xs font-mono text-slate-500 whitespace-nowrap">
                          {formatDateTime(ligne.date || ligne.createdAt)}
                        </td>
                        <td className="py-3 px-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`text-sm ${ligne.isPaid ? 'font-semibold text-slate-600' : 'font-bold text-slate-900'}`}>
                              {ligne.libelle}
                            </span>
                            {ligne.isPaid && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <CheckCircle size={10} className="text-emerald-600" /> Déjà Payé
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 text-xs text-slate-500">
                          <span className={`px-2 py-1 rounded-md font-medium ${ligne.isPaid ? 'bg-slate-200/70 text-slate-600' : 'bg-blue-50 text-blue-700 font-semibold'}`}>
                            {ligne.source}
                          </span>
                        </td>
                        <td className={`py-3 text-sm text-right ${ligne.isPaid ? 'text-slate-500 font-medium' : 'text-slate-800 font-bold'}`}>
                          {ligne.quantite}
                        </td>
                        <td className={`py-3 text-sm text-right ${ligne.isPaid ? 'text-slate-400 line-through' : 'text-slate-600 font-medium'}`}>
                          {(ligne.prixUnitaire || 0).toLocaleString()} F
                        </td>
                        <td className="py-3 text-right">
                          {ligne.isPaid ? (
                            <div>
                              <span className="font-black text-emerald-700 text-sm">0 CFA</span>
                              <span className="block text-[9px] text-slate-400 font-mono italic">
                                Réglé ({(ligne.originalPrice || (ligne.prixUnitaire * ligne.quantite) || 0).toLocaleString()} F)
                              </span>
                            </div>
                          ) : (
                            <span className="py-3 font-black text-blue-600 text-sm">
                              {(ligne.montantTotal || 0).toLocaleString()} CFA
                            </span>
                          )}
                        </td>
                        <td className="py-3 text-center">
                          {ligne.isPaid ? (
                            <div className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-1 rounded-md cursor-default" title="Prestation déjà réglée au préalable">
                              <CheckCircle size={12} className="text-emerald-500" /> Réglé
                            </div>
                          ) : (
                            <button 
                              onClick={() => handleRemoveLigne(ligne.id)} 
                              className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              title="Retirer cette ligne"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Strict Financial Integrity Lock Notice (Prohibits manual/unlinked cash injections) */}
            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/90 flex items-center gap-2 text-xs font-semibold text-slate-500">
              <Lock size={14} className="text-emerald-600 shrink-0" />
              <span>
                Intégrité financière active : toute ligne encaissée est strictement liée à une prescription clinique validée (Accueil, Consultation, Labo, Soins ou Hospitalisation).
              </span>
            </div>
          </div>
        </div>

        {/* Colonne Droite: Historique & Encaissement */}
        <div className="flex flex-col gap-6 overflow-hidden">
          
          {/* Zone 3: Historique Financier */}
          <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200 shrink-0">
            <h3 className="font-bold text-slate-900 flex items-center gap-2 mb-4">
              <CreditCard size={18} className="text-emerald-600" />
              Historique Financier
            </h3>
            
            <div className="grid grid-cols-2 gap-4">
              <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100 flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-1">Avoir Disponible</p>
                  <p className="text-2xl font-black text-emerald-700">{(totalAvoirDispo || 0).toLocaleString()} <span className="text-xs">FCFA</span></p>
                </div>
                {patientAvoirs.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-emerald-100 space-y-1">
                    {patientAvoirs.slice(0, 2).map((a, idx) => (
                      <div key={`${a.id}-${idx}`} className="flex justify-between text-[9px] font-bold text-emerald-500">
                        <span>{a.id}</span>
                        <span>{a.montant.toLocaleString()}</span>
                      </div>
                    ))}
                    {patientAvoirs.length > 2 && <p className="text-[8px] text-emerald-400">+{patientAvoirs.length - 2} autres</p>}
                  </div>
                )}
              </div>
              <div className="p-4 bg-rose-50 rounded-xl border border-rose-100 flex flex-col justify-between">
                <div>
                  <div className="flex justify-between items-start mb-1">
                    <p className="text-[10px] font-black text-rose-600 uppercase tracking-widest">Dette en cours</p>
                    {totalDetteEnCours > 0 && (
                      <div className="flex items-center gap-1">
                        <input 
                          type="checkbox" 
                          id="include-debt"
                          checked={includeExistingDebt}
                          onChange={(e) => setIncludeExistingDebt(e.target.checked)}
                          className="w-3 h-3 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                        />
                        <label htmlFor="include-debt" className="text-[9px] font-bold text-rose-600 cursor-pointer">Inclure</label>
                      </div>
                    )}
                  </div>
                  <p className="text-2xl font-black text-rose-700">{(totalDetteEnCours || 0).toLocaleString()} <span className="text-xs">FCFA</span></p>
                </div>
                {patientDettes.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-rose-100 space-y-1">
                    {patientDettes.slice(0, 2).map((d, idx) => (
                      <div key={`${d.id}-${idx}`} className="flex justify-between text-[9px] font-bold text-rose-500">
                        <span>{d.id}</span>
                        <span>{d.montantRestant.toLocaleString()}</span>
                      </div>
                    ))}
                    {patientDettes.length > 2 && <p className="text-[8px] text-rose-400">+{patientDettes.length - 2} autres</p>}
                  </div>
                )}
              </div>
            </div>
            
            {totalDetteEnCours > (parametres?.seuilDetteMax ?? 50000) && (
              <div className="mt-4 p-3 bg-rose-100 text-rose-700 rounded-lg text-xs font-bold flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <p>Attention: Le seuil de dette autorisé ({parametres?.seuilDetteMax ?? 50000} FCFA) est dépassé.</p>
              </div>
            )}
          </div>

          {/* Zone 4: Encaissement */}
          <div className="bg-slate-900 rounded-2xl p-6 shadow-xl text-white flex flex-col flex-1">
            <h3 className="font-bold flex items-center gap-2 mb-6 text-slate-300">
              <DollarSign size={18} />
              Encaissement & Validation
            </h3>

            <div className="space-y-3 mb-6 flex-1 overflow-y-auto custom-scrollbar pr-1">
              <div className="flex justify-between items-center text-xs text-slate-400">
                <span>Sous-total Prestations</span>
                <span className="font-bold">{(sousTotalPrestations || 0).toLocaleString()} FCFA</span>
              </div>
              
              {includeExistingDebt && (
                <div className="flex justify-between items-center text-xs text-rose-400">
                  <span>Dette Précédente Incluse</span>
                  <span className="font-bold">+{(totalDetteEnCours || 0).toLocaleString()} FCFA</span>
                </div>
              )}

              <div className="flex justify-between items-center pb-3 border-b border-slate-800 text-sm">
                <span className="text-slate-300 font-bold">Total Brut</span>
                <span className="font-black text-slate-100">{(totalFactureGlobal || 0).toLocaleString()} FCFA</span>
              </div>
              
              {totalAvoirDispo > 0 && (
                <div className="flex justify-between items-center py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <input 
                      type="checkbox" 
                      id="use-avoir-box"
                      checked={useAvoir} 
                      onChange={(e) => setUseAvoir(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-700 bg-slate-800 text-emerald-500 focus:ring-emerald-500"
                    />
                    <label htmlFor="use-avoir-box" className="text-emerald-400 cursor-pointer">Utiliser l'avoir disponible</label>
                  </div>
                  <span className="font-bold text-emerald-400">-{(montantAvoirApplique || 0).toLocaleString()} FCFA</span>
                </div>
              )}

              <div className="flex justify-between items-center py-4 border-y border-slate-800/50">
                <span className="text-lg font-black text-white">Net à payer</span>
                <span className="text-2xl font-black text-blue-400">{(netAPayer || 0).toLocaleString()} FCFA</span>
              </div>

              <div className="space-y-2 pt-2">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Montant remis par le patient</label>
                <div className="relative">
                  <input 
                    type="number" 
                    value={montantRemis}
                    onChange={(e) => {
                      setHasEditedMontantRemis(true);
                      setMontantRemis(e.target.value);
                    }}
                    className="w-full pl-4 pr-16 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white font-black text-lg focus:border-blue-500 outline-none font-mono"
                    placeholder="0"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 font-black text-slate-500 text-xs">FCFA</span>
                </div>
                {netAPayer > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setHasEditedMontantRemis(false);
                        setMontantRemis(String(netAPayer));
                      }}
                      className="px-2 py-1 text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-blue-400 rounded-lg border border-slate-700 transition-colors"
                    >
                      Exact
                    </button>
                    {[5000, 10000, 20000, 50000].filter(v => v >= netAPayer).map(val => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setHasEditedMontantRemis(true);
                          setMontantRemis(String(val));
                        }}
                        className="px-2 py-1 text-[10px] font-semibold bg-slate-800/80 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700/60 transition-colors font-mono"
                      >
                        {val.toLocaleString()} F
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2">
                {['CASH', 'MOBILE_MONEY', 'CARD'].map((mode) => (
                  <button 
                    key={mode}
                    onClick={() => setModePaiement(mode as any)}
                    className={`py-2 rounded-lg text-[10px] font-black border transition-all ${modePaiement === mode ? 'bg-blue-600 border-blue-600 text-white' : 'bg-slate-800 border-slate-700 text-slate-500 hover:bg-slate-700'}`}
                  >
                    {mode === 'CASH' ? 'Espèces' : mode === 'CARD' ? 'Carte' : 'Mobile'}
                  </button>
                ))}
              </div>

              {surplus > 0 && (
                <div className="mt-4 p-4 bg-emerald-950/40 border border-emerald-800/50 rounded-xl space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs text-emerald-400 font-bold uppercase tracking-wider">Surplus constaté</span>
                    <span className="font-black text-emerald-400">{(surplus || 0).toLocaleString()} FCFA</span>
                  </div>
                  <div className="flex gap-2">
                    <button 
                      onClick={() => setSurplusAction('RENDRE')}
                      className={`flex-1 py-2 rounded-lg text-[10px] font-bold border transition-all ${surplusAction === 'RENDRE' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-slate-800 border-slate-700 text-slate-500'}`}
                    >
                      Rendre Monnaie
                    </button>
                    <button 
                      onClick={() => setSurplusAction('AVANCE')}
                      className={`flex-1 py-2 rounded-lg text-[10px] font-bold border transition-all ${surplusAction === 'AVANCE' ? 'bg-blue-600 border-blue-600 text-white' : 'bg-slate-800 border-slate-700 text-slate-500'}`}
                    >
                      Mettre en Avance
                    </button>
                  </div>
                </div>
              )}

              {resteAPayer > 0 && remis > 0 && (
                <div className="p-3 bg-rose-900/30 border border-rose-800/50 rounded-lg flex justify-between items-center">
                  <span className="text-xs text-rose-400 font-medium">Reste à payer (Nouvelle Dette)</span>
                  <span className="font-bold text-rose-400">{(resteAPayer || 0).toLocaleString()} FCFA</span>
                </div>
              )}

              {isCreditBlocked && resteAPayer > 0 && (
                <div className="p-3 bg-rose-950/90 border border-rose-500 rounded-xl flex items-center gap-2.5 text-rose-200 text-xs font-bold animate-in fade-in">
                  <Lock size={16} className="text-rose-400 shrink-0" />
                  <span>🔒 Crédit Bloqué (Comptabilité) : Ce patient n'est pas autorisé à différer son paiement. Le montant net doit être encaissé en totalité.</span>
                </div>
              )}

              {!isCreditBlocked && resteAPayer > 0 && !canValidate && activeSession && (
                <div className="p-3 bg-amber-950/80 border border-amber-500/60 rounded-xl flex items-center gap-2.5 text-amber-200 text-xs font-bold animate-in fade-in">
                  <AlertTriangle size={16} className="text-amber-400 shrink-0" />
                  <span>⚠️ Paiement partiel / dette non autorisé pour ce profil ou plafond dépassé. Saisissez le montant exact ({netAPayer.toLocaleString()} FCFA).</span>
                </div>
              )}
            </div>

            {!activeSession && (
              <div className="p-3 bg-amber-950/80 border border-amber-600/50 rounded-xl flex items-center gap-2 text-amber-200 text-xs font-bold mb-2">
                <AlertCircle size={16} className="text-amber-400 shrink-0" />
                <span>⚠️ Session de caisse fermée : Ouvrez une session de caisse pour pouvoir enregistrer un paiement.</span>
              </div>
            )}

            <button 
              onClick={handleValidate}
              disabled={!canValidate || isProcessing || !activeSession}
              className="w-full py-4 bg-blue-600 text-white rounded-xl font-black uppercase tracking-widest hover:bg-blue-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {isProcessing ? "Traitement..." : !activeSession ? "Session Fermée (Caisse Requise)" : <><CheckCircle size={20} /> Valider & Imprimer</>}
            </button>
          </div>
        </div>
      </div>

      {/* Modal Reçu (Dual Format: A4 & Supermarché 80mm) */}
      {showReceipt && lastTransaction && (
        <PrintReceiptModal
          receipt={formatFacturationReceipt(lastTransaction)}
          establishment={establishment}
          onClose={() => setShowReceipt(false)}
        />
      )}
    </div>
  );
};
