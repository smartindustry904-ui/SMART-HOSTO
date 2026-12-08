import React, { useState, useEffect } from 'react';
import { Pill, Package, Plus, Trash2, Sparkles, CheckCircle2 } from 'lucide-react';
import { FormeProduit, TypeConditionnement } from '../../src/types/pharmacyPackaging';
import {
  subscribeFormesProduits,
  subscribeTypesConditionnement,
  seedDefaultFormesAndConditionnements,
  saveFormeProduit,
  deleteFormeProduit,
  saveTypeConditionnement,
  deleteTypeConditionnement,
} from '../../src/utils/pharmacyPackagingEngine';

interface PharmacyPackagingSettingsProps {
  activeTenantId: string;
  user: any;
  establishment: any;
  onNotify?: (msg: string, type?: 'success' | 'error') => void;
}

export const PharmacyPackagingSettings: React.FC<PharmacyPackagingSettingsProps> = ({
  activeTenantId,
  user,
  establishment,
  onNotify,
}) => {
  const [formes, setFormes] = useState<FormeProduit[]>([]);
  const [typesCond, setTypesCond] = useState<TypeConditionnement[]>([]);
  const [newFormeNom, setNewFormeNom] = useState('');
  const [newFormeUnite, setNewFormeUnite] = useState('');
  const [newCondNom, setNewCondNom] = useState('');
  const [newCondQty, setNewCondQty] = useState('10');
  const [savingForme, setSavingForme] = useState(false);
  const [savingCond, setSavingCond] = useState(false);
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    const unsubF = subscribeFormesProduits(activeTenantId, setFormes);
    const unsubC = subscribeTypesConditionnement(activeTenantId, setTypesCond);
    return () => {
      unsubF();
      unsubC();
    };
  }, [activeTenantId]);

  const handleSeedDefaults = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      await seedDefaultFormesAndConditionnements(activeTenantId, user, establishment);
      onNotify?.('Formes galéniques et conditionnements par défaut initialisés.', 'success');
    } catch {
      onNotify?.("Erreur lors de l'initialisation des valeurs par défaut.", 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleAddForme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFormeNom.trim() || savingForme) return;
    setSavingForme(true);
    try {
      await saveFormeProduit(
        {
          nom: newFormeNom.trim(),
          unite_base_suggeree: (newFormeUnite || newFormeNom).trim(),
        },
        activeTenantId,
        user,
        establishment
      );
      setNewFormeNom('');
      setNewFormeUnite('');
      onNotify?.('Forme galénique ajoutée avec succès.', 'success');
    } catch {
      onNotify?.("Erreur lors de l'ajout de la forme galénique.", 'error');
    } finally {
      setSavingForme(false);
    }
  };

  const handleAddCond = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCondNom.trim() || savingCond) return;
    setSavingCond(true);
    try {
      await saveTypeConditionnement(
        {
          nom: newCondNom.trim(),
          isBaseUnit: false,
          quantite_defaut: Math.max(1, parseInt(newCondQty, 10) || 1),
        },
        activeTenantId,
        user,
        establishment
      );
      setNewCondNom('');
      setNewCondQty('10');
      onNotify?.('Type de conditionnement ajouté avec succès.', 'success');
    } catch {
      onNotify?.("Erreur lors de l'ajout du conditionnement.", 'error');
    } finally {
      setSavingCond(false);
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1e2430] p-4 rounded-2xl border border-slate-200 dark:border-white/10">
        <div>
          <h3 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-tight">
            Formes Galéniques &amp; Types de Conditionnement
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Définissez les formes pharmaceutiques (unités de base) et les niveaux de conditionnement (Plaquette, Boîte, Carton...) utilisés pour la gestion de stock et la double tarification Détail / Gros.
          </p>
        </div>
        <button
          type="button"
          disabled={seeding}
          onClick={handleSeedDefaults}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
        >
          <Sparkles size={14} />
          <span>{seeding ? 'Initialisation...' : 'Initialiser les valeurs par défaut'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Column 1: Formes Galéniques / Types de Produit */}
        <div className="bg-white dark:bg-[#1e2430] rounded-2xl border border-slate-200 dark:border-white/10 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-600 dark:text-sky-400 flex items-center justify-center">
              <Pill size={18} />
            </div>
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white">
                Formes Galéniques ({formes.length})
              </h4>
              <p className="text-[11px] text-slate-500">
                Collection <code>formes_produits</code> — Unité indivisible par produit
              </p>
            </div>
          </div>

          <form onSubmit={handleAddForme} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newFormeNom}
              onChange={(e) => setNewFormeNom(e.target.value)}
              placeholder="Ex: Suppositoire, Patch..."
              className="sm:col-span-5 px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold outline-none focus:border-blue-500"
              required
            />
            <input
              type="text"
              value={newFormeUnite}
              onChange={(e) => setNewFormeUnite(e.target.value)}
              placeholder="Unité de base (ex: Suppositoire)"
              className="sm:col-span-5 px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={savingForme || !newFormeNom.trim()}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              <Plus size={14} />
              <span>Ajouter</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-white/10 max-h-[320px] overflow-y-auto pr-1">
            {formes.map((f) => (
              <div key={f.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{f.nom}</p>
                  <p className="text-[11px] text-slate-500">
                    Unité de base suggérée : <span className="font-semibold text-blue-600 dark:text-sky-400">{f.unite_base_suggeree}</span>
                  </p>
                </div>
                {!f.isDefault || f.id.startsWith(`${activeTenantId}_`) ? (
                  <button
                    type="button"
                    onClick={() => deleteFormeProduit(f.id)}
                    title="Supprimer cette forme"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                ) : (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 text-slate-500">
                    Défaut
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Column 2: Types de Conditionnement */}
        <div className="bg-white dark:bg-[#1e2430] rounded-2xl border border-slate-200 dark:border-white/10 p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Package size={18} />
            </div>
            <div>
              <h4 className="text-sm font-black text-slate-900 dark:text-white">
                Types de Conditionnement ({typesCond.length})
              </h4>
              <p className="text-[11px] text-slate-500">
                Collection <code>types_conditionnement</code> — Niveaux de vente &amp; réapprovisionnement
              </p>
            </div>
          </div>

          <form onSubmit={handleAddCond} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newCondNom}
              onChange={(e) => setNewCondNom(e.target.value)}
              placeholder="Ex: Blister, Caisse, Lot..."
              className="sm:col-span-6 px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold outline-none focus:border-indigo-500"
              required
            />
            <input
              type="number"
              min={1}
              value={newCondQty}
              onChange={(e) => setNewCondQty(e.target.value)}
              placeholder="Qté défaut"
              title="Quantité d'unités de base par défaut"
              className="sm:col-span-4 px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              disabled={savingCond || !newCondNom.trim()}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              <Plus size={14} />
              <span>Ajouter</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-white/10 max-h-[320px] overflow-y-auto pr-1">
            {typesCond.map((tc) => (
              <div key={tc.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                      <span>{tc.nom}</span>
                      {tc.isBaseUnit && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 size={10} /> Base
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Facteur suggéré : <span className="font-semibold">{tc.quantite_defaut || 1} unité(s) de base</span>
                    </p>
                  </div>
                </div>
                {!tc.isBaseUnit && (!tc.isDefault || tc.id.startsWith(`${activeTenantId}_`)) ? (
                  <button
                    type="button"
                    onClick={() => deleteTypeConditionnement(tc.id)}
                    title="Supprimer ce conditionnement"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                ) : (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 text-slate-500">
                    Défaut
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PharmacyPackagingSettings;
