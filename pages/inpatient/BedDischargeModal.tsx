import React, { useState } from 'react';
import { 
  X, AlertTriangle, LogOut, CheckCircle2, 
  Calendar, Clock, User, BedDouble, Building2
} from 'lucide-react';
import { db, sanitizeData } from '../../src/firebase';
import { 
  doc, updateDoc, writeBatch, query, 
  collection, where, getDocs, setDoc 
} from 'firebase/firestore';
import { Bed, Room, User as UserType } from '../../types';
import { getActiveTenantId, stampTenantData } from '../../src/utils/tenant';
import { resolvePatientPartnerAndPricing } from '../../src/utils/partenairesEngine';
import { SmartAutocompleteTextarea } from '../../components/common/SmartAutocompleteField';

interface BedDischargeModalProps {
  isOpen: boolean;
  onClose: () => void;
  bed: Bed | null;
  room?: Room | null;
  currentUser?: UserType;
  onSuccess?: () => void;
}

export const BedDischargeModal: React.FC<BedDischargeModalProps> = ({
  isOpen,
  onClose,
  bed,
  room,
  currentUser,
  onSuccess
}) => {
  const [dischargeReason, setDischargeReason] = useState<'Retour à domicile' | 'Transfert externe' | 'Sortie contre avis médical' | 'Décès' | 'Autre'>('Retour à domicile');
  const [dischargeNotes, setDischargeNotes] = useState('');
  const [stayBillingMode, setStayBillingMode] = useState<'OBSERVATION' | 'FULL_DAY'>('OBSERVATION');
  const [observationAmount, setObservationAmount] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen || !bed) return null;

  // Calculate stay duration
  const getStayDuration = () => {
    if (!bed.admissionDate) return "Non précisé";
    const admDateTimeStr = `${bed.admissionDate}T${bed.admissionTime || '00:00'}:00`;
    const admTime = new Date(admDateTimeStr).getTime();
    const nowTime = new Date().getTime();
    if (isNaN(admTime)) return "Moins d'un jour";
    const diffMs = Math.max(0, nowTime - admTime);
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const days = Math.floor(diffHours / 24);
    const hours = diffHours % 24;

    if (days === 0 && hours === 0) return "Moins d'une heure";
    if (days === 0) return `${hours} heure${hours > 1 ? 's' : ''}`;
    return `${days} jour${days > 1 ? 's' : ''}${hours > 0 ? `, ${hours} heure${hours > 1 ? 's' : ''}` : ''}`;
  };

  const getStayHours = (): number => {
    if (!bed.admissionDate) return 0;
    const admDateTimeStr = `${bed.admissionDate}T${bed.admissionTime || '00:00'}:00`;
    const admTime = new Date(admDateTimeStr).getTime();
    if (isNaN(admTime)) return 0;
    return Math.max(0, (Date.now() - admTime) / (1000 * 60 * 60));
  };

  const getDaysStayed = () => {
    const diffHours = Math.max(1, getStayHours());
    return Math.max(1, Math.ceil(diffHours / 24));
  };

  const stayHours = getStayHours();
  const isLessThanOneDay = stayHours < 24;
  const isAdmittedAsObservation = (bed as any).stayBillingType === 'OBSERVATION';
  const isObservationEligible = isAdmittedAsObservation || isLessThanOneDay;
  const dailyRate = Number(bed.dailyRate ?? bed.tarifJournalier ?? 15000);
  const daysStayed = getDaysStayed();
  const isObservationBilling = isObservationEligible && stayBillingMode === 'OBSERVATION';
  const parsedObservationCost = Math.max(0, parseFloat(observationAmount) || 0);
  const estimatedBedCost = isObservationBilling ? parsedObservationCost : daysStayed * dailyRate;

  const handleConfirmDischarge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isObservationBilling && observationAmount.trim() === '') {
      setErrorMsg("Veuillez saisir le montant de l'observation (ou 0 si exonéré), ou choisissez « Facturer 1 Journée Complète ».");
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const batch = writeBatch(db);
      const now = new Date();
      const dischargeDate = now.toISOString().split('T')[0];
      const dischargeTime = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const duration = getStayDuration();

      // 1. Update Inpatient Record
      if (bed.patientId) {
        const inpQuery = query(
          collection(db, 'inpatient_records'),
          where('patientId', '==', bed.patientId),
          where('status', '==', 'admitted')
        );
        const inpSnap = await getDocs(inpQuery);
        let activeInpId = '';
        if (!inpSnap.empty) {
          const inpDoc = inpSnap.docs[0];
          activeInpId = inpDoc.id;
          batch.update(doc(db, 'inpatient_records', inpDoc.id), sanitizeData({
            status: 'discharged',
            dischargeDate,
            dischargeTime,
            dischargedBy: currentUser?.name || 'Personnel Hospitalisation',
            dischargedById: currentUser?.id || '',
            dischargeReason,
            dischargeNotes: dischargeNotes.trim() || undefined,
            duration,
            stayBillingType: isObservationBilling ? 'OBSERVATION' : 'FULL_DAY',
            finalDaysLocked: true,
            lockedDays: isObservationBilling ? 1 : daysStayed,
            lastUpdated: now.toISOString()
          }));
        }

        // 2. Update patient document in patients
        const patientRef = doc(db, 'patients', bed.patientId);
        batch.set(patientRef, sanitizeData({
          hospitalizationStatus: 'sorti',
          status: 'sorti',
          admittedBedId: null,
          admittedBedName: null,
          dischargeDate,
          lastUpdated: now.toISOString()
        }), { merge: true });

        // 2b. Automated Hospitalisation Billing (Days Stayed × Bed Daily Rate minus already-paid stay fees + Unpaid Lab/Pharmacy)
        const billingItems: any[] = [];
        const [rxSnap, labSnap, careSnap, existingPrSnap] = await Promise.all([
          getDocs(query(collection(db, 'pending_prescriptions'), where('patientId', '==', bed.patientId))),
          getDocs(query(collection(db, 'lab_requests'), where('patientId', '==', bed.patientId))),
          getDocs(query(collection(db, 'nursing_acts'), where('patientId', '==', bed.patientId))),
          getDocs(query(collection(db, 'payment_requests'), where('patientId', '==', bed.patientId)))
        ]);

        const visiteId = (bed as any).visite_id || '';
        let alreadyPaidStay = 0;
        let hasPendingStayInvoice = false;
        let pendingStayDocId: string | null = null;
        let pendingStayPaid = 0;
        existingPrSnap.docs.forEach(d => {
          const data = d.data();
          if (String(data.type || '').toUpperCase() !== 'HOSPITALISATION') return;
          if (visiteId && data.visite_id && data.visite_id !== visiteId) return;
          const st = String(data.status || '').toUpperCase();
          if (st === 'CANCELLED') return;
          const paid = Number(data.amountPaid || 0);
          if (paid > 0) alreadyPaidStay += paid;
          const matchesActiveStay = activeInpId ? d.id === `HOSP-STAY-${activeInpId}` : d.id.startsWith('HOSP-STAY-');
          if (st !== 'PAID' && matchesActiveStay) {
            hasPendingStayInvoice = true;
            pendingStayDocId = d.id;
            pendingStayPaid = paid;
          }
        });

        const remainingBedCost = Math.max(0, estimatedBedCost - alreadyPaidStay);
        if (hasPendingStayInvoice && pendingStayDocId) {
          // Update the existing canonical HOSP-STAY-* invoice in Caisse so Observation / reduced amount is reflected immediately
          const nextRemaining = Math.max(0, estimatedBedCost - pendingStayPaid);
          const nextStatus = nextRemaining <= 0 ? (pendingStayPaid > 0 ? 'PAID' : 'CANCELLED') : (pendingStayPaid > 0 ? 'PARTIAL' : 'PENDING');
          const roomMeta = [room?.name || bed.roomName || 'Chambre', bed.name].filter(Boolean).join(' - ');
          const stayLabel = isObservationBilling
            ? `Mise en Observation (${getStayDuration()}) — ${roomMeta}`
            : `Frais d'hospitalisation (${daysStayed} jour${daysStayed > 1 ? 's' : ''} x ${dailyRate.toLocaleString('fr-FR')} CFA) — ${roomMeta}`;

          batch.update(doc(db, 'payment_requests', pendingStayDocId), sanitizeData({
            items: [
              {
                id: `hosp-stay-line-${pendingStayDocId.replace('HOSP-STAY-', '')}`,
                name: stayLabel,
                quantity: isObservationBilling ? 1 : daysStayed,
                unitPrice: isObservationBilling ? estimatedBedCost : dailyRate,
                totalPrice: estimatedBedCost,
                status: nextRemaining <= 0 ? 'PAID' : 'PENDING',
              },
            ],
            stayDays: isObservationBilling ? 1 : daysStayed,
            totalAmount: estimatedBedCost,
            remainingAmount: nextRemaining,
            status: nextStatus,
            stayBillingType: isObservationBilling ? 'OBSERVATION' : 'FULL_DAY',
            finalDaysLocked: true,
            lockedDays: isObservationBilling ? 1 : daysStayed,
            updatedAt: now.toISOString(),
          }));
        } else if (remainingBedCost > 0 && !hasPendingStayInvoice) {
          const baseStayLabel = isObservationBilling
            ? `Mise en Observation (${getStayDuration()}) : ${room?.name || bed.roomName || 'Chambre'} - ${bed.name}`
            : `Séjour Hospitalisation : ${room?.name || bed.roomName || 'Chambre'} - ${bed.name} (${daysStayed} j × ${dailyRate.toLocaleString()} FCFA)`;
          billingItems.push({
            id: `ITEM-BED-${bed.id}`,
            name: alreadyPaidStay > 0
              ? `Complément ${baseStayLabel} (- ${alreadyPaidStay.toLocaleString()} FCFA déjà réglés)`
              : baseStayLabel,
            quantity: isObservationBilling || alreadyPaidStay > 0 ? 1 : daysStayed,
            unitPrice: isObservationBilling || alreadyPaidStay > 0 ? remainingBedCost : dailyRate,
            totalPrice: remainingBedCost,
            practitionerId: currentUser?.id || '',
            practitionerName: currentUser?.name || 'Hospitalisation'
          });
        }

        // Aggregate Care Charges (Soins Infirmiers parameterized acts)
        const careGrouped = new Map<string, { name: string; count: number; unitPrice: number }>();
        careSnap.docs.forEach(d => {
          const data = d.data();
          const pSt = String(data.paymentStatus || '').toUpperCase();
          if (!['PAID', 'SOLDE'].includes(pSt) && String(data.status || '').toUpperCase() !== 'CANCELLED') {
            const unitP = Number(data.unitPrice ?? data.price ?? 0);
            if (unitP > 0 && !data.billedAtPrescription) {
              const key = `${data.actName || data.type || 'Soin'}_${unitP}`;
              const existing = careGrouped.get(key) || { name: data.actName || data.type || 'Soin infirmier', count: 0, unitPrice: unitP };
              existing.count += 1;
              careGrouped.set(key, existing);
            }
          }
        });
        careGrouped.forEach((val, key) => {
          billingItems.push({
            id: `ITEM-CARE-${key}`,
            name: `Soins Hospitalisation : ${val.name} (${val.count}x)`,
            quantity: val.count,
            unitPrice: val.unitPrice,
            totalPrice: val.count * val.unitPrice
          });
        });

        rxSnap.docs.forEach(d => {
          const data = d.data();
          const st = String(data.status || '').toUpperCase();
          const pSt = String(data.paymentStatus || '').toUpperCase();
          if (!['PAID', 'DELIVERED', 'DISPENSED', 'CANCELLED'].includes(st) && !['PAID', 'SOLDE'].includes(pSt)) {
            const amt = Number(data.totalAmount || 0);
            if (amt > 0) {
              billingItems.push({
                id: `ITEM-RX-${d.id}`,
                name: `Ordonnance Pharmacie (${data.items?.map((i: any) => i.name).join(', ') || d.id})`,
                quantity: 1,
                unitPrice: amt,
                totalPrice: amt
              });
            }
          }
        });

        labSnap.docs.forEach(d => {
          const data = d.data();
          const pSt = String(data.paymentStatus || '').toUpperCase();
          if (!['PAID', 'SOLDE'].includes(pSt) && String(data.status || '').toUpperCase() !== 'CANCELLED') {
            const amt = Number(data.totalCost || data.totalAmount || data.price || 0);
            if (amt > 0) {
              billingItems.push({
                id: `ITEM-LAB-${d.id}`,
                name: `Examen Labo : ${data.examName || (data.exams?.[0]?.name) || d.id}`,
                quantity: 1,
                unitPrice: amt,
                totalPrice: amt
              });
            }
          }
        });

        const grossHospitalisationInvoice = billingItems.reduce((sum, it) => sum + (it.totalPrice || 0), 0);
        const hospTenantId = getActiveTenantId(currentUser);
        const hospPartnerEval =
          grossHospitalisationInvoice > 0
            ? await resolvePatientPartnerAndPricing({
                tenantId: hospTenantId,
                patientId: bed.patientId,
                visiteId: (bed as any).visite_id || '',
                moduleCode: 'HOSPITALISATION',
                prixInitial: grossHospitalisationInvoice,
              })
            : { partner: null, matricule: '', pricing: null };
        const hospPricing = hospPartnerEval.pricing;
        const totalHospitalisationInvoice = hospPricing
          ? hospPricing.net_a_payer_patient
          : grossHospitalisationInvoice;

        if (grossHospitalisationInvoice > 0) {
          const reqId = `REQ-HOSP-${Date.now()}`;
          batch.set(doc(db, 'payment_requests', reqId), sanitizeData(stampTenantData({
            id: reqId,
            patientId: bed.patientId,
            patientName: bed.patientName || 'Patient Hospitalisé',
            visite_id: (bed as any).visite_id || '',
            requestingService: 'Hospitalisation',
            sourceModule: 'Inpatient',
            type: 'HOSPITALISATION',
            items: billingItems,
            totalAmount: totalHospitalisationInvoice,
            amountPaid: 0,
            status: totalHospitalisationInvoice <= 0 ? 'PAID' : 'PENDING',
            ...(hospPricing
              ? {
                  partenaire_id: hospPricing.partenaire_id,
                  partenaire_nom: hospPricing.partenaire_nom,
                  partenaire_code: hospPricing.partenaire_code,
                  partenaire_matricule: hospPartnerEval.matricule || '',
                  mode_avantage: hospPricing.mode_avantage,
                  partenaire_module_code: 'HOSPITALISATION',
                  prix_unitaire_initial: hospPricing.prix_unitaire_initial,
                  taux_avantage_applique: hospPricing.taux_avantage_applique,
                  montant_avantage: hospPricing.montant_avantage,
                  net_a_payer_patient: hospPricing.net_a_payer_patient,
                }
              : {}),
            createdAt: now.toISOString(),
            createdBy: currentUser?.name || 'Hospitalisation',
            createdById: currentUser?.id || ''
          }, currentUser)));
        }

        // 3. Register in discharges_waiting for Reception & Cashier clearance
        const dwRef = doc(db, 'discharges_waiting', bed.patientId);
        batch.set(dwRef, sanitizeData(stampTenantData({
          id: bed.patientId,
          patientId: bed.patientId,
          name: bed.patientName,
          admissionDate: bed.admissionDate || dischargeDate,
          dischargeDate,
          department: 'Hospitalisation',
          bedName: bed.name,
          medicalClearance: true,
          hospitalizationClosed: true,
          financialClearance: totalHospitalisationInvoice === 0,
          dischargedBy: currentUser?.name || 'Personnel Hospitalisation',
          dischargeReason,
          createdAt: now.toISOString()
        }, currentUser)));
      }

      // 4. Immediately revert Bed to LIBRE
      const bedRef = doc(db, 'beds', bed.id);
      batch.update(bedRef, {
        status: 'LIBRE',
        patientId: null,
        patientName: null,
        patientAge: null,
        patientGender: null,
        patientDossier: null,
        admissionDate: null,
        admissionTime: null,
        admissionDoctor: null,
        admissionDoctorId: null,
        admissionReason: null,
        admissionOrigin: null,
        priority: null,
        stayBillingType: null,
        lastUpdated: now.toISOString()
      });

      await batch.commit();

      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: {
          message: `Lit ${bed.name} libéré avec succès. Sortie enregistrée pour ${bed.patientName}.`,
          type: 'success'
        }
      }));

      if (onSuccess) onSuccess();
      onClose();
    } catch (err: any) {
      console.error("Discharge error:", err);
      setErrorMsg(err.message || "Erreur lors de la libération du lit.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-xl max-h-[92vh] rounded-[32px] shadow-2xl border border-slate-200 overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between bg-rose-50/50 shrink-0">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-rose-600 text-white rounded-2xl flex items-center justify-center shadow-md shadow-rose-500/20">
              <LogOut size={24} />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight">Libérer le Lit / Sortie</h2>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mt-0.5">
                Confirmation de sortie du patient & remise à disposition
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-2xl transition-colors cursor-pointer"
          >
            <X size={22} />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleConfirmDischarge} className="p-5 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto">
          {errorMsg && (
            <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl flex items-center gap-3 text-sm font-bold animate-in fade-in">
              <AlertTriangle size={20} className="shrink-0 text-rose-500" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Facturation Automatique du Séjour ou Mise en Observation */}
          <div className={`p-4 border rounded-2xl space-y-3 ${isObservationEligible ? 'bg-amber-50/70 border-amber-200' : 'bg-indigo-50/70 border-indigo-200'}`}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className={`text-[10px] font-black uppercase tracking-wider ${isObservationEligible ? 'text-amber-700' : 'text-indigo-600'}`}>
                  {isAdmittedAsObservation
                    ? `🩺 Admission en Observation (${getStayDuration()})`
                    : isLessThanOneDay
                    ? `⏱️ Séjour < 24h (${getStayDuration()}) — Observation`
                    : 'Facturation Automatique Lit'}
                </p>
                <p className="text-xs font-bold text-slate-700 mt-0.5">
                  {isObservationBilling
                    ? 'Tarification personnalisée (Mise en observation)'
                    : `${daysStayed} jour${daysStayed > 1 ? 's' : ''} × ${dailyRate.toLocaleString()} FCFA / jour`}
                </p>
              </div>
              <div className="text-right">
                <span className={`text-base font-black tabular-nums ${isObservationEligible ? 'text-amber-800' : 'text-indigo-700'}`}>
                  {estimatedBedCost.toLocaleString()} FCFA
                </span>
                <p className="text-[10px] text-slate-500 font-medium">+ impayés Labo/Pharma</p>
              </div>
            </div>

            {isObservationEligible && (
              <div className="space-y-2.5 pt-2 border-t border-amber-200/70">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setStayBillingMode('OBSERVATION')}
                    className={`px-3 py-2 rounded-xl text-[11px] font-black border transition-all cursor-pointer ${
                      stayBillingMode === 'OBSERVATION'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-50'
                    }`}
                  >
                    🩺 Observation (Montant libre)
                  </button>
                  <button
                    type="button"
                    onClick={() => setStayBillingMode('FULL_DAY')}
                    className={`px-3 py-2 rounded-xl text-[11px] font-black border transition-all cursor-pointer ${
                      stayBillingMode === 'FULL_DAY'
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    🛏️ Journée Complète ({dailyRate.toLocaleString()} F)
                  </button>
                </div>

                {stayBillingMode === 'OBSERVATION' && (
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-wider text-amber-900 block mb-1">
                      Montant à facturer pour l&apos;observation (FCFA)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={observationAmount}
                      onChange={(e) => setObservationAmount(e.target.value)}
                      placeholder={`Ex: 1500 (ou 0 si gratuit • Tarif jour: ${dailyRate.toLocaleString()} F)`}
                      className="w-full px-3.5 py-2.5 bg-white border border-amber-300 rounded-xl text-sm font-black text-slate-900 outline-none focus:border-amber-600 font-mono"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Patient and Bed Summary */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Patient</span>
                <h3 className="font-black text-slate-900 text-base">{bed.patientName || 'Patient'}</h3>
                <p className="text-xs text-slate-500 font-bold font-mono">
                  Dossier: {bed.patientDossier || bed.patientId} • {bed.patientAge ? `${bed.patientAge} ans` : ''}
                </p>
              </div>
              <div className="text-right">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Lit & Chambre</span>
                <span className="inline-block bg-blue-100 text-blue-800 text-xs font-black px-3 py-1 rounded-xl">
                  {bed.name} • {room?.name || 'Chambre'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Date d'admission</span>
                <span className="font-bold text-slate-700 flex items-center gap-1.5 mt-0.5">
                  <Calendar size={13} className="text-slate-400" />
                  {bed.admissionDate || 'Non spécifiée'} {bed.admissionTime ? `à ${bed.admissionTime}` : ''}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">Durée d'hospitalisation</span>
                <span className="font-bold text-blue-600 flex items-center gap-1.5 mt-0.5">
                  <Clock size={13} className="text-blue-500" />
                  {getStayDuration()}
                </span>
              </div>
            </div>
          </div>

          {/* Reason for discharge */}
          <div className="space-y-2">
            <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest block">
              Orientation / Motif de sortie
            </label>
            <select
              value={dischargeReason}
              onChange={(e) => setDischargeReason(e.target.value as any)}
              className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-bold text-slate-900 text-sm"
            >
              <option value="Retour à domicile">Retour à domicile (Fin de soins)</option>
              <option value="Transfert externe">Transfert vers un autre établissement</option>
              <option value="Sortie contre avis médical">Sortie contre avis médical</option>
              <option value="Décès">Décès</option>
              <option value="Autre">Autre</option>
            </select>
          </div>

          {/* Clinical summary notes */}
          <div className="space-y-2">
            <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest block">
              Observations de sortie (optionnel)
            </label>
            <SmartAutocompleteTextarea
              domain="hospitalisation"
              rows={2}
              value={dischargeNotes}
              onValueChange={(val) => setDischargeNotes(val)}
              placeholder="Consignes de sortie, traitement post-hospitalisation, rendez-vous de contrôle..."
              className="w-full p-3.5 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-bold text-slate-900 text-sm resize-none"
            />
          </div>

          {/* Action buttons */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-6 py-3 rounded-2xl border border-slate-200 text-slate-600 font-bold text-xs uppercase tracking-wider hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-8 py-3.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-md shadow-rose-500/20 flex items-center gap-2 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  <span>Libération en cours...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={16} />
                  <span>Confirmer la Libération</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
