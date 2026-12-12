import React, { useState, useEffect, useMemo } from 'react';
import { BedDouble, Building2, DoorOpen, Plus, Trash2, CheckCircle2, Edit3, Loader2, Sparkles } from 'lucide-react';
import { collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch } from 'firebase/firestore';
import { db, sanitizeData } from '../../src/firebase';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import {
  normalizeBedStatus,
  ROOM_TYPE_OPTIONS,
  ROOM_EQUIPMENT_OPTIONS,
  resolveRoomTypeLabel,
  resolveBedEffectiveRate,
} from '../../src/utils/hospitalisation';
import { Ward, Room, Bed, RoomType } from '../../types';

interface HospitalisationSettingsTabProps {
  user?: any;
  establishment?: any;
  currency?: string;
  showMessage?: (type: 'success' | 'error', text: string) => void;
}

export const HospitalisationSettingsTab: React.FC<HospitalisationSettingsTabProps> = ({
  user,
  establishment,
  currency = 'FCFA',
  showMessage
}) => {
  const activeTenantId = useMemo(() => getActiveTenantId(user, establishment), [user, establishment]);
  const [wards, setWards] = useState<Ward[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [beds, setBeds] = useState<Bed[]>([]);

  const [wardName, setWardName] = useState('');
  const [wardService, setWardService] = useState('Médecine Générale');

  const [roomName, setRoomName] = useState('');
  const [roomWardId, setRoomWardId] = useState('');
  const [roomType, setRoomType] = useState<RoomType>('SEMI_PRIVEE');
  const [roomCapacity, setRoomCapacity] = useState('2');
  const [roomDailyRate, setRoomDailyRate] = useState('15000');
  const [roomEquipments, setRoomEquipments] = useState<string[]>(['Climatisation']);
  const [autoCreateBeds, setAutoCreateBeds] = useState(true);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);

  const [bedName, setBedName] = useState('');
  const [bedRoomId, setBedRoomId] = useState('');
  const [bedDailyRate, setBedDailyRate] = useState('15000');
  const [editingBedId, setEditingBedId] = useState<string | null>(null);
  const [isSavingWard, setIsSavingWard] = useState(false);
  const [isSavingRoom, setIsSavingRoom] = useState(false);
  const [isSavingBed, setIsSavingBed] = useState(false);

  const isSingleBedVipRoom = (room?: Room | null): boolean => {
    if (!room) return false;
    const typeStr = `${room.roomType || ''} ${room.roomTypeLabel || ''} ${(room as any).type || ''}`;
    return (
      room.roomType === 'INDIVIDUELLE_VIP' ||
      Number(room.capacity) === 1 ||
      Number((room as any).capacite_max) === 1 ||
      /vip|individuelle/i.test(typeStr)
    );
  };

  const countBedsInRoom = (roomId: string, excludeBedId?: string | null): number =>
    beds.filter((b) => b.roomId === roomId && (!excludeBedId || b.id !== excludeBedId)).length;

  const selectedBedRoom = rooms.find((r) => r.id === bedRoomId) || null;
  const isSelectedRoomVipFull = Boolean(
    selectedBedRoom &&
      isSingleBedVipRoom(selectedBedRoom) &&
      countBedsInRoom(selectedBedRoom.id, editingBedId) >= 1
  );

  const toggleEquipment = (eq: string) => {
    setRoomEquipments(prev => prev.includes(eq) ? prev.filter(item => item !== eq) : [...prev, eq]);
  };

  const handleRoomTypeChange = (nextType: RoomType) => {
    setRoomType(nextType);
    const opt = ROOM_TYPE_OPTIONS.find(o => o.code === nextType);
    if (opt) {
      setRoomCapacity(String(opt.defaultCapacity));
      setRoomDailyRate(String(opt.suggestedDailyRate));
    }
  };

  useEffect(() => {
    const unsubWards = onSnapshot(collection(db, 'wards'), (snap) => {
      setWards(snap.docs.map(d => ({ id: d.id, ...d.data() } as Ward)).filter(w => belongsToTenant(w, activeTenantId)));
    });
    const unsubRooms = onSnapshot(collection(db, 'rooms'), (snap) => {
      setRooms(snap.docs.map(d => ({ id: d.id, ...d.data() } as Room)).filter(r => belongsToTenant(r, activeTenantId)));
    });
    const unsubBeds = onSnapshot(collection(db, 'beds'), (snap) => {
      setBeds(snap.docs.map(d => ({ id: d.id, ...d.data() } as Bed)).filter(b => belongsToTenant(b, activeTenantId)));
    });
    return () => { unsubWards(); unsubRooms(); unsubBeds(); };
  }, [activeTenantId]);

  const handleAddWard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wardName.trim() || isSavingWard) return;
    setIsSavingWard(true);
    try {
      const id = `${activeTenantId}_ward_${Date.now()}`;
      await setDoc(doc(db, 'wards', id), sanitizeData(stampTenantData({
        id,
        name: wardName.trim(),
        service: wardService.trim() || 'Médecine Générale',
        createdAt: new Date().toISOString()
      }, user, establishment)));
      setWardName('');
      showMessage?.('success', 'Pavillon ajouté avec succès');
    } finally {
      setIsSavingWard(false);
    }
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomName.trim() || isSavingRoom) return;
    setIsSavingRoom(true);
    try {
      const ward = wards.find(w => w.id === roomWardId);
      const isEditing = Boolean(editingRoomId);
      const id = editingRoomId || `${activeTenantId}_room_${Date.now()}`;
      const capacity = roomType === 'INDIVIDUELLE_VIP' ? 1 : Math.max(1, Math.min(20, Number(roomCapacity) || 1));
      const rate = Math.max(0, Number(roomDailyRate) || 0);
      const typeLabel = resolveRoomTypeLabel(roomType);
      const nowIso = new Date().toISOString();

      const batch = writeBatch(db);
      batch.set(doc(db, 'rooms', id), sanitizeData(stampTenantData({
        id,
        name: roomName.trim(),
        wardId: ward?.id || '',
        wardName: ward?.name || 'Pavillon Général',
        description: ward?.name || 'Hospitalisation',
        roomType,
        roomTypeLabel: typeLabel,
        equipements: roomEquipments,
        dailyRate: rate,
        tarifJournalier: rate,
        capacity,
        ...(isEditing ? { updatedAt: nowIso } : { createdAt: nowIso })
      }, user, establishment)), { merge: true });

      if (isEditing) {
        // Propagate updated room metadata & rate to existing beds in this room
        const existingRoomBeds = beds.filter((b) => b.roomId === id);
        existingRoomBeds.forEach((b) => {
          batch.set(
            doc(db, 'beds', b.id),
            sanitizeData({
              roomName: roomName.trim(),
              roomType,
              roomTypeLabel: typeLabel,
              equipements: roomEquipments,
              wardId: ward?.id || '',
              wardName: ward?.name || 'Pavillon Général',
              dailyRate: rate,
              tarifJournalier: rate,
              lastUpdated: nowIso,
            }),
            { merge: true }
          );
        });
      } else if (autoCreateBeds) {
        // Automatically generate associated beds (Lit A, Lit B, ...) inheriting room tier & daily rate
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        for (let i = 0; i < capacity; i++) {
          const suffix = i < letters.length ? letters[i] : String(i + 1);
          const autoBedId = `${activeTenantId}_bed_${Date.now()}_${i}`;
          batch.set(doc(db, 'beds', autoBedId), sanitizeData(stampTenantData({
            id: autoBedId,
            name: `Lit ${suffix}`,
            roomId: id,
            roomName: roomName.trim(),
            roomType,
            roomTypeLabel: typeLabel,
            equipements: roomEquipments,
            wardId: ward?.id || '',
            wardName: ward?.name || 'Pavillon Général',
            service: ward?.service || 'Hospitalisation',
            dailyRate: rate,
            tarifJournalier: rate,
            category: 'hospitalisation',
            status: 'LIBRE',
            createdAt: nowIso,
            lastUpdated: nowIso,
          }, user, establishment)));
        }
      }

      await batch.commit();
      setRoomName('');
      setEditingRoomId(null);
      showMessage?.(
        'success',
        isEditing
          ? `Salle / Chambre mise à jour (${rate.toLocaleString()} ${currency}/j)`
          : autoCreateBeds
            ? `Chambre ajoutée avec ${capacity} lit(s) héritant du tarif (${rate.toLocaleString()} ${currency}/j)`
            : 'Chambre ajoutée avec succès'
      );
    } finally {
      setIsSavingRoom(false);
    }
  };

  const handleSaveBed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bedName.trim() || !bedRoomId || isSavingBed) return;
    const targetRoom = rooms.find(r => r.id === bedRoomId);
    if (targetRoom && isSingleBedVipRoom(targetRoom) && countBedsInRoom(targetRoom.id, editingBedId) >= 1) {
      showMessage?.('error', "Une chambre VIP / Individuelle ne peut contenir qu'un seul lit.");
      return;
    }
    setIsSavingBed(true);
    try {
      const room = rooms.find(r => r.id === bedRoomId);
      const ward = wards.find(w => w.id === room?.wardId);
      const rate = Math.max(0, Number(bedDailyRate) || Number(room?.dailyRate ?? room?.tarifJournalier ?? 0));
      const id = editingBedId || `${activeTenantId}_bed_${Date.now()}`;

      await setDoc(doc(db, 'beds', id), sanitizeData(stampTenantData({
        id,
        name: bedName.trim(),
        roomId: room?.id || bedRoomId,
        roomName: room?.name || '',
        roomType: room?.roomType || 'SEMI_PRIVEE',
        roomTypeLabel: resolveRoomTypeLabel(room?.roomType, room?.roomTypeLabel),
        equipements: room?.equipements || [],
        wardId: ward?.id || room?.wardId || '',
        wardName: ward?.name || room?.wardName || '',
        service: ward?.service || 'Hospitalisation',
        dailyRate: rate,
        tarifJournalier: rate,
        category: 'hospitalisation',
        ...(editingBedId ? {} : { status: 'LIBRE', createdAt: new Date().toISOString() }),
        lastUpdated: new Date().toISOString()
      }, user, establishment)), { merge: true });

      setBedName('');
      setEditingBedId(null);
      showMessage?.('success', editingBedId ? 'Lit mis à jour' : 'Lit ajouté avec succès');
    } finally {
      setIsSavingBed(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-xl flex items-center justify-center">
            <BedDouble size={20} />
          </div>
          <div>
            <h3 className="text-lg font-black text-slate-900">Paramétrage Hospitalisation — Pavillons, Chambres & Lits</h3>
            <p className="text-xs text-slate-500 font-medium">Configurez les pavillons, chambres et tarifs journaliers de chaque lit pour la facturation automatique.</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* 1. Pavillons */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <h4 className="font-black text-sm text-slate-900 flex items-center gap-2">
            <Building2 size={16} className="text-blue-600" /> 1. Pavillons ({wards.length})
          </h4>
          <form onSubmit={handleAddWard} className="space-y-2.5">
            <input
              type="text"
              value={wardName}
              onChange={(e) => setWardName(e.target.value)}
              placeholder="Nom du pavillon (ex: Pavillon Pédiatrie)"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-blue-500"
              required
            />
            <input
              type="text"
              value={wardService}
              onChange={(e) => setWardService(e.target.value)}
              placeholder="Service associé (ex: Pédiatrie)"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:border-blue-500"
            />
            <button type="submit" disabled={isSavingWard} className="w-full py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer">
              {isSavingWard ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} {isSavingWard ? 'Ajout...' : 'Ajouter Pavillon'}
            </button>
          </form>
          <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {wards.map(w => (
              <div key={w.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-slate-800">{w.name}</p>
                  <p className="text-[10px] text-slate-500">{w.service}</p>
                </div>
                <button onClick={() => deleteDoc(doc(db, 'wards', w.id))} className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer">
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 2. Chambres & Standards */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <h4 className="font-black text-sm text-slate-900 flex items-center gap-2">
            <DoorOpen size={16} className="text-emerald-600" /> 2. Chambres & Standards ({rooms.length})
          </h4>
          <form onSubmit={handleAddRoom} className="space-y-2.5">
            <select
              value={roomWardId}
              onChange={(e) => setRoomWardId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-emerald-500"
            >
              <option value="">-- Pavillon (Optionnel) --</option>
              {wards.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <select
              value={roomType}
              onChange={(e) => handleRoomTypeChange(e.target.value as RoomType)}
              className="w-full px-3 py-2 bg-emerald-50/60 border border-emerald-200 rounded-xl text-xs font-black text-emerald-900 outline-none focus:border-emerald-500"
            >
              {ROOM_TYPE_OPTIONS.map(opt => (
                <option key={opt.code} value={opt.code}>{opt.label}</option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                type="text"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Nom (ex: Chambre VIP 201)"
                className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-emerald-500"
                required
              />
              <input
                type="number"
                min={1}
                max={roomType === 'INDIVIDUELLE_VIP' ? 1 : 20}
                disabled={roomType === 'INDIVIDUELLE_VIP'}
                value={roomType === 'INDIVIDUELLE_VIP' ? '1' : roomCapacity}
                onChange={(e) => setRoomCapacity(roomType === 'INDIVIDUELLE_VIP' ? '1' : e.target.value)}
                title={roomType === 'INDIVIDUELLE_VIP' ? "Une chambre VIP / Individuelle ne peut contenir qu'un seul lit" : 'Nombre de lits'}
                className="w-16 px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-center outline-none disabled:bg-emerald-50 disabled:text-emerald-700 disabled:cursor-not-allowed"
              />
            </div>
            {roomType === 'INDIVIDUELLE_VIP' && (
              <p className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                Chambre Individuelle / VIP : capacité strictement limitée à 1 lit unique.
              </p>
            )}
            <div className="relative">
              <input
                type="number"
                min={0}
                value={roomDailyRate}
                onChange={(e) => setRoomDailyRate(e.target.value)}
                placeholder={`Tarif Journalier (${currency}/jour)`}
                className="w-full px-3 py-2 pr-24 bg-indigo-50/50 border border-indigo-200 rounded-xl text-xs font-black text-indigo-800 outline-none focus:border-indigo-500"
                required
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-black text-indigo-500 uppercase">
                {currency} / jour
              </span>
            </div>
            {/* Equipements / Standards multi-select chips */}
            <div className="space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Équipements / Standard</p>
              <div className="flex flex-wrap gap-1.5">
                {ROOM_EQUIPMENT_OPTIONS.map(eq => {
                  const active = roomEquipments.includes(eq);
                  return (
                    <button
                      key={eq}
                      type="button"
                      onClick={() => toggleEquipment(eq)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}{eq}
                    </button>
                  );
                })}
              </div>
            </div>
            {!editingRoomId && (
              <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={autoCreateBeds}
                  onChange={(e) => setAutoCreateBeds(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-emerald-600"
                />
                <span>Générer automatiquement {Math.max(1, Number(roomCapacity) || 1)} lit(s) (Lit A, Lit B...)</span>
              </label>
            )}
            <div className="flex items-center gap-2">
              {editingRoomId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingRoomId(null);
                    setRoomName('');
                    setRoomWardId('');
                    setRoomType('SEMI_PRIVEE');
                    setRoomCapacity('2');
                    setRoomDailyRate('15000');
                    setRoomEquipments(['Climatisation']);
                  }}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
              )}
              <button type="submit" disabled={isSavingRoom} className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer">
                {isSavingRoom ? <Loader2 size={14} className="animate-spin" /> : (editingRoomId ? <CheckCircle2 size={14} /> : <Plus size={14} />)}{' '}
                {isSavingRoom ? 'Enregistrement...' : (editingRoomId ? 'Mettre à jour la Salle' : 'Créer Chambre & Lits')}
              </button>
            </div>
          </form>
          <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {rooms.map(r => (
              <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-slate-800 truncate">
                    {r.name} <span className="text-[10px] font-bold text-emerald-700">• {resolveRoomTypeLabel(r.roomType, r.roomTypeLabel)}</span>
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {r.wardName || r.description || 'Général'} • {r.capacity} lit(s) • <span className="font-black text-indigo-600">{Number(r.dailyRate ?? r.tarifJournalier ?? 0).toLocaleString()} {currency}/j</span>
                  </p>
                  {r.equipements && r.equipements.length > 0 && (
                    <p className="text-[9.5px] text-slate-400 truncate">{r.equipements.join(' • ')}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    title="Modifier cette salle / chambre"
                    onClick={() => {
                      setEditingRoomId(r.id);
                      setRoomName(r.name || '');
                      setRoomWardId((r as any).wardId || '');
                      setRoomType((r.roomType as RoomType) || 'SEMI_PRIVEE');
                      setRoomCapacity(String(r.capacity || 1));
                      setRoomDailyRate(String(Number(r.dailyRate ?? r.tarifJournalier ?? 0)));
                      setRoomEquipments(Array.isArray(r.equipements) ? r.equipements : []);
                    }}
                    className="p-1.5 text-slate-400 hover:text-emerald-600 rounded-lg cursor-pointer"
                  >
                    <Edit3 size={13} />
                  </button>
                  <button
                    type="button"
                    title="Supprimer cette salle"
                    onClick={() => deleteDoc(doc(db, 'rooms', r.id))}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 3. Lits & Tarif Journalier */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <h4 className="font-black text-sm text-slate-900 flex items-center gap-2">
            <BedDouble size={16} className="text-indigo-600" /> 3. Lits & Tarifs ({beds.length})
          </h4>
          <form onSubmit={handleSaveBed} className="space-y-2.5">
            <select
              value={bedRoomId}
              onChange={(e) => {
                const nextRoomId = e.target.value;
                setBedRoomId(nextRoomId);
                const selectedR = rooms.find(r => r.id === nextRoomId);
                if (selectedR && (selectedR.dailyRate || selectedR.tarifJournalier)) {
                  setBedDailyRate(String(selectedR.dailyRate ?? selectedR.tarifJournalier));
                }
              }}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-indigo-500"
              required
            >
              <option value="">-- Sélectionner une Chambre * --</option>
              {rooms.map(r => {
                const existingCount = countBedsInRoom(r.id, editingBedId);
                const isVipFull = isSingleBedVipRoom(r) && existingCount >= 1;
                return (
                  <option key={r.id} value={r.id} disabled={isVipFull}>
                    {r.name} • {resolveRoomTypeLabel(r.roomType, r.roomTypeLabel)}
                    {isVipFull
                      ? ' — Complet (1/1 lit)'
                      : ` (${existingCount}/${Math.max(1, Number(r.capacity || 1))} lit • ${Number(r.dailyRate ?? r.tarifJournalier ?? 0).toLocaleString()} ${currency}/j)`}
                  </option>
                );
              })}
            </select>
            {isSelectedRoomVipFull && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold">
                Une chambre VIP / Individuelle ne peut contenir qu&apos;un seul lit.
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={bedName}
                onChange={(e) => setBedName(e.target.value)}
                placeholder="Nom lit (ex: Lit B)"
                disabled={isSelectedRoomVipFull}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-indigo-500 disabled:opacity-50"
                required
              />
              <input
                type="number"
                min={0}
                value={bedDailyRate}
                onChange={(e) => setBedDailyRate(e.target.value)}
                placeholder="Tarif / jour"
                disabled={isSelectedRoomVipFull}
                className="px-3 py-2 bg-slate-50 border border-indigo-200 rounded-xl text-xs font-black text-indigo-700 outline-none focus:border-indigo-500 disabled:opacity-50"
                required
              />
            </div>
            <button type="submit" disabled={isSavingBed || isSelectedRoomVipFull} className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer">
              {isSavingBed ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {isSavingBed ? 'Enregistrement...' : (editingBedId ? 'Mettre à jour le Lit' : 'Ajouter Lit & Tarif')}
            </button>
          </form>
          <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {beds.map(b => {
              const room = rooms.find(r => r.id === b.roomId);
              const rate = Number(b.dailyRate ?? b.tarifJournalier ?? 0);
              return (
                <div key={b.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-slate-800 truncate">
                      {room?.name || b.roomName || 'Chambre'} — {b.name}
                    </p>
                    <p className="text-[10px] font-bold text-indigo-600">
                      {rate.toLocaleString()} {currency} / jour •{' '}
                      <span className={
                        normalizeBedStatus(b.status) === 'OCCUPÉ'
                          ? 'text-rose-600'
                          : String(normalizeBedStatus(b.status)) === 'EN NETTOYAGE'
                            ? 'text-amber-600'
                            : 'text-emerald-600'
                      }>
                        {normalizeBedStatus(b.status)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBedId(b.id);
                        setBedName(b.name);
                        setBedRoomId(b.roomId);
                        setBedDailyRate(String(rate));
                      }}
                      className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg cursor-pointer"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteDoc(doc(db, 'beds', b.id))}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
