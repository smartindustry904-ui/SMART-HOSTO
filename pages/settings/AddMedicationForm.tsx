import React, { useState, useEffect } from 'react';
import { Pill, CreditCard, ShieldCheck, FileCheck2, Package, Plus, Trash2 } from 'lucide-react';
import { MultiStepForm, WizardStep } from '../../components/common/MultiStepForm';
import {
  FormeProduit,
  ProduitConditionnement,
  TypeConditionnement,
} from '../../src/types/pharmacyPackaging';
import {
  getProductBaseUnitLabel,
  getProductConditionnements,
  getProductDetailPrice,
  getProductAlertThreshold,
  pluralizeUnitFr,
  recalculateConditionnementsHierarchy,
  subscribeFormesProduits,
  subscribeTypesConditionnement,
  wouldCreateConditionnementCycle,
} from '../../src/utils/pharmacyPackagingEngine';

export interface MedicationFormSavePayload {
  name: string;
  code_produit: string;
  categorie: 'Médicament' | 'Consommable';
  family: string;
  forme_id: string;
  forme_label: string;
  unit: string;
  unite_base_label: string;
  price: number;
  prix_vente_detail: number;
  seuilAlerte: number;
  seuil_alerte_base: number;
  requiresPrescription: boolean;
  affichage_conditionnement_id?: string | null;
  conditionnements: ProduitConditionnement[];
}

interface AddMedicationFormProps {
  initialData?: any;
  activeTenantId?: string;
  onClose: () => void;
  onSave: (medication: MedicationFormSavePayload) => void | Promise<void>;
}

const CATEGORY_OPTIONS = [
  'Antalgiques & Anti-pyrétiques',
  'Antibiotiques & Anti-infectieux',
  'Anti-inflammatoires',
  'Antihypertenseurs & Cardiovasculaire',
  'Antidiabétiques',
  'Gastro-entérologie',
  'Pédiatrie',
  'Anesthésie & Réanimation',
  'Solutés & Perfusions',
  'Vitamines & Suppléments',
  'Consommables Médicaux',
  'Autre',
];

const DARK_INPUT =
  'w-full px-3.5 py-2.5 bg-[#0D1425] border border-slate-700/80 rounded-xl text-sm font-semibold text-white placeholder-slate-500 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/25 transition-all';
const DARK_LABEL = 'block text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1.5';

const AddMedicationForm: React.FC<AddMedicationFormProps> = ({
  initialData,
  activeTenantId = 'default',
  onClose,
  onSave,
}) => {
  const [formes, setFormes] = useState<FormeProduit[]>([]);
  const [typesCond, setTypesCond] = useState<TypeConditionnement[]>([]);

  useEffect(() => {
    const unsubF = subscribeFormesProduits(activeTenantId, setFormes);
    const unsubC = subscribeTypesConditionnement(activeTenantId, setTypesCond);
    return () => {
      unsubF();
      unsubC();
    };
  }, [activeTenantId]);

  const initialFam =
    initialData?.family || initialData?.classeTherapeutique || 'Antalgiques & Anti-pyrétiques';
  const isCustomFam = initialFam && !CATEGORY_OPTIONS.includes(initialFam);

  const [currentStep, setCurrentStep] = useState(0);
  const [maxUnlockedStep, setMaxUnlockedStep] = useState(initialData ? 2 : 0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [formData, setFormData] = useState({
    name: initialData?.name || initialData?.nomCommercial || initialData?.nom || '',
    code_produit: initialData?.code_produit || initialData?.codeInterne || '',
    categorie: (initialData?.categorie === 'Consommable' ? 'Consommable' : 'Médicament') as
      | 'Médicament'
      | 'Consommable',
    family: isCustomFam ? 'Autre' : initialFam || 'Antalgiques & Anti-pyrétiques',
    customFamily: isCustomFam ? initialFam : '',
    forme_id: initialData?.forme_id || 'forme_comprime',
    forme_label: initialData?.forme_label || initialData?.formeGalenique || 'Comprimé',
    unite_base_label: initialData ? getProductBaseUnitLabel(initialData) : 'Comprimé',
    prix_vente_detail: initialData ? String(getProductDetailPrice(initialData)) : '',
    seuil_alerte_base: initialData ? String(getProductAlertThreshold(initialData)) : '20',
    requiresPrescription: Boolean(
      initialData?.requiresPrescription || initialData?.soumisOrdonnance
    ),
  });

  const [conditionnements, setConditionnements] = useState<ProduitConditionnement[]>(() =>
    initialData ? getProductConditionnements(initialData) : []
  );
  const [affichageConditionnementId, setAffichageConditionnementId] = useState<string>(
    initialData?.affichage_conditionnement_id || 'BASE'
  );

  const selectedFamily = formData.family === 'Autre' ? formData.customFamily : formData.family;
  const detailPriceNum = parseFloat(formData.prix_vente_detail);
  const thresholdNum = parseInt(formData.seuil_alerte_base, 10);

  const isStep1Valid =
    formData.name.trim().length > 0 &&
    selectedFamily.trim().length > 0 &&
    formData.unite_base_label.trim().length > 0;

  const isStep2Valid =
    formData.prix_vente_detail !== '' &&
    !isNaN(detailPriceNum) &&
    detailPriceNum >= 0 &&
    !isNaN(thresholdNum) &&
    thresholdNum >= 0 &&
    conditionnements.every(
      (c) =>
        c.type_conditionnement_label.trim().length > 0 &&
        Number(c.quantite_unite_base) >= 1 &&
        Number(c.prix_vente_conditionnement) >= 0
    );

  const isStep3Valid = isStep1Valid && isStep2Valid;

  const steps: WizardStep[] = [
    {
      id: 'infos',
      label: 'Produit & Unité de Base',
      shortLabel: 'Produit & Unité',
      isValid: isStep1Valid,
      validationHint: "Renseignez la désignation, la famille et l'unité de base (ex: Comprimé).",
    },
    {
      id: 'tarification',
      label: 'Prix Détail & Conditionnements',
      shortLabel: 'Tarifs & Gros',
      isValid: isStep2Valid,
      validationHint: 'Saisissez un prix détail (≥ 0) et des conditionnements valides.',
    },
    {
      id: 'validation',
      label: 'Résumé & Validation',
      shortLabel: 'Validation',
      isValid: isStep3Valid,
    },
  ];

  const handleFormeChange = (formeId: string) => {
    const matched = formes.find((f) => f.id === formeId);
    setFormData((prev) => ({
      ...prev,
      forme_id: formeId,
      forme_label: matched?.nom || prev.forme_label,
      unite_base_label: matched?.unite_base_suggeree || prev.unite_base_label,
    }));
  };

  const packTypeOptions = typesCond.filter((t) => !t.isBaseUnit);

  const handleAddConditionnement = () => {
    const defaultType = packTypeOptions.find((t) =>
      !conditionnements.some((c) => c.type_conditionnement_id === t.id)
    ) || packTypeOptions[0] || { id: 'cond_boite', nom: 'Boîte', quantite_defaut: 30 };

    const qty = Math.max(1, Number(defaultType.quantite_defaut) || 10);
    const basePrice = Number.isFinite(detailPriceNum) && detailPriceNum >= 0 ? detailPriceNum : 0;
    const newId = `cond_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

    setConditionnements((prev) => {
      const next = [
        ...prev,
        {
          id: newId,
          type_conditionnement_id: defaultType.id,
          type_conditionnement_label: defaultType.nom,
          parent_conditionnement_id: null,
          quantite_par_parent: qty,
          quantite_unite_base_totale: qty,
          quantite_unite_base: qty,
          prix_vente_conditionnement: Math.round(qty * basePrice),
        },
      ];
      return recalculateConditionnementsHierarchy(next, basePrice, new Set([newId]));
    });
  };

  const handleUpdateConditionnement = (
    id: string,
    patch: Partial<ProduitConditionnement>,
    recomputePrice = false
  ) => {
    const basePrice = Number.isFinite(detailPriceNum) && detailPriceNum >= 0 ? detailPriceNum : 0;
    setConditionnements((prev) => {
      // Prevent circular parent links
      if (
        patch.parent_conditionnement_id !== undefined &&
        wouldCreateConditionnementCycle(prev, id, patch.parent_conditionnement_id)
      ) {
        return prev;
      }
      const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
      return recalculateConditionnementsHierarchy(
        next,
        basePrice,
        recomputePrice ? new Set([id]) : undefined
      );
    });
  };

  const handleRemoveConditionnement = (id: string) => {
    const basePrice = Number.isFinite(detailPriceNum) && detailPriceNum >= 0 ? detailPriceNum : 0;
    setConditionnements((prev) => {
      const cleaned = prev
        .filter((c) => c.id !== id)
        .map((c) => (c.parent_conditionnement_id === id ? { ...c, parent_conditionnement_id: null } : c));
      return recalculateConditionnementsHierarchy(cleaned, basePrice);
    });
    if (affichageConditionnementId === id) {
      setAffichageConditionnementId('BASE');
    }
  };

  const handleNext = () => {
    if (!steps[currentStep]?.isValid) return;
    const nextIdx = Math.min(steps.length - 1, currentStep + 1);
    setCurrentStep(nextIdx);
    setMaxUnlockedStep((prev) => Math.max(prev, nextIdx));
  };

  const handleFinalSubmit = async () => {
    if (isSubmitting || !isStep3Valid) return;
    setIsSubmitting(true);
    try {
      // Local-first optimistic handoff: do not block the modal waiting on remote network round-trips
      Promise.resolve(
        onSave({
          name: formData.name.trim(),
          code_produit: formData.code_produit.trim(),
          categorie: formData.categorie,
          family: selectedFamily.trim(),
          forme_id: formData.forme_id,
          forme_label: formData.forme_label.trim(),
          unit: formData.unite_base_label.trim(),
          unite_base_label: formData.unite_base_label.trim(),
          price: detailPriceNum,
          prix_vente_detail: detailPriceNum,
          seuilAlerte: thresholdNum,
          seuil_alerte_base: thresholdNum,
          requiresPrescription: formData.requiresPrescription,
          affichage_conditionnement_id: affichageConditionnementId === 'BASE' ? null : affichageConditionnementId,
          conditionnements: recalculateConditionnementsHierarchy(conditionnements, detailPriceNum).map((c) => ({
            ...c,
            quantite_par_parent: Math.max(1, Math.floor(Number(c.quantite_par_parent ?? c.quantite_unite_base) || 1)),
            quantite_unite_base_totale: Math.max(1, Math.floor(Number(c.quantite_unite_base_totale ?? c.quantite_unite_base) || 1)),
            quantite_unite_base: Math.max(1, Math.floor(Number(c.quantite_unite_base_totale ?? c.quantite_unite_base) || 1)),
            prix_vente_conditionnement: Math.max(0, Number(c.prix_vente_conditionnement) || 0),
          })),
        })
      ).catch((err) => {
        console.warn('[AddMedicationForm] Background save warning:', err);
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <MultiStepForm
      title={initialData ? 'Modifier le produit pharmacie' : 'Nouveau Produit Pharmacie'}
      subtitle="Unité de base indivisible, conditionnements & double tarification (Détail / Gros)"
      icon={<Pill size={22} />}
      steps={steps}
      currentStep={currentStep}
      maxUnlockedStep={maxUnlockedStep}
      onStepChange={setCurrentStep}
      onNext={handleNext}
      onPrev={() => setCurrentStep((p) => Math.max(0, p - 1))}
      onClose={onClose}
      onSubmit={handleFinalSubmit}
      isSubmitting={isSubmitting}
      submitLabel={initialData ? 'Mettre à jour' : 'Enregistrer'}
      maxWidthClass="max-w-3xl"
    >
      {/* STEP 1: PRODUCT IDENTITY & BASE UNIT */}
      {currentStep === 0 && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-8">
              <label className={DARK_LABEL}>
                Désignation / Nom commercial &amp; Dosage <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="Ex: Paracétamol 500mg, Amoxicilline 1g..."
                className={DARK_INPUT}
                required
              />
            </div>

            <div className="md:col-span-4">
              <label className={DARK_LABEL}>Code Produit</label>
              <input
                type="text"
                value={formData.code_produit}
                onChange={(e) => setFormData({ ...formData, code_produit: e.target.value })}
                placeholder="Ex: PARA-500"
                className={DARK_INPUT}
              />
            </div>

            <div className="md:col-span-4">
              <label className={DARK_LABEL}>Catégorie</label>
              <select
                value={formData.categorie}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    categorie: e.target.value as 'Médicament' | 'Consommable',
                  })
                }
                className={DARK_INPUT}
              >
                <option value="Médicament">Médicament</option>
                <option value="Consommable">Consommable</option>
              </select>
            </div>

            <div className="md:col-span-8">
              <label className={DARK_LABEL}>
                Famille Thérapeutique <span className="text-rose-400">*</span>
              </label>
              <select
                value={formData.family}
                onChange={(e) => setFormData({ ...formData, family: e.target.value })}
                className={DARK_INPUT}
              >
                {CATEGORY_OPTIONS.map((fam) => (
                  <option key={fam} value={fam}>
                    {fam}
                  </option>
                ))}
              </select>
              {formData.family === 'Autre' && (
                <input
                  type="text"
                  value={formData.customFamily}
                  onChange={(e) => setFormData({ ...formData, customFamily: e.target.value })}
                  placeholder="Précisez la famille..."
                  className={`${DARK_INPUT} mt-2`}
                />
              )}
            </div>

            <div className="md:col-span-6">
              <label className={DARK_LABEL}>
                Forme Galénique <span className="text-rose-400">*</span>
              </label>
              <select
                value={formData.forme_id}
                onChange={(e) => handleFormeChange(e.target.value)}
                className={DARK_INPUT}
              >
                {formes.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nom}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-6">
              <label className={DARK_LABEL}>
                Unité de Base (Indivisible) <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={formData.unite_base_label}
                onChange={(e) => setFormData({ ...formData, unite_base_label: e.target.value })}
                placeholder="Ex: Comprimé, Gélule, Ampoule, ml..."
                className={DARK_INPUT}
                required
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Tout le stock est suivi, alerté et déduit dans cette unité de base.
              </p>
            </div>
          </div>

          <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#0D1425] border border-slate-700/80 cursor-pointer">
            <input
              type="checkbox"
              checked={formData.requiresPrescription}
              onChange={(e) =>
                setFormData({ ...formData, requiresPrescription: e.target.checked })
              }
              className="w-4 h-4 rounded accent-blue-500 cursor-pointer"
            />
            <div>
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-amber-400" />
                Soumis à ordonnance médicale obligatoire
              </p>
              <p className="text-[11px] text-slate-400">
                Affiche un avertissement en vente directe comptoir sans prescription.
              </p>
            </div>
          </label>
        </div>
      )}

      {/* STEP 2: RETAIL PRICE + PACKAGING TIERS */}
      {currentStep === 1 && (
        <div className="space-y-5 animate-in fade-in duration-200">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={DARK_LABEL}>
                Prix de Vente Détail (1 {formData.unite_base_label || 'Unité'}) — CFA{' '}
                <span className="text-rose-400">*</span>
              </label>
              <div className="relative">
                <CreditCard
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={formData.prix_vente_detail}
                  onChange={(e) =>
                    setFormData({ ...formData, prix_vente_detail: e.target.value })
                  }
                  placeholder="Ex: 100"
                  className={`${DARK_INPUT} pl-10`}
                  required
                />
              </div>
            </div>

            <div>
              <label className={DARK_LABEL}>
                Seuil d&apos;Alerte Stock (en {pluralizeUnitFr(formData.unite_base_label, 2)}){' '}
                <span className="text-rose-400">*</span>
              </label>
              <input
                type="number"
                min={0}
                value={formData.seuil_alerte_base}
                onChange={(e) =>
                  setFormData({ ...formData, seuil_alerte_base: e.target.value })
                }
                placeholder="Ex: 30"
                className={DARK_INPUT}
                required
              />
            </div>
          </div>

          {/* Packaging Conversion Tiers */}
          <div className="rounded-2xl border border-slate-700/80 bg-[#0D1425] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <Package size={14} />
                  Conditionnements &amp; Tarifs Gros (Optionnel)
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Ex: 1 Plaquette = 10 {pluralizeUnitFr(formData.unite_base_label, 10)} (900 CFA), 1 Boîte = 30{' '}
                  {pluralizeUnitFr(formData.unite_base_label, 30)} (2 500 CFA).
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddConditionnement}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                <Plus size={13} />
                <span>Ajouter un conditionnement</span>
              </button>
            </div>

            {conditionnements.length === 0 ? (
              <p className="text-xs text-slate-400 italic py-3 text-center border border-dashed border-slate-700 rounded-xl">
                Aucun conditionnement multi-unités configuré — ce produit sera vendu uniquement à l&apos;unité de base ({formData.unite_base_label}).
              </p>
            ) : (
              <div className="space-y-2.5">
                {conditionnements.map((cond) => {
                  const totalBase = cond.quantite_unite_base_totale ?? cond.quantite_unite_base;
                  const parentTier = cond.parent_conditionnement_id
                    ? conditionnements.find((x) => x.id === cond.parent_conditionnement_id)
                    : null;
                  const parentUnitPrice = parentTier
                    ? Number(parentTier.prix_vente_conditionnement) || 0
                    : Number.isFinite(detailPriceNum)
                    ? detailPriceNum
                    : 0;
                  const standardTotal = parentUnitPrice * Math.max(1, Number(cond.quantite_par_parent ?? cond.quantite_unite_base) || 1);
                  const savings = standardTotal - (Number(cond.prix_vente_conditionnement) || 0);
                  const validParentChoices = conditionnements.filter(
                    (other) => other.id !== cond.id && !wouldCreateConditionnementCycle(conditionnements, cond.id, other.id)
                  );

                  return (
                    <div
                      key={cond.id}
                      className="p-3 rounded-xl bg-slate-900/80 border border-slate-700/70 space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                        <div className="sm:col-span-3">
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Conditionnement
                          </label>
                          <select
                            value={cond.type_conditionnement_id}
                            onChange={(e) => {
                              const matched = packTypeOptions.find((t) => t.id === e.target.value);
                              handleUpdateConditionnement(
                                cond.id,
                                {
                                  type_conditionnement_id: e.target.value,
                                  type_conditionnement_label: matched?.nom || cond.type_conditionnement_label,
                                  quantite_par_parent: matched?.quantite_defaut || cond.quantite_par_parent || 10,
                                },
                                true
                              );
                            }}
                            className="w-full px-2.5 py-2 rounded-lg bg-[#0D1425] border border-slate-700 text-xs font-semibold text-white outline-none focus:border-blue-400"
                          >
                            {packTypeOptions.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.nom}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Quantité
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={cond.quantite_par_parent ?? cond.quantite_unite_base}
                            onChange={(e) =>
                              handleUpdateConditionnement(
                                cond.id,
                                { quantite_par_parent: Math.max(1, parseInt(e.target.value, 10) || 1) },
                                true
                              )
                            }
                            className="w-full px-2.5 py-2 rounded-lg bg-[#0D1425] border border-slate-700 text-xs font-bold text-white outline-none focus:border-blue-400"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Unité / Parent (Cascade)
                          </label>
                          <select
                            value={cond.parent_conditionnement_id || ''}
                            onChange={(e) =>
                              handleUpdateConditionnement(
                                cond.id,
                                { parent_conditionnement_id: e.target.value || null },
                                true
                              )
                            }
                            className="w-full px-2.5 py-2 rounded-lg bg-[#0D1425] border border-slate-700 text-xs font-semibold text-sky-200 outline-none focus:border-blue-400"
                          >
                            <option value="">
                              Unité de base ({formData.unite_base_label || 'Unité'})
                            </option>
                            {validParentChoices.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.type_conditionnement_label} ({p.quantite_unite_base_totale ?? p.quantite_unite_base}{' '}
                                {pluralizeUnitFr(formData.unite_base_label, p.quantite_unite_base_totale ?? p.quantite_unite_base)})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Prix Pack (CFA){' '}
                            {savings > 0 && (
                              <span className="text-emerald-400 ml-1">(-{savings.toLocaleString()} F)</span>
                            )}
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={cond.prix_vente_conditionnement}
                            onChange={(e) =>
                              handleUpdateConditionnement(cond.id, {
                                prix_vente_conditionnement: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-full px-2.5 py-2 rounded-lg bg-[#0D1425] border border-slate-700 text-xs font-bold text-emerald-300 outline-none focus:border-emerald-400"
                          />
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveConditionnement(cond.id)}
                            title="Retirer"
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-800">
                        <span className="text-slate-400">
                          1 <strong className="text-white">{cond.type_conditionnement_label}</strong> ={' '}
                          <strong className="text-sky-300">
                            {cond.quantite_par_parent ?? cond.quantite_unite_base}{' '}
                            {parentTier
                              ? pluralizeUnitFr(parentTier.type_conditionnement_label, cond.quantite_par_parent ?? 1)
                              : pluralizeUnitFr(formData.unite_base_label, cond.quantite_par_parent ?? 1)}
                          </strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-300 font-extrabold">
                          = {totalBase.toLocaleString()} {pluralizeUnitFr(formData.unite_base_label, totalBase)} au total
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Default Stock Display Packaging Selector */}
            {conditionnements.length > 0 && (
              <div className="pt-3 border-t border-slate-700/70">
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mb-1.5">
                  Conditionnement d&apos;affichage du stock par défaut (Pharmacie)
                </label>
                <select
                  value={affichageConditionnementId}
                  onChange={(e) => setAffichageConditionnementId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white outline-none focus:border-sky-400"
                >
                  <option value="BASE">
                    Unité de base ({formData.unite_base_label || 'Unité'})
                  </option>
                  {conditionnements.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.type_conditionnement_label} ({c.quantite_unite_base_totale ?? c.quantite_unite_base}{' '}
                      {pluralizeUnitFr(formData.unite_base_label, c.quantite_unite_base_totale ?? c.quantite_unite_base)})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STEP 3: SUMMARY & VALIDATION */}
      {currentStep === 2 && (
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="p-4 rounded-2xl bg-[#0D1425] border border-slate-700/80 space-y-3">
            <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs uppercase tracking-wider">
              <FileCheck2 size={16} />
              Récapitulatif du Produit
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <p className="text-slate-400 text-[10px] uppercase">Produit</p>
                <p className="font-bold text-white">{formData.name}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[10px] uppercase">Forme / Unité de base</p>
                <p className="font-bold text-sky-300">
                  {formData.forme_label} ({formData.unite_base_label})
                </p>
              </div>
              <div>
                <p className="text-slate-400 text-[10px] uppercase">Catégorie</p>
                <p className="font-bold text-white">{formData.categorie}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[10px] uppercase">Prix Détail (1 {formData.unite_base_label})</p>
                <p className="font-black text-emerald-400">
                  {(Number.isFinite(detailPriceNum) ? detailPriceNum : 0).toLocaleString()} CFA
                </p>
              </div>
              <div>
                <p className="text-slate-400 text-[10px] uppercase">Seuil d&apos;Alerte</p>
                <p className="font-bold text-amber-300">
                  {thresholdNum} {pluralizeUnitFr(formData.unite_base_label, thresholdNum)}
                </p>
              </div>
            </div>

            {conditionnements.length > 0 && (
              <div className="pt-3 border-t border-slate-700/70">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-2">
                  Conditionnements configurés ({conditionnements.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {conditionnements.map((c) => (
                    <span
                      key={c.id}
                      className="px-2.5 py-1 rounded-lg bg-blue-500/15 border border-blue-400/30 text-xs font-bold text-blue-200"
                    >
                      1 {c.type_conditionnement_label} = {c.quantite_unite_base}{' '}
                      {pluralizeUnitFr(formData.unite_base_label, c.quantite_unite_base)} •{' '}
                      {c.prix_vente_conditionnement.toLocaleString()} CFA
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </MultiStepForm>
  );
};

export default AddMedicationForm;
