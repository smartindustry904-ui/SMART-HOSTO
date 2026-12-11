import React, { useState } from 'react';
import LabExamRequestForm from '../../components/LabExamRequestForm';
import { Patient, User, LabExamRequest } from '../../types';
import { db, sanitizeData } from '../../src/firebase';
import { collection, doc, setDoc } from 'firebase/firestore';
import { stampTenantData, getActiveTenantId } from '../../src/utils/tenant';
import { useSettings } from '../../hooks/useSettings';
import { offlineDb } from '../../src/offline/offlineDb';
import { enqueueOfflineMutation } from '../../src/offline/offlineSyncEngine';
import { ConsultationLabResultsBoard } from '../../components/consultation/ConsultationLabResultsBoard';
import { resolvePatientPartnerAndPricing } from '../../src/utils/partenairesEngine';

interface ExamensTabProps {
  patient: Patient;
  user: User;
}

const ExamensTab: React.FC<ExamensTabProps> = ({ patient, user }) => {
  const { establishment } = useSettings();
  const activeTenantId = getActiveTenantId(user, establishment);
  const [showNewRequest, setShowNewRequest] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const calculateAge = (dateString?: string) => {
    if (!dateString) return '0';
    const today = new Date();
    const birthDate = new Date(dateString);
    if (isNaN(birthDate.getTime())) return '0';
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    return `${Math.max(0, age)}`;
  };

  const handleSaveLabRequest = async (
    request: Omit<LabExamRequest, 'id' | 'date' | 'status' | 'billingStatus'>
  ) => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      const cleanId = `LAB-${Date.now()}-${request.exams.length}`;
      const today = new Date();
      const doctorName = user?.name || user?.username || 'Docteur';
      const doctorId = user?.id || '';

      const computedTotalAmount = (request.exams || []).reduce(
        (sum: number, e: any) => sum + (Number(e.price ?? e.unitPrice ?? 0) || 0),
        0
      );
      const isAllExempt = (request.exams || []).length > 0 && computedTotalAmount === 0;

      const newRequest: any = sanitizeData(
        stampTenantData(
          {
            ...request,
            id: cleanId,
            visite_id: (patient as any).visite_id || '',
            date: today.toISOString(),
            createdAt: today.toISOString(),
            status: 'en attente',
            billingStatus: isAllExempt ? 'exonéré' : 'pending',
            isExonerated: isAllExempt,
            totalAmount: computedTotalAmount,
            doctor: doctorName,
            doctorName,
            doctorId,
            prescriberId: doctorId,
            prescriberName: doctorName,
            practitionerId: doctorId,
            practitionerName: doctorName,
            practitionerRole: user?.role || 'MEDECIN',
            exams: (request.exams || []).map((e: any) => ({
              ...e,
              acte_id: e.acte_id || e.actId || e.id || null,
              practitionerId: doctorId,
              practitionerName: doctorName,
            })),
          },
          user,
          establishment
        )
      );

      // 1. Local-first IndexedDB write (<50ms)
      await offlineDb.labo_demandes
        .put({
          pk: `${activeTenantId}::${cleanId}`,
          id: cleanId,
          hospital_id: activeTenantId,
          source_collection: 'lab_requests',
          updated_at: today.toISOString(),
          data: newRequest,
        })
        .catch(() => {});

      // 2. Build Caisse payment request strictly from Référentiels tariffs (no hardcoded 2500 fallback)
      const invoiceItems = (request.exams || [])
        .map((e: any, idx: number) => {
          const itemPrice = Number(e.price ?? e.unitPrice ?? 0);
          return {
            id: e.acte_id || e.id || `item-exam-${cleanId}-${idx}`,
            acte_id: e.acte_id || e.id || null,
            name: `Examen Lab : ${e.name}`,
            quantity: 1,
            unitPrice: itemPrice,
            totalPrice: itemPrice,
            practitionerId: doctorId,
            practitionerName: doctorName,
            practitionerRole: user?.role || 'MEDECIN',
          };
        })
        .filter((it) => it.totalPrice > 0);
      const grossTotalAmount = invoiceItems.reduce((sum, item) => sum + item.totalPrice, 0);
      const partnerEval =
        grossTotalAmount > 0
          ? await resolvePatientPartnerAndPricing({
              tenantId: activeTenantId,
              patientId: patient.id,
              visiteId: (patient as any).visite_id || '',
              patientRecord: patient,
              moduleCode: 'LABORATOIRE',
              prixInitial: grossTotalAmount,
              acteId: invoiceItems.length === 1 ? invoiceItems[0].acte_id || undefined : undefined,
              acteLabel: invoiceItems.length === 1 ? invoiceItems[0].name : undefined,
            })
          : { partner: null, matricule: '', pricing: null };

      const partnerPricing = partnerEval.pricing;
      const totalAmount = partnerPricing ? partnerPricing.net_a_payer_patient : grossTotalAmount;
      const isPartnerFullFree = grossTotalAmount > 0 && totalAmount === 0 && Boolean(partnerPricing);
      if (isPartnerFullFree) {
        newRequest.billingStatus = 'exonéré';
      }
      const invoiceId = `PR-${Date.now().toString().slice(-6)}`;

      const prPayload =
        grossTotalAmount > 0
          ? sanitizeData(
              stampTenantData(
                {
                  id: invoiceId,
                  visite_id: (patient as any).visite_id || '',
                  patientId: patient.id,
                  patientName: `${patient.lastName || ''} ${patient.firstName || ''}`.trim(),
                  requestingService: 'Consultation',
                  sourceModule: 'Consultation',
                  type: 'LABORATOIRE',
                  items: invoiceItems,
                  totalAmount,
                  amountPaid: 0,
                  status: totalAmount <= 0 ? 'PAID' : 'PENDING',
                  ...(partnerPricing
                    ? {
                        partenaire_id: partnerPricing.partenaire_id,
                        partenaire_nom: partnerPricing.partenaire_nom,
                        partenaire_code: partnerPricing.partenaire_code,
                        partenaire_matricule: partnerEval.matricule || '',
                        mode_avantage: partnerPricing.mode_avantage,
                        partenaire_module_code: 'LABORATOIRE',
                        prix_unitaire_initial: partnerPricing.prix_unitaire_initial,
                        taux_avantage_applique: partnerPricing.taux_avantage_applique,
                        montant_avantage: partnerPricing.montant_avantage,
                        net_a_payer_patient: partnerPricing.net_a_payer_patient,
                      }
                    : {}),
                  createdAt: today.toISOString(),
                  createdBy: doctorName,
                  createdById: doctorId,
                  practitionerId: doctorId,
                  practitionerName: doctorName,
                  practitionerRole: user?.role || 'MEDECIN',
                  requestedBy: doctorName,
                  requestedById: doctorId,
                },
                user,
                establishment
              )
            )
          : null;

      // 3. Close form immediately (optimistic non-blocking UI)
      setShowNewRequest(false);
      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail: isAllExempt
            ? '✓ Examens exonérés (0 FCFA) — transmis directement au Laboratoire sans passage Caisse.'
            : "✓ Bulletin d'examens transmis au Laboratoire et à la Caisse.",
        })
      );

      // 4. Background Firestore sync with offline outbox fallback
      setDoc(doc(db, 'lab_requests', cleanId), newRequest).catch(() =>
        enqueueOfflineMutation({
          hospital_id: activeTenantId,
          user_id: doctorId || 'system',
          entity: 'labo_demandes',
          collectionName: 'lab_requests',
          docId: cleanId,
          action: 'SET',
          payload: newRequest,
        })
      );

      if (prPayload) {
        setDoc(doc(db, 'payment_requests', invoiceId), prPayload).catch(() =>
          enqueueOfflineMutation({
            hospital_id: activeTenantId,
            user_id: doctorId || 'system',
            entity: 'factures',
            collectionName: 'payment_requests',
            docId: invoiceId,
            action: 'SET',
            payload: prPayload,
          })
        );
      }

      setDoc(doc(collection(db, 'audit_logs')), {
        user: user?.name || 'Docteur',
        role: 'DOCTOR',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Transmission Laboratoire - Patient: ${patient.lastName} ${patient.firstName}`,
        details: { requestId: cleanId, examsCount: request.exams.length, totalAmount },
        module: 'Consultation',
      }).catch(() => {});
    } finally {
      setIsSubmitting(false);
    }
  };

  if (showNewRequest) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs animate-in fade-in">
        <LabExamRequestForm
          patientId={patient.id}
          patientName={`${patient.firstName} ${patient.lastName}`}
          patientAge={calculateAge(patient.birthDate)}
          patientBirthDate={patient.birthDate}
          patientSex={patient.gender}
          patientDossier={patient.id}
          isPregnant={Boolean((patient as any).isPregnant || (patient as any).enceinte)}
          prescriberId={user?.id || 'unknown'}
          prescriberName={user?.name || 'Inconnu'}
          requestingService="Consultation"
          onClose={() => setShowNewRequest(false)}
          onSave={handleSaveLabRequest}
        />
      </div>
    );
  }

  return (
    <ConsultationLabResultsBoard
      patient={patient}
      activeTenantId={activeTenantId}
      establishment={establishment}
      onNewRequestClick={() => setShowNewRequest(true)}
    />
  );
};

export default ExamensTab;
