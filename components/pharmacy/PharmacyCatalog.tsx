import React, { useState } from 'react';
import { 
  Package, 
  Search, 
  LayoutGrid, 
  List, 
  Plus, 
  Check, 
  AlertTriangle, 
  Clock, 
  ShieldCheck, 
  Layers 
} from 'lucide-react';
import {
  formatHumanReadableStock,
  getProductBaseStock,
  getProductBaseUnitLabel,
  getProductConditionnements,
  getProductDetailPrice,
} from '../../src/utils/pharmacyPackagingEngine';

interface PharmacyCatalogProps {
  inventory: any[];
  cart: any[];
  currency?: string;
  onAddToCart: (item: any) => void;
}

export const PharmacyCatalog: React.FC<PharmacyCatalogProps> = ({
  inventory,
  cart,
  currency = 'FCFA',
  onAddToCart
}) => {
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [selectedFamily, setSelectedFamily] = useState<string>('ALL');
  const [stockDisplayUnit, setStockDisplayUnit] = useState<string>('DEFAULT');

  // Collect distinct packaging display types configured across inventory for the interactive toolbar switcher
  const availableDisplayTiers = React.useMemo(() => {
    const map = new Map<string, string>();
    inventory.forEach((item) => {
      getProductConditionnements(item).forEach((c) => {
        if (c.type_conditionnement_id && c.type_conditionnement_label) {
          map.set(c.type_conditionnement_id, c.type_conditionnement_label);
        }
      });
    });
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [inventory]);

  // Families
  const families = ['ALL', ...Array.from(new Set(inventory.map(i => i.family || 'Général')))];

  const normSearch = (v?: any) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const filteredInventory = inventory.filter(item => {
    const q = normSearch(search);
    const matchesSearch = 
      !q ||
      normSearch(item.name).includes(q) ||
      normSearch(item.nomCommercial).includes(q) ||
      normSearch(item.dci).includes(q) ||
      normSearch(item.family || item.classeTherapeutique).includes(q) ||
      normSearch(item.code_produit || item.codeInterne || item.id).includes(q);

    const matchesFamily = selectedFamily === 'ALL' || (item.family || 'Général') === selectedFamily;

    return matchesSearch && matchesFamily;
  });

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-emerald-500/50 dark:border-emerald-400/45 shadow-md shadow-emerald-500/5 overflow-hidden flex flex-col">
      {/* 1. CATALOG HEADER — ZONE 1: ÉMERAUDE / CYAN (#10B981) */}
      <div className="p-5 border-b border-emerald-200/80 dark:border-emerald-500/25 bg-gradient-to-r from-emerald-50/90 via-cyan-50/60 to-white dark:from-emerald-950/60 dark:via-cyan-950/35 dark:to-slate-900 flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wider shadow-xs">
                1 • Catalogue Produits
              </span>
              <h2 className="font-black text-slate-900 dark:text-white text-sm flex items-center gap-2">
                <Package size={17} className="text-emerald-600 dark:text-emerald-400" /> Stock Officine Temps Réel
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-1">
              Cliquez sur un produit pour choisir son conditionnement (Détail, Plaquette, Boîte...) et la quantité.
            </p>
          </div>

          {/* VIEW TOGGLE: GRID VS TABLE */}
          <div className="flex items-center bg-slate-200/70 p-1 rounded-xl border border-slate-300/60 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`p-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === 'grid' 
                  ? 'bg-white text-blue-600 shadow-sm font-black' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Vue Grille (Cartes rapides)"
            >
              <LayoutGrid size={15} />
              <span className="hidden sm:inline">Grille</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`p-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === 'table' 
                  ? 'bg-white text-blue-600 shadow-sm font-black' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Vue Tableau (Haute densité)"
            >
              <List size={15} />
              <span className="hidden sm:inline">Tableau</span>
            </button>
          </div>
        </div>

        {/* CONTROLS: WIDE SEARCH BAR + FAMILY + STOCK UNIT */}
        <div className="flex flex-wrap items-center gap-2.5 w-full">
          <div className="relative flex-1 min-w-[260px] sm:min-w-[340px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-emerald-600 dark:text-emerald-400" size={16} />
            <input 
              type="text" 
              placeholder="Rechercher un médicament par nom commercial, DCI ou famille..." 
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-800 border-2 border-emerald-300/80 dark:border-emerald-500/35 focus:border-emerald-500 rounded-xl text-sm font-bold text-slate-900 dark:text-white outline-none shadow-xs" 
            />
          </div>

          <select 
            value={selectedFamily}
            onChange={e => setSelectedFamily(e.target.value)}
            className="px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none cursor-pointer hover:bg-slate-50"
          >
            {families.map((f, idx) => (
              <option key={idx} value={f}>{f === 'ALL' ? 'Toutes familles' : f}</option>
            ))}
          </select>

          {/* INTERACTIVE STOCK DISPLAY PACKAGING SWITCHER */}
          <select
            value={stockDisplayUnit}
            onChange={(e) => setStockDisplayUnit(e.target.value)}
            title="Choisir le conditionnement d'affichage des quantités en stock"
            className="px-3 py-2.5 bg-indigo-50 border border-indigo-200 text-indigo-800 rounded-xl text-xs font-bold outline-none cursor-pointer hover:bg-indigo-100/70"
          >
            <option value="DEFAULT">Afficher stock : Défaut produit</option>
            <option value="BASE">Afficher stock : Unité de base</option>
            {availableDisplayTiers.map((tier) => (
              <option key={tier.id} value={tier.id}>
                Afficher stock : {tier.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 2. CATALOG BODY: GRID OR TABLE */}
      {viewMode === 'grid' ? (
        /* GRID VIEW (TACTILE PRODUCT CARDS) */
        <div className="p-5 sm:p-6 max-h-[640px] overflow-y-auto custom-scrollbar bg-slate-50/30">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 gap-5">
            {filteredInventory.map((item, idx) => {
              const baseStock = getProductBaseStock(item);
              const reserved = item.reservedStock || 0;
              const available = Math.max(0, baseStock - reserved);
              const breakdown = formatHumanReadableStock(
                { ...item, stock_actuel_base: available, stock: available },
                stockDisplayUnit
              );
              const packs = getProductConditionnements(item);
              const baseLabel = getProductBaseUnitLabel(item);
              const detailPrice = getProductDetailPrice(item);
              const inCart = cart.find(c => c.id === item.id);
              const isLowStock = !breakdown.isOutOfStock && breakdown.isLowStock;
              const isOutOfStock = breakdown.isOutOfStock;

              return (
                <div 
                  key={item.id || idx}
                  className={`bg-white rounded-2xl border p-5 flex flex-col justify-between transition-all duration-200 relative group ${
                    inCart 
                      ? 'border-blue-500 ring-2 ring-blue-500/15 shadow-md' 
                      : 'border-slate-200/90 hover:border-blue-300 hover:shadow-md'
                  }`}
                >
                  <div>
                    {/* Header: Family & Stock Badge */}
                    <div className="flex justify-between items-start gap-2 mb-2.5">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg truncate max-w-[130px] border border-slate-200/60">
                        {item.family || item.category || 'Général'}
                      </span>
                      <span className={`text-[10px] font-black px-2.5 py-1 rounded-full flex items-center gap-1.5 border shadow-2xs shrink-0 ${
                        isOutOfStock 
                          ? 'bg-rose-50 border-rose-200 text-rose-700' 
                          : isLowStock 
                          ? 'bg-amber-50 border-amber-200 text-amber-800' 
                          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isOutOfStock ? 'bg-rose-500' : isLowStock ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
                        }`} />
                        {isOutOfStock ? 'Rupture' : breakdown.primaryText}
                      </span>
                    </div>

                    {/* Title: Product Name */}
                    <h3 className="font-bold text-slate-900 text-sm leading-snug line-clamp-2 min-h-[38px] group-hover:text-blue-900 transition-colors">
                      {item.name}
                    </h3>
                    {breakdown.subLabelText && (
                      <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                        Base : <span className="text-indigo-700">{breakdown.subLabelText}</span>
                      </p>
                    )}

                    {/* Metadata: Code & Expiry */}
                    <div className="flex items-center justify-between text-[10px] font-mono font-bold text-slate-400 mt-2 pt-1 border-t border-slate-100">
                      <span>Réf: {item.code_produit || item.id}</span>
                      {item.expiryDate || item.expiry ? (
                        <span className={`font-sans font-semibold ${item.alert ? 'text-rose-600 font-bold' : 'text-slate-400'}`}>
                          Exp: {item.expiryDate || item.expiry}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Footer: Price & Action */}
                  <div className="mt-4 pt-3.5 border-t border-slate-150 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest block">
                        Détail / {baseLabel}
                      </span>
                      <span className="text-base font-black text-blue-600 font-mono tracking-tight">
                        {detailPrice.toLocaleString()} <span className="text-xs font-bold text-slate-400">F</span>
                      </span>
                      {packs.length > 0 && (
                        <span className="block text-[10px] font-bold text-emerald-700 mt-0.5">
                          {packs[0].type_conditionnement_label} ({packs[0].quantite_unite_base}): {packs[0].prix_vente_conditionnement.toLocaleString()} F
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onAddToCart(item)}
                      disabled={isOutOfStock}
                      className={`px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 ${
                        isOutOfStock 
                          ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed' 
                          : inCart
                          ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-600/20 shadow-sm'
                          : 'bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white border border-blue-200 hover:border-blue-600'
                      }`}
                    >
                      <Plus size={14} className={inCart ? 'stroke-[3]' : ''} />
                      {inCart ? `Ajouté (${inCart.quantity})` : 'Ajouter'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredInventory.length === 0 && (
            <div className="py-20 text-center flex flex-col items-center justify-center bg-white rounded-2xl border border-slate-200/80 m-2">
              <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-full flex items-center justify-center mb-3">
                <Search size={22} />
              </div>
              <p className="text-xs font-black text-slate-500 uppercase tracking-wider">Aucun médicament trouvé</p>
              <p className="text-[11px] text-slate-400 mt-1">Essayez un autre mot-clé ou filtre de famille.</p>
            </div>
          )}
        </div>
      ) : (
        /* TABLE VIEW (HIGH DENSITY) */
        <div className="max-h-[640px] overflow-y-auto custom-scrollbar">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-100/95 backdrop-blur-md z-10 border-b border-slate-200">
              <tr className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Médicament</th>
                <th className="py-3 px-4">Famille</th>
                <th className="py-3 px-4 text-right">Prix Unitaire</th>
                <th className="py-3 px-4 text-center">Stock Physique</th>
                <th className="py-3 px-4 text-center">Disponible</th>
                <th className="py-3 px-4">Expiration</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {filteredInventory.map((item, idx) => {
                const baseStock = getProductBaseStock(item);
                const reserved = item.reservedStock || 0;
                const available = Math.max(0, baseStock - reserved);
                const breakdown = formatHumanReadableStock(
                  { ...item, stock_actuel_base: available, stock: available },
                  stockDisplayUnit
                );
                const fullStockDisplay = formatHumanReadableStock(item, stockDisplayUnit);
                const detailPrice = getProductDetailPrice(item);
                const inCart = cart.find(c => c.id === item.id);
                const isOutOfStock = breakdown.isOutOfStock;
                const isLowStock = !isOutOfStock && breakdown.isLowStock;

                return (
                  <tr 
                    key={item.id || idx}
                    className="odd:bg-white even:bg-slate-50/50 hover:bg-blue-50/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-black text-slate-800 text-xs">{item.name}</div>
                      <span className="text-[9px] font-mono text-slate-400 font-bold">Réf: {item.code_produit || item.id}</span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 font-semibold">{item.family || 'Général'}</td>
                    <td className="py-3 px-4 text-right font-black text-slate-900 font-mono">
                      {detailPrice.toLocaleString()} F
                    </td>
                    <td className="py-3 px-4 text-center font-bold text-slate-700 font-mono text-[11px]">
                      <div>{fullStockDisplay.primaryText}</div>
                      {fullStockDisplay.subLabelText && (
                        <div className="text-[10px] font-semibold text-slate-400">
                          {fullStockDisplay.subLabelText}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        isOutOfStock ? 'bg-rose-100 text-rose-700' : isLowStock ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${
                          isOutOfStock ? 'bg-rose-500' : isLowStock ? 'bg-amber-500' : 'bg-emerald-500'
                        }`} />
                        {isOutOfStock ? 'Rupture' : breakdown.primaryText}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                        item.alert ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
                      }`}>
                        {item.expiry || 'N/A'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onAddToCart(item)}
                        disabled={isOutOfStock}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                          isOutOfStock
                            ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                            : inCart
                            ? 'bg-blue-600 text-white hover:bg-blue-700'
                            : 'bg-blue-50 text-blue-700 hover:bg-blue-600 hover:text-white border border-blue-200'
                        }`}
                      >
                        {inCart ? `+ Réserver (${inCart.quantity})` : '+ Réserver'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {filteredInventory.length === 0 && (
            <div className="py-20 text-center flex flex-col items-center justify-center">
              <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-full flex items-center justify-center mb-3">
                <Search size={22} />
              </div>
              <p className="text-xs font-black text-slate-400 uppercase tracking-wider">Aucun médicament trouvé</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
