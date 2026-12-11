import React, { useState, useEffect } from 'react';
import { Calendar as CalendarIcon, Clock, User, Plus, Search, Edit2, X, Trash2, Calendar, Activity, RefreshCw, AlertTriangle, ShieldAlert, Zap, MessageSquare, Bell } from 'lucide-react';
import { db } from '../../src/firebase';
import { collection, doc, setDoc, deleteDoc, onSnapshot, query, orderBy, getDocs } from 'firebase/firestore';
import { AvatarPlaceholder } from '../../components/common/AvatarPlaceholder';
import { getActiveTenantId, belongsToTenant, stampTenantData } from '../../src/utils/tenant';
import { getApiUrl } from '../../src/utils/apiConfig';

interface AppointmentsProps {
  user?: {
    id?: string;
    name?: string;
    role?: string;
    email?: string;
    tenantId?: string;
    clinicId?: string;
    hospital_id?: string;
    structureId?: string;
    structureName?: string;
  };
  establishment?: any;
  initialPatient?: any;
  moduleFilter?: 'CONSULTATION' | 'MATERNITE';
  onStartConsultation?: (appointment: any) => void;
}

const Appointments: React.FC<AppointmentsProps> = ({ user, establishment, initialPatient, moduleFilter, onStartConsultation }) => {
  const activeTenantId = getActiveTenantId(user as any, establishment);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [liveServiceQueues, setLiveServiceQueues] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [dateRange, setDateRange] = useState<'ALL' | 'DAY' | 'WEEK' | 'MONTH'>('ALL');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedAppointment, setSelectedAppointment] = useState<any | null>(null);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<any | null>(null);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [notifyingRdvId, setNotifyingRdvId] = useState<string | null>(null);

  const isWhatsAppRdv = (rdv: any) =>
    rdv?.source === 'WHATSAPP_INTERACTIVE' || rdv?.source === 'WHATSAPP' || rdv?.channel === 'WHATSAPP';
  const isPendingStatus = (status?: string) => status === 'PENDING' || status === 'SCHEDULED';

  const notifyPatientWhatsApp = async (
    rdv: any,
    eventType: 'CHECKED_IN' | 'IN_PROGRESS' | 'UPDATED' | 'POSTPONED' | 'COMPLETED' | 'CANCELLED' | 'REMINDER' | 'CONFIRMED',
    overrides?: { date?: string; time?: string; doctor?: string }
  ) => {
    const waPhone = rdv?.phone || rdv?.contact;
    if (!waPhone) return false;
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: waPhone,
          patientName: rdv.patient || 'Patient',
          rdvId: rdv.id,
          eventType,
          date: overrides?.date || rdv.date,
          time: overrides?.time || rdv.time,
          department: rdv.department || rdv.speciality || rdv.service || 'Consultation',
          doctor: overrides?.doctor || rdv.doctor || user?.name,
          tenantId: activeTenantId
        })
      });
      const data = await res.json().catch(() => ({}));
      return Boolean(res.ok && data.success);
    } catch {
      return false;
    }
  };

  // WhatsApp Invite State
  const [showWhatsAppInviteModal, setShowWhatsAppInviteModal] = useState(false);
  const [invitePhone, setInvitePhone] = useState('');
  const [invitePatientName, setInvitePatientName] = useState('');
  const [isSendingInvite, setIsSendingInvite] = useState(false);
  const [inviteSuccessMsg, setInviteSuccessMsg] = useState('');
  const [inviteErrorMsg, setInviteErrorMsg] = useState('');

  const handleSendWhatsAppInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invitePhone) {
      setInviteErrorMsg('Le numéro de téléphone WhatsApp est requis.');
      return;
    }
    setIsSendingInvite(true);
    setInviteErrorMsg('');
    setInviteSuccessMsg('');

    try {
      const url = getApiUrl('/api/whatsapp/send-booking-invitation');
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: invitePhone.trim(),
          patientName: invitePatientName.trim(),
          tenantId: activeTenantId
        })
      });

      const contentType = res.headers.get('content-type') || '';
      let data: any = {};
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        const text = await res.text();
        throw new Error(`Le serveur a retourné une réponse inattendue (${res.status})`);
      }

      if (!res.ok || !data.success) {
        throw new Error(data.message || data.error || 'Erreur lors de l’envoi');
      }
      setInviteSuccessMsg(`Invitation interactive WhatsApp envoyée avec succès à +${invitePhone.trim()} !`);
      setTimeout(() => {
        setShowWhatsAppInviteModal(false);
        setInvitePhone('');
        setInvitePatientName('');
        setInviteSuccessMsg('');
      }, 2000);
    } catch (err: any) {
      setInviteErrorMsg(err?.message || 'Échec de l’envoi');
    } finally {
      setIsSendingInvite(false);
    }
  };

  // Patient Search State
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState<any[]>([]);
  const [isSearchingPatient, setIsSearchingPatient] = useState(false);

  // Form Fields State
  const [formData, setFormData] = useState({
    patientId: '',
    patient: '',
    age: '',
    gender: 'M',
    reason: '',
    doctor: user?.name || 'Dr. Sarr',
    date: new Date().toISOString().split('T')[0],
    time: '10:00',
    status: 'PENDING'
  });

  useEffect(() => {
    if (initialPatient) {
      setFormData({
        patientId: initialPatient.id || '',
        patient: `${initialPatient.lastName || ''} ${initialPatient.firstName || ''}`.trim(),
        age: initialPatient.age ? String(initialPatient.age) : '',
        gender: initialPatient.gender || 'M',
        reason: 'Consultation de suivi',
        doctor: user?.name || 'Dr. Sarr',
        date: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().split('T')[0],
        time: '10:00',
        status: 'PENDING'
      });
      setShowAddModal(true);
    }
  }, [initialPatient, user]);

  // Handle patient search for standalone mode
  useEffect(() => {
    const searchPatients = async () => {
      if (!patientSearch || patientSearch.trim().length < 2) {
        setPatientResults([]);
        return;
      }
      setIsSearchingPatient(true);
      try {
        const snapshot = await getDocs(collection(db, 'patients'));
        const term = patientSearch.trim().toLowerCase();
        const results = snapshot.docs
          .map(doc => ({ id: doc.id, ...doc.data() }))
          .filter((p: any) => belongsToTenant(p, activeTenantId))
          .filter((p: any) => 
            (p.lastName && p.lastName.toLowerCase().includes(term)) ||
            (p.firstName && p.firstName.toLowerCase().includes(term)) ||
            (p.id && p.id.toLowerCase().includes(term))
          )
          .slice(0, 40);
        setPatientResults(results);
      } catch (err) {
        console.error("Error searching patients:", err);
      } finally {
        setIsSearchingPatient(false);
      }
    };

    const timer = setTimeout(searchPatients, 300);
    return () => clearTimeout(timer);
  }, [patientSearch]);

  const selectPatient = (p: any) => {
    setFormData({
      ...formData,
      patientId: p.id,
      patient: `${p.lastName} ${p.firstName}`,
      age: p.age ? String(p.age) : '',
      gender: p.gender || 'M'
    });
    setPatientResults([]);
    setPatientSearch('');
  };

  // Helper to check if an appointment date/time has passed
  const isAppointmentPast = (dateStr?: string, timeStr?: string): boolean => {
    if (!dateStr) return false;
    try {
      const timeVal = timeStr || '23:59';
      const apptDate = new Date(`${dateStr}T${timeVal}:00`);
      return apptDate.getTime() < Date.now();
    } catch {
      return false;
    }
  };

  // Helper to check if user is authorized to edit a specific appointment
  const canUserEdit = (rdv: any): boolean => {
    if (!user) return true; // fallback
    const roleNorm = (user.role || '').toLowerCase();
    if (roleNorm.includes('admin')) return true; // Admins can edit

    const userNameNorm = (user.name || '').trim().toLowerCase();
    const rdvDoctorNorm = (rdv.doctor || '').trim().toLowerCase();
    const rdvIssuedByNorm = (rdv.issuedBy || '').trim().toLowerCase();
    const userId = user.id;

    if (isWhatsAppRdv(rdv) || !rdv.doctor || rdv.doctor === 'Médecin de garde') return true;
    if (userId && rdv.doctorId === userId) return true;
    if (userNameNorm && rdvDoctorNorm && (rdvDoctorNorm.includes(userNameNorm) || userNameNorm.includes(rdvDoctorNorm))) return true;
    if (userNameNorm && rdvIssuedByNorm && (rdvIssuedByNorm.includes(userNameNorm) || userNameNorm.includes(rdvIssuedByNorm))) return true;

    return false;
  };

  // Subscribe to real-time appointments & service_queues in Firestore
  useEffect(() => {
    const unsubQueues = onSnapshot(collection(db, 'service_queues'), (snap) => {
      setLiveServiceQueues(
        snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(q => belongsToTenant(q, activeTenantId))
      );
    }, () => {});
    return () => unsubQueues();
  }, [activeTenantId]);

  useEffect(() => {
    const q = query(collection(db, 'appointments'), orderBy('date', 'asc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list: any[] = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter((a: any) => belongsToTenant(a, activeTenantId));
      
      // Sort unified list by date and time
      list.sort((a: any, b: any) => {
        const dateCompare = (a.date || '').localeCompare(b.date || '');
        if (dateCompare !== 0) return dateCompare;
        return (a.time || '').localeCompare(b.time || '');
      });
      
      setAppointments(list);
      setLoading(false);
    }, (error) => {
      console.error("Firestore collection subscriptions failed: ", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [activeTenantId]);

  const getStatusBadge = (rdv: any) => {
    const isPast = isAppointmentPast(rdv.date, rdv.time);
    const status = rdv.status;

    if (isPendingStatus(status) && isPast) {
      return 'bg-amber-100 text-amber-800 border-amber-300';
    }
    if (isPendingStatus(status) && !isPast) {
      return 'bg-blue-100 text-blue-800 border-blue-300';
    }

    switch (status) {
      case 'CHECKED_IN': return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      case 'PENDING':
      case 'SCHEDULED': return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'IN_PROGRESS': return 'bg-indigo-50 text-indigo-600 border-indigo-100';
      case 'COMPLETED': return 'bg-emerald-50 text-emerald-600 border-emerald-100';
      case 'ABSENT': return 'bg-rose-50 text-rose-600 border-rose-100';
      case 'POSTPONED': return 'bg-purple-50 text-purple-600 border-purple-100';
      case 'CANCELLED': return 'bg-red-50 text-red-600 border-red-100';
      default: return 'bg-slate-50 text-slate-400 border-slate-100';
    }
  };

  const handleConsultNow = async (rdv: any) => {
    const now = new Date();
    const nowDateStr = now.toISOString().split('T')[0];
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const nowTimeStr = `${hours}:${minutes}`;

    try {
      const rdvRef = doc(db, 'appointments', rdv.id);
      await setDoc(rdvRef, { 
        date: nowDateStr, 
        time: nowTimeStr,
        status: 'IN_PROGRESS'
      }, { merge: true });

      await setDoc(doc(collection(db, 'audit_logs')), {
        user: user?.name || 'Docteur Orientation',
        role: 'DOCTOR',
        date: now.toLocaleDateString('fr-FR'),
        time: nowTimeStr,
        timestamp: now.toISOString(),
        action: `Rendez-vous avancé à maintenant - ID: ${rdv.id}`,
        details: { rdvId: rdv.id, newDate: nowDateStr, newTime: nowTimeStr },
        module: 'Consultation'
      });

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Le rendez-vous pour ${rdv.patient} a été réorganisé à aujourd'hui (${nowTimeStr}).` 
      }));

      if (onStartConsultation) {
        onStartConsultation({
          ...rdv,
          date: nowDateStr,
          time: nowTimeStr,
          status: 'IN_PROGRESS'
        });
      }
    } catch (err) {
      console.error("Failed to advance appointment date to now:", err);
      if (onStartConsultation) {
        onStartConsultation({
          ...rdv,
          date: nowDateStr,
          time: nowTimeStr,
          status: 'IN_PROGRESS'
        });
      }
    }
  };

  const handleStatusUpdate = async (rdvId: string, newStatus: string) => {
    try {
      const today = new Date();
      const rdvRef = doc(db, 'appointments', rdvId);
      
      await setDoc(rdvRef, { status: newStatus }, { merge: true });

      await setDoc(doc(collection(db, 'audit_logs')), {
        user: user?.name || 'Docteur Orientation',
        role: 'DOCTOR',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Rendez-vous mis à jour - ID: ${rdvId}`,
        details: { rdvId, status: newStatus },
        module: 'Consultation'
      });

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Le statut du rendez-vous ${rdvId} a été mis à jour: ${newStatus}.` 
      }));
    } catch (e) {
      console.error("Failed to update status in Firestore: ", e);
      setAppointments(prev => prev.map(item => item.id === rdvId ? { ...item, status: newStatus } : item));
    }
  };

  const handleDelete = (rdv: any) => {
    setDeleteConfirmTarget(rdv);
  };

  const confirmDeleteAppointment = async () => {
    if (!deleteConfirmTarget) return;
    const rdv = deleteConfirmTarget;
    try {
      const today = new Date();
      await setDoc(
        doc(db, 'appointments', rdv.id),
        {
          status: 'CANCELLED',
          cancelledBy: user?.name || 'Médecin',
          cancelledAt: today.toISOString()
        },
        { merge: true }
      );

      await setDoc(doc(collection(db, 'audit_logs')), stampTenantData({
        user: user?.name || 'Docteur Orientation',
        role: 'DOCTOR',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Rendez-vous annulé - ID: ${rdv.id}`,
        details: { rdvId: rdv.id },
        module: 'Consultation'
      }, user as any, establishment));

      if (rdv.phone || rdv.contact) {
        notifyPatientWhatsApp(rdv, 'CANCELLED');
      }

      setDeleteConfirmTarget(null);
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: `Le rendez-vous ${rdv.id} a été annulé${rdv.phone || rdv.contact ? ' et le patient notifié sur WhatsApp' : ''}.`
      }));
    } catch (e) {
      console.error("Failed to cancel appointment in Firestore: ", e);
      setDeleteConfirmTarget(null);
    }
  };

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.patient || !formData.reason) {
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: 'Le nom du patient et le motif sont obligatoires.', type: 'error' }
      }));
      return;
    }

    setIsSubmitting(true);
    try {
      const today = new Date();
      const rdvId = `RDV-${Math.floor(Math.random() * 89999 + 10000)}`;
      const payload = {
        id: rdvId,
        patientId: formData.patientId || '',
        patient: formData.patient,
        age: parseInt(formData.age) || 30,
        gender: formData.gender,
        reason: formData.reason,
        doctor: formData.doctor,
        doctorId: user?.id || '',
        practitionerId: user?.id || '',
        practitionerName: formData.doctor || user?.name || '',
        practitionerRole: user?.role || 'MEDECIN',
        issuedBy: user?.name || formData.doctor,
        date: formData.date,
        time: formData.time,
        status: 'PENDING',
        createdAt: today.toISOString()
      };

      await setDoc(doc(db, 'appointments', rdvId), stampTenantData(payload, user as any, establishment));

      await setDoc(doc(collection(db, 'audit_logs')), stampTenantData({
        user: user?.name || 'Docteur Orientation',
        role: 'DOCTOR',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Plannification RDV - Patient: ${formData.patient}`,
        details: { rdvId, date: formData.date, time: formData.time },
        module: 'Consultation'
      }, user as any, establishment));

      // Auto-dismiss form upon success
      setShowAddModal(false);
      setFormData({
        patientId: '',
        patient: '',
        age: '',
        gender: 'M',
        reason: '',
        doctor: user?.name || 'Dr. Sarr',
        date: new Date().toISOString().split('T')[0],
        time: '10:00',
        status: 'PENDING'
      });

      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Rendez-vous planifié pour ${formData.patient}. Il apparaîtra ici dès validation par l'Accueil.` 
      }));
    } catch (e) {
      console.error("Error creating appointment in Firestore: ", e);
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: 'Erreur lors de la création du rendez-vous.', type: 'error' }
      }));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditClick = (rdv: any) => {
    // Enforce authorization check
    if (!canUserEdit(rdv)) {
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: { message: `Modification refusée : seul le docteur référent (${rdv.doctor || 'ayant émis le RDV'}) ou un administrateur peut modifier ce rendez-vous.`, type: 'error' }
      }));
      return;
    }

    setSelectedAppointment(rdv);
    setFormData({
      patientId: rdv.patientId || '',
      patient: rdv.patient,
      age: rdv.age ? rdv.age.toString() : '',
      gender: rdv.gender || 'M',
      reason: rdv.reason || '',
      doctor: rdv.doctor || 'Dr. Sarr',
      date: rdv.date || new Date().toISOString().split('T')[0],
      time: rdv.time || '10:00',
      status: rdv.status || 'PENDING'
    });
    setShowEditModal(true);
  };

  const handleUpdateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAppointment) return;

    setIsSubmitting(true);
    try {
      const today = new Date();
      const payload = {
        patient: formData.patient,
        age: parseInt(formData.age) || 30,
        gender: formData.gender,
        reason: formData.reason,
        doctor: formData.doctor,
        date: formData.date,
        time: formData.time,
        status: formData.status
      };

      await setDoc(doc(db, 'appointments', selectedAppointment.id), stampTenantData(payload, user as any, establishment), { merge: true });

      // Notify patient on WhatsApp if phone is associated with the appointment
      if (selectedAppointment.phone || selectedAppointment.contact) {
        const eventMap: Record<string, any> = {
          COMPLETED: 'COMPLETED',
          CANCELLED: 'CANCELLED',
          POSTPONED: 'POSTPONED',
          IN_PROGRESS: 'IN_PROGRESS'
        };
        const ev = eventMap[formData.status] || 'UPDATED';
        notifyPatientWhatsApp(selectedAppointment, ev, {
          date: formData.date,
          time: formData.time,
          doctor: formData.doctor
        });
      }

      await setDoc(doc(collection(db, 'audit_logs')), stampTenantData({
        user: user?.name || 'Docteur Orientation',
        role: 'DOCTOR',
        date: today.toLocaleDateString('fr-FR'),
        time: today.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: today.toISOString(),
        action: `Rendez-vous modifié - ID: ${selectedAppointment.id}`,
        details: { id: selectedAppointment.id, patient: formData.patient },
        module: 'Consultation'
      }, user as any, establishment));

      setShowEditModal(false);
      setSelectedAppointment(null);
      window.dispatchEvent(new CustomEvent('app-notification', { 
        detail: `Le rendez-vous pour ${formData.patient} a été mis à jour.` 
      }));
    } catch (e) {
      console.error("Error updating appointment in Firestore: ", e);
      window.dispatchEvent(new CustomEvent('app-notification', {
        detail: { message: 'Erreur lors de la mise à jour du rendez-vous.', type: 'error' }
      }));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Global Rendez-vous Visibility: exclude unvalidated WhatsApp requests (must be confirmed by Accueil first)
  const validatedAppointments = appointments.filter(rdv => {
    if (rdv.status === 'AWAITING_VALIDATION') return false;
    if (moduleFilter === 'MATERNITE') {
      const txt = `${rdv.reason || ''} ${rdv.motif || ''} ${rdv.service || ''}`.toLowerCase();
      return txt.includes('cpn') || txt.includes('prénatale') || txt.includes('maternit') || txt.includes('accouchement') || txt.includes('obstétri') || rdv.serviceId === 'SRV-MATERNITE';
    }
    return true;
  });

  // Determine real-time presence stage for an appointment:
  // 'EXPECTED' (⏳ À venir) | 'ARRIVED' (✅ Présent) | 'IN_WAITING_ROOM' (🩺 En salle d'attente)
  const resolveRdvPresenceStage = (rdv: any): 'EXPECTED' | 'ARRIVED' | 'IN_WAITING_ROOM' | 'COMPLETED' | 'OTHER' => {
    if (rdv.status === 'COMPLETED') return 'COMPLETED';
    if (rdv.status === 'CANCELLED' || rdv.status === 'ABSENT' || rdv.status === 'POSTPONED') return 'OTHER';
    const isCheckedIn = rdv.status === 'CHECKED_IN' || rdv.status === 'IN_PROGRESS' || Boolean(rdv.checkedInAt);
    if (!isCheckedIn && isPendingStatus(rdv.status)) return 'EXPECTED';

    const pids = [rdv.patientId, rdv.dmeId].filter(Boolean);
    const matchingQueue = liveServiceQueues.find(q => {
      const matchesByLink =
        (rdv.queueDocId && q.id === rdv.queueDocId) ||
        (rdv.id && q.appointmentId === rdv.id) ||
        (rdv.visite_id && q.visite_id === rdv.visite_id);
      const matchesPt = pids.includes(q.patientId) || pids.includes(q.dmeId);
      if (!matchesByLink && !matchesPt) return false;
      const st = String(q.status || '').toLowerCase();
      return !['completed', 'done', 'discharged', 'reoriented', 'cancelled', 'cloture', 'consulted'].includes(st);
    });

    if (rdv.status === 'IN_PROGRESS') return 'IN_WAITING_ROOM';
    if (matchingQueue) {
      const qSt = String(matchingQueue.status || '').toLowerCase();
      const qSrv = String(matchingQueue.service || matchingQueue.queueName || '').toLowerCase();
      const isTriageOrUnpaid = qSt === 'waiting_triage' || qSt === 'triage' || qSrv.includes('soins') || qSrv.includes('triage');
      if (!isTriageOrUnpaid && (qSt === 'waiting' || qSt === 'ready' || qSt === 'in_consultation')) {
        return 'IN_WAITING_ROOM';
      }
    }
    return 'ARRIVED';
  };

  // Filter & Search appointments (including Day / Week / Month planning filter)
  const filteredAppointments = validatedAppointments.filter(rdv => {
    const matchesSearch = (rdv.patient || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
                          (rdv.reason || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (rdv.department || rdv.speciality || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (rdv.phone || '').includes(searchQuery) ||
                          (rdv.id || '').toLowerCase().includes(searchQuery.toLowerCase());

    if (selectedCalendarDate && rdv.date !== selectedCalendarDate) {
      return false;
    }

    if (dateRange !== 'ALL' && rdv.date) {
      const today = new Date();
      const todayStr = today.toISOString().split('T')[0];
      if (dateRange === 'DAY' && rdv.date !== todayStr) return false;
      if (dateRange === 'WEEK') {
        const d = new Date(rdv.date);
        const diffDays = (d.getTime() - new Date(todayStr).getTime()) / (1000 * 3600 * 24);
        if (diffDays < 0 || diffDays > 7) return false;
      }
      if (dateRange === 'MONTH') {
        if (!rdv.date.startsWith(todayStr.slice(0, 7))) return false;
      }
    }

    let matchesStatus = false;
    if (filterStatus === 'ALL') {
      matchesStatus = rdv.status !== 'CANCELLED' && rdv.status !== 'ABSENT';
    } else if (filterStatus === 'WHATSAPP') {
      matchesStatus = isWhatsAppRdv(rdv) && rdv.status !== 'CANCELLED';
    } else if (filterStatus === 'CHECKED_IN' || filterStatus === 'PENDING') {
      matchesStatus = isPendingStatus(rdv.status) || rdv.status === 'CHECKED_IN' || rdv.status === 'IN_PROGRESS';
    } else if (filterStatus === 'COMPLETED') {
      matchesStatus = rdv.status === 'COMPLETED';
    } else if (filterStatus === 'HISTORY') {
      matchesStatus = rdv.status === 'COMPLETED' || rdv.status === 'CANCELLED' || rdv.status === 'ABSENT';
    } else {
      matchesStatus = rdv.status === filterStatus;
    }
    
    return matchesSearch && matchesStatus;
  });

  // Calculate live statistics (all scheduled appointments for planning visibility)
  const totalCount = validatedAppointments.filter(a => a.status !== 'CANCELLED').length;
  const upcomingCount = validatedAppointments.filter(a => isPendingStatus(a.status) || a.status === 'CHECKED_IN' || a.status === 'IN_PROGRESS').length;
  const whatsappCount = validatedAppointments.filter(a => isWhatsAppRdv(a) && a.status !== 'CANCELLED').length;
  const completedCount = validatedAppointments.filter(a => a.status === 'COMPLETED').length;

  return (
    <div className="animate-in fade-in slide-in-from-bottom-6 duration-700">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 mb-10">
        <div>
          <h1 className="text-4xl font-black tracking-tight text-slate-900 mb-2">Gestion des Rendez-vous</h1>
          <p className="text-slate-500 font-medium italic">Planifiez, modifiez et validez vos consultations d'orientation futures.</p>
        </div>
        <div className="flex flex-wrap gap-4 w-full md:w-auto">
          <div className="relative group flex-1 md:flex-initial">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 transition-colors" size={18} />
            <input 
              type="text" 
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Rechercher un rendez-vous..." 
              className="pl-12 pr-6 py-4 bg-white border border-slate-200 rounded-2xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-4 focus:ring-blue-600/10 focus:border-blue-600 transition-all w-full md:w-80 shadow-sm"
            />
          </div>
          <button 
            onClick={() => setShowAddModal(true)}
            className="bg-slate-900 text-white px-6 py-4 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-blue-600 transition-all flex items-center justify-center gap-2 shadow-lg hover:shadow-blue-600/20 cursor-pointer"
          >
            <Plus size={18} /> Nouveau RDV
          </button>
          <button 
            onClick={() => {
              setInvitePhone(initialPatient?.phone || initialPatient?.telephone || '');
              setInvitePatientName(initialPatient ? `${initialPatient.lastName || ''} ${initialPatient.firstName || initialPatient.name || ''}`.trim() : '');
              setInviteErrorMsg('');
              setInviteSuccessMsg('');
              setShowWhatsAppInviteModal(true);
            }}
            className="bg-emerald-600 text-white px-5 py-4 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-emerald-700 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer"
          >
            <MessageSquare size={18} /> RDV WhatsApp
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
        {/* Calendar Preview and Live Quick Stats */}
        <div className="lg:col-span-1 space-y-8">
          <div className="bg-white rounded-[40px] border border-slate-200 p-8 shadow-sm">
            <div className="flex items-center justify-between mb-8">
              <h3 className="text-md font-black text-slate-900 uppercase tracking-widest flex items-center gap-2">
                <CalendarIcon size={18} className="text-blue-600" />
                {new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}
              </h3>
              {selectedCalendarDate ? (
                <button
                  type="button"
                  onClick={() => setSelectedCalendarDate(null)}
                  className="text-[10px] font-black text-rose-600 uppercase hover:underline cursor-pointer"
                >
                  Effacer filtre
                </button>
              ) : (
                <span className="text-xs font-black text-slate-400 uppercase">Aujourd'hui</span>
              )}
            </div>
            <div className="grid grid-cols-7 gap-2 text-center mb-4">
              {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => (
                <span key={`${d}-${i}`} className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{d}</span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-2">
              {(() => {
                const now = new Date();
                const year = now.getFullYear();
                const month = now.getMonth();
                const daysInMonth = new Date(year, month + 1, 0).getDate();
                const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // Monday = 0
                const cells: React.ReactNode[] = [];
                for (let pad = 0; pad < firstWeekday; pad++) {
                  cells.push(<div key={`pad-${pad}`} />);
                }
                for (let day = 1; day <= daysInMonth; day++) {
                  const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                  const dayApps = validatedAppointments.filter(a => a.date === dateKey && a.status !== 'CANCELLED');
                  const hasWa = dayApps.some(a => isWhatsAppRdv(a));
                  const isToday = day === now.getDate();
                  const isSelected = selectedCalendarDate === dateKey;
                  cells.push(
                    <button
                      key={dateKey}
                      type="button"
                      onClick={() => setSelectedCalendarDate(isSelected ? null : dateKey)}
                      className={`relative aspect-square rounded-xl flex items-center justify-center text-xs font-black transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                          : isToday
                          ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
                          : dayApps.length > 0
                          ? 'bg-blue-50 text-blue-800 hover:bg-blue-100'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                      title={dayApps.length > 0 ? `${dayApps.length} rendez-vous le ${dateKey}` : undefined}
                    >
                      {day}
                      {dayApps.length > 0 && (
                        <span
                          className={`absolute bottom-1 w-1.5 h-1.5 rounded-full ${
                            isSelected || isToday ? 'bg-white' : hasWa ? 'bg-emerald-500' : 'bg-blue-500'
                          }`}
                        />
                      )}
                    </button>
                  );
                }
                return cells;
              })()}
            </div>
          </div>

          {/* Real-time Quick Stats */}
          <div className="bg-slate-900 rounded-[40px] p-8 text-white shadow-xl">
            <h3 className="text-lg font-black uppercase tracking-widest mb-6 text-blue-400">Statistiques en direct</h3>
            <div className="space-y-3">
              <div 
                onClick={() => setFilterStatus('ALL')}
                className={`flex justify-between items-center p-4 rounded-2xl border cursor-pointer transition-colors ${filterStatus === 'ALL' ? 'bg-blue-600 border-blue-500' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
              >
                <span className="text-xs font-bold text-slate-300">Tous les RDV</span>
                <span className="text-sm font-black">{totalCount}</span>
              </div>
              <div 
                onClick={() => setFilterStatus('WHATSAPP')}
                className={`flex justify-between items-center p-4 rounded-2xl border cursor-pointer transition-colors ${filterStatus === 'WHATSAPP' ? 'bg-emerald-600 border-emerald-500' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
              >
                <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                  <MessageSquare size={13} className="text-emerald-400" /> Réservations WhatsApp
                </span>
                <span className="text-sm font-black text-emerald-400">{whatsappCount}</span>
              </div>
              <div 
                onClick={() => setFilterStatus('CHECKED_IN')}
                className={`flex justify-between items-center p-4 rounded-2xl border cursor-pointer transition-colors ${filterStatus === 'CHECKED_IN' || filterStatus === 'PENDING' ? 'bg-amber-600 border-amber-500' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
              >
                <span className="text-xs font-bold text-slate-300">À venir & Validés Accueil</span>
                <span className="text-sm font-black text-amber-400">{upcomingCount}</span>
              </div>
              <div 
                onClick={() => setFilterStatus('COMPLETED')}
                className={`flex justify-between items-center p-4 rounded-2xl border cursor-pointer transition-colors ${filterStatus === 'COMPLETED' ? 'bg-emerald-600 border-emerald-500' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
              >
                <span className="text-xs font-bold text-slate-300">Terminés</span>
                <span className="text-sm font-black text-emerald-400">{completedCount}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Appointments List */}
        <div className="lg:col-span-2 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-2">
            <h2 className="text-xl font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
              <div className="w-8 h-8 bg-orange-100 rounded-xl flex items-center justify-center text-orange-600"><Clock size={18} /></div>
              Rendez-vous ({filteredAppointments.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2 overflow-x-auto pb-2 scrollbar-hide">
              {[
                { id: 'ALL', label: 'Tous' },
                { id: 'DAY', label: 'Jour' },
                { id: 'WEEK', label: 'Semaine' },
                { id: 'MONTH', label: 'Mois' }
              ].map((rng) => (
                <button
                  key={rng.id}
                  onClick={() => setDateRange(rng.id as any)}
                  className={`px-3 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all whitespace-nowrap cursor-pointer ${dateRange === rng.id ? 'bg-indigo-600 text-white shadow-md' : 'bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100'}`}
                >
                  {rng.label}
                </button>
              ))}
              <div className="w-px h-5 bg-slate-200 mx-1" />
              {[
                { id: 'ALL', label: 'Tous' },
                { id: 'WHATSAPP', label: `WhatsApp (${whatsappCount})` },
                { id: 'CHECKED_IN', label: 'À consulter' },
                { id: 'COMPLETED', label: 'Terminés' },
                { id: 'HISTORY', label: 'Historique' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setFilterStatus(tab.id)}
                  className={`px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all whitespace-nowrap cursor-pointer ${
                    filterStatus === tab.id
                      ? tab.id === 'WHATSAPP'
                        ? 'bg-emerald-600 text-white shadow-lg'
                        : 'bg-slate-900 text-white shadow-lg'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="bg-white rounded-[32px] border border-slate-200 p-12 text-center">
              <RefreshCw size={24} className="animate-spin text-blue-600 mx-auto mb-3" />
              <p className="text-xs font-black text-slate-500 uppercase tracking-wider">Chargement des rendez-vous...</p>
            </div>
          ) : filteredAppointments.length === 0 ? (
            <div className="bg-white rounded-[32px] border border-slate-200 p-12 text-center text-slate-400 font-medium">
              Aucun rendez-vous trouvé correspondant aux filtres sélectionné.
            </div>
          ) : (
            filteredAppointments.map((rdv) => {
              const isPast = isAppointmentPast(rdv.date, rdv.time);
              const isEditable = canUserEdit(rdv);

              return (
                <div key={rdv.id} className="bg-white rounded-[32px] border border-slate-200 p-6 hover:border-blue-500 transition-all group shadow-sm hover:shadow-xl hover:shadow-blue-600/5">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div className="flex items-center gap-6 w-full md:w-auto">
                      <div className="text-center w-20 shrink-0">
                        <p className="text-2xl font-black text-slate-900">{rdv.time || '10:00'}</p>
                        <p className="text-[9px] font-black text-slate-400 font-mono tracking-widest uppercase">{rdv.date || 'JJ/MM/AAAA'}</p>
                      </div>
                      <div className="h-12 w-px bg-slate-100 hidden md:block"></div>
                      <div className="flex items-center gap-4 min-w-0">
                        <AvatarPlaceholder size={48} iconSize={24} className="rounded-2xl shrink-0" alt={rdv.patient} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-lg font-black text-slate-900 truncate">{rdv.patient}</h3>
                            {isWhatsAppRdv(rdv) && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-black uppercase inline-flex items-center gap-1">
                                <MessageSquare size={10} /> WhatsApp
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 font-medium truncate">
                            {rdv.age ? `${rdv.age} ans • ` : ''}{rdv.gender ? `${rdv.gender} • ` : ''}{rdv.department || rdv.speciality || rdv.reason} <span className="text-slate-400 font-bold ml-1">({rdv.id})</span>
                          </p>
                          <p className="text-[10px] text-blue-600 font-bold mt-1 flex flex-wrap items-center gap-2">
                            <span>Médecin affecté: {rdv.doctor || 'Médecin de garde'}</span>
                            {rdv.timeSlot && <span className="text-slate-500">• {rdv.timeSlot}</span>}
                            {(rdv.phone || rdv.contact) && <span className="font-mono text-emerald-600">• 📱 {rdv.phone || rdv.contact}</span>}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between lg:justify-end w-full lg:w-auto gap-3 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                      {/* Status & Real-Time Presence Badges */}
                      <div className="flex items-center gap-2">
                        {(() => {
                          const stage = resolveRdvPresenceStage(rdv);
                          if (stage === 'EXPECTED') {
                            return isPast ? (
                              <span className="px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1 shadow-sm">
                                <AlertTriangle size={12} className="text-rose-600" /> ⏳ À venir (Échu)
                              </span>
                            ) : (
                              <span className="px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-700 border border-slate-300 flex items-center gap-1 shadow-sm">
                                ⏳ À venir
                              </span>
                            );
                          }
                          if (stage === 'ARRIVED') {
                            return (
                              <span className="px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1 shadow-sm">
                                ✅ Présent (Caisse/Triage)
                              </span>
                            );
                          }
                          if (stage === 'IN_WAITING_ROOM') {
                            return (
                              <span className="px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-100 text-blue-800 border border-blue-300 flex items-center gap-1 shadow-sm animate-pulse">
                                🩺 En salle d&apos;attente
                              </span>
                            );
                          }
                          return (
                            <div className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest border shrink-0 ${getStatusBadge(rdv)}`}>
                              {rdv.status === 'COMPLETED' ? 'Terminé' : rdv.status === 'ABSENT' ? 'Absent' : rdv.status === 'CANCELLED' ? 'Annulé' : rdv.status === 'POSTPONED' ? 'Reporté' : rdv.status}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2">
                        {isPendingStatus(rdv.status) && (
                          <span
                            title="Le patient doit obligatoirement passer par l'Accueil (Enregistrer l'arrivée) avant la consultation."
                            className="px-3 py-2 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl font-black text-[9px] uppercase tracking-widest flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Clock size={12} /> Attente Check-in Accueil
                          </span>
                        )}
                        {(rdv.phone || rdv.contact) && isPendingStatus(rdv.status) && (
                          <button
                            type="button"
                            disabled={notifyingRdvId === rdv.id}
                            onClick={async () => {
                              setNotifyingRdvId(rdv.id);
                              const ok = await notifyPatientWhatsApp(rdv, 'REMINDER');
                              setNotifyingRdvId(null);
                              window.dispatchEvent(new CustomEvent('app-notification', {
                                detail: ok
                                  ? `✓ Rappel WhatsApp envoyé à ${rdv.patient}.`
                                  : { message: "Impossible d'envoyer le rappel WhatsApp.", type: 'error' }
                              }));
                            }}
                            className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl font-black text-[9px] uppercase tracking-widest flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            title="Envoyer un rappel WhatsApp au patient"
                          >
                            <Bell size={12} /> Rappel WA
                          </button>
                        )}
                        {onStartConsultation && (rdv.status === 'CHECKED_IN' || rdv.status === 'IN_PROGRESS') && (
                          <button 
                            onClick={() => onStartConsultation(rdv)}
                            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-[9px] uppercase tracking-widest shadow-md shadow-blue-600/20 transition-all flex items-center gap-1.5 cursor-pointer hover:scale-105 active:scale-95 whitespace-nowrap"
                          >
                            <Activity size={13} /> Consulter
                          </button>
                        )}

                        <button 
                          onClick={() => handleEditClick(rdv)}
                          className={`p-2.5 rounded-xl transition-all shrink-0 cursor-pointer ${
                            isEditable 
                              ? 'bg-slate-50 text-slate-600 hover:bg-blue-50 hover:text-blue-600 border border-slate-200' 
                              : 'bg-slate-100 text-slate-300 cursor-not-allowed border border-slate-200'
                          }`} 
                          title={isEditable ? "Modifier" : `Créé par ${rdv.doctor} - Seul cet utilisateur peut modifier`}
                        >
                          {isEditable ? <Edit2 size={16} /> : <ShieldAlert size={16} />}
                        </button>

                        <button 
                          onClick={() => handleDelete(rdv)}
                          className="p-2.5 bg-slate-50 text-slate-400 rounded-xl hover:bg-rose-50 hover:text-rose-600 border border-slate-200 transition-all shrink-0 cursor-pointer" 
                          title="Annuler le rendez-vous"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* MODAL: ADD APPOINTMENT */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[40px] border border-slate-200 shadow-2xl w-full max-w-xl p-8 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-2xl font-black text-slate-900">Nouveau Rendez-vous</h3>
              <button 
                onClick={() => setShowAddModal(false)} 
                disabled={isSubmitting}
                className="p-3 bg-slate-50 text-slate-400 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            
            <form onSubmit={handleCreateAppointment} className="space-y-6">
              {/* Patient Section */}
              <div className={`p-6 rounded-[24px] border ${initialPatient ? 'bg-blue-50 border-blue-100' : 'bg-slate-50 border-slate-200'}`}>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-3">Patient Concerné</label>
                <div className="relative">
                  {initialPatient ? (
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-blue-600 text-white rounded-2xl flex items-center justify-center font-black text-lg">
                        {formData.patient[0]}
                      </div>
                      <div>
                        <p className="text-lg font-black text-slate-900">{formData.patient}</p>
                        <p className="text-xs font-bold text-blue-600 uppercase tracking-tight">{formData.patientId || 'Patient Sélectionné'}</p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="relative group">
                        <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 transition-colors" size={18} />
                        <input 
                          type="text" 
                          value={patientSearch || formData.patient}
                          onChange={e => {
                            setPatientSearch(e.target.value);
                            if (formData.patient) setFormData({ ...formData, patient: e.target.value, patientId: '' });
                          }}
                          placeholder="Rechercher un patient par nom..."
                          className="w-full pl-12 pr-5 py-4 bg-white border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:ring-4 focus:ring-blue-600/10 focus:border-blue-600 transition-all shadow-sm"
                        />
                        {isSearchingPatient && (
                          <div className="absolute right-4 top-1/2 -translate-y-1/2">
                            <RefreshCw size={16} className="animate-spin text-blue-600" />
                          </div>
                        )}
                      </div>
                      
                      {patientResults.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-2 bg-white border border-slate-200 rounded-[24px] shadow-2xl z-50 max-h-60 overflow-y-auto divide-y divide-slate-50 p-2">
                          {patientResults.map(p => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => selectPatient(p)}
                              className="w-full p-4 flex items-center gap-4 hover:bg-blue-50 transition-all rounded-2xl text-left"
                            >
                              <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 font-black">
                                {p.lastName[0]}{p.firstName[0]}
                              </div>
                              <div>
                                <p className="text-sm font-black text-slate-900">{p.lastName} {p.firstName}</p>
                                <p className="text-[10px] text-slate-500 font-bold tracking-tight uppercase">{p.id} • {p.age} ans</p>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Date & Time Selectors */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-[24px] border border-slate-200">
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 flex items-center gap-2">
                    <Calendar size={12} className="text-blue-600" /> Date du RDV
                  </label>
                  <input 
                    type="date" 
                    value={formData.date}
                    onChange={e => setFormData({ ...formData, date: e.target.value })}
                    className="w-full bg-transparent border-none p-0 text-sm font-black text-slate-900 focus:ring-0 cursor-pointer"
                  />
                </div>
                <div className="bg-slate-50 p-4 rounded-[24px] border border-slate-200">
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 flex items-center gap-2">
                    <Clock size={12} className="text-blue-600" /> Heure
                  </label>
                  <input 
                    type="time" 
                    value={formData.time}
                    onChange={e => setFormData({ ...formData, time: e.target.value })}
                    className="w-full bg-transparent border-none p-0 text-sm font-black text-slate-900 focus:ring-0 cursor-pointer"
                  />
                </div>
              </div>

              {/* Reason & Doctor Section */}
              <div className="space-y-4">
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 ml-1">Motif de consultation / Spécialité</label>
                  <div className="relative group">
                    <Activity className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 transition-colors" size={18} />
                    <input 
                      type="text" 
                      required
                      value={formData.reason}
                      onChange={e => setFormData({ ...formData, reason: e.target.value })}
                      placeholder="Ex: Suivi post-opératoire, Hypertension..."
                      className="w-full pl-12 pr-5 py-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:ring-4 focus:ring-blue-600/10 focus:border-blue-600 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2 ml-1">Médecin Consultant</label>
                  <div className="relative group">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-600 transition-colors" size={18} />
                    <input 
                      type="text" 
                      value={formData.doctor}
                      onChange={e => setFormData({ ...formData, doctor: e.target.value })}
                      placeholder="Nom du médecin..."
                      className="w-full pl-12 pr-5 py-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:ring-4 focus:ring-blue-600/10 focus:border-blue-600 transition-all"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 flex gap-4">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  disabled={isSubmitting}
                  className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-black text-[10px] uppercase tracking-widest hover:bg-slate-200 transition-all cursor-pointer"
                >
                  Annuler
                </button>
                <button 
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-[2] py-4 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-xl shadow-blue-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw size={14} className="animate-spin" />
                      Enregistrement en cours...
                    </>
                  ) : (
                    'Enregistrer le Rendez-vous'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT APPOINTMENT */}
      {showEditModal && selectedAppointment && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[40px] border border-slate-200 shadow-2xl w-full max-w-xl p-8 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-2xl font-black text-slate-900">Modifier Rendez-vous</h3>
              <button 
                onClick={() => {
                  setShowEditModal(false);
                  setSelectedAppointment(null);
                }} 
                disabled={isSubmitting}
                className="p-3 bg-slate-50 text-slate-400 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            
            <form onSubmit={handleUpdateAppointment} className="space-y-5">
              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Patient</label>
                <input 
                  type="text" 
                  required
                  value={formData.patient}
                  onChange={e => setFormData({ ...formData, patient: e.target.value })}
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Âge</label>
                  <input 
                    type="number" 
                    value={formData.age}
                    onChange={e => setFormData({ ...formData, age: e.target.value })}
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Sexe</label>
                  <select 
                    value={formData.gender}
                    onChange={e => setFormData({ ...formData, gender: e.target.value })}
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                  >
                    <option value="M">Masculin</option>
                    <option value="F">Féminin</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Motif</label>
                <input 
                  type="text" 
                  required
                  value={formData.reason}
                  onChange={e => setFormData({ ...formData, reason: e.target.value })}
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Médecin</label>
                <input 
                  type="text" 
                  value={formData.doctor}
                  onChange={e => setFormData({ ...formData, doctor: e.target.value })}
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Date</label>
                  <input 
                    type="date" 
                    value={formData.date}
                    onChange={e => setFormData({ ...formData, date: e.target.value })}
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Heure</label>
                  <input 
                    type="time" 
                    value={formData.time}
                    onChange={e => setFormData({ ...formData, time: e.target.value })}
                    className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Statut</label>
                <select 
                  value={formData.status}
                  onChange={e => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:outline-none focus:border-blue-600"
                >
                  <option value="PENDING">En attente (PENDING)</option>
                  <option value="IN_PROGRESS">En cours (IN_PROGRESS)</option>
                  <option value="COMPLETED">Terminé (COMPLETED)</option>
                  <option value="ABSENT">Absent (ABSENT)</option>
                  <option value="POSTPONED">Reporter (POSTPONED)</option>
                  <option value="CANCELLED">Annuler (CANCELLED)</option>
                </select>
              </div>

              <button 
                type="submit"
                disabled={isSubmitting}
                className="w-full mt-6 py-4 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" />
                    Mise à jour en cours...
                  </>
                ) : (
                  'Mettre à jour le Rendez-vous'
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRMER ANNULATION RDV */}
      {deleteConfirmTarget && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[32px] border border-slate-200 shadow-2xl w-full max-w-md p-7 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={22} />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-900">Annuler ce rendez-vous ?</h3>
                <p className="text-xs font-semibold text-slate-500">
                  {deleteConfirmTarget.patient} • {deleteConfirmTarget.date} à {deleteConfirmTarget.time} ({deleteConfirmTarget.id})
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Ce rendez-vous sera marqué comme annulé.
              {(deleteConfirmTarget.phone || deleteConfirmTarget.contact) && (
                <> Le patient sera automatiquement notifié sur son numéro WhatsApp (<strong>{deleteConfirmTarget.phone || deleteConfirmTarget.contact}</strong>).</>
              )}
            </p>
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                className="flex-1 py-3 border border-slate-200 text-slate-600 rounded-2xl font-black text-xs uppercase tracking-wider hover:bg-slate-50 cursor-pointer"
              >
                Conserver
              </button>
              <button
                type="button"
                onClick={confirmDeleteAppointment}
                className="flex-1 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-2xl font-black text-xs uppercase tracking-wider cursor-pointer"
              >
                Confirmer l'annulation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: INVITER RDV WHATSAPP */}
      {showWhatsAppInviteModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[40px] border border-slate-200 shadow-2xl w-full max-w-lg p-8">
            <div className="flex justify-between items-center mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <MessageSquare size={20} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-900">Prendre RDV via WhatsApp</h3>
                  <p className="text-xs font-semibold text-slate-500">Envoyer le formulaire interactif au patient</p>
                </div>
              </div>
              <button 
                onClick={() => setShowWhatsAppInviteModal(false)}
                disabled={isSendingInvite}
                className="p-3 bg-slate-50 text-slate-400 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {inviteSuccessMsg && (
              <div className="mb-4 p-4 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-2xl text-xs font-bold flex items-center gap-2">
                <Activity size={16} /> {inviteSuccessMsg}
              </div>
            )}

            {inviteErrorMsg && (
              <div className="mb-4 p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl text-xs font-bold flex items-center gap-2">
                <AlertTriangle size={16} /> {inviteErrorMsg}
              </div>
            )}

            <form onSubmit={handleSendWhatsAppInvite} className="space-y-5">
              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Nom du Patient (Optionnel)</label>
                <input
                  type="text"
                  value={invitePatientName}
                  onChange={e => setInvitePatientName(e.target.value)}
                  placeholder="Nom et prénom du patient"
                  className="w-full px-5 py-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-4 focus:ring-emerald-600/10 focus:border-emerald-600 transition-all"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Numéro WhatsApp *</label>
                <input
                  type="tel"
                  required
                  value={invitePhone}
                  onChange={e => setInvitePhone(e.target.value)}
                  placeholder="Indicatif pays + numéro"
                  className="w-full px-5 py-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-4 focus:ring-emerald-600/10 focus:border-emerald-600 transition-all"
                />
                <p className="text-[11px] text-slate-400 mt-1 font-semibold">Avec indicatif pays (ex: 237 pour le Cameroun).</p>
              </div>

              <div className="bg-emerald-50/60 border border-emerald-100 p-4 rounded-2xl text-xs font-medium text-emerald-800 space-y-1">
                <p className="font-bold flex items-center gap-1.5">💡 Comment ça marche ?</p>
                <p>Le patient recevra directement sur WhatsApp un message interactif avec des boutons et un menu déroulant pour choisir sa spécialité, sa date et son heure.</p>
                <p>Dès confirmation par le patient, son rendez-vous apparaîtra automatiquement ici.</p>
              </div>

              <div className="flex gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWhatsAppInviteModal(false)}
                  disabled={isSendingInvite}
                  className="flex-1 py-4 border border-slate-200 text-slate-600 rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-slate-50 transition-all cursor-pointer"
                >
                  Fermer
                </button>
                <button
                  type="submit"
                  disabled={isSendingInvite}
                  className="flex-1 py-4 bg-emerald-600 text-white rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-emerald-700 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer disabled:opacity-50"
                >
                  {isSendingInvite ? <RefreshCw className="animate-spin" size={16} /> : <MessageSquare size={16} />}
                  {isSendingInvite ? 'Envoi...' : 'Envoyer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Appointments;
