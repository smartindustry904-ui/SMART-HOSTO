import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Pill, Printer, RotateCcw, Search } from 'lucide-react';
import { TicketPharmacie } from '../../src/utils/ticketsPharmacie';

interface TicketsPharmacieQueueProps {
  tickets: TicketPharmacie[];
  currency: string;
  onPrintTicket: (ticket: TicketPharmacie) => void;
}

export const TicketsPharmacieQueue: React.FC<TicketsPharmacieQueueProps> = ({
  tickets,
  currency,
  onPrintTicket,
}) => {
  const [filterMode, setFilterMode] = useState<'A_IMPRIMER' | 'IMPRIME' | 'TOUS'>('A_IMPRIMER');
  const [search, setSearch] = useState('');

  const counts = useMemo(() => {
    const aImprimer = tickets.filter((t) => t.statut_impression === 'A_IMPRIMER').length;
    const imprime = tickets.filter((t) => t.statut_impression === 'IMPRIME').length;
    return { aImprimer, imprime, tous: tickets.length };
  }, [tickets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (filterMode === 'A_IMPRIMER' && t.statut_impression !== 'A_IMPRIMER') return false;
      if (filterMode === 'IMPRIME' && t.statut_impression !== 'IMPRIME') return false;
      if (q) {
        const hay = `${t.id} ${t.patientName || ''} ${t.patientId || ''} ${t.pharmacist_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, filterMode, search]);

  return (
    <div className="bg-white rounded-[28px] border border-slate-200/70 shadow-sm overflow-hidden">
      <div className="p-6 border-b border-slate-100 bg-slate-50/60 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-teal-600 text-white shadow-sm">
            <Pill size={20} />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900">
              Tickets Pharmacie — File d&apos;Impression 80mm
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Impression thermique des délivrances Pharmacie (isolée de la comptabilité de Caisse).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
            {[
              { id: 'A_IMPRIMER', label: `À imprimer (${counts.aImprimer})` },
              { id: 'IMPRIME', label: `Déjà imprimés (${counts.imprime})` },
              { id: 'TOUS', label: `Tous (${counts.tous})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  filterMode === f.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="N° Ticket ou Nom Patient..."
              className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-teal-600 w-56"
            />
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-500 font-black">
              <th className="px-5 py-3.5">N° Ticket</th>
              <th className="px-5 py-3.5">Date & Heure</th>
              <th className="px-5 py-3.5">Patient / Source</th>
              <th className="px-5 py-3.5">Articles Délivrés</th>
              <th className="px-5 py-3.5">Pharmacien</th>
              <th className="px-5 py-3.5 text-right">Net ({currency})</th>
              <th className="px-5 py-3.5 text-center">Règlement</th>
              <th className="px-5 py-3.5 text-center">Impression</th>
              <th className="px-5 py-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((t) => {
              const dt = t.createdAt ? new Date(t.createdAt) : new Date();
              const isPrinted = t.statut_impression === 'IMPRIME';
              return (
                <tr key={t.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3.5 font-mono font-black text-slate-800">#{t.id}</td>
                  <td className="px-5 py-3.5 text-slate-600">
                    <div className="font-bold text-slate-800">{dt.toLocaleDateString('fr-FR')}</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-black text-slate-900">{t.patientName}</div>
                    <span
                      className={`inline-block mt-0.5 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wide ${
                        t.sourceType === 'VENTE_DIRECTE'
                          ? 'bg-sky-50 text-sky-700 border border-sky-200'
                          : 'bg-purple-50 text-purple-700 border border-purple-200'
                      }`}
                    >
                      {t.sourceType === 'VENTE_DIRECTE' ? 'Vente Directe' : 'Ordonnance'}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 max-w-[240px]">
                    <div className="font-semibold text-slate-700 truncate">
                      {(t.items || []).map((it) => it.formattedLineLabel || `${it.quantity}x ${it.name}`).join(', ')}
                    </div>
                    <div className="text-[10px] text-slate-400 font-medium">{t.items?.length || 0} produit(s)</div>
                  </td>
                  <td className="px-5 py-3.5 font-bold text-slate-700">{t.pharmacist_name || 'Pharmacien'}</td>
                  <td className="px-5 py-3.5 text-right font-mono font-black text-slate-900">
                    {(t.totalAmount || 0).toLocaleString('fr-FR')}
                  </td>
                  <td className="px-5 py-3.5 text-center">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                        t.statut_paiement === 'PAYE_PHARMACIE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {t.statut_paiement === 'PAYE_PHARMACIE' ? 'Réglé Pharmacie' : 'Attente Caisse'}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-center">
                    {isPrinted ? (
                      <div className="inline-flex flex-col items-center">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 text-[9px] font-black uppercase">
                          <CheckCircle2 size={10} /> Imprimé ({t.print_count || 1}x)
                        </span>
                        {t.printed_by_caisse_user_name && (
                          <span className="text-[9px] text-slate-400 mt-0.5">
                            par {t.printed_by_caisse_user_name}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[9px] font-black uppercase">
                        <Clock size={10} /> À imprimer
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => onPrintTicket(t)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                        isPrinted
                          ? 'bg-slate-100 hover:bg-slate-800 hover:text-white text-slate-700 border border-slate-200'
                          : 'bg-teal-600 hover:bg-teal-700 text-white shadow-xs'
                      }`}
                    >
                      {isPrinted ? <RotateCcw size={13} /> : <Printer size={13} />}
                      <span>{isPrinted ? 'Réimprimer' : 'Imprimer (80mm)'}</span>
                    </button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-5 py-12 text-center text-slate-400 text-xs font-semibold">
                  Aucun ticket pharmacie dans cette vue.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
