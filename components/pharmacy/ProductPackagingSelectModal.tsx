import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Package,
  Plus,
  Minus,
  ShoppingCart,
  AlertTriangle,
  Handshake,
  Sparkles,
  CheckCircle2,
  Layers,
} from 'lucide-react';
import {
  calculateDispensationLine,
  formatHumanReadableStock,
  getDispensationUnitOptions,
  getProductBaseStock,
  getProductBaseUnitLabel,
  pluralizeUnitFr,
} from '../../src/utils/pharmacyPackagingEngine';
import { Partenaire, PartenaireAvantageRule } from '../../src/types/partenaires';
import { computePartnerPricing } from '../../src/utils/partenairesEngine';
import { Patient } from '../../types';

export interface ConfiguredCartLine {
  product: any;
  quantity: number;
  selectedUnitKey: string;
  selectedUnitLabel: string;
  quantiteUniteBase: number;
  totalBaseUnits: number;
  unitPrice: number;
  lineTotal: number;
  formattedLineLabel: string;
}

interface ProductPackagingSelectModalProps {
  product: any | null;
  alreadyInCartBaseUnits?: number;
  linkedPatient?: Patient | null;
  activePartners?: Partenaire[];
  partnerRules?: PartenaireAvantageRule[];
  currency?: string;
  onClose: () => void;
  onConfirmAdd: (line: ConfiguredCartLine) => void;
}

export const ProductPackagingSelectModal: React.FC<ProductPackagingSelectModalProps> = ({
  product,
  alreadyInCartBaseUnits = 0,
  linkedPatient,
  activePartners = [],
  partnerRules = [],
  currency = 'FCFA',
  onClose,
  onConfirmAdd,
}) => {
  const unitOptions = useMemo(
    () => (product ? getDispensationUnitOptions(product) : []),
    [product]
  );

  const [selectedUnitKey, setSelectedUnitKey] = useState<string>('BASE');
  const [quantity, setQuantity] = useState<number>(1);

  useEffect(() => {
    if (product) {
      setSelectedUnitKey('BASE');
      setQuantity(1);
    }
  }, [product?.id]);

  if (!product) return null;

  const totalBaseStock = getProductBaseStock(product);
  const reservedStock = Number(product.reservedStock || 0);
  const availableBaseStock = Math.max(0, totalBaseStock - reservedStock - alreadyInCartBaseUnits);
  const baseUnitLabel = getProductBaseUnitLabel(product);
  const humanStock = formatHumanReadableStock(product);

  const calc = calculateDispensationLine(product, selectedUnitKey, Math.max(1, quantity));
  const unitBaseQty = calc.unitOption.quantiteUniteBase || 1;
  const maxAllowedQty =
    unitBaseQty > 0 ? Math.floor(availableBaseStock / unitBaseQty) : 0;
  const isInsufficient = calc.totalBaseUnits > availableBaseStock || availableBaseStock <= 0;

  // Automatic Partenaire discount preview if a patient with an active partner is linked
  const linkedPartner = useMemo(() => {
    const pId = String((linkedPatient as any)?.partenaire_id || '').trim();
    if (!pId || activePartners.length === 0) return null;
    return activePartners.find((p) => p.id === pId) || null;
  }, [linkedPatient, activePartners]);

  const partnerPricing = useMemo(() => {
    if (!linkedPartner || calc.lineTotal <= 0) return null;
    return computePartnerPricing({
      partner: linkedPartner,
      rules: partnerRules,
      moduleCode: 'PHARMACIE',
      prixInitial: calc.lineTotal,
      acteId: product.id,
      acteLabel: product.name,
    });
  }, [linkedPartner, partnerRules, calc.lineTotal, product.id, product.name]);

  const netLinePrice = partnerPricing ? partnerPricing.net_a_payer_patient : calc.lineTotal;

  const handleConfirm = () => {
    if (isInsufficient || quantity <= 0) return;
    onConfirmAdd({
      product,
      quantity,
      selectedUnitKey: calc.unitOption.key,
      selectedUnitLabel: calc.unitOption.shortLabel,
      quantiteUniteBase: unitBaseQty,
      totalBaseUnits: calc.totalBaseUnits,
      unitPrice: calc.unitPrice,
      lineTotal: calc.lineTotal,
      formattedLineLabel: calc.formattedLineLabel,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 bg-slate-900 text-white flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
              <Package size={20} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-widest text-emerald-300">
                Vente Directe • Choix du Conditionnement
              </p>
              <h3 className="text-base font-black text-white leading-tight truncate mt-0.5">
                {product.name}
              </h3>
              <p className="text-xs text-slate-300 mt-0.5 truncate">
                {product.dci || product.family || 'Produit pharmaceutique'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[76vh] overflow-y-auto">
          {/* Live Stock Strip */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Stock Disponible (stock_actuel_base)
              </p>
              <p className="text-sm font-black text-slate-900 mt-0.5">
                {availableBaseStock.toLocaleString('fr-FR')} {pluralizeUnitFr(baseUnitLabel, availableBaseStock)}
              </p>
              {humanStock?.primaryText && (
                <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                  Équivalence stock : {humanStock.primaryText}
                </p>
              )}
            </div>
            {alreadyInCartBaseUnits > 0 && (
              <span className="px-2.5 py-1 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-black shrink-0">
                Déjà au panier : {alreadyInCartBaseUnits} {pluralizeUnitFr(baseUnitLabel, alreadyInCartBaseUnits)}
              </span>
            )}
          </div>

          {/* Conditionnement Selector */}
          <div className="space-y-2">
            <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Layers size={13} className="text-blue-600" />
              Sélectionner le Conditionnement
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {unitOptions.map((opt) => {
                const isSelected = selectedUnitKey === opt.key;
                const optMax = opt.quantiteUniteBase > 0 ? Math.floor(availableBaseStock / opt.quantiteUniteBase) : 0;
                const disabledTier = optMax <= 0;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={disabledTier}
                    onClick={() => {
                      setSelectedUnitKey(opt.key);
                      setQuantity((prev) => Math.max(1, Math.min(prev, Math.max(1, optMax))));
                    }}
                    className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer relative ${
                      disabledTier
                        ? 'opacity-45 cursor-not-allowed bg-slate-50 border-slate-200'
                        : isSelected
                          ? 'bg-blue-50/70 border-blue-600 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-black ${isSelected ? 'text-blue-900' : 'text-slate-800'}`}>
                        {opt.key === 'BASE' ? `Détail (${opt.shortLabel})` : opt.shortLabel}
                      </span>
                      {isSelected && <CheckCircle2 size={15} className="text-blue-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 font-semibold mt-0.5">
                      {opt.key === 'BASE'
                        ? `1 ${baseUnitLabel} (unité de base)`
                        : `1 ${opt.shortLabel} = ${opt.quantiteUniteBase} ${pluralizeUnitFr(baseUnitLabel, opt.quantiteUniteBase)}`}
                    </p>
                    <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-100">
                      <span className="text-sm font-black font-mono text-slate-900">
                        {(opt.prixUnitaire || 0).toLocaleString('fr-FR')} {currency}
                      </span>
                      <span className="text-[10px] font-bold text-slate-400">
                        Max : {optMax}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantity Input + Quick +/- Steppers */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                Quantité ({calc.unitOption.shortLabel})
              </label>
              <span className="text-[11px] font-bold text-slate-500">
                Déduction stock :{' '}
                <strong className={isInsufficient ? 'text-rose-600' : 'text-slate-900'}>
                  {calc.totalBaseUnits} {pluralizeUnitFr(baseUnitLabel, calc.totalBaseUnits)}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={quantity <= 1}
                className="w-11 h-11 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center font-black transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Minus size={18} />
              </button>
              <input
                type="number"
                min={1}
                max={Math.max(1, maxAllowedQty)}
                value={quantity}
                onChange={(e) => {
                  const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                  setQuantity(val);
                }}
                className={`flex-1 h-11 text-center rounded-2xl border-2 font-black font-mono text-lg outline-none ${
                  isInsufficient
                    ? 'border-rose-400 bg-rose-50 text-rose-700'
                    : 'border-slate-200 focus:border-blue-500 text-slate-900'
                }`}
              />
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(Math.max(1, maxAllowedQty), q + 1))}
                disabled={quantity >= maxAllowedQty}
                className="w-11 h-11 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center font-black transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Plus size={18} />
              </button>
            </div>

            {isInsufficient && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                <AlertTriangle size={15} className="shrink-0" />
                <span>
                  Stock insuffisant : maximum {maxAllowedQty} {calc.unitOption.shortLabel}(s) disponible(s) ({availableBaseStock} {pluralizeUnitFr(baseUnitLabel, availableBaseStock)}).
                </span>
              </div>
            )}
          </div>

          {/* Live Price Preview + Automatic Partenaire Advantage */}
          <div className="p-4 rounded-2xl bg-slate-900 text-white space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>
                {quantity} × {calc.unitPrice.toLocaleString('fr-FR')} {currency} ({calc.unitOption.shortLabel})
              </span>
              <span className={`font-mono font-bold ${partnerPricing && partnerPricing.montant_avantage > 0 ? 'line-through text-slate-400' : 'text-white'}`}>
                {calc.lineTotal.toLocaleString('fr-FR')} {currency}
              </span>
            </div>

            {partnerPricing && partnerPricing.montant_avantage > 0 && (
              <div className="flex items-center justify-between text-xs text-emerald-300 font-bold bg-emerald-500/15 border border-emerald-400/30 rounded-xl px-3 py-1.5">
                <span className="flex items-center gap-1.5">
                  <Handshake size={13} />
                  {partnerPricing.partenaire_nom} (-{partnerPricing.taux_avantage_applique}%)
                </span>
                <span className="font-mono">-{partnerPricing.montant_avantage.toLocaleString('fr-FR')} {currency}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-white/10">
              <span className="text-xs font-black uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                <Sparkles size={13} className="text-emerald-400" />
                Prix Net Ligne
              </span>
              <span className="text-xl font-black font-mono text-emerald-400">
                {netLinePrice.toLocaleString('fr-FR')} <span className="text-xs text-slate-400">{currency}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={isInsufficient || quantity <= 0}
            onClick={handleConfirm}
            className="px-6 py-2.5 rounded-xl text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 shadow-lg shadow-emerald-600/20 flex items-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-all"
          >
            <ShoppingCart size={15} />
            Ajouter au panier
          </button>
        </div>
      </div>
    </div>
  );
};

export default ProductPackagingSelectModal;
