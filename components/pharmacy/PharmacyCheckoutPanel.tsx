import React, { useState, useMemo } from 'react';
import { 
  ShoppingCart, 
  X, 
  DollarSign, 
  Smartphone, 
  CreditCard, 
  User, 
  UserCheck, 
  Search, 
  Wallet, 
  AlertTriangle, 
  CheckCircle, 
  Loader2, 
  Sparkles,
  TrendingDown,
  Lock,
  RotateCcw,
  Handshake
} from 'lucide-react';
import { Patient, AvoirPatient, DettePatient } from '../../types';
import { LambdaConversionModal } from '../common/LambdaConversionModal';
import {
  calculateDispensationLine,
  getDispensationUnitOptions,
  getProductBaseUnitLabel,
  pluralizeUnitFr,
} from '../../src/utils/pharmacyPackagingEngine';
import { Partenaire, PartenaireAvantageRule } from '../../src/types/partenaires';
import { computePartnerPricing } from '../../src/utils/partenairesEngine';

interface PharmacyCheckoutPanelProps {
  cart: any[];
  inventory?: any[];
  patients: Patient[];
  avoirs: AvoirPatient[];
  dettes: DettePatient[];
  linkedPatient: Patient | null;
  activePartners?: Partenaire[];
  partnerRules?: PartenaireAvantageRule[];
  paymentMethod: 'CASH' | 'MOBILE_MONEY' | 'CARD' | 'TRANSFER' | 'CHECK' | 'AVOIR';
  directAmountReceived: string;
  isProcessing: boolean;
  currency?: string;
  user?: any;
  establishment?: any;
  onRemoveFromCart: (id: string) => void;
  onUpdateCartItem?: (id: string, patch: any) => void;
  onSelectPatient: (patient: Patient | null) => void;
  onSetPaymentMethod: (method: any) => void;
  onSetAmountReceived: (val: string) => void;
  onSubmitPayment: (options: {
    useAvoir: boolean;
    sendToDebt: boolean;
    convertChangeToAvance?: boolean;
    avoirAmount: number;
    debtAmount: number;
    cashRemis: number;
    changeToAvanceAmount?: number;
    prescriberName?: string;
    prescriberLicense?: string;
    resolvedTotal?: number;
    adminRemiseAmount?: number;
    adminRemiseMode?: 'AMOUNT' | 'PERCENT';
    adminRemiseReason?: string;
    adminRemiseBy?: string;
    enrichedItems?: any[];
    partnerSummary?: {
      partenaire_id: string;
      partenaire_nom: string;
      mode_avantage: string;
      montant_initial: number;
      taux_avantage: number;
      montant_avantage: number;
      net_a_payer: number;
    } | null;
  }) => void;
}

export const PharmacyCheckoutPanel: React.FC<PharmacyCheckoutPanelProps> = ({
  cart,
  inventory = [],
  patients,
  avoirs,
  dettes,
  linkedPatient,
  activePartners = [],
  partnerRules = [],
  paymentMethod,
  directAmountReceived,
  isProcessing,
  currency = 'FCFA',
  user,
  establishment,
  onRemoveFromCart,
  onUpdateCartItem,
  onSelectPatient,
  onSetPaymentMethod,
  onSetAmountReceived,
  onSubmitPayment
}) => {
  const [patientSearch, setPatientSearch] = useState('');
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [useAvoir, setUseAvoir] = useState(false);
  const [sendToDebt, setSendToDebt] = useState(false);
  const [convertChangeToAvance, setConvertChangeToAvance] = useState(false);
  const [prescriberName, setPrescriberName] = useState('');
  const [prescriberLicense, setPrescriberLicense] = useState('');
  const [showLambdaModal, setShowLambdaModal] = useState(false);
  const [adminRemiseMode, setAdminRemiseMode] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [adminRemiseInput, setAdminRemiseInput] = useState('');
  const [adminRemiseReason, setAdminRemiseReason] = useState('');

  const isAdminUser = useMemo(() => {
    if (!user) return false;
    const r = String(user.role || '').toUpperCase();
    const rolesArr = Array.isArray((user as any).roles) ? (user as any).roles.map((x: any) => String(x).toLowerCase()) : [];
    return (
      r === 'ADMIN' ||
      r === 'SUPER_ADMIN' ||
      r === 'ADMINISTRATEUR' ||
      rolesArr.includes('role_admin') ||
      rolesArr.includes('role_super_admin') ||
      (user as any).isMainAdmin === true
    );
  }, [user]);

  // Filter patients for linking
  const matchingPatients = useMemo(() => {
    if (!patientSearch.trim()) return [];
    const q = patientSearch.toLowerCase();
    return patients.filter(p => 
      `${p.firstName || ''} ${p.lastName || ''}`.toLowerCase().includes(q) ||
      (p.id && p.id.toLowerCase().includes(q)) ||
      (p.phone && p.phone.includes(q))
    ).slice(0, 5);
  }, [patientSearch, patients]);

  // Compute live wallet for linked patient
  const patientAvoirs = useMemo(() => {
    if (!linkedPatient) return [];
    const pId = linkedPatient.id;
    return avoirs.filter(a => a.patientId === pId && a.status === 'AVAILABLE');
  }, [linkedPatient, avoirs]);

  const totalAvoirDispo = useMemo(() => {
    return patientAvoirs.reduce((sum, a) => sum + (a.montant || 0), 0);
  }, [patientAvoirs]);

  const patientDettes = useMemo(() => {
    if (!linkedPatient) return [];
    const pId = linkedPatient.id;
    return dettes.filter(d => d.patientId === pId && d.status !== 'PAID');
  }, [linkedPatient, dettes]);

  const totalDetteEnCours = useMemo(() => {
    return patientDettes.reduce((sum, d) => sum + (d.montantRestant || 0), 0);
  }, [patientDettes]);

  // Calculations (packaging-aware with base-unit stock guard)
  const enrichedCart = useMemo(() => {
    return cart.map((item) => {
      const invItem = inventory.find((i) => i.id === item.id) || item;
      const unitKey = item.selectedUnitKey || 'BASE';
      const calc = calculateDispensationLine(invItem, unitKey, item.quantity || 1);
      const options = getDispensationUnitOptions(invItem);
      return { item, invItem, calc, options };
    });
  }, [cart, inventory]);

  const hasInsufficientStock = useMemo(
    () => enrichedCart.some((entry) => entry.calc.isInsufficient),
    [enrichedCart]
  );

  // Automatic Partenaire advantage calculation per item when a linked patient has an active Partenaire
  const { partnerSummary, itemPartnerMap } = useMemo(() => {
    const map = new Map<string, { rate: number; advantage: number; gross: number; net: number }>();
    const pId = String((linkedPatient as any)?.partenaire_id || '').trim();
    if (!pId || activePartners.length === 0 || enrichedCart.length === 0) {
      return { partnerSummary: null, itemPartnerMap: map };
    }
    const partner = activePartners.find((p) => p.id === pId);
    if (!partner) return { partnerSummary: null, itemPartnerMap: map };

    let totalInitial = 0;
    let totalAvantage = 0;
    enrichedCart.forEach(({ item, invItem, calc }, idx) => {
      const key = item.cartLineKey || `${item.id}_${item.selectedUnitKey || 'BASE'}_${idx}`;
      const pricing = computePartnerPricing({
        partner,
        rules: partnerRules,
        moduleCode: 'PHARMACIE',
        prixInitial: calc.lineTotal,
        acteId: invItem?.id,
        acteLabel: invItem?.name,
      });
      if (pricing) {
        totalInitial += pricing.prix_unitaire_initial;
        totalAvantage += pricing.montant_avantage;
        map.set(key, {
          rate: pricing.taux_avantage_applique,
          advantage: pricing.montant_avantage,
          gross: pricing.prix_unitaire_initial,
          net: pricing.net_a_payer_patient,
        });
      } else {
        totalInitial += calc.lineTotal;
        map.set(key, { rate: 0, advantage: 0, gross: calc.lineTotal, net: calc.lineTotal });
      }
    });

    if (totalAvantage <= 0) return { partnerSummary: null, itemPartnerMap: map };
    const taux = totalInitial > 0 ? Math.round((totalAvantage / totalInitial) * 100) : 0;
    return {
      itemPartnerMap: map,
      partnerSummary: {
        partenaire_id: partner.id,
        partenaire_nom: partner.nom,
        mode_avantage: partner.mode_avantage,
        montant_initial: totalInitial,
        taux_avantage: taux,
        montant_avantage: totalAvantage,
        net_a_payer: Math.max(0, totalInitial - totalAvantage),
      },
    };
  }, [linkedPatient, activePartners, partnerRules, enrichedCart]);

  const rawGrossTotal = enrichedCart.reduce((sum, entry) => sum + entry.calc.lineTotal, 0);
  const grossTotal = partnerSummary ? partnerSummary.net_a_payer : rawGrossTotal;
  const rawAdminRemiseVal = Math.max(0, parseFloat(adminRemiseInput) || 0);
  const adminRemiseAmount = isAdminUser
    ? adminRemiseMode === 'PERCENT'
      ? Math.round((grossTotal * Math.min(100, rawAdminRemiseVal)) / 100)
      : Math.min(grossTotal, rawAdminRemiseVal)
    : 0;
  const grossAfterRemise = Math.max(0, grossTotal - adminRemiseAmount);
  const appliedAvoir = (linkedPatient && useAvoir) ? Math.min(totalAvoirDispo, grossAfterRemise) : 0;
  const netToPay = Math.max(0, grossAfterRemise - appliedAvoir);

  const receivedNum = parseFloat(directAmountReceived) || 0;

  // Excess & Shortage calculations
  const rawChange = receivedNum > netToPay ? receivedNum - netToPay : 0;
  const rawShortage = receivedNum < netToPay ? netToPay - receivedNum : 0;

  const hasPrescriptionItem = useMemo(() => {
    return cart.some(item => Boolean(item.requiresPrescription || item.soumisOrdonnance));
  }, [cart]);

  const isPrescriberValid = !hasPrescriptionItem || prescriberName.trim() !== '' || prescriberLicense.trim() !== '';

  const isLambdaPatient = useMemo(() => {
    if (!linkedPatient) return true;
    return Boolean(
      linkedPatient.isLambda === true ||
      (linkedPatient as any).isAnonymous === true ||
      (linkedPatient as any).patientStatus === 'LAMBDA' ||
      (linkedPatient.lastName || '').toUpperCase() === 'LAMBDA'
    );
  }, [linkedPatient]);

  const changeConvertedToAvance = (convertChangeToAvance && linkedPatient && !isLambdaPatient) ? rawChange : 0;
  const cashChangeToReturn = convertChangeToAvance && !isLambdaPatient ? 0 : rawChange;

  const createdDebt = (linkedPatient && !isLambdaPatient && sendToDebt) 
    ? (paymentMethod === 'CASH' ? rawShortage : 0)
    : 0;

  const isCreditBlocked = linkedPatient ? (linkedPatient.creditBlocked === true || linkedPatient.allowCredit === false) : false;

  const isPaymentValid = useMemo(() => {
    if (cart.length === 0) return false;
    if (hasInsufficientStock) return false;
    if (!isPrescriberValid) return false;
    if (netToPay === 0) return true; // Fully covered by Avoir!
    if (!linkedPatient || isLambdaPatient) {
      // Anonymous Walk-in or Lambda: STRICT FULL PAYMENT REQUIRED
      if (paymentMethod === 'CASH') return receivedNum >= netToPay;
      return true;
    }
    // Linked Patient: Credit Lock strictly enforced
    if (isCreditBlocked) {
      if (paymentMethod === 'CASH') return receivedNum >= netToPay;
      return true;
    }
    if (sendToDebt) return true;
    if (paymentMethod === 'CASH') return receivedNum >= netToPay;
    return true; // Mobile/Card
  }, [cart.length, hasInsufficientStock, isPrescriberValid, netToPay, linkedPatient, isLambdaPatient, isCreditBlocked, sendToDebt, paymentMethod, receivedNum]);

  const handleLinkPatient = (patient: Patient) => {
    onSelectPatient(patient);
    setPatientSearch('');
    setShowSearchDropdown(false);
    const isLamb = Boolean(
      patient.isLambda === true ||
      (patient as any).isAnonymous === true ||
      (patient as any).patientStatus === 'LAMBDA' ||
      (patient.lastName || '').toUpperCase() === 'LAMBDA'
    );
    if (isLamb) {
      setSendToDebt(false);
      setConvertChangeToAvance(false);
    }
  };

  const handleUnlinkPatient = () => {
    onSelectPatient(null);
    setUseAvoir(false);
    setSendToDebt(false);
    setConvertChangeToAvance(false);
  };

  const handlePayClick = () => {
    const itemizedWithPartner = enrichedCart.map(({ item, calc }, idx) => {
      const key = item.cartLineKey || `${item.id}_${item.selectedUnitKey || 'BASE'}_${idx}`;
      const pInfo = itemPartnerMap.get(key);
      return {
        ...item,
        quantity: calc.qtySelected,
        unitPrice: calc.unitPrice,
        price: calc.unitPrice,
        grossTotal: calc.lineTotal,
        partnerRate: pInfo?.rate || 0,
        partnerAdvantage: pInfo?.advantage || 0,
        netTotal: pInfo ? pInfo.net : calc.lineTotal,
        totalPrice: pInfo ? pInfo.net : calc.lineTotal,
        totalBaseUnits: calc.totalBaseUnits,
        selectedUnitLabel: calc.unitOption.shortLabel,
        quantiteUniteBase: calc.unitOption.quantiteUniteBase,
        formattedLineLabel: calc.formattedLineLabel,
      };
    });

    onSubmitPayment({
      useAvoir: linkedPatient && !isLambdaPatient ? useAvoir : false,
      sendToDebt: linkedPatient && !isLambdaPatient ? sendToDebt : false,
      convertChangeToAvance: linkedPatient && !isLambdaPatient && convertChangeToAvance && rawChange > 0,
      avoirAmount: appliedAvoir,
      debtAmount: createdDebt,
      cashRemis: receivedNum || (netToPay - createdDebt),
      changeToAvanceAmount: changeConvertedToAvance,
      prescriberName: prescriberName.trim() || undefined,
      prescriberLicense: prescriberLicense.trim() || undefined,
      resolvedTotal: grossAfterRemise,
      adminRemiseAmount: adminRemiseAmount > 0 ? adminRemiseAmount : undefined,
      adminRemiseMode: adminRemiseAmount > 0 ? adminRemiseMode : undefined,
      adminRemiseReason: adminRemiseAmount > 0 ? (adminRemiseReason.trim() || 'Remise accordée par Admin') : undefined,
      adminRemiseBy: adminRemiseAmount > 0 ? (user?.name || 'Admin') : undefined,
      enrichedItems: itemizedWithPartner,
      partnerSummary,
    });
    setAdminRemiseInput('');
    setAdminRemiseReason('');
    if (hasPrescriptionItem) {
      setPrescriberName('');
      setPrescriberLicense('');
    }
  };

  const quickPresets = [
    { label: 'Exact', value: netToPay },
    { label: '5 000 F', value: 5000 },
    { label: '10 000 F', value: 10000 },
    { label: '20 000 F', value: 20000 },
    { label: '50 000 F', value: 50000 }
  ].filter(p => p.value >= netToPay || p.label === 'Exact');

  return (
    <div className="bg-slate-950 rounded-[32px] p-4 sm:p-5 text-white shadow-2xl flex flex-col justify-between min-h-[620px] relative overflow-hidden border border-slate-800 space-y-4">
      <div className="absolute top-0 right-0 w-44 h-44 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-44 h-44 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="relative z-10 space-y-3.5">
        {/* ZONE 2: IDENTIFICATION PATIENT / PARTENAIRE — INDIGO / VIOLET (#6366F1) */}
        <div className="bg-indigo-950/45 p-3.5 rounded-2xl border-2 border-indigo-500/55 shadow-md shadow-indigo-500/10 space-y-2.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-indigo-400/20">
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-2 py-0.5 rounded-full bg-indigo-500 text-white text-[9.5px] font-black uppercase tracking-wider shrink-0">
                2 • Patient / Partenaire
              </span>
              <span className="text-[10px] font-bold text-indigo-200 truncate hidden sm:inline">
                Remise &amp; Portefeuille
              </span>
            </div>
            {linkedPatient && (
              <button
                type="button"
                onClick={handleUnlinkPatient}
                className="text-[10px] font-bold text-rose-300 hover:text-rose-200 hover:underline cursor-pointer shrink-0"
              >
                Délier
              </button>
            )}
          </div>

          {!linkedPatient ? (
            /* ANONYMOUS CLIENT SEARCH INPUT */
            <div className="relative">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-indigo-300" size={14} />
                <input
                  type="text"
                  placeholder="Lier un patient (Nom, DME, Tél)..."
                  value={patientSearch}
                  onChange={e => {
                    setPatientSearch(e.target.value);
                    setShowSearchDropdown(true);
                  }}
                  onFocus={() => setShowSearchDropdown(true)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-900/80 border border-indigo-400/40 rounded-xl text-xs font-bold text-white placeholder:text-indigo-300/60 outline-none focus:border-indigo-400"
                />
              </div>

              {/* SEARCH DROPDOWN */}
              {showSearchDropdown && matchingPatients.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl z-30 overflow-hidden divide-y divide-slate-700/60 max-h-48 overflow-y-auto">
                  {matchingPatients.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleLinkPatient(p)}
                      className="w-full p-2.5 text-left hover:bg-slate-700/80 transition-colors flex items-center justify-between cursor-pointer"
                    >
                      <div>
                        <p className="font-bold text-xs text-white">{p.firstName} {p.lastName}</p>
                        <p className="text-[10px] text-slate-400 font-mono">DME: {p.id} {p.phone ? `• Tél: ${p.phone}` : ''}</p>
                      </div>
                      <span className="text-[9px] font-bold bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded">
                        Lier
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <p className="text-[9px] text-slate-400 italic mt-1.5 flex items-center gap-1">
                <Lock size={11} className="text-slate-500 shrink-0" />
                Comptant par défaut. Liez un patient pour débloquer Avance & Dette.
              </p>
            </div>
          ) : (
            /* LINKED PATIENT CARD WITH CENTRAL WALLET */
            <div className="space-y-2">
              <div className="flex items-center justify-between bg-white/10 p-2.5 rounded-xl">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                    <UserCheck size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-black text-xs text-white truncate">
                      {linkedPatient.firstName} {linkedPatient.lastName}
                    </p>
                    <p className="text-[9px] text-slate-400 font-mono">
                      DME: {linkedPatient.id} {linkedPatient.phone ? `• ${linkedPatient.phone}` : ''}
                    </p>
                  </div>
                </div>
                <span className="text-[9px] font-black bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-full shrink-0">
                  Dossier Lié
                </span>
              </div>

              {/* CENTRAL WALLET HIGHLIGHTS */}
              <div className="grid grid-cols-2 gap-2 text-[10px]">
                <div className="bg-emerald-950/40 border border-emerald-500/30 p-2 rounded-xl">
                  <span className="text-[9px] font-bold text-emerald-400 block uppercase tracking-wider">Solde Avance</span>
                  <span className="font-black text-xs text-emerald-300 font-mono">
                    {totalAvoirDispo.toLocaleString()} F
                  </span>
                </div>
                <div className="bg-rose-950/40 border border-rose-500/30 p-2 rounded-xl">
                  <span className="text-[9px] font-bold text-rose-400 block uppercase tracking-wider">Dette Active</span>
                  <span className="font-black text-xs text-rose-300 font-mono">
                    {totalDetteEnCours.toLocaleString()} F
                  </span>
                </div>
              </div>

              {(linkedPatient as any)?.partenaire_id && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-bold text-emerald-200">
                  <span className="flex items-center gap-1.5 truncate">
                    <Handshake size={12} className="text-emerald-300 shrink-0" />
                    <span className="truncate">
                      Partenaire : {activePartners.find((p) => p.id === (linkedPatient as any).partenaire_id)?.nom || (linkedPatient as any).partenaire_nom || 'Conventionné'}
                    </span>
                  </span>
                  {partnerSummary && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-black shrink-0">
                      -{partnerSummary.taux_avantage}%
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ZONE 3: PANIER — ARTICLES SÉLECTIONNÉS — AMBRE / BLEU (#F59E0B) */}
        <div className="bg-amber-950/20 p-3.5 rounded-2xl border-2 border-amber-500/55 shadow-md shadow-amber-500/10 space-y-2.5">
          <div className="flex items-center justify-between pb-2 border-b border-amber-400/20">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[9.5px] font-black uppercase tracking-wider">
                3 • Panier
              </span>
              <span className="text-[10.5px] font-black text-amber-200 flex items-center gap-1">
                <ShoppingCart size={12} /> Articles Sélectionnés
              </span>
            </div>
            <span className="text-[10px] font-black bg-amber-500/20 text-amber-200 border border-amber-400/30 px-2 py-0.5 rounded-full font-mono">
              {cart.length} ligne{cart.length > 1 ? 's' : ''}
            </span>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
            {enrichedCart.map(({ item, invItem, calc, options }, idx) => {
              const baseLabel = getProductBaseUnitLabel(invItem);
              const rowKey = item.cartLineKey || `${item.id}_${item.selectedUnitKey || 'BASE'}_${idx}`;
              const targetKey = item.cartLineKey || item.id;
              const pInfo = itemPartnerMap.get(rowKey);
              return (
                <div
                  key={rowKey}
                  className={`p-2.5 rounded-xl space-y-1.5 transition-colors border ${
                    calc.isInsufficient
                      ? 'bg-rose-950/60 border-rose-500/70'
                      : 'bg-slate-900/75 hover:bg-slate-900 border-amber-400/25'
                  }`}
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="font-extrabold text-xs text-white truncate">{item.name}</p>
                      <p className="text-[10px] text-slate-300 font-mono mt-0.5">
                        {calc.qtySelected} {calc.unitOption.shortLabel} × {calc.unitPrice.toLocaleString()} F ={' '}
                        <span className="text-amber-300 font-black">
                          {(pInfo ? pInfo.net : calc.lineTotal).toLocaleString()} F
                        </span>
                        <span className="text-sky-300 ml-1.5">
                          ({calc.totalBaseUnits} {pluralizeUnitFr(baseLabel, calc.totalBaseUnits)})
                        </span>
                      </p>
                      {pInfo && pInfo.advantage > 0 && (
                        <p className="text-[9.5px] font-bold text-emerald-300 mt-0.5">
                          Avantage Partenaire (-{pInfo.rate}%) : -{pInfo.advantage.toLocaleString()} F
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => onRemoveFromCart(targetKey)}
                      className="text-slate-400 hover:text-rose-400 p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                      title="Retirer du panier"
                    >
                      <X size={14} />
                    </button>
                  </div>

                {/* Packaging Selector + Quantity Input */}
                {onUpdateCartItem && (
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <select
                      value={item.selectedUnitKey || 'BASE'}
                      onChange={(e) => {
                        const nextKey = e.target.value;
                        const nextCalc = calculateDispensationLine(invItem, nextKey, item.quantity || 1);
                        onUpdateCartItem(targetKey, {
                          selectedUnitKey: nextKey,
                          selectedUnitLabel: nextCalc.unitOption.shortLabel,
                          quantiteUniteBase: nextCalc.unitOption.quantiteUniteBase,
                          totalBaseUnits: nextCalc.totalBaseUnits,
                          price: nextCalc.unitPrice,
                          unitPrice: nextCalc.unitPrice,
                          formattedLineLabel: nextCalc.formattedLineLabel,
                        });
                      }}
                      className="col-span-8 px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold text-white outline-none focus:border-sky-400 cursor-pointer"
                    >
                      {options.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label} — {opt.prixUnitaire.toLocaleString()} F
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={item.quantity || 1}
                      onChange={(e) => {
                        const q = Math.max(1, parseInt(e.target.value, 10) || 1);
                        const nextCalc = calculateDispensationLine(invItem, item.selectedUnitKey || 'BASE', q);
                        onUpdateCartItem(targetKey, {
                          quantity: q,
                          totalBaseUnits: nextCalc.totalBaseUnits,
                          price: nextCalc.unitPrice,
                          unitPrice: nextCalc.unitPrice,
                          formattedLineLabel: nextCalc.formattedLineLabel,
                        });
                      }}
                      className="col-span-4 px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-black text-center text-white outline-none focus:border-sky-400"
                    />
                  </div>
                )}

                {calc.isInsufficient && (
                  <p className="text-[10px] font-bold text-rose-300 flex items-center gap-1">
                    <AlertTriangle size={11} className="shrink-0" />
                    Stock insuffisant : {calc.availableBaseStock}{' '}
                    {pluralizeUnitFr(baseLabel, calc.availableBaseStock)} dispo (besoin : {calc.totalBaseUnits})
                  </p>
                )}
              </div>
            );
          })}

          {cart.length === 0 && (
            <div className="py-6 text-center text-amber-200/70 flex flex-col items-center justify-center border border-dashed border-amber-400/25 rounded-xl">
              <div className="w-10 h-10 rounded-full bg-amber-500/10 text-amber-400 flex items-center justify-center mb-1.5">
                <ShoppingCart size={18} />
              </div>
              <p className="text-xs font-bold">Panier vide — cliquez un produit à gauche</p>
            </div>
          )}
          </div>
        </div>
      </div>

      {/* ZONE 4: ENCAISSEMENT & TOTAL — ÉMERAUDE / OR CONTRASTÉ */}
      <div className="relative z-10 p-4 rounded-2xl border-2 border-emerald-400/60 bg-gradient-to-br from-emerald-950/80 via-slate-900 to-amber-950/35 shadow-lg shadow-emerald-500/10 space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-emerald-400/20">
          <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-emerald-500 to-amber-400 text-slate-950 text-[9.5px] font-black uppercase tracking-wider">
            4 • Encaissement &amp; Total
          </span>
          <span className="text-[10px] font-mono font-bold text-amber-300">
            {currency}
          </span>
        </div>
        
        {/* 1. CONSUMING EXISTING CREDIT (UTILISER L'AVANCE) */}
        {linkedPatient && totalAvoirDispo > 0 && (
          <div className="bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-500/30">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={useAvoir}
                  onChange={e => setUseAvoir(e.target.checked)}
                  className="w-4 h-4 rounded text-emerald-500 focus:ring-emerald-400 cursor-pointer"
                />
                <span className="font-bold text-emerald-200 text-xs">
                  Utiliser l'Avance ({totalAvoirDispo.toLocaleString()} F)
                </span>
              </div>
              {useAvoir && (
                <span className="text-xs font-black text-emerald-400 font-mono">
                  -{appliedAvoir.toLocaleString()} F
                </span>
              )}
            </label>
          </div>
        )}

        {/* PAYMENT METHOD BUTTONS */}
        {netToPay > 0 && (
          <div>
            <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">Mode de Règlement</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'CASH', label: 'Espèces', icon: DollarSign },
                { id: 'MOBILE_MONEY', label: 'Mobile', icon: Smartphone },
                { id: 'CARD', label: 'Carte', icon: CreditCard }
              ].map(mode => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onSetPaymentMethod(mode.id as any)}
                  className={`py-2 px-1 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 border cursor-pointer transition-colors ${
                    paymentMethod === mode.id 
                      ? 'bg-blue-600 text-white border-blue-500 shadow-sm' 
                      : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                  }`}
                >
                  <mode.icon size={12} /> {mode.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ADMIN-ONLY REMISE / RÉDUCTION EXCEPTIONNELLE */}
        {isAdminUser && cart.length > 0 && grossTotal > 0 && (
          <div className="p-3 bg-amber-500/15 border border-amber-400/35 rounded-2xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black text-amber-300 uppercase tracking-wider">
                🏷️ Remise Admin sur Facture
              </span>
              <div className="inline-flex rounded-lg bg-slate-900/80 border border-amber-400/30 p-0.5 text-[10px] font-black">
                <button
                  type="button"
                  onClick={() => setAdminRemiseMode('AMOUNT')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                    adminRemiseMode === 'AMOUNT' ? 'bg-amber-500 text-slate-950' : 'text-amber-200 hover:bg-white/10'
                  }`}
                >
                  {currency}
                </button>
                <button
                  type="button"
                  onClick={() => setAdminRemiseMode('PERCENT')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                    adminRemiseMode === 'PERCENT' ? 'bg-amber-500 text-slate-950' : 'text-amber-200 hover:bg-white/10'
                  }`}
                >
                  %
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                min={0}
                max={adminRemiseMode === 'PERCENT' ? 100 : grossTotal}
                placeholder={adminRemiseMode === 'PERCENT' ? 'Ex: 15 (%)' : `Ex: 1000 (${currency})`}
                value={adminRemiseInput}
                onChange={(e) => setAdminRemiseInput(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-900/80 border border-amber-400/30 rounded-xl text-xs font-black text-white placeholder:text-slate-400 outline-none focus:border-amber-400 font-mono"
              />
              <input
                type="text"
                placeholder="Motif (optionnel)..."
                value={adminRemiseReason}
                onChange={(e) => setAdminRemiseReason(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-900/80 border border-amber-400/30 rounded-xl text-xs font-bold text-white placeholder:text-slate-400 outline-none focus:border-amber-400"
              />
            </div>
          </div>
        )}

        {/* TOTAL BREAKDOWN */}
        <div className="space-y-1 bg-white/5 p-3 rounded-2xl border border-white/10">
          <div className="flex justify-between items-center text-xs text-slate-400 font-bold">
            <span>Total Panier Brut</span>
            <span className={`font-mono ${partnerSummary ? 'line-through text-slate-500' : 'text-slate-300'}`}>
              {rawGrossTotal.toLocaleString()} F
            </span>
          </div>
          {partnerSummary && partnerSummary.montant_avantage > 0 && (
            <div className="flex justify-between items-center text-xs text-emerald-300 font-bold bg-emerald-500/15 border border-emerald-400/25 px-2.5 py-1.5 rounded-xl">
              <span className="flex items-center gap-1 truncate">
                <Handshake size={12} className="shrink-0" />
                <span className="truncate">
                  {partnerSummary.partenaire_nom} (-{partnerSummary.taux_avantage}%)
                </span>
              </span>
              <span className="font-mono shrink-0">-{partnerSummary.montant_avantage.toLocaleString()} F</span>
            </div>
          )}
          {adminRemiseAmount > 0 && (
            <div className="flex justify-between items-center text-xs text-amber-300 font-bold">
              <span>Remise Admin{adminRemiseReason ? ` (${adminRemiseReason})` : ''}</span>
              <span className="font-mono">-{adminRemiseAmount.toLocaleString()} F</span>
            </div>
          )}
          {appliedAvoir > 0 && (
            <div className="flex justify-between items-center text-xs text-emerald-400 font-bold">
              <span>Avance Déduite</span>
              <span className="font-mono">-{appliedAvoir.toLocaleString()} F</span>
            </div>
          )}
          <div className="flex justify-between items-center pt-1.5 border-t border-white/10">
            <span className="text-xs font-black text-white uppercase">Net à Encaisser</span>
            <span className="text-xl font-black text-emerald-400 font-mono">
              {netToPay.toLocaleString()} <span className="text-xs font-bold text-slate-400">F</span>
            </span>
          </div>
        </div>

        {/* CASH REMIS CALCULATOR (IF CASH PAYMENT) */}
        {cart.length > 0 && netToPay > 0 && paymentMethod === 'CASH' && (
          <div className="space-y-2.5 bg-white/5 p-3.5 rounded-2xl border border-white/10">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="text-[10px] font-black text-slate-300 uppercase tracking-wider">
                  Montant Remis (Espèces)
                </label>
                <span className="text-[10px] font-mono text-slate-400">Net: {netToPay.toLocaleString()} F</span>
              </div>
              <input 
                type="number"
                placeholder={netToPay.toString()}
                value={directAmountReceived}
                onChange={e => onSetAmountReceived(e.target.value)}
                className="w-full px-3 py-2 bg-white/10 border border-white/10 rounded-xl text-xs font-black outline-none text-white focus:border-emerald-500 font-mono"
              />

              {/* Quick Presets */}
              <div className="flex flex-wrap gap-1 mt-1.5">
                {quickPresets.map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onSetAmountReceived(preset.value.toString())}
                    className="px-2 py-0.5 bg-white/10 hover:bg-white/20 text-slate-200 rounded text-[9px] font-mono font-bold transition-colors cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* EXCESS CASH: CHANGE vs CONVERT TO ADVANCE */}
            {receivedNum > netToPay && (
              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex justify-between items-center text-xs">
                  <span className="text-[10px] uppercase tracking-wider font-extrabold text-emerald-300">
                    Monnaie à rendre :
                  </span>
                  <span className="font-mono font-black text-emerald-200 text-sm">
                    {rawChange.toLocaleString()} F
                  </span>
                </div>

                {/* CONVERT TO AVANCE BUTTON (DISABLED IF LAMBDA/ANONYMOUS) */}
                {linkedPatient && !isLambdaPatient ? (
                  <button
                    type="button"
                    onClick={() => setConvertChangeToAvance(!convertChangeToAvance)}
                    className={`w-full p-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                      convertChangeToAvance
                        ? 'bg-emerald-600 text-white border-emerald-500'
                        : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Sparkles size={13} className={convertChangeToAvance ? 'text-amber-300' : 'text-emerald-400'} />
                      <span className="text-[10px] font-bold">
                        {convertChangeToAvance ? "Monnaie créditée en Avance !" : "Convertir la monnaie en Avance"}
                      </span>
                    </div>
                    <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${convertChangeToAvance ? 'bg-emerald-700 text-white' : 'bg-emerald-950 text-emerald-300 border border-emerald-500/30'}`}>
                      +{rawChange.toLocaleString()} F
                    </span>
                  </button>
                ) : (
                  <div className="w-full p-2 rounded-xl border border-white/10 bg-white/5 opacity-60 flex items-center justify-between gap-2 cursor-not-allowed">
                    <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1.5">
                      <Lock size={12} className="text-amber-400" /> Avance désactivée (Patient Lambda)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* SHORTAGE: REMAINING BALANCE vs TRANSFER TO DEBT */}
            {directAmountReceived !== '' && receivedNum < netToPay && (
              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 flex justify-between items-center text-xs">
                  <span className="text-[10px] uppercase tracking-wider font-extrabold text-rose-300">
                    Reste à Payer :
                  </span>
                  <span className="font-mono font-black text-rose-200 text-sm">
                    {rawShortage.toLocaleString()} F
                  </span>
                </div>

                {/* TRANSFER SHORTAGE TO DEBT */}
                {linkedPatient && !isLambdaPatient ? (
                  isCreditBlocked ? (
                    <div className="p-2.5 bg-rose-950/80 border border-rose-500/50 rounded-xl flex items-center gap-2 text-rose-200 text-[10px] font-bold">
                      <Lock size={14} className="text-rose-400 shrink-0" />
                      <span>🔒 Crédit Bloqué (Comptabilité) : Ce patient a un verrou actif sur les dettes. Paiement comptant intégral exigé.</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSendToDebt(!sendToDebt)}
                      className={`w-full p-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        sendToDebt
                          ? 'bg-rose-600 text-white border-rose-500'
                          : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <TrendingDown size={13} className={sendToDebt ? 'text-amber-300' : 'text-rose-400'} />
                        <span className="text-[10px] font-bold">
                          {sendToDebt ? "Solde transféré en Dette !" : "Transférer le reste en Dette"}
                        </span>
                      </div>
                      <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${sendToDebt ? 'bg-rose-700 text-white' : 'bg-rose-950 text-rose-300 border border-rose-500/30'}`}>
                        +{rawShortage.toLocaleString()} F
                      </span>
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowLambdaModal(true)}
                    className="w-full p-2.5 bg-rose-950/60 hover:bg-rose-950/90 border border-rose-500/40 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    title="Cliquez pour convertir en Patient Enregistré"
                  >
                    <div className="flex items-center gap-1.5 text-[10px] text-rose-200 font-bold">
                      <Lock size={13} className="text-rose-400 shrink-0" />
                      <span>Mettre en Dette (Verrouillé — Patient Lambda)</span>
                    </div>
                    <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      Convertir
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* POS GUARD: SOUMIS À ORDONNANCE */}
        {hasPrescriptionItem && (
          <div className="p-3.5 bg-rose-950/60 border border-rose-500/50 rounded-2xl space-y-2.5 animate-in fade-in">
            <div className="flex items-center gap-2 text-rose-300">
              <AlertTriangle size={15} className="shrink-0 text-rose-400" />
              <span className="text-[10px] font-black uppercase tracking-wider">
                Produit(s) Soumis à Ordonnance — Prescripteur Requis
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2">
              <input
                type="text"
                placeholder="Nom du Prescripteur (ex: Dr. Mbarga)..."
                value={prescriberName}
                onChange={(e) => setPrescriberName(e.target.value)}
                className="w-full px-3 py-2 bg-white/10 border border-white/15 rounded-xl text-xs font-bold text-white placeholder:text-slate-400 focus:outline-none focus:border-rose-400"
              />
              <input
                type="text"
                placeholder="OU Numéro d'Ordre (ex: ONMC-4521)..."
                value={prescriberLicense}
                onChange={(e) => setPrescriberLicense(e.target.value)}
                className="w-full px-3 py-2 bg-white/10 border border-white/15 rounded-xl text-xs font-bold font-mono text-white placeholder:text-slate-400 focus:outline-none focus:border-rose-400"
              />
            </div>
            {!isPrescriberValid && (
              <p className="text-[10px] font-bold text-amber-300">
                ⚠️ Saisissez le Nom du Prescripteur ou le Numéro d'Ordre pour débloquer l'encaissement.
              </p>
            )}
          </div>
        )}

        {/* SUBMIT BUTTON */}
        <button 
          onClick={handlePayClick}
          disabled={!isPaymentValid || isProcessing}
          className="w-full bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-white py-3.5 rounded-xl font-black text-xs uppercase tracking-widest transition-all shadow-lg shadow-emerald-500/25 border border-emerald-300/40 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-98"
        >
          {isProcessing ? (
            <><Loader2 size={15} className="animate-spin" /> Validation rapide...</>
          ) : !isPrescriberValid ? (
            <><Lock size={15} /> Ordonnance / Prescripteur Requis</>
          ) : (
            <><CheckCircle size={15} /> Valider la vente</>
          )}
        </button>
      </div>

      <LambdaConversionModal
        isOpen={showLambdaModal}
        onClose={() => setShowLambdaModal(false)}
        patient={linkedPatient}
        patientId={linkedPatient?.id}
        patientName={linkedPatient ? `${linkedPatient.firstName} ${linkedPatient.lastName}` : 'Client Comptant (Lambda)'}
        user={user}
        establishment={establishment}
        onConverted={(updatedPatient) => {
          onSelectPatient(updatedPatient);
          setSendToDebt(true);
        }}
      />
    </div>
  );
};
