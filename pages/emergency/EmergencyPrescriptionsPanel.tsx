import React, { useState, useEffect, useMemo } from 'react';
import { Search, Plus, Trash2, Send, Loader2, CheckCircle2, Beaker, Pill, AlertTriangle } from 'lucide-react';
import { collection, onSnapshot, doc, writeBatch, query, where } from 'firebase/firestore';
import { db, sanitizeData } from '../../src/firebase';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import { EmergencyEncounter, User as UserType } from '../../types';

interface EmergencyPrescriptionsPanelProps {
  mode: 'LABO' | 'PHARMA';
  encounter: EmergencyEncounter;
  currentUser?: UserType;
}

const isStrictLabCategory = (act: any): boolean => {
  const cat = String(act.category || act.categorie || act.type || act.module || '').toUpperCase();
  const excluded = ['CONSULTATION', 'SOIN', 'NURSING', 'PANSEMENT', 'HOSPITALISATION', 'CHIRURGIE', 'PHARMACIE', 'MEDICAMENT', 'MÉDICAMENT'];
  if (excluded.some(ex => cat.includes(ex))) return false;
  return (
    cat.includes('LAB') ||
    cat.includes('BIOLOG') ||
    cat.includes('ANALYS') ||
    cat.includes('IMAGER') ||
    cat.includes('RADIO') ||
    cat.includes('ECHO') ||
    cat.includes('SEROLOG') ||
    cat.includes('SÉROLOG') ||
    cat.includes('HEMATO') ||
    cat.includes('HÉMATO') ||
    cat.includes('BIOCHIM') ||
    cat.includes('EXAMEN')
  );
};

export const EmergencyPrescriptionsPanel: React.FC<EmergencyPrescriptionsPanelProps> = ({
  mode,
  encounter,
  currentUser,
}) => {
  const activeTenantId = useMemo(() => getActiveTenantId(currentUser), [currentUser]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItems, setSelectedItems] = useState<Array<{
    id: string;
    name: string;
    price: number;
    quantity: number;
    posology?: string;
    urgent?: boolean;
  }>>([]);
  const [existingRecords, setExistingRecords] = useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const patientId = encounter.patientId || encounter.patientDme || encounter.id;
  const patientName = `${encounter.lastName || ''} ${encounter.firstName || ''}`.trim() || 'Patient Urgences';
  const visiteId = (encounter as any).visite_id || '';

  // Strict isolated catalog subscription
  useEffect(() => {
    const colName = mode === 'LABO' ? 'medical_acts' : 'pharmacy_inventory';
    const unsub = onSnapshot(collection(db, colName), (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter((d: any) => belongsToTenant(d, activeTenantId))
        .filter((d: any) => (mode === 'LABO' ? isStrictLabCategory(d) : true))
        .sort((a: any, b: any) => String(a.name || a.nom || '').localeCompare(String(b.name || b.nom || '')));
      setCatalog(list);
    });
    return () => unsub();
  }, [mode, activeTenantId]);

  // Existing orders for this patient
  useEffect(() => {
    if (!patientId) return;
    const colName = mode === 'LABO' ? 'lab_requests' : 'pending_prescriptions';
    const q = query(collection(db, colName), where('patientId', '==', patientId));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter((d: any) => belongsToTenant(d, activeTenantId))
        .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      setExistingRecords(list);
    });
    return () => unsub();
  }, [mode, patientId, activeTenantId]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalog.slice(0, 30);
    return catalog
      .filter((item: any) => {
        const label = String(item.name || item.nom || item.nomCommercial || '').toLowerCase();
        const cat = String(item.category || item.categorie || '').toLowerCase();
        return label.includes(q) || cat.includes(q);
      })
      .slice(0, 40);
  }, [catalog, searchQuery]);

  const toggleAddItem = (item: any) => {
    const name = item.name || item.nom || item.nomCommercial || 'Article';
    const price = Number(item.price ?? item.prixBase ?? item.sellingPrice ?? item.prixVente ?? (mode === 'LABO' ? 2500 : 1500));
    setSelectedItems(prev => {
      if (prev.some(s => s.id === item.id)) return prev;
      return [
        ...prev,
        {
          id: item.id,
          name,
          price,
          quantity: 1,
          posology: mode === 'PHARMA' ? '1 comprimé x 2/jour' : undefined,
          urgent: mode === 'LABO',
        },
      ];
    });
  };

  const totalCost = useMemo(
    () => selectedItems.reduce((sum, it) => sum + (Number(it.price) || 0) * Math.max(1, Number(it.quantity) || 1), 0),
    [selectedItems]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || selectedItems.length === 0) return;
    setIsSubmitting(true);
    setFeedback(null);

    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const dateStr = now.toLocaleDateString('fr-FR');
      const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      const doctorName = currentUser?.name || currentUser?.username || 'Médecin Urgentiste';
      const doctorId = currentUser?.id || '';

      const batch = writeBatch(db);
      const prRef = totalCost > 0 ? doc(collection(db, 'payment_requests')) : null;

      if (mode === 'LABO') {
        const labId = `LAB-URG-${Date.now()}`;
        batch.set(doc(db, 'lab_requests', labId), sanitizeData(stampTenantData({
          id: labId,
          visite_id: visiteId,
          patientId,
          patientDme: encounter.patientDme || patientId,
          patientName,
          date: dateStr,
          time: timeStr,
          doctor: doctorName,
          doctorName,
          doctorId,
          prescriberId: doctorId,
          prescriberName: doctorName,
          practitionerId: doctorId,
          practitionerName: doctorName,
          practitionerRole: 'URGENTISTE',
          sourceModule: 'Urgences',
          priority: 'URGENT',
          status: 'en attente',
          statut: 'EN_ATTENTE',
          paymentStatus: totalCost > 0 ? 'PENDING' : 'PAID',
          paymentRequestId: prRef ? prRef.id : '',
          exams: selectedItems.map(it => ({
            id: it.id,
            actId: it.id,
            name: it.name,
            price: it.price,
            urgent: Boolean(it.urgent),
            practitionerId: doctorId,
            practitionerName: doctorName,
          })),
          totalCost,
          createdAt: nowIso,
        }, currentUser)));
      } else {
        const ordId = `ORD-URG-${Date.now()}`;
        batch.set(doc(db, 'pending_prescriptions', ordId), sanitizeData(stampTenantData({
          id: ordId,
          visite_id: visiteId,
          patientId,
          patient: patientName,
          patientName,
          doctor: doctorName,
          doctorName,
          doctorId,
          prescriberId: doctorId,
          prescriberName: doctorName,
          practitionerId: doctorId,
          practitionerName: doctorName,
          practitionerRole: 'URGENTISTE',
          sourceModule: 'Urgences',
          priority: 'URGENT',
          date: dateStr,
          time: timeStr,
          items: selectedItems.map(it => ({
            id: it.id,
            medicationId: it.id,
            name: it.name,
            quantity: it.quantity,
            posology: it.posology || 'Selon prescription urgence',
            price: it.price,
            totalPrice: it.price * it.quantity,
          })),
          totalAmount: totalCost,
          status: 'pending',
          paymentStatus: totalCost > 0 ? 'PENDING' : 'PAID',
          paymentRequestId: prRef ? prRef.id : '',
          createdAt: nowIso,
        }, currentUser)));
      }

      // Unified Caisse folio sync bound to active visite_id
      if (prRef && totalCost > 0) {
        batch.set(prRef, sanitizeData(stampTenantData({
          id: prRef.id,
          visite_id: visiteId,
          patientId,
          patientDme: encounter.patientDme || patientId,
          patientName,
          requestingService: 'Urgences',
          sourceModule: mode === 'LABO' ? 'Laboratoire' : 'Pharmacie',
          type: mode === 'LABO' ? 'LABORATOIRE' : 'PHARMACIE',
          items: selectedItems.map(it => ({
            id: it.id,
            name: mode === 'LABO' ? `Examen Lab : ${it.name}` : `Ordonnance : ${it.name}`,
            quantity: it.quantity,
            unitPrice: it.price,
            totalPrice: it.price * it.quantity,
            status: 'PENDING',
          })),
          totalAmount: totalCost,
          amountPaid: 0,
          remainingAmount: totalCost,
          status: 'PENDING',
          createdAt: nowIso,
          createdBy: doctorName,
          createdById: doctorId,
          practitionerId: doctorId,
          practitionerName: doctorName,
        }, currentUser)));
      }

      await batch.commit();
      setSelectedItems([]);
      setSearchQuery('');
      setFeedback({
        type: 'success',
        text: mode === 'LABO'
          ? `✓ Examens transmis au Laboratoire et facturés à la Caisse (${totalCost.toLocaleString()} FCFA).`
          : `✓ Ordonnance transmise à la Pharmacie et synchronisée avec la Caisse (${totalCost.toLocaleString()} FCFA).`,
      });
    } catch (err: any) {
      console.error('EmergencyPrescriptionsPanel submit error:', err);
      setFeedback({ type: 'error', text: err?.message || 'Erreur lors de la transmission.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isLab = mode === 'LABO';

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {feedback && (
        <div className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
          feedback.type === 'success'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : 'bg-rose-50 border-rose-200 text-rose-800'
        }`}>
          {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Isolated Catalog Picker */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              {isLab ? <Beaker size={15} className="text-purple-600" /> : <Pill size={15} className="text-blue-600" />}
              {isLab ? 'Catalogue Examens Laboratoire (Filtré)' : 'Catalogue Médicaments Pharmacie (Filtré)'}
            </h4>
            <span className="text-[10px] font-bold text-slate-400">{catalog.length} disponibles</span>
          </div>

          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isLab ? 'Rechercher un examen labo (ex: NFS, Goutte Épaisse)...' : 'Rechercher un médicament en stock...'}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="max-h-72 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
            {filteredCatalog.length === 0 ? (
              <p className="text-xs text-slate-400 italic text-center py-8">Aucun élément trouvé dans ce catalogue.</p>
            ) : (
              filteredCatalog.map((item: any) => {
                const label = item.name || item.nom || item.nomCommercial;
                const price = Number(item.price ?? item.prixBase ?? item.sellingPrice ?? item.prixVente ?? (isLab ? 2500 : 1500));
                const alreadyAdded = selectedItems.some(s => s.id === item.id);
                return (
                  <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">{label}</p>
                      <p className="text-[10px] font-mono text-slate-500">
                        {price.toLocaleString()} FCFA
                        {!isLab && item.stock !== undefined && ` • Stock : ${item.stock}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => toggleAddItem(item)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer shrink-0 ${
                        alreadyAdded
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : isLab
                            ? 'bg-purple-50 hover:bg-purple-600 text-purple-700 hover:text-white border border-purple-200'
                            : 'bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200'
                      }`}
                    >
                      <Plus size={12} /> {alreadyAdded ? 'Ajouté' : 'Ajouter'}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Selected Order & Atomic Submit */}
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between space-y-4 shadow-xs">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                {isLab ? `Bulletin d'Examens Urgences (${selectedItems.length})` : `Ordonnance Urgences (${selectedItems.length})`}
              </h4>
              {visiteId && (
                <span className="text-[10px] font-mono font-bold text-slate-400">Cycle : {visiteId}</span>
              )}
            </div>

            {selectedItems.length === 0 ? (
              <p className="text-xs text-slate-400 italic py-10 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                Sélectionnez un ou plusieurs éléments à gauche.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto custom-scrollbar">
                {selectedItems.map((it, idx) => (
                  <div key={it.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-900 truncate">{it.name}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono font-bold text-slate-700">
                          {(it.price * it.quantity).toLocaleString()} F
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedItems(prev => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    {!isLab && (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          value={it.quantity}
                          onChange={(e) => {
                            const qty = Math.max(1, Number(e.target.value) || 1);
                            setSelectedItems(prev => prev.map((s, i) => i === idx ? { ...s, quantity: qty } : s));
                          }}
                          className="w-16 px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold text-center"
                          title="Quantité"
                        />
                        <input
                          type="text"
                          value={it.posology || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedItems(prev => prev.map((s, i) => i === idx ? { ...s, posology: val } : s));
                          }}
                          placeholder="Posologie (ex: 1g IVL / 8h)"
                          className="flex-1 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-medium"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between text-xs font-black text-slate-900">
              <span>Total Estimé (Caisse) :</span>
              <span className="text-base font-mono text-blue-700">{totalCost.toLocaleString()} FCFA</span>
            </div>
            <button
              type="submit"
              disabled={isSubmitting || selectedItems.length === 0}
              className={`w-full py-3 rounded-xl text-xs font-black uppercase tracking-wider text-white shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
                isLab ? 'bg-purple-600 hover:bg-purple-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>Transmission en cours...</span>
                </>
              ) : (
                <>
                  <Send size={14} />
                  <span>{isLab ? 'Envoyer au Laboratoire & Caisse' : 'Envoyer à la Pharmacie & Caisse'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Live History of Sent Orders for this Emergency Patient */}
      {existingRecords.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-xs">
          <h5 className="text-[11px] font-black uppercase tracking-wider text-slate-500">
            {isLab ? `Examens Labo prescrits (${existingRecords.length})` : `Ordonnances transmises (${existingRecords.length})`}
          </h5>
          <div className="space-y-1.5">
            {existingRecords.slice(0, 6).map((rec: any) => (
              <div key={rec.id} className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-200/70 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="font-bold text-slate-800 truncate block">
                    {isLab
                      ? (rec.exams || []).map((e: any) => typeof e === 'string' ? e : e.name).join(', ') || rec.examName || 'Examen Labo'
                      : (rec.items || []).map((i: any) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`).join(', ')}
                  </span>
                  <span className="text-[10px] text-slate-400 font-medium">
                    {rec.date} {rec.time} • {rec.doctorName || rec.doctor || 'Médecin'}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                  {rec.status || rec.statut || 'En attente'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
