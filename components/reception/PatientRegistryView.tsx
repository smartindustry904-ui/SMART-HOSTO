import React, { useState, useMemo } from 'react';
import {
  Search,
  Users,
  Handshake,
  Edit2,
  X,
  Save,
  Loader2,
  Phone,
  MapPin,
  CreditCard,
  CheckCircle2,
  UserPlus,
  Building2,
  Sparkles,
  Calendar,
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import { db, sanitizeData } from '../../src/firebase';
import { stampTenantData } from '../../src/utils/tenant';
import { offlineDb } from '../../src/offline/offlineDb';
import { Patient, User, EstablishmentConfig } from '../../types';
import { Partenaire, PartenaireAvantageRule } from '../../src/types/partenaires';
import { propagatePatientPartnerToActiveCycle } from '../../src/utils/partenairesEngine';

interface PatientRegistryViewProps {
  patients: Patient[];
  activePartners: Partenaire[];
  partnerRules: PartenaireAvantageRule[];
  activeTenantId: string;
  user?: User | null;
  establishment?: EstablishmentConfig | null;
  canWrite?: boolean;
  theme?: 'light' | 'dark';
  onStartAdmissionForPatient?: (patient: Patient) => void;
  onPatientUpdated?: (updated: Patient) => void;
}

export const PatientRegistryView: React.FC<PatientRegistryViewProps> = ({
  patients,
  activePartners,
  partnerRules,
  activeTenantId,
  user,
  establishment,
  canWrite = true,
  theme = 'light',
  onStartAdmissionForPatient,
  onPatientUpdated,
}) => {
  const isDark = theme === 'dark';
  const [searchQuery, setSearchQuery] = useState('');
  const [partnerFilter, setPartnerFilter] = useState<string>('ALL');
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [formState, setFormState] = useState<Partial<Patient>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const partnerMap = useMemo(() => {
    const map = new Map<string, Partenaire>();
    activePartners.forEach((p) => map.set(p.id, p));
    return map;
  }, [activePartners]);

  const computeAgeLabel = (p: Patient): string => {
    if (p.birthDate) {
      const bd = new Date(p.birthDate);
      if (!isNaN(bd.getTime())) {
        const diffYears = Math.floor((Date.now() - bd.getTime()) / (365.25 * 24 * 3600 * 1000));
        if (diffYears >= 0 && diffYears < 140) return `${diffYears} ans`;
      }
    }
    if (p.age !== undefined && p.age !== null && Number(p.age) > 0) return `${p.age} ans`;
    return '—';
  };

  const stats = useMemo(() => {
    const total = patients.length;
    const partnered = patients.filter((p) => Boolean(p.partenaire_id)).length;
    const thisMonthPrefix = new Date().toISOString().slice(0, 7);
    const newThisMonth = patients.filter((p) => String(p.createdAt || '').startsWith(thisMonthPrefix)).length;
    return { total, partnered, newThisMonth };
  }, [patients]);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return patients
      .filter((p) => {
        if (partnerFilter === 'WITH_PARTNER' && !p.partenaire_id) return false;
        if (partnerFilter === 'NO_PARTNER' && p.partenaire_id) return false;
        if (
          partnerFilter !== 'ALL' &&
          partnerFilter !== 'WITH_PARTNER' &&
          partnerFilter !== 'NO_PARTNER' &&
          p.partenaire_id !== partnerFilter
        ) {
          return false;
        }
        if (!q) return true;
        const fullName = `${p.lastName || ''} ${p.firstName || ''} ${p.name || ''}`.toLowerCase();
        const dme = String(p.dmeId || p.id || '').toLowerCase();
        const phone = String(p.phone || '').toLowerCase();
        const pNom = String(p.partenaire_nom || partnerMap.get(p.partenaire_id || '')?.nom || '').toLowerCase();
        const mat = String(p.partenaire_matricule || '').toLowerCase();
        return (
          fullName.includes(q) ||
          dme.includes(q) ||
          phone.includes(q) ||
          pNom.includes(q) ||
          mat.includes(q)
        );
      })
      .sort((a, b) =>
        `${a.lastName || ''} ${a.firstName || ''}`.localeCompare(
          `${b.lastName || ''} ${b.firstName || ''}`,
          'fr'
        )
      );
  }, [patients, searchQuery, partnerFilter, partnerMap]);

  const openEditDrawer = (patient: Patient) => {
    setEditingPatient(patient);
    setFeedback(null);
    setFormState({
      ...patient,
      partenaire_id: patient.partenaire_id || '',
      partenaire_nom: patient.partenaire_nom || partnerMap.get(patient.partenaire_id || '')?.nom || '',
      partenaire_matricule: patient.partenaire_matricule || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPatient || isSaving) return;
    const cleanLast = String(formState.lastName || '').trim();
    const cleanFirst = String(formState.firstName || '').trim();
    if (!cleanLast || !cleanFirst) {
      setFeedback({ type: 'error', text: 'Le nom et le prénom du patient sont obligatoires.' });
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      const targetId = editingPatient.id || editingPatient.patientId || editingPatient.dmeId || '';
      const selectedPartner = formState.partenaire_id
        ? activePartners.find((p) => p.id === formState.partenaire_id) || null
        : null;
      const cleanMatricule = selectedPartner ? String(formState.partenaire_matricule || '').trim() : '';

      const nowIso = new Date().toISOString();
      const updatedRecord: Patient = stampTenantData(
        {
          ...editingPatient,
          ...formState,
          id: targetId,
          patientId: editingPatient.patientId || targetId,
          dmeId: editingPatient.dmeId || targetId,
          lastName: cleanLast,
          firstName: cleanFirst,
          name: `${cleanLast} ${cleanFirst}`,
          partenaire_id: selectedPartner ? selectedPartner.id : '',
          partenaire_nom: selectedPartner ? selectedPartner.nom : '',
          partenaire_matricule: cleanMatricule,
          updatedAt: nowIso,
          updatedBy: user?.name || user?.username || 'Agent Accueil',
        },
        user,
        establishment
      ) as Patient;

      await Promise.all([
        setDoc(doc(db, 'patients', targetId), sanitizeData(updatedRecord), { merge: true }),
        setDoc(
          doc(db, 'patient_records', targetId),
          sanitizeData({
            id: targetId,
            patientId: targetId,
            lastName: cleanLast,
            firstName: cleanFirst,
            phone: updatedRecord.phone || '',
            birthDate: updatedRecord.birthDate || '',
            gender: updatedRecord.gender || 'M',
            residence: updatedRecord.residence || '',
            partenaire_id: updatedRecord.partenaire_id || '',
            partenaire_nom: updatedRecord.partenaire_nom || '',
            partenaire_matricule: updatedRecord.partenaire_matricule || '',
            updatedAt: nowIso,
          }),
          { merge: true }
        ),
      ]);

      // Offline-first IndexedDB parity
      offlineDb.patients
        .put({
          pk: `${activeTenantId}::${targetId}`,
          id: targetId,
          hospital_id: activeTenantId,
          source_collection: 'patients',
          updated_at: nowIso,
          data: updatedRecord as any,
        })
        .catch(() => {});

      // Automatically propagate partner update to active visite_id cycle, active queues & pending payment requests
      const propResult = await propagatePatientPartnerToActiveCycle({
        tenantId: activeTenantId,
        patientId: targetId,
        partner: selectedPartner,
        matricule: cleanMatricule,
        rules: partnerRules,
      });

      onPatientUpdated?.(updatedRecord);

      const propNote =
        propResult.updatedVisits > 0 || propResult.updatedPayments > 0
          ? ` (propagé à ${propResult.updatedVisits} visite active / ${propResult.updatedPayments} facture(s) en attente)`
          : '';

      window.dispatchEvent(
        new CustomEvent('app-notification', {
          detail: `✓ Dossier patient mis à jour : ${cleanLast} ${cleanFirst}${
            selectedPartner ? ` • Partenaire : ${selectedPartner.nom}` : ''
          }${propNote}`,
        })
      );

      setEditingPatient(null);
    } catch (err: any) {
      console.error('PatientRegistryView save error:', err);
      setFeedback({ type: 'error', text: err?.message || 'Erreur lors de la sauvegarde.' });
    } finally {
      setIsSaving(false);
    }
  };

  const selectedPartnerPreview = formState.partenaire_id
    ? activePartners.find((p) => p.id === formState.partenaire_id) || null
    : null;

  return (
    <div className="space-y-5 animate-in fade-in duration-200 pb-8">
      {/* Header & KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          className={`p-5 rounded-2xl border flex items-center justify-between ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Total Patients Enregistrés
            </p>
            <p className={`text-2xl font-black mt-1 ${isDark ? 'text-white' : 'text-slate-900'}`}>
              {stats.total.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Users size={22} />
          </div>
        </div>

        <div
          className={`p-5 rounded-2xl border flex items-center justify-between ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Patients Conventionnés (Partenaires)
            </p>
            <p className="text-2xl font-black mt-1 text-emerald-600">
              {stats.partnered.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Handshake size={22} />
          </div>
        </div>

        <div
          className={`p-5 rounded-2xl border flex items-center justify-between ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Nouveaux Dossiers (Ce mois)
            </p>
            <p className="text-2xl font-black mt-1 text-indigo-600">
              +{stats.newThisMonth.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Calendar size={22} />
          </div>
        </div>
      </div>

      {/* Main Registry Card */}
      <div
        className={`rounded-3xl border overflow-hidden ${
          isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200/90 shadow-xs'
        }`}
      >
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className={`text-lg font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
              Registre des Patients de l&apos;Établissement
            </h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Cliquez sur un patient pour modifier ses coordonnées ou lui attribuer un Partenaire / Convention (appliqué automatiquement sur la visite active et tous les modules).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[260px] flex-1 sm:flex-initial">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher par Nom, DME, Téléphone, Partenaire..."
                className={`w-full pl-10 pr-4 py-2.5 rounded-xl border text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500/30 ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-white placeholder:text-slate-400'
                    : 'bg-slate-50 border-slate-200 text-slate-900'
                }`}
              />
            </div>

            <select
              value={partnerFilter}
              onChange={(e) => setPartnerFilter(e.target.value)}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold outline-none ${
                isDark
                  ? 'bg-slate-800 border-slate-700 text-slate-200'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <option value="ALL">Tous les patients ({patients.length})</option>
              <option value="WITH_PARTNER">Avec Partenaire ({stats.partnered})</option>
              <option value="NO_PARTNER">Sans Partenaire ({stats.total - stats.partnered})</option>
              {activePartners.map((p) => (
                <option key={p.id} value={p.id}>
                  Partenaire : {p.nom} ({p.global_rate_pct}%)
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr
                className={`border-b text-[10px] font-black uppercase tracking-wider ${
                  isDark
                    ? 'bg-slate-800/50 border-slate-800 text-slate-400'
                    : 'bg-slate-50 border-slate-100 text-slate-500'
                }`}
              >
                <th className="px-5 py-3.5">Patient & DME</th>
                <th className="px-4 py-3.5">Âge / Sexe</th>
                <th className="px-4 py-3.5">Téléphone & Résidence</th>
                <th className="px-4 py-3.5">Partenaire / Convention</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPatients.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-400 font-medium">
                    Aucun patient ne correspond à votre recherche.
                  </td>
                </tr>
              ) : (
                filteredPatients.map((p) => {
                  const partnerObj = p.partenaire_id ? partnerMap.get(p.partenaire_id) : undefined;
                  const partnerLabel = partnerObj?.nom || p.partenaire_nom || '';
                  return (
                    <tr
                      key={p.id}
                      onClick={() => openEditDrawer(p)}
                      className={`cursor-pointer transition-colors ${
                        isDark ? 'hover:bg-slate-800/60' : 'hover:bg-blue-50/40'
                      }`}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                            {(p.lastName?.[0] || p.firstName?.[0] || 'P').toUpperCase()}
                            {(p.firstName?.[0] || '').toUpperCase()}
                          </div>
                          <div>
                            <p className={`font-black text-sm ${isDark ? 'text-white' : 'text-slate-900'}`}>
                              {p.lastName} {p.firstName}
                            </p>
                            <p className="text-[11px] font-mono text-slate-400">
                              DME : {p.dmeId || p.id}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-bold text-slate-600 whitespace-nowrap">
                        {computeAgeLabel(p)} • {p.gender === 'F' ? 'Féminin' : 'Masculin'}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5 font-bold text-slate-700">
                          <Phone size={12} className="text-slate-400" />
                          <span>{p.phone || '—'}</span>
                        </div>
                        {p.residence && (
                          <div className="flex items-center gap-1 text-[11px] text-slate-400 mt-0.5">
                            <MapPin size={11} />
                            <span className="truncate max-w-[180px]">{p.residence}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        {partnerLabel ? (
                          <div className="inline-flex flex-col gap-0.5">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-black text-[11px]">
                              <Handshake size={12} className="text-emerald-600" />
                              {partnerLabel}
                              {partnerObj && (
                                <span className="px-1.5 py-0.2 bg-emerald-600 text-white rounded-full text-[9px]">
                                  -{partnerObj.global_rate_pct}%
                                </span>
                              )}
                            </span>
                            {p.partenaire_matricule && (
                              <span className="text-[10px] font-mono text-slate-500 pl-1">
                                Carte/Mat : {p.partenaire_matricule}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Aucun partenaire</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => openEditDrawer(p)}
                            className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Edit2 size={13} />
                            Éditer / Partenaire
                          </button>
                          {onStartAdmissionForPatient && canWrite && (
                            <button
                              type="button"
                              onClick={() => onStartAdmissionForPatient(p)}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <UserPlus size={13} />
                              Admettre
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Patient & Assign/Update Partenaire Modal/Drawer */}
      {editingPatient && (
        <div className="fixed inset-0 z-[110] bg-slate-900/60 backdrop-blur-sm flex items-center justify-end animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-xl h-full shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-200">
            <div className="p-6 border-b border-slate-100 bg-slate-50 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  Fiche Patient & Convention Partenaire
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  DME : {editingPatient.dmeId || editingPatient.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPatient(null)}
                className="p-2 rounded-xl hover:bg-slate-200 text-slate-500 transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <form id="registry-edit-patient-form" onSubmit={handleSaveEdit} className="flex-1 overflow-y-auto p-6 space-y-5">
              {feedback && (
                <div
                  className={`p-3 rounded-xl text-xs font-bold ${
                    feedback.type === 'error'
                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* Partenaire / Convention Section (Highlighted Top Block) */}
              <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1.5">
                    <Handshake size={15} className="text-emerald-600" />
                    Partenaire / Convention / Assurance
                  </span>
                  <span className="text-[10px] font-bold text-emerald-700 bg-white px-2 py-0.5 rounded-full border border-emerald-200">
                    Application automatique multi-modules
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-slate-600">
                      Partenaire / Convention
                    </label>
                    <select
                      value={formState.partenaire_id || ''}
                      onChange={(e) => {
                        const p = activePartners.find((item) => item.id === e.target.value);
                        setFormState({
                          ...formState,
                          partenaire_id: p?.id || '',
                          partenaire_nom: p?.nom || '',
                        });
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-300 bg-white text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500/30"
                    >
                      <option value="">— Aucun partenaire (Tarif normal) —</option>
                      {activePartners.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nom} ({p.code_partenaire}) — {p.global_rate_pct}% ({p.mode_avantage === 'PRISE_EN_CHARGE' ? 'Prise en charge' : 'Remise directe'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-slate-600">
                      N° Matricule / Carte Assuré
                    </label>
                    <div className="relative">
                      <CreditCard size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={formState.partenaire_matricule || ''}
                        onChange={(e) =>
                          setFormState({ ...formState, partenaire_matricule: e.target.value })
                        }
                        disabled={!formState.partenaire_id}
                        placeholder="Ex: MAT-2026-0045"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-emerald-200 bg-white text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:bg-slate-100 disabled:text-slate-400"
                      />
                    </div>
                  </div>
                </div>

                {selectedPartnerPreview && (
                  <div className="p-2.5 rounded-xl bg-white border border-emerald-200/80 text-[11px] text-emerald-900 flex items-start gap-2">
                    <Sparkles size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-black">{selectedPartnerPreview.nom}</span> : avantage global{' '}
                      <span className="font-black">{selectedPartnerPreview.global_rate_pct}%</span>{' '}
                      ({selectedPartnerPreview.mode_avantage === 'PRISE_EN_CHARGE'
                        ? 'Prise en charge tiers-payant'
                        : 'Remise directe patient'}
                      ). Propagé automatiquement à la visite active, la Caisse, la Pharmacie, le Labo, les Soins et l&apos;Hospitalisation.
                    </div>
                  </div>
                )}
              </div>

              {/* Demographics & Contact */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Nom *</label>
                  <input
                    type="text"
                    required
                    value={formState.lastName || ''}
                    onChange={(e) => setFormState({ ...formState, lastName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Prénom *</label>
                  <input
                    type="text"
                    required
                    value={formState.firstName || ''}
                    onChange={(e) => setFormState({ ...formState, firstName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Date de naissance</label>
                  <input
                    type="date"
                    value={formState.birthDate || ''}
                    onChange={(e) => setFormState({ ...formState, birthDate: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Sexe</label>
                  <select
                    value={formState.gender || 'M'}
                    onChange={(e) => setFormState({ ...formState, gender: e.target.value as 'M' | 'F' })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="M">Masculin</option>
                    <option value="F">Féminin</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Téléphone</label>
                  <input
                    type="text"
                    value={formState.phone || ''}
                    onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                    placeholder="+237 6XX XXX XXX"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Groupe sanguin</label>
                  <select
                    value={formState.bloodGroup || ''}
                    onChange={(e) => setFormState({ ...formState, bloodGroup: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="">Inconnu</option>
                    {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                      <option key={bg} value={bg}>{bg}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Adresse / Quartier</label>
                  <input
                    type="text"
                    value={formState.residence || ''}
                    onChange={(e) => setFormState({ ...formState, residence: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Profession</label>
                  <input
                    type="text"
                    value={formState.profession || ''}
                    onChange={(e) => setFormState({ ...formState, profession: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Contact d&apos;urgence</label>
                  <input
                    type="text"
                    value={formState.emergencyContact || ''}
                    onChange={(e) => setFormState({ ...formState, emergencyContact: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-[10px] font-bold uppercase text-slate-500">Téléphone contact d&apos;urgence</label>
                  <input
                    type="text"
                    value={formState.emergencyPhone || ''}
                    onChange={(e) => setFormState({ ...formState, emergencyPhone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>
            </form>

            <div className="p-5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setEditingPatient(null)}
                disabled={isSaving}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 transition-colors"
              >
                Annuler
              </button>
              <button
                type="submit"
                form="registry-edit-patient-form"
                disabled={isSaving || !canWrite}
                className="px-6 py-2.5 rounded-xl text-xs font-black text-white bg-blue-600 hover:bg-blue-700 shadow-lg shadow-blue-600/20 flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSaving ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Enregistrement...
                  </>
                ) : (
                  <>
                    <Save size={15} />
                    Enregistrer & Propager
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PatientRegistryView;
