import React, { useState, useEffect, useMemo } from 'react';
import {
  Pill,
  RefreshCw,
  Trash2,
  Plus,
  FileText,
  CheckCircle2,
  Clock,
  Search,
  Printer,
  ArrowLeft,
  PackageCheck,
  ExternalLink,
  Send,
  Loader2,
} from 'lucide-react';
import { Patient, User } from '../../types';
import { db, sanitizeData } from '../../src/firebase';
import { collection, doc, setDoc, onSnapshot, query } from 'firebase/firestore';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import { useSettings } from '../../hooks/useSettings';
import { useHospitalBranding, getPrintFontCss } from '../../src/utils/hospitalBranding';
import { PrintableHeader } from '../../components/common/PrintableHeader';
import { printElementDirectly } from '../../src/utils/print';
import { enqueueOfflineMutation } from '../../src/offline/offlineSyncEngine';

interface OrdonnanceTabProps {
  patient: Patient;
  user: User;
}

interface CatalogMed {
  id: string;
  name: string;
  dosage: string;
  form: string;
  unitLabel: string;
  price: number;
  stock: number;
}

interface DraftLine {
  uid: string;
  produit_id: string | null;
  name: string;
  posology: string;
  duration: string;
  quantity: number;
  unitLabel: string;
  price: number;
  est_externe: boolean;
  stockAvailable?: number;
}

interface StoredOrdonnance {
  id: string;
  patientId: string;
  prescripteurName: string;
  date: string;
  status: 'DELIVRE' | 'EN_ATTENTE' | 'EXTERNE_SEUL';
  notes?: string;
  items: {
    id: string;
    produit_id?: string | null;
    name: string;
    posology: string;
    duration: string;
    quantity: number;
    unitLabel?: string;
    price: number;
    est_externe: boolean;
  }[];
}

const OrdonnanceTab: React.FC<OrdonnanceTabProps> = ({ patient, user }) => {
  const { establishment } = useSettings();
  const branding = useHospitalBranding(establishment);
  const activeTenantId = getActiveTenantId(user, establishment);

  const [isComposing, setIsComposing] = useState(false);
  const [prescriptions, setPrescriptions] = useState<StoredOrdonnance[]>([]);
  const [catalogMeds, setCatalogMeds] = useState<CatalogMed[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Composer state (single clean view — 2-way prescription)
  const [searchQuery, setSearchQuery] = useState('');
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [notes, setNotes] = useState('');

  // Way 2: External / Out-of-pharmacy medication inline inputs (NO price)
  const [showExternalForm, setShowExternalForm] = useState(false);
  const [extName, setExtName] = useState('');
  const [extPosology, setExtPosology] = useState('');
  const [extDuration, setExtDuration] = useState('5');
  const [extQty, setExtQty] = useState('1');

  // Print state
  const [printOrd, setPrintOrd] = useState<StoredOrdonnance | null>(null);

  const patientFullName = `${patient.lastName || ''} ${patient.firstName || ''}`.trim() || 'Patient';
  const dmeRef = (patient as any).dmeNumber || (patient as any).dmeId || patient.id;

  // 1. Live listener merging permanent `prescriptions` (with external meds) + `pending_prescriptions` (live pharmacy status)
  useEffect(() => {
    const patientIdVariants = [
      patient.id,
      (patient as any).patientId,
      (patient as any).docId,
      (patient as any).dmeId,
    ]
      .filter(Boolean)
      .map((x) => String(x).toLowerCase());

    const isPatientMatch = (targetId?: string, dmeId?: string) => {
      const pIdStr = String(targetId || '').toLowerCase();
      const dmeStr = String(dmeId || '').toLowerCase();
      return patientIdVariants.includes(pIdStr) || (Boolean(dmeStr) && patientIdVariants.includes(dmeStr));
    };

    let pendingMap = new Map<string, any>();
    let permMap = new Map<string, any>();

    const rebuild = () => {
      const merged = new Map<string, StoredOrdonnance>();

      const processDoc = (data: any, docId: string, isPermanent: boolean) => {
        if (!belongsToTenant(data, activeTenantId)) return;
        if (!isPatientMatch(data.patientId, data.dmeId)) return;

        const key = String(data.id || docId);
        const existing = merged.get(key);
        const rawItems = Array.isArray(data.items) ? data.items : [];

        const mappedItems = rawItems.map((it: any, idx: number) => {
          const isExt = Boolean(it.est_externe || it.isExternal || it.externe);
          return {
            id: `${key}-${idx}`,
            produit_id: isExt ? null : it.produit_id || it.medicationId || it.id || null,
            name: String(it.name || it.medicationName || 'Médicament').trim(),
            posology: String(it.posology || it.dosageScheme || 'Selon prescription').trim(),
            duration: String(it.duration || '5').trim(),
            quantity: Number(it.quantity ?? it.totalBoxes ?? 1) || 1,
            unitLabel: String(it.unitLabel || it.packagingLabel || it.unite_base_label || '').trim(),
            price: isExt ? 0 : Number(it.price) || 0,
            est_externe: isExt,
          };
        });

        const isDelivered =
          Boolean(data.isDelivered) ||
          ['served', 'delivered', 'delivre', 'délivré', 'completed', 'dispensed', 'validated'].includes(
            String(data.status || data.statut || '').toLowerCase()
          );

        const hasInternal = mappedItems.some((i: any) => !i.est_externe);
        const computedStatus: StoredOrdonnance['status'] = !hasInternal
          ? 'EXTERNE_SEUL'
          : isDelivered
          ? 'DELIVRE'
          : 'EN_ATTENTE';

        if (!existing) {
          merged.set(key, {
            id: key,
            patientId: data.patientId || patient.id,
            prescripteurName: data.doctorName || data.doctor || data.prescriberName || 'Médecin',
            date: data.createdAt || data.date || new Date().toISOString(),
            status: computedStatus,
            notes: data.notes || undefined,
            items: mappedItems,
          });
        } else {
          // Permanent doc carries BOTH internal + external items; pending doc carries live delivery status
          merged.set(key, {
            ...existing,
            items: isPermanent && mappedItems.length >= existing.items.length ? mappedItems : existing.items,
            status:
              existing.status === 'DELIVRE' || computedStatus === 'DELIVRE'
                ? 'DELIVRE'
                : !hasInternal && existing.status === 'EXTERNE_SEUL'
                ? 'EXTERNE_SEUL'
                : 'EN_ATTENTE',
            notes: existing.notes || data.notes || undefined,
          });
        }
      };

      pendingMap.forEach((d, id) => processDoc(d, id, false));
      permMap.forEach((d, id) => processDoc(d, id, true));

      const sorted = Array.from(merged.values()).sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
      setPrescriptions(sorted);
      setLoading(false);
    };

    const unsubPending = onSnapshot(
      query(collection(db, 'pending_prescriptions')),
      (snap) => {
        pendingMap = new Map();
        snap.docs.forEach((d) => pendingMap.set(d.id, d.data()));
        rebuild();
      },
      () => setLoading(false)
    );

    const unsubPerm = onSnapshot(
      query(collection(db, 'prescriptions')),
      (snap) => {
        permMap = new Map();
        snap.docs.forEach((d) => permMap.set(d.id, d.data()));
        rebuild();
      },
      () => setLoading(false)
    );

    return () => {
      unsubPending();
      unsubPerm();
    };
  }, [patient.id, (patient as any).patientId, (patient as any).dmeId, activeTenantId]);

  // 2. Live Pharmacy Inventory (strictly scoped to hospital_id, zero dummy data)
  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'pharmacy_inventory')),
      (snap) => {
        const list: CatalogMed[] = [];
        snap.docs.forEach((ds) => {
          const d = ds.data();
          if (!belongsToTenant(d, activeTenantId)) return;
          const stockVal = Number(d.stock_actuel_base ?? d.stock ?? d.quantite ?? 0);
          const name = String(d.name || d.nomCommercial || d.nom || '').trim();
          if (!name) return;
          list.push({
            id: ds.id,
            name,
            dosage: String(
              d.dosage || (d.dosageValeur ? `${d.dosageValeur} ${d.dosageUnite || ''}`.trim() : '')
            ),
            form: String(d.formeGalenique || (Array.isArray(d.forms) ? d.forms[0] : '') || 'Unité'),
            unitLabel: String(d.unite_base_label || d.formeGalenique || 'Unité'),
            price: Number(d.prix_vente_detail ?? d.price ?? d.prixVente ?? 0),
            stock: stockVal,
          });
        });
        setCatalogMeds(list.sort((a, b) => a.name.localeCompare(b.name)));
      },
      () => setCatalogMeds([])
    );
    return () => unsub();
  }, [activeTenantId]);

  // Filtered in-stock pharmacy catalog for Way 1
  const inStockCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalogMeds.filter((m) => {
      if (m.stock <= 0) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.dosage.toLowerCase().includes(q) ||
        m.form.toLowerCase().includes(q)
      );
    });
  }, [catalogMeds, searchQuery]);

  const handleAddCatalogMed = (med: CatalogMed) => {
    if (draftLines.some((l) => l.produit_id === med.id)) {
      setDraftLines((prev) =>
        prev.map((l) => (l.produit_id === med.id ? { ...l, quantity: l.quantity + 1 } : l))
      );
      return;
    }
    setDraftLines((prev) => [
      ...prev,
      {
        uid: `cat-${med.id}-${Date.now()}`,
        produit_id: med.id,
        name: med.dosage ? `${med.name} ${med.dosage}` : med.name,
        posology: '1 prise matin et soir',
        duration: '5',
        quantity: 1,
        unitLabel: med.unitLabel,
        price: med.price,
        est_externe: false,
        stockAvailable: med.stock,
      },
    ]);
    setSearchQuery('');
  };

  const handleAddExternalMed = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = extName.trim();
    if (!clean) return;
    setDraftLines((prev) => [
      ...prev,
      {
        uid: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        produit_id: null,
        name: clean,
        posology: extPosology.trim() || 'Selon prescription médicale',
        duration: extDuration.trim() || '5',
        quantity: Math.max(1, parseInt(extQty, 10) || 1),
        unitLabel: 'unité(s)',
        price: 0,
        est_externe: true,
      },
    ]);
    setExtName('');
    setExtPosology('');
    setExtDuration('5');
    setExtQty('1');
  };

  const updateDraftLine = (uid: string, patch: Partial<DraftLine>) => {
    setDraftLines((prev) => prev.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));
  };

  const removeDraftLine = (uid: string) => {
    setDraftLines((prev) => prev.filter((l) => l.uid !== uid));
  };

  const triggerPrintOrdonnance = (ord: StoredOrdonnance) => {
    setPrintOrd(ord);
    setTimeout(() => {
      printElementDirectly('ordonnance-branded-print', {
        format: 'A4',
        title: `Ordonnance_${ord.id}_${patientFullName}`,
      });
    }, 100);
  };

  const persistOrdonnance = async (
    itemsToSave: DraftLine[],
    ordNotes: string,
    isRenewal = false
  ): Promise<StoredOrdonnance | null> => {
    if (isSubmitting || itemsToSave.length === 0) return null;
    setIsSubmitting(true);

    try {
      const today = new Date();
      const dateStr = today.toLocaleDateString('fr-FR');
      const ordId = `ORD-${Date.now().toString().slice(-6)}`;
      const doctorName = user?.name || user?.username || 'Médecin';
      const doctorId = user?.id || '';
      const visiteId = (patient as any).visite_id || '';

      const allItemsPayload = itemsToSave.map((it) => ({
        produit_id: it.est_externe ? null : it.produit_id,
        name: it.name,
        medicationName: it.name,
        posology: it.posology || 'Selon prescription',
        dosageScheme: it.posology || 'Selon prescription',
        duration: it.duration || '5',
        quantity: Number(it.quantity) || 1,
        unitLabel: it.unitLabel || '',
        price: it.est_externe ? 0 : Number(it.price) || 0,
        est_externe: Boolean(it.est_externe),
        isExternal: Boolean(it.est_externe),
        practitionerId: doctorId,
        practitionerName: doctorName,
      }));

      // STRICT ISOLATION: Only catalog items (!est_externe) go to Pharmacie queue (pending_prescriptions).
      // External items are NEVER sent to Pharmacie or Caisse.
      const pharmacyItems = allItemsPayload.filter((i) => !i.est_externe);

      const permPayload = sanitizeData(
        stampTenantData(
          {
            id: ordId,
            visite_id: visiteId,
            patientId: patient.id,
            dmeId: dmeRef,
            patientName: patientFullName,
            doctor: doctorName,
            doctorName,
            doctorId,
            prescriberId: doctorId,
            prescriberName: doctorName,
            date: dateStr,
            notes: ordNotes.trim() || '',
            items: allItemsPayload,
            status: pharmacyItems.length > 0 ? 'pending' : 'external_only',
            statut: pharmacyItems.length > 0 ? 'EN_ATTENTE_PHARMACIE' : 'ORDONNANCE_EXTERNE',
            createdAt: today.toISOString(),
          },
          user,
          establishment
        )
      );

      const pendingPayload =
        pharmacyItems.length > 0
          ? sanitizeData(
              stampTenantData(
                {
                  id: ordId,
                  visite_id: visiteId,
                  patientId: patient.id,
                  dmeId: dmeRef,
                  patient: patientFullName,
                  doctor: doctorName,
                  doctorName,
                  doctorId,
                  prescriberId: doctorId,
                  prescriberName: doctorName,
                  practitionerId: doctorId,
                  practitionerName: doctorName,
                  practitionerRole: user?.role || 'MEDECIN',
                  date: dateStr,
                  notes: ordNotes.trim() || '',
                  items: pharmacyItems,
                  createdAt: today.toISOString(),
                  status: 'pending',
                  statut: 'EN_ATTENTE_PHARMACIE',
                },
                user,
                establishment
              )
            )
          : null;

      // Local-first optimistic UI update & background Firestore sync
      const createdOrd: StoredOrdonnance = {
        id: ordId,
        patientId: patient.id,
        prescripteurName: doctorName,
        date: today.toISOString(),
        status: pharmacyItems.length > 0 ? 'EN_ATTENTE' : 'EXTERNE_SEUL',
        notes: ordNotes.trim() || undefined,
        items: allItemsPayload.map((it, idx) => ({
          id: `${ordId}-${idx}`,
          produit_id: it.produit_id,
          name: it.name,
          posology: it.posology,
          duration: it.duration,
          quantity: it.quantity,
          unitLabel: it.unitLabel,
          price: it.price,
          est_externe: it.est_externe,
        })),
      };

      setPrescriptions((prev) => [createdOrd, ...prev.filter((p) => p.id !== ordId)]);
      setIsComposing(false);
      setDraftLines([]);
      setNotes('');
      setSearchQuery('');
      setShowExternalForm(false);

      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail:
            pharmacyItems.length > 0
              ? `✓ Ordonnance ${ordId} ${isRenewal ? 'renouvelée' : 'enregistrée'} — ${pharmacyItems.length} médicament(s) transmis à la Pharmacie.`
              : `✓ Ordonnance externe ${ordId} enregistrée (prête à imprimer, non transmise à la Pharmacie).`,
        })
      );

      // Background Firestore writes with offline outbox fallback
      setDoc(doc(db, 'prescriptions', ordId), permPayload).catch(() =>
        enqueueOfflineMutation({
          hospital_id: activeTenantId,
          user_id: doctorId || 'system',
          entity: 'visites',
          collectionName: 'prescriptions',
          docId: ordId,
          action: 'SET',
          payload: permPayload,
        })
      );

      if (pendingPayload) {
        setDoc(doc(db, 'pending_prescriptions', ordId), pendingPayload).catch(() =>
          enqueueOfflineMutation({
            hospital_id: activeTenantId,
            user_id: doctorId || 'system',
            entity: 'visites',
            collectionName: 'pending_prescriptions',
            docId: ordId,
            action: 'SET',
            payload: pendingPayload,
          })
        );
      }

      setDoc(doc(collection(db, 'audit_logs')), {
        user: doctorName,
        role: 'DOCTOR',
        date: dateStr,
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `${isRenewal ? 'Renouvellement' : 'Création'} ordonnance (${ordId}) - ${patientFullName}`,
        details: {
          ordId,
          pharmacyCount: pharmacyItems.length,
          externalCount: allItemsPayload.length - pharmacyItems.length,
        },
        module: 'Consultation',
      }).catch(() => {});

      return createdOrd;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRenew = async (ord: StoredOrdonnance) => {
    const lines: DraftLine[] = ord.items.map((it, idx) => ({
      uid: `ren-${idx}-${Date.now()}`,
      produit_id: it.est_externe ? null : it.produit_id || null,
      name: it.name,
      posology: it.posology,
      duration: it.duration,
      quantity: it.quantity,
      unitLabel: it.unitLabel || '',
      price: it.est_externe ? 0 : it.price,
      est_externe: it.est_externe,
    }));
    await persistOrdonnance(lines, ord.notes || '', true);
  };

  const pharmacyCount = draftLines.filter((l) => !l.est_externe).length;
  const externalCount = draftLines.filter((l) => l.est_externe).length;

  return (
    <div className="space-y-4">
      {/* Compact Header matching the rest of Consultation Dossier Patient */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-3 rounded-2xl border border-slate-200">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <Pill size={16} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-black text-slate-900 truncate">
              {isComposing ? 'Nouvelle Ordonnance Médicale' : 'Ordonnances & Traitements'}
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {isComposing
                ? 'Sélectionnez les médicaments en stock à la Pharmacie ou ajoutez un médicament hors pharmacie (externe).'
                : `${prescriptions.length} ordonnance${prescriptions.length > 1 ? 's' : ''} enregistrée${prescriptions.length > 1 ? 's' : ''} pour ce patient`}
            </p>
          </div>
        </div>

        {isComposing ? (
          <button
            type="button"
            onClick={() => setIsComposing(false)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft size={14} /> Retour aux ordonnances
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setIsComposing(true)}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <Plus size={14} /> Prescrire une Ordonnance
          </button>
        )}
      </div>

      {/* SINGLE-VIEW SEAMLESS 2-WAY PRESCRIPTION COMPOSER */}
      {isComposing ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
          {/* Way 1: Search Pharmacy In-Stock Catalog */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <PackageCheck size={13} className="text-emerald-600" />
                1. Catalogue Pharmacie (Produits en stock)
              </label>
              <button
                type="button"
                onClick={() => setShowExternalForm((v) => !v)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer border transition-colors ${
                  showExternalForm
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <ExternalLink size={12} />
                {showExternalForm ? 'Fermer saisie externe' : '+ Médicament hors pharmacie (externe)'}
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un médicament disponible en stock à la pharmacie..."
                className="w-full pl-9 pr-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 focus:bg-white"
              />
            </div>

            {/* Compact Catalog Results */}
            <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 bg-slate-50/40">
              {inStockCatalog.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  {catalogMeds.length === 0
                    ? 'Aucun produit en stock dans le Catalogue Pharmacie.'
                    : 'Aucun médicament en stock ne correspond à votre recherche.'}
                </div>
              ) : (
                inStockCatalog.slice(0, 25).map((med) => {
                  const alreadyAdded = draftLines.some((l) => l.produit_id === med.id);
                  return (
                    <div
                      key={med.id}
                      onClick={() => handleAddCatalogMed(med)}
                      className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-emerald-50/70 cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900 truncate">
                          {med.name} {med.dosage && <span className="font-semibold text-slate-500">{med.dosage}</span>}
                        </p>
                        <p className="text-[10.5px] text-slate-500">
                          {med.form} •{' '}
                          <span className="text-emerald-700 font-bold">
                            Stock : {med.stock} {med.unitLabel}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono font-bold text-slate-700">
                          {med.price.toLocaleString('fr-FR')} F
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                            alreadyAdded
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {alreadyAdded ? '+1' : '+ Ajouter'}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Way 2: External / Out-of-Pharmacy Medication (NO Price, NOT sent to Pharmacy/Caisse) */}
          {showExternalForm && (
            <form
              onSubmit={handleAddExternalMed}
              className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <ExternalLink size={12} className="text-slate-500" />
                  2. Ajouter un Médicament Hors Pharmacie (Externe)
                </span>
                <span className="text-[10px] font-semibold text-slate-500">
                  Sans prix • Non envoyé à la Pharmacie ni à la Caisse
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={extName}
                  onChange={(e) => setExtName(e.target.value)}
                  placeholder="Nom du médicament & dosage (ex: Augmentin 1g)"
                  className="sm:col-span-5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                  required
                />
                <input
                  type="text"
                  value={extPosology}
                  onChange={(e) => setExtPosology(e.target.value)}
                  placeholder="Posologie (ex: 1 cp matin et soir)"
                  className="sm:col-span-4 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                />
                <input
                  type="text"
                  value={extDuration}
                  onChange={(e) => setExtDuration(e.target.value)}
                  placeholder="Durée (j)"
                  className="sm:col-span-1 px-2 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg text-center focus:outline-none focus:border-slate-500"
                  title="Durée en jours"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-black cursor-pointer transition-colors"
                >
                  + Ajouter
                </button>
              </div>
            </form>
          )}

          {/* Selected Prescription Lines (Inline Posology Editing) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-600">
                Lignes de l&apos;ordonnance ({draftLines.length})
              </h4>
              {draftLines.length > 0 && (
                <div className="flex items-center gap-2 text-[10.5px] font-bold">
                  {pharmacyCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {pharmacyCount} Pharmacie
                    </span>
                  )}
                  {externalCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-300">
                      {externalCount} Hors pharmacie
                    </span>
                  )}
                </div>
              )}
            </div>

            {draftLines.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-400">
                Sélectionnez un médicament du catalogue ci-dessus ou ajoutez un médicament hors pharmacie.
              </div>
            ) : (
              <div className="space-y-2">
                {draftLines.map((line) => (
                  <div
                    key={line.uid}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center p-2.5 rounded-xl border border-slate-200 bg-slate-50/60"
                  >
                    <div className="md:col-span-4 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-extrabold text-slate-900 truncate">{line.name}</span>
                        {line.est_externe ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[9.5px] font-black uppercase">
                            Hors pharmacie
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9.5px] font-black uppercase">
                            Pharmacie
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="md:col-span-4">
                      <input
                        type="text"
                        value={line.posology}
                        onChange={(e) => updateDraftLine(line.uid, { posology: e.target.value })}
                        placeholder="Posologie..."
                        className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-center gap-1">
                      <input
                        type="text"
                        value={line.duration}
                        onChange={(e) => updateDraftLine(line.uid, { duration: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg text-center focus:outline-none focus:border-emerald-500"
                        title="Durée en jours"
                      />
                      <span className="text-[10.5px] font-bold text-slate-500 shrink-0">j</span>
                    </div>

                    <div className="md:col-span-1">
                      <input
                        type="number"
                        min={1}
                        max={line.stockAvailable || 999}
                        value={line.quantity}
                        onChange={(e) =>
                          updateDraftLine(line.uid, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono font-bold bg-white border border-slate-200 rounded-lg text-center focus:outline-none focus:border-emerald-500"
                        title="Quantité"
                      />
                    </div>

                    <div className="md:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => removeDraftLine(line.uid)}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                        title="Retirer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Optional clinical recommendations */}
          <div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Recommandations ou consignes particulières (facultatif)..."
              className="w-full px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-emerald-500 focus:bg-white"
            />
          </div>

          {/* Footer Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <p className="text-[11px] text-slate-500">
              {pharmacyCount > 0
                ? 'Les produits Pharmacie seront transmis pour dispensation (facturation après validation Pharmacie).'
                : 'Les médicaments hors pharmacie figurent sur l’ordonnance imprimée et le compte-rendu uniquement.'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={draftLines.length === 0}
                onClick={() =>
                  triggerPrintOrdonnance({
                    id: `ORD-APERCU`,
                    patientId: patient.id,
                    prescripteurName: user?.name || user?.username || 'Médecin',
                    date: new Date().toISOString(),
                    status: pharmacyCount > 0 ? 'EN_ATTENTE' : 'EXTERNE_SEUL',
                    notes: notes.trim() || undefined,
                    items: draftLines.map((l) => ({
                      id: l.uid,
                      produit_id: l.produit_id,
                      name: l.name,
                      posology: l.posology,
                      duration: l.duration,
                      quantity: l.quantity,
                      unitLabel: l.unitLabel,
                      price: l.price,
                      est_externe: l.est_externe,
                    })),
                  })
                }
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Printer size={14} /> Imprimer / PDF
              </button>
              <button
                type="button"
                disabled={draftLines.length === 0 || isSubmitting}
                onClick={() => persistOrdonnance(draftLines, notes, false)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shadow-xs"
              >
                {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                Valider l&apos;Ordonnance
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* CLEAN COMPACT ORDONNANCE HISTORY */
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400">Chargement des ordonnances...</div>
          ) : prescriptions.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <FileText size={28} className="mx-auto text-slate-300" />
              <p className="text-xs font-bold text-slate-500">Aucune ordonnance prescrite pour ce patient.</p>
              <button
                type="button"
                onClick={() => setIsComposing(true)}
                className="mt-1 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={13} /> Prescrire une Ordonnance
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase text-slate-500">
                    <th className="px-4 py-2.5 text-left">Date &amp; Réf.</th>
                    <th className="px-4 py-2.5 text-left">Prescripteur</th>
                    <th className="px-4 py-2.5 text-left">Médicaments &amp; Posologies</th>
                    <th className="px-4 py-2.5 text-center">Statut</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {prescriptions.map((ord) => (
                    <tr key={ord.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-mono font-black text-blue-700">{ord.id}</p>
                        <p className="text-[10.5px] text-slate-500">
                          {new Date(ord.date).toLocaleDateString('fr-FR')}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-800 whitespace-nowrap">
                        {ord.prescripteurName}
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-1">
                          {ord.items.map((it) => (
                            <div key={it.id} className="flex flex-wrap items-center gap-1.5">
                              <span className="font-extrabold text-slate-900">{it.name}</span>
                              <span className="text-[11px] text-slate-500">
                                — {it.posology} ({it.duration} j • Qté {it.quantity})
                              </span>
                              {it.est_externe && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-600 text-[9px] font-black uppercase">
                                  Hors pharmacie
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                            ord.status === 'DELIVRE'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : ord.status === 'EXTERNE_SEUL'
                              ? 'bg-slate-100 text-slate-700 border-slate-300'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {ord.status === 'DELIVRE' ? (
                            <>
                              <CheckCircle2 size={10} /> Délivré
                            </>
                          ) : ord.status === 'EXTERNE_SEUL' ? (
                            'Externe'
                          ) : (
                            <>
                              <Clock size={10} /> En attente Pharmacie
                            </>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => triggerPrintOrdonnance(ord)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            title="Imprimer / Exporter PDF"
                          >
                            <Printer size={12} /> PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRenew(ord)}
                            disabled={isSubmitting}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                            title="Renouveler cette ordonnance"
                          >
                            <RefreshCw size={12} /> Renouveler
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Hidden Branded A4 Print Template (Hospital Logo + Both Pharmacy & External Meds, NO Prices) */}
      {printOrd && (
        <div className="hidden">
          <div
            id="ordonnance-branded-print"
            className="bg-white p-6 text-slate-900 space-y-5"
            style={{ fontFamily: getPrintFontCss(branding.printFontFamily) }}
          >
            <PrintableHeader
              branding={branding}
              variant="A4"
              documentBadge="PRESCRIPTION MÉDICALE"
              documentTitle="ORDONNANCE MÉDICALE"
              documentRef={printOrd.id}
              documentDate={new Date(printOrd.date).toLocaleDateString('fr-FR')}
            />

            <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <p className="text-[10px] font-black uppercase text-slate-400">Patient</p>
                <p className="font-black text-slate-900 text-sm">{patientFullName}</p>
                <p className="font-mono text-[11px] text-slate-600">
                  DME : {dmeRef} • {patient.age ? `${patient.age} ans` : 'Âge N/R'} •{' '}
                  {patient.gender === 'F' ? 'Féminin' : 'Masculin'}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase text-slate-400">Médecin Prescripteur</p>
                <p className="font-bold text-slate-900 text-sm">{printOrd.prescripteurName}</p>
                <p className="text-[11px] text-slate-600">
                  Date : {new Date(printOrd.date).toLocaleDateString('fr-FR')}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                Traitements Prescrits
              </h4>
              {printOrd.items.map((it, idx) => (
                <div key={it.id} className="pb-2.5 border-b border-slate-100">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-black text-slate-900">
                      {idx + 1}. {it.name}
                    </p>
                    <span className="text-[11px] font-bold text-slate-600">
                      Qté : {it.quantity} {it.unitLabel || ''}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 mt-0.5 pl-4">
                    <strong>Posologie :</strong> {it.posology} — <strong>Durée :</strong> {it.duration} jour(s)
                  </p>
                </div>
              ))}
            </div>

            {printOrd.notes && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <strong className="uppercase text-[10px] text-slate-500 block mb-0.5">Recommandations :</strong>
                <p className="text-slate-800">{printOrd.notes}</p>
              </div>
            )}

            <div className="pt-8 flex justify-end">
              <div className="text-center w-56">
                <p className="text-xs font-bold text-slate-700">Signature &amp; Cachet du Médecin</p>
                <div className="h-14 border-b border-slate-300" />
                <p className="text-[10.5px] font-semibold text-slate-500 mt-1">{printOrd.prescripteurName}</p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 text-center text-[10px] text-slate-500">
              {branding.invoiceFooter}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrdonnanceTab;
