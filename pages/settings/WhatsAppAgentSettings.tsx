import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  MessageSquare,
  Send,
  Key,
  CheckCircle2,
  AlertCircle,
  Copy,
  RefreshCw,
  Smartphone,
  Sparkles,
  Shield,
  Users,
  Terminal,
  Save,
  ExternalLink,
  Bot,
  Phone,
  Volume2,
  Calendar,
  FileText,
  Clock,
  Search,
  Building2,
  Bell,
  X,
  Check,
  XCircle,
  ArrowUpRight,
  Radio
} from 'lucide-react';
import { User, EstablishmentConfig } from '../../types';
import { db, sanitizeData } from '../../src/firebase';
import { getApiUrl, BACKEND_URL } from '../../src/utils/apiConfig';
import { getActiveTenantId, belongsToTenant } from '../../src/utils/tenant';
import {
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
  query,
  limit,
  onSnapshot
} from 'firebase/firestore';

interface WhatsAppAgentSettingsProps {
  currentUser: User | null;
  usersList?: User[];
  establishment?: EstablishmentConfig | null;
  staffOnlyMode?: boolean;
  theme?: 'light' | 'dark';
  onUserPhoneUpdated?: (newPhone: string) => void;
}

interface MetaLiveStatus {
  connected: boolean;
  reason?: string;
  phone?: {
    id: string;
    displayPhoneNumber: string;
    verifiedName: string;
    qualityRating: string;
    messagingLimitTier: string;
    codeVerificationStatus: string;
  };
  waba?: {
    id: string;
    name: string;
    accountReviewStatus: string;
    businessVerificationStatus: string;
  } | null;
}

interface MetaTemplateItem {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  rejected_reason?: string;
  components?: Array<any>;
}

const DEFAULT_SYSTEM_PROMPT = `Tu es l'Assistant Hospitalier Officiel sur WhatsApp pour la plateforme hospitalière SMART-HOSTO.
Tu t'adresses aux praticiens, cadres de santé, infirmiers et directeurs administratifs de l'établissement.

DIRECTIVES DE STYLE & MISE EN FORME :
1. Formatage Markdown WhatsApp naturel, fluide et lisible (*Gras* pour titres/montants/statuts, _Italique_ pour sous-titres et dates, listes à puces simples sans cadres ASCII).
2. Salutation professionnelle selon le rôle ("Bonjour Dr [Nom]" pour médecins, "Bonjour [Nom]" pour cadres/direction).
3. Devise obligatoire : FCFA.
4. Confidentialité RBAC : les praticiens n'accèdent qu'à leurs propres honoraires et actes clôturés ; seuls les ADMIN accèdent aux caisses globales.
5. Livraison de documents officiels (PDF / Excel) : si demandé, résume les indicateurs majeurs et confirme l'envoi immédiat du document certifié ci-joint.
6. Continuité conversationnelle : exploite l'historique récent des échanges pour répondre avec précision sans faire répéter le demandeur.`;

function normalizePhoneDigits(phone?: string): string {
  return String(phone || '').replace(/[^0-9]/g, '');
}

function phonesMatchClient(p1?: string, p2?: string): boolean {
  const n1 = normalizePhoneDigits(p1);
  const n2 = normalizePhoneDigits(p2);
  if (!n1 || !n2) return false;
  if (n1 === n2) return true;
  if (n1.length >= 8 && n2.length >= 8) {
    const tail = Math.min(9, Math.min(n1.length, n2.length));
    return n1.slice(-tail) === n2.slice(-tail);
  }
  return false;
}

async function safeParseJson(res: Response): Promise<any | null> {
  try {
    const text = await res.text();
    if (!text || !text.trim()) return null;
    const trimmed = text.trim();
    if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) return null;
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export const WhatsAppAgentSettings: React.FC<WhatsAppAgentSettingsProps> = ({
  currentUser,
  usersList = [],
  establishment = null,
  staffOnlyMode = false,
  theme = 'light',
  onUserPhoneUpdated
}) => {
  const isDark = theme === 'dark';
  const activeTenantId = useMemo(
    () => getActiveTenantId(currentUser as any, establishment as any),
    [currentUser, establishment]
  );

  const [subTab, setSubTab] = useState<'LIVE_CHATS' | 'WHATSAPP_RDV' | 'TEMPLATES' | 'CONFIG' | 'DIRECTORY' | 'LOGS'>('LIVE_CHATS');

  // Production configuration loaded directly from Firestore
  const [config, setConfig] = useState({
    enabled: true,
    patientBookingEnabled: true,
    phoneNumberId: '',
    businessAccountId: '',
    accessToken: '',
    verifyToken: '',
    geminiApiKey: '',
    geminiModel: 'gemini-3.5-flash',
    voiceEnabled: true,
    voiceName: 'Aoede',
    documentTemplateName: 'smarthosto_document_patient',
    notificationTemplateName: 'smarthosto_notification',
    tenantId: '',
    hospitalName: '',
    hospitalAddress: '',
    emergencyPhone: '',
    systemPrompt: DEFAULT_SYSTEM_PROMPT
  });
  const [isLoadingConfig, setIsLoadingConfig] = useState(true);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Live Meta status & templates
  const [metaStatus, setMetaStatus] = useState<MetaLiveStatus | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [templates, setTemplates] = useState<MetaTemplateItem[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [templatesError, setTemplatesError] = useState('');

  // Available hospital establishments (for tenant binding)
  const [hospitalTenants, setHospitalTenants] = useState<Array<{ tenantId: string; name: string; phone?: string; address?: string }>>([]);

  // Real-time Firestore data: logs, handovers, WhatsApp appointments
  const [rawLogs, setRawLogs] = useState<Array<any>>([]);
  const [handoversMap, setHandoversMap] = useState<Record<string, any>>({});
  const [whatsappAppointments, setWhatsappAppointments] = useState<Array<any>>([]);

  // Live Inbox state
  const [selectedThreadPhone, setSelectedThreadPhone] = useState<string | null>(null);
  const [threadFilter, setThreadFilter] = useState<'ALL' | 'PATIENT' | 'STAFF' | 'HUMAN'>('ALL');
  const [threadSearch, setThreadSearch] = useState('');
  const [humanReplyText, setHumanReplyText] = useState('');
  const [isSendingHumanReply, setIsSendingHumanReply] = useState(false);
  const [isTogglingMode, setIsTogglingMode] = useState(false);
  const threadEndRef = useRef<HTMLDivElement>(null);

  // WhatsApp RDV tab state
  const [rdvFilter, setRdvFilter] = useState<'ALL' | 'PENDING' | 'CHECKED_IN' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');
  const [rdvSearch, setRdvSearch] = useState('');
  const [processingRdvId, setProcessingRdvId] = useState<string | null>(null);

  // Invite Patient RDV modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [invitePhone, setInvitePhone] = useState('');
  const [invitePatientName, setInvitePatientName] = useState('');
  const [isSendingInvite, setIsSendingInvite] = useState(false);

  // Staff Direct Message modal (replaces legacy test notification button)
  const [messageStaffTarget, setMessageStaffTarget] = useState<User | null>(null);
  const [staffDirectMessage, setStaffDirectMessage] = useState('');
  const [isSendingStaffMessage, setIsSendingStaffMessage] = useState(false);

  // Staff phone linking
  const [personalPhone, setPersonalPhone] = useState(currentUser?.phone || '');
  const [isSavingPhone, setIsSavingPhone] = useState(false);
  const [editingStaffPhoneId, setEditingStaffPhoneId] = useState<string | null>(null);
  const [editingStaffPhoneValue, setEditingStaffPhoneValue] = useState('');
  const [directorySearch, setDirectorySearch] = useState('');

  // Audit logs filters
  const [logDirectionFilter, setLogDirectionFilter] = useState<'ALL' | 'INBOUND' | 'OUTBOUND'>('ALL');
  const [logSourceFilter, setLogSourceFilter] = useState<string>('ALL');
  const [logSearch, setLogSearch] = useState('');

  // Canonical Production Webhook URL pointing to the actual Express backend
  const webhookUrl = useMemo(() => {
    const base = BACKEND_URL || (typeof window !== 'undefined' ? window.location.origin : '');
    return `${base}/api/whatsapp/webhook`;
  }, []);

  useEffect(() => {
    if (currentUser?.phone) {
      setPersonalPhone(currentUser.phone);
    }
  }, [currentUser]);

  const showBanner = (type: 'success' | 'error' | 'info', text: string) => {
    setBanner({ type, text });
    window.dispatchEvent(
      new CustomEvent('app-notification', {
        detail: { message: text, type }
      })
    );
  };

  // Load config & hospital tenants
  const fetchConfig = async () => {
    setIsLoadingConfig(true);
    try {
      const snap = await getDoc(doc(db, 'whatsapp_config', 'settings'));
      if (snap.exists()) {
        const data = snap.data() as any;
        setConfig(prev => ({
          ...prev,
          enabled: data.enabled ?? true,
          patientBookingEnabled: data.patientBookingEnabled !== undefined ? Boolean(data.patientBookingEnabled) : true,
          phoneNumberId: data.phoneNumberId || '',
          businessAccountId: data.businessAccountId || '',
          accessToken: data.accessToken || '',
          verifyToken: data.verifyToken || '',
          geminiApiKey: data.geminiApiKey || '',
          geminiModel: data.geminiModel || 'gemini-3.5-flash',
          voiceEnabled: data.voiceEnabled !== undefined ? Boolean(data.voiceEnabled) : true,
          voiceName: data.voiceName || 'Aoede',
          documentTemplateName: data.documentTemplateName || 'smarthosto_document_patient',
          notificationTemplateName: data.notificationTemplateName || 'smarthosto_notification',
          tenantId: data.tenantId || (activeTenantId !== 'ALL' ? activeTenantId : ''),
          hospitalName: data.hospitalName || establishment?.name || '',
          hospitalAddress: data.hospitalAddress || establishment?.address || '',
          emergencyPhone: data.emergencyPhone || establishment?.phone || '',
          systemPrompt: data.systemPrompt || DEFAULT_SYSTEM_PROMPT
        }));
      } else {
        setConfig(prev => ({
          ...prev,
          tenantId: activeTenantId !== 'ALL' ? activeTenantId : '',
          hospitalName: establishment?.name || '',
          hospitalAddress: establishment?.address || '',
          emergencyPhone: establishment?.phone || ''
        }));
      }
    } catch (err) {
      console.warn('Erreur chargement configuration WhatsApp:', err);
    } finally {
      setIsLoadingConfig(false);
    }
  };

  const fetchHospitalTenants = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'hospital_config'), limit(30)));
      const map = new Map<string, { tenantId: string; name: string; phone?: string; address?: string }>();
      snap.docs.forEach(d => {
        const data = d.data() as any;
        const tid = String(data.tenantId || data.clinicId || data.hospital_id || '').trim();
        if (tid && !map.has(tid)) {
          map.set(tid, {
            tenantId: tid,
            name: data.name || tid,
            phone: data.phone || data.telephone || '',
            address: data.address || data.adresse || ''
          });
        }
      });
      if (activeTenantId && activeTenantId !== 'ALL' && !map.has(activeTenantId)) {
        map.set(activeTenantId, {
          tenantId: activeTenantId,
          name: establishment?.name || activeTenantId,
          phone: establishment?.phone || '',
          address: establishment?.address || ''
        });
      }
      setHospitalTenants(Array.from(map.values()));
    } catch {}
  };

  const fetchMetaStatus = async () => {
    setIsCheckingStatus(true);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/status'));
      const data = await safeParseJson(res);
      if (data) {
        setMetaStatus({
          connected: Boolean(data.connected),
          reason: data.reason || data.error,
          phone: data.phone,
          waba: data.waba
        });
      }
    } catch (err: any) {
      setMetaStatus({ connected: false, reason: err?.message || 'Serveur WhatsApp injoignable' });
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const fetchTemplates = async () => {
    setIsLoadingTemplates(true);
    setTemplatesError('');
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/templates'));
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        setTemplates(Array.isArray(data.templates) ? data.templates : []);
      } else {
        setTemplatesError(data?.message || 'Impossible de charger les modèles Meta.');
      }
    } catch (err: any) {
      setTemplatesError(err?.message || 'Erreur réseau lors du chargement des modèles Meta.');
    } finally {
      setIsLoadingTemplates(false);
    }
  };

  useEffect(() => {
    fetchConfig();
    fetchMetaStatus();
    if (!staffOnlyMode) {
      fetchHospitalTenants();
      fetchTemplates();
    }
  }, [staffOnlyMode, activeTenantId]);

  // Real-time Firestore listener for production WhatsApp logs (excluding legacy SIMULATOR records)
  useEffect(() => {
    const unsubLogs = onSnapshot(
      collection(db, 'whatsapp_logs'),
      snap => {
        const items = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as any) }))
          .filter(item => item.source !== 'SIMULATOR' && normalizePhoneDigits(item.phone) !== '237600000000')
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setRawLogs(items);
      },
      err => console.warn('whatsapp_logs listener error:', err)
    );

    const unsubHandovers = onSnapshot(
      collection(db, 'whatsapp_handovers'),
      snap => {
        const map: Record<string, any> = {};
        snap.docs.forEach(d => {
          map[normalizePhoneDigits(d.id)] = d.data();
        });
        setHandoversMap(map);
      },
      () => {}
    );

    return () => {
      unsubLogs();
      unsubHandovers();
    };
  }, []);

  // Real-time Firestore listener for WhatsApp Appointments (filtered to active tenant)
  useEffect(() => {
    if (staffOnlyMode) return;
    const unsubApps = onSnapshot(
      collection(db, 'appointments'),
      snap => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as any) }))
          .filter(a => {
            const isWa =
              a.source === 'WHATSAPP_INTERACTIVE' ||
              a.source === 'WHATSAPP' ||
              a.channel === 'WHATSAPP';
            return isWa && belongsToTenant(a, activeTenantId);
          })
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setWhatsappAppointments(list);
      },
      () => {}
    );
    return () => unsubApps();
  }, [staffOnlyMode, activeTenantId]);

  // Derive live threads directly from real-time logs + handovers
  const threads = useMemo(() => {
    const map = new Map<string, any>();
    for (const log of rawLogs) {
      const phone = normalizePhoneDigits(log.phone);
      if (!phone) continue;
      if (!map.has(phone)) {
        const ho = handoversMap[phone] || { mode: 'AI' };
        const matchedStaff = usersList.find(u => u.phone && phonesMatchClient(u.phone, phone));
        const isStaff = Boolean(matchedStaff) || (log.staffRole && !['PATIENT', 'UNLINKED'].includes(String(log.staffRole).toUpperCase()));
        map.set(phone, {
          phone,
          contactName: matchedStaff?.name || log.staffName || `+${phone}`,
          staffRole: matchedStaff?.role || (isStaff ? log.staffRole : 'PATIENT'),
          isStaff,
          lastMessage: log.message || '',
          lastDirection: log.direction,
          lastTimestamp: log.createdAt,
          messageCount: 1,
          mode: ho.mode || 'AI',
          assignedStaffName: ho.assignedStaffName,
          unread: log.direction === 'INBOUND'
        });
      } else {
        map.get(phone).messageCount += 1;
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.lastTimestamp || 0).getTime() - new Date(a.lastTimestamp || 0).getTime()
    );
  }, [rawLogs, handoversMap, usersList]);

  const filteredThreads = useMemo(() => {
    return threads.filter(t => {
      if (threadFilter === 'PATIENT' && t.isStaff) return false;
      if (threadFilter === 'STAFF' && !t.isStaff) return false;
      if (threadFilter === 'HUMAN' && t.mode !== 'HUMAN') return false;
      if (threadSearch.trim()) {
        const q = threadSearch.toLowerCase().trim();
        return (
          String(t.contactName || '').toLowerCase().includes(q) ||
          String(t.phone || '').includes(q)
        );
      }
      return true;
    });
  }, [threads, threadFilter, threadSearch]);

  useEffect(() => {
    if (!selectedThreadPhone && filteredThreads.length > 0) {
      setSelectedThreadPhone(filteredThreads[0].phone);
    }
  }, [filteredThreads, selectedThreadPhone]);

  const selectedThreadMessages = useMemo(() => {
    if (!selectedThreadPhone) return [];
    return rawLogs
      .filter(l => phonesMatchClient(l.phone, selectedThreadPhone))
      .slice(0, 120)
      .reverse();
  }, [rawLogs, selectedThreadPhone]);

  useEffect(() => {
    if (subTab === 'LIVE_CHATS') {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [selectedThreadMessages.length, subTab]);

  // Personal staff logs (for staffOnlyMode)
  const personalStaffLogs = useMemo(() => {
    if (!currentUser) return [];
    return rawLogs
      .filter(l => {
        if (currentUser.id && l.staffId === currentUser.id) return true;
        if (personalPhone && phonesMatchClient(l.phone, personalPhone)) return true;
        return false;
      })
      .slice(0, 25);
  }, [rawLogs, currentUser, personalPhone]);

  // Filtered WhatsApp appointments
  const filteredWaRdvs = useMemo(() => {
    return whatsappAppointments.filter(a => {
      if (rdvFilter === 'PENDING' && a.status !== 'PENDING' && a.status !== 'SCHEDULED') return false;
      if (rdvFilter === 'CHECKED_IN' && a.status !== 'CHECKED_IN') return false;
      if (rdvFilter === 'IN_PROGRESS' && a.status !== 'IN_PROGRESS') return false;
      if (rdvFilter === 'COMPLETED' && a.status !== 'COMPLETED') return false;
      if (rdvSearch.trim()) {
        const q = rdvSearch.toLowerCase().trim();
        return (
          String(a.patient || '').toLowerCase().includes(q) ||
          String(a.id || '').toLowerCase().includes(q) ||
          String(a.department || a.speciality || '').toLowerCase().includes(q) ||
          String(a.phone || '').includes(q)
        );
      }
      return true;
    });
  }, [whatsappAppointments, rdvFilter, rdvSearch]);

  const pendingWaRdvCount = useMemo(
    () => whatsappAppointments.filter(a => a.status === 'PENDING' || a.status === 'SCHEDULED').length,
    [whatsappAppointments]
  );

  const approvedTemplates = useMemo(
    () => templates.filter(t => t.status === 'APPROVED'),
    [templates]
  );

  // Filtered audit logs
  const filteredAuditLogs = useMemo(() => {
    return rawLogs
      .filter(item => {
        if (logDirectionFilter !== 'ALL' && item.direction !== logDirectionFilter) return false;
        if (logSourceFilter !== 'ALL' && item.source !== logSourceFilter) return false;
        if (logSearch.trim()) {
          const q = logSearch.toLowerCase().trim();
          return (
            String(item.staffName || '').toLowerCase().includes(q) ||
            String(item.phone || '').includes(q) ||
            String(item.message || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .slice(0, 80);
  }, [rawLogs, logDirectionFilter, logSourceFilter, logSearch]);

  // Handlers
  const handleCopy = (value: string, label: string) => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSaveConfig = async (e?: React.FormEvent, overrides?: Partial<typeof config>) => {
    if (e) e.preventDefault();
    setIsSavingConfig(true);
    setBanner(null);
    try {
      const merged = {
        ...config,
        ...(overrides || {}),
        allowUnregisteredPreview: false,
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, 'whatsapp_config', 'settings'), sanitizeData(merged), { merge: true });

      const resp = await fetch(getApiUrl('/api/whatsapp/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(merged)
      }).catch(() => null);

      if (overrides) {
        setConfig(prev => ({ ...prev, ...overrides }));
      }

      if (resp && !resp.ok) {
        const d = await safeParseJson(resp);
        throw new Error(d?.message || 'Configuration sauvegardée dans Firestore mais synchronisation serveur en attente.');
      }

      showBanner('success', 'Configuration WhatsApp Production enregistrée et synchronisée.');
      fetchMetaStatus();
    } catch (err: any) {
      showBanner('error', err?.message || 'Impossible de sauvegarder la configuration.');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSavePersonalPhone = async () => {
    if (!currentUser?.id) return;
    const clean = personalPhone.trim();
    if (!clean) {
      showBanner('error', 'Veuillez saisir un numéro WhatsApp valide avec indicatif pays.');
      return;
    }
    setIsSavingPhone(true);
    try {
      await setDoc(
        doc(db, 'hospital_users', currentUser.id),
        sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }),
        { merge: true }
      );
      await setDoc(
        doc(db, 'users', currentUser.id),
        sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }),
        { merge: true }
      );
      if (onUserPhoneUpdated) onUserPhoneUpdated(clean);
      showBanner('success', `Numéro WhatsApp (${clean}) associé à votre profil.`);
    } catch (err: any) {
      showBanner('error', err?.message || 'Erreur lors de la mise à jour du numéro WhatsApp.');
    } finally {
      setIsSavingPhone(false);
    }
  };

  const handleSaveDirectoryStaffPhone = async (staffId: string) => {
    const clean = editingStaffPhoneValue.trim();
    try {
      await setDoc(
        doc(db, 'hospital_users', staffId),
        sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }),
        { merge: true }
      );
      await setDoc(
        doc(db, 'users', staffId),
        sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }),
        { merge: true }
      );
      setEditingStaffPhoneId(null);
      showBanner('success', 'Numéro WhatsApp du collaborateur mis à jour.');
    } catch {
      showBanner('error', 'Erreur lors de la mise à jour du numéro.');
    }
  };

  const handleToggleHandoverMode = async (phone: string, targetMode: 'AI' | 'HUMAN') => {
    setIsTogglingMode(true);
    try {
      const res = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(phone)}/mode`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: targetMode,
          staffName: currentUser?.name || 'Soignant',
          staffId: currentUser?.id
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        showBanner(
          'info',
          targetMode === 'HUMAN'
            ? `Mode intervention humaine activé pour +${phone} (IA en pause).`
            : `Réponse IA automatique réactivée pour +${phone}.`
        );
      } else {
        throw new Error(data?.message || 'Impossible de modifier le mode de réponse.');
      }
    } catch (err: any) {
      showBanner('error', err?.message || 'Erreur lors du changement de mode.');
    } finally {
      setIsTogglingMode(false);
    }
  };

  const handleSendHumanReply = async () => {
    if (!selectedThreadPhone || !humanReplyText.trim()) return;
    setIsSendingHumanReply(true);
    const textToSend = humanReplyText.trim();
    try {
      const res = await fetch(
        getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(selectedThreadPhone)}/reply`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: textToSend,
            staffName: currentUser?.name || 'Soignant',
            staffRole: currentUser?.role || 'STAFF',
            staffId: currentUser?.id
          })
        }
      );
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        setHumanReplyText('');
      } else {
        showBanner('error', data?.message || 'Échec d’envoi du message WhatsApp.');
      }
    } catch (err: any) {
      showBanner('error', err?.message || 'Erreur réseau lors de l’envoi.');
    } finally {
      setIsSendingHumanReply(false);
    }
  };

  const handleSendBookingInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invitePhone.trim()) {
      showBanner('error', 'Le numéro WhatsApp du patient est obligatoire.');
      return;
    }
    setIsSendingInvite(true);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/send-booking-invitation'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: invitePhone.trim(),
          patientName: invitePatientName.trim(),
          tenantId: config.tenantId || activeTenantId
        })
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Échec de l’envoi de l’invitation WhatsApp.');
      }
      showBanner('success', data.message || `Invitation RDV envoyée à ${invitePhone.trim()}.`);
      setShowInviteModal(false);
      setInvitePhone('');
      setInvitePatientName('');
    } catch (err: any) {
      showBanner('error', err?.message || 'Impossible d’envoyer l’invitation.');
    } finally {
      setIsSendingInvite(false);
    }
  };

  const handleSendStaffDirectMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageStaffTarget?.phone || !staffDirectMessage.trim()) return;
    setIsSendingStaffMessage(true);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/send-notification'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: messageStaffTarget.phone,
          staffId: messageStaffTarget.id,
          message: staffDirectMessage.trim()
        })
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Erreur lors de l’envoi via Meta Cloud API.');
      }
      showBanner('success', `Message envoyé à ${messageStaffTarget.name} (${messageStaffTarget.phone}).`);
      setMessageStaffTarget(null);
      setStaffDirectMessage('');
    } catch (err: any) {
      showBanner('error', err?.message || 'Échec de l’envoi.');
    } finally {
      setIsSendingStaffMessage(false);
    }
  };

  const handleRdvQuickAction = async (
    rdv: any,
    action: 'REMINDER' | 'CONFIRMED' | 'CANCELLED'
  ) => {
    setProcessingRdvId(rdv.id);
    try {
      if (action === 'CANCELLED') {
        await setDoc(
          doc(db, 'appointments', rdv.id),
          {
            status: 'CANCELLED',
            cancelledBy: currentUser?.name || 'Administration',
            cancelledAt: new Date().toISOString()
          },
          { merge: true }
        );
      }

      if (rdv.phone || rdv.contact) {
        const res = await fetch(getApiUrl('/api/whatsapp/notify-appointment-update'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: rdv.phone || rdv.contact,
            patientName: rdv.patient,
            rdvId: rdv.id,
            eventType: action,
            date: rdv.date,
            time: rdv.time,
            department: rdv.department || rdv.speciality || 'Consultation',
            doctor: rdv.doctor
          })
        });
        const data = await safeParseJson(res);
        if (res.ok && data?.success) {
          showBanner(
            'success',
            action === 'REMINDER'
              ? `Rappel WhatsApp envoyé à ${rdv.patient} (${data.deliveryMode === 'TEMPLATE' ? 'Modèle Meta' : 'Message interactif'}).`
              : action === 'CONFIRMED'
              ? `Confirmation WhatsApp transmise à ${rdv.patient}.`
              : `RDV ${rdv.id} annulé et patient notifié sur WhatsApp.`
          );
        } else {
          showBanner('error', data?.message || 'Mise à jour effectuée mais notification WhatsApp non délivrée.');
        }
      }
    } catch (err: any) {
      showBanner('error', err?.message || 'Erreur lors de l’action sur le rendez-vous.');
    } finally {
      setProcessingRdvId(null);
    }
  };

  const officialDisplayNumber = metaStatus?.phone?.displayPhoneNumber || '';
  const officialWaMeLink = officialDisplayNumber
    ? `https://wa.me/${normalizePhoneDigits(officialDisplayNumber)}`
    : '';

  // =========================================================
  // STAFF-ONLY VIEW (Mon Profil -> WhatsApp)
  // =========================================================
  if (staffOnlyMode) {
    return (
      <div className="space-y-5">
        {banner && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
              banner.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : banner.type === 'info'
                ? 'bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
              <span>{banner.text}</span>
            </div>
            <button onClick={() => setBanner(null)} className="text-[11px] underline cursor-pointer">
              Fermer
            </button>
          </div>
        )}

        {/* Personal WhatsApp Number Binding */}
        <div
          className={`p-5 rounded-3xl border space-y-4 ${
            isDark ? 'bg-zinc-900/60 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-600/20">
                <Smartphone size={22} />
              </div>
              <div>
                <h4 className={`text-sm font-black uppercase tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  Mon Numéro WhatsApp Professionnel
                </h4>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Associez votre numéro avec indicatif pays afin que l’assistant WhatsApp hospitalier reconnaisse votre profil RBAC.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="tel"
                value={personalPhone}
                onChange={e => setPersonalPhone(e.target.value)}
                placeholder="Indicatif + numéro"
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold outline-none w-48 ${
                  isDark
                    ? 'bg-zinc-950 border-zinc-800 text-white focus:border-emerald-500'
                    : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600'
                }`}
              />
              <button
                type="button"
                onClick={handleSavePersonalPhone}
                disabled={isSavingPhone}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
              >
                <Save size={14} />
                <span>{isSavingPhone ? 'Enregistrement...' : 'Enregistrer'}</span>
              </button>
            </div>
          </div>

          {/* Connected Official Hospital WhatsApp Line */}
          <div
            className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isDark ? 'bg-zinc-950/70 border-zinc-800' : 'bg-emerald-50/60 border-emerald-200/70'
            }`}
          >
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${metaStatus?.connected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                <span className="text-xs font-black text-slate-800 dark:text-zinc-100">
                  Ligne Officielle WhatsApp : {officialDisplayNumber || (isCheckingStatus ? 'Vérification...' : 'Non configurée')}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Envoyez un message texte ou vocal depuis votre téléphone pour consulter vos commissions, la file d’attente, le stock pharmacie ou exporter un bilan PDF/Excel.
              </p>
            </div>
            {officialWaMeLink && (
              <a
                href={officialWaMeLink}
                target="_blank"
                rel="noreferrer"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shrink-0 transition-all"
              >
                <MessageSquare size={14} />
                <span>Ouvrir WhatsApp</span>
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>

        {/* Personal Live Exchanges History */}
        <div
          className={`p-5 rounded-3xl border space-y-3 ${
            isDark ? 'bg-zinc-900/60 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-zinc-200 flex items-center gap-2">
              <Terminal size={14} className="text-emerald-600" />
              <span>Mes derniers échanges WhatsApp ({personalStaffLogs.length})</span>
            </h4>
          </div>
          {personalStaffLogs.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              Aucun échange WhatsApp enregistré pour votre numéro pour le moment.
            </p>
          ) : (
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {personalStaffLogs.map(item => (
                <div
                  key={item.id}
                  className={`p-3 rounded-2xl border text-xs ${
                    isDark ? 'bg-zinc-950/60 border-zinc-800' : 'bg-slate-50 border-slate-200/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                        item.direction === 'INBOUND'
                          ? 'bg-blue-500/10 text-blue-600'
                          : 'bg-emerald-500/10 text-emerald-600'
                      }`}
                    >
                      {item.direction === 'INBOUND' ? 'Envoyé par vous' : 'Réponse Assistant'}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {item.createdAt ? new Date(item.createdAt).toLocaleString('fr-FR') : ''}
                    </span>
                  </div>
                  <p className="text-slate-700 dark:text-zinc-300 whitespace-pre-wrap line-clamp-3">{item.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================
  // ADMIN FULL PRODUCTION VIEW (Paramètres -> WhatsApp)
  // =========================================================
  return (
    <div className="space-y-6">
      {/* Top Production Header & Live Meta Health Bar */}
      <div
        className={`p-5 rounded-3xl border space-y-4 ${
          isDark
            ? 'bg-gradient-to-r from-emerald-950/40 via-zinc-900 to-zinc-900 border-emerald-500/20'
            : 'bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/30 border-emerald-200/80 shadow-sm'
        }`}
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/25 shrink-0">
              <MessageSquare size={24} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={`text-lg font-black uppercase tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  WhatsApp Business — Production
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border flex items-center gap-1.5 ${
                    metaStatus?.connected
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                      : isCheckingStatus
                      ? 'bg-slate-500/10 text-slate-500 border-slate-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30'
                  }`}
                >
                  <Radio size={11} className={metaStatus?.connected ? 'animate-pulse' : ''} />
                  {metaStatus?.connected
                    ? `Connecté • ${metaStatus.phone?.displayPhoneNumber || 'Meta Cloud API'}`
                    : isCheckingStatus
                    ? 'Vérification Meta...'
                    : 'Hors connexion Meta'}
                </span>
                {metaStatus?.phone?.qualityRating && (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                    Qualité : {metaStatus.phone.qualityRating}
                  </span>
                )}
              </div>
              <p className={`text-xs mt-1 ${isDark ? 'text-zinc-400' : 'text-slate-600'}`}>
                Portail patient temps réel (prise de RDV, suivi, documents PDF certifiés) et assistant personnel soignant sur Meta Cloud API.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setInvitePhone('');
                setInvitePatientName('');
                setShowInviteModal(true);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Calendar size={14} />
              <span>Inviter un patient (RDV)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                fetchMetaStatus();
                fetchTemplates();
              }}
              disabled={isCheckingStatus}
              className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                isDark
                  ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <RefreshCw size={13} className={isCheckingStatus ? 'animate-spin' : ''} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        {/* Navigation Pills */}
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-900/5 dark:bg-zinc-950/60 p-1.5 rounded-2xl">
          {[
            { id: 'LIVE_CHATS', label: 'Discussions Live', icon: MessageSquare, badge: threads.filter(t => t.unread).length },
            { id: 'WHATSAPP_RDV', label: 'RDV WhatsApp', icon: Calendar, badge: pendingWaRdvCount },
            { id: 'TEMPLATES', label: 'Modèles Meta', icon: FileText, badge: approvedTemplates.length },
            { id: 'CONFIG', label: 'Configuration', icon: Key, badge: 0 },
            { id: 'DIRECTORY', label: 'Annuaire Personnel', icon: Users, badge: 0 },
            { id: 'LOGS', label: "Journal d'Audit", icon: Terminal, badge: 0 }
          ].map(t => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as any)}
                className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : isDark
                    ? 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                }`}
              >
                <Icon size={14} />
                <span>{t.label}</span>
                {t.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      active ? 'bg-white/25 text-white' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {banner && (
        <div
          className={`p-4 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              : banner.type === 'info'
              ? 'bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'error' ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
            <span>{banner.text}</span>
          </div>
          <button onClick={() => setBanner(null)} className="text-[11px] underline cursor-pointer">
            Fermer
          </button>
        </div>
      )}

      {/* =========================================================
          TAB 1: LIVE CONVERSATIONS & HUMAN HANDOVER INBOX (REALTIME)
      ========================================================= */}
      {subTab === 'LIVE_CHATS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Threads List */}
          <div className="lg:col-span-4 space-y-3">
            <div
              className={`p-4 rounded-3xl border space-y-3 ${
                isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-zinc-200">
                    Boîte de Réception Live
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    {filteredThreads.length} discussion{filteredThreads.length > 1 ? 's' : ''} en temps réel
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/10 text-emerald-600 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Temps réel
                </span>
              </div>

              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={threadSearch}
                  onChange={e => setThreadSearch(e.target.value)}
                  placeholder="Rechercher nom ou numéro..."
                  className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs outline-none ${
                    isDark
                      ? 'bg-zinc-950 border-zinc-800 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-500'
                  }`}
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {[
                  { id: 'ALL', label: 'Tous' },
                  { id: 'PATIENT', label: 'Patients' },
                  { id: 'STAFF', label: 'Personnel' },
                  { id: 'HUMAN', label: 'Humain' }
                ].map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setThreadFilter(f.id as any)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase cursor-pointer transition-all ${
                      threadFilter === f.id
                        ? 'bg-emerald-600 text-white'
                        : isDark
                        ? 'bg-zinc-800 text-zinc-400 hover:text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredThreads.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                  <Smartphone size={28} className="mx-auto text-slate-300" />
                  <p>Aucune conversation WhatsApp pour ce filtre.</p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1 custom-scrollbar">
                  {filteredThreads.map(t => {
                    const isSelected = selectedThreadPhone === t.phone;
                    const isHumanMode = t.mode === 'HUMAN';
                    return (
                      <div
                        key={t.phone}
                        onClick={() => setSelectedThreadPhone(t.phone)}
                        className={`p-3 rounded-2xl cursor-pointer transition-all border ${
                          isSelected
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-500/50 shadow-xs'
                            : isDark
                            ? 'bg-zinc-950/40 border-zinc-800/80 hover:bg-zinc-800/40'
                            : 'bg-slate-50/70 border-slate-200/60 hover:bg-slate-100/70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-xl text-white font-black text-xs flex items-center justify-center shrink-0 ${
                                t.isStaff ? 'bg-blue-600' : 'bg-emerald-600'
                              }`}
                            >
                              {t.contactName?.charAt(0)?.toUpperCase() || 'P'}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-slate-900 dark:text-zinc-100 truncate">
                                {t.contactName}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono">+{t.phone}</div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                isHumanMode
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-300 dark:border-amber-700'
                                  : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-700'
                              }`}
                            >
                              {isHumanMode ? 'Humain' : 'Auto / IA'}
                            </span>
                            <div className="text-[9px] text-slate-400 mt-0.5">
                              {t.lastTimestamp
                                ? new Date(t.lastTimestamp).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                                : ''}
                            </div>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-zinc-400 line-clamp-1 italic mt-1">
                          {t.lastDirection === 'OUTBOUND' ? '↪ ' : '↩ '}
                          {t.lastMessage}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Active Conversation Pane */}
          <div className="lg:col-span-8">
            {selectedThreadPhone ? (
              <div
                className={`p-5 rounded-3xl border flex flex-col h-[680px] ${
                  isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
                }`}
              >
                {(() => {
                  const currentThread = threads.find(t => t.phone === selectedThreadPhone) || {
                    phone: selectedThreadPhone,
                    contactName: `+${selectedThreadPhone}`,
                    mode: 'AI',
                    isStaff: false
                  };
                  const isHuman = currentThread.mode === 'HUMAN';

                  return (
                    <div className="pb-4 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white font-black text-sm flex items-center justify-center">
                          {currentThread.contactName?.charAt(0)?.toUpperCase() || 'P'}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-black text-slate-900 dark:text-zinc-100">
                              {currentThread.contactName}
                            </h3>
                            <span className="text-xs text-slate-400 font-mono">+{currentThread.phone}</span>
                          </div>
                          <div className="text-[11px] flex items-center gap-2 mt-0.5">
                            <span className="text-slate-500">Mode :</span>
                            <span className={`font-black ${isHuman ? 'text-amber-600' : 'text-emerald-600'}`}>
                              {isHuman
                                ? `Intervention humaine (${currentThread.assignedStaffName || 'Soignant'})`
                                : 'Portail interactif & IA actifs'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setInvitePhone(currentThread.phone);
                            setInvitePatientName(currentThread.contactName?.startsWith('+') ? '' : currentThread.contactName);
                            setShowInviteModal(true);
                          }}
                          className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                        >
                          <Calendar size={13} />
                          <span>Inviter RDV</span>
                        </button>
                        {isHuman ? (
                          <button
                            type="button"
                            onClick={() => handleToggleHandoverMode(selectedThreadPhone, 'AI')}
                            disabled={isTogglingMode}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                          >
                            <Bot size={14} />
                            <span>Réactiver Auto / IA</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleHandoverMode(selectedThreadPhone, 'HUMAN')}
                            disabled={isTogglingMode}
                            className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-900 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                          >
                            <Users size={14} />
                            <span>Prendre la main</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Messages History */}
                <div className="flex-1 overflow-y-auto py-4 space-y-3 pr-2 custom-scrollbar">
                  {selectedThreadMessages.length === 0 ? (
                    <div className="py-16 text-center text-xs text-slate-400">Aucun message dans ce fil.</div>
                  ) : (
                    selectedThreadMessages.map(m => {
                      const isInbound = m.direction === 'INBOUND';
                      const isHuman = m.source === 'HUMAN_AGENT';
                      const isDoc = m.source === 'DOCUMENT_DISPATCH';
                      const isBooking = m.source === 'BOOKING_FLOW' || m.source === 'RDV_UPDATE';

                      return (
                        <div key={m.id} className={`flex flex-col ${isInbound ? 'items-start' : 'items-end'}`}>
                          <div className="flex items-center gap-1.5 mb-1 px-1 text-[10px] text-slate-400">
                            {isInbound ? (
                              <span>↩ {m.staffName || 'Contact'}</span>
                            ) : isHuman ? (
                              <span className="text-amber-600 font-bold">👤 {m.staffName || 'Soignant'}</span>
                            ) : isDoc ? (
                              <span className="text-blue-600 font-bold">📄 Document PDF transmis</span>
                            ) : isBooking ? (
                              <span className="text-teal-600 font-bold">📅 Parcours RDV Hospitalier</span>
                            ) : (
                              <span className="text-emerald-600 font-bold">🤖 Assistant SMART-HOSTO</span>
                            )}
                            <span>•</span>
                            <span>
                              {m.createdAt
                                ? new Date(m.createdAt).toLocaleString('fr-FR', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit'
                                  })
                                : ''}
                            </span>
                          </div>
                          <div
                            className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                              isInbound
                                ? isDark
                                  ? 'bg-zinc-800 text-zinc-100 rounded-tl-xs'
                                  : 'bg-slate-100 text-slate-800 rounded-tl-xs'
                                : isHuman
                                ? 'bg-amber-600 text-white rounded-tr-xs'
                                : isDoc
                                ? 'bg-blue-600 text-white rounded-tr-xs'
                                : isBooking
                                ? 'bg-teal-700 text-white rounded-tr-xs'
                                : 'bg-emerald-700 text-white rounded-tr-xs'
                            }`}
                          >
                            {m.message}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={threadEndRef} />
                </div>

                {/* Reply Box */}
                <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 shrink-0">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mb-2">
                    <span>
                      Ligne expéditrice :{' '}
                      <strong className="text-emerald-600">
                        {officialDisplayNumber || 'Non connectée'}
                      </strong>
                    </span>
                    <span>
                      Opérateur : <strong className="text-slate-700 dark:text-zinc-300">{currentUser?.name || 'Personnel'}</strong>
                    </span>
                  </div>
                  <form
                    onSubmit={e => {
                      e.preventDefault();
                      handleSendHumanReply();
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      placeholder="Répondre directement sur WhatsApp..."
                      value={humanReplyText}
                      onChange={e => setHumanReplyText(e.target.value)}
                      disabled={isSendingHumanReply}
                      className={`flex-1 px-4 py-3 rounded-2xl text-xs border focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                        isDark
                          ? 'bg-zinc-950 border-zinc-800 text-zinc-100'
                          : 'bg-slate-50 border-slate-200 text-slate-900'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={isSendingHumanReply || !humanReplyText.trim()}
                      className="px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      {isSendingHumanReply ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                      <span>Envoyer</span>
                    </button>
                  </form>
                </div>
              </div>
            ) : (
              <div
                className={`p-16 text-center rounded-3xl border flex flex-col items-center justify-center space-y-3 h-[680px] ${
                  isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
                }`}
              >
                <div className="w-16 h-16 rounded-3xl bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-400">
                  <MessageSquare size={32} />
                </div>
                <h4 className="font-black text-slate-800 dark:text-zinc-200 text-sm">
                  Sélectionnez une discussion
                </h4>
                <p className="text-xs text-slate-400 max-w-sm">
                  Suivez les conversations réelles patients et personnel, basculez en mode humain et répondez directement sur WhatsApp.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 2: WHATSAPP APPOINTMENTS LIVE TRACKER
      ========================================================= */}
      {subTab === 'WHATSAPP_RDV' && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: 'En attente Accueil',
                value: whatsappAppointments.filter(a => a.status === 'PENDING' || a.status === 'SCHEDULED').length,
                color: 'text-amber-600 bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800'
              },
              {
                label: 'Check-in Accueil',
                value: whatsappAppointments.filter(a => a.status === 'CHECKED_IN').length,
                color: 'text-emerald-600 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800'
              },
              {
                label: 'En consultation',
                value: whatsappAppointments.filter(a => a.status === 'IN_PROGRESS').length,
                color: 'text-blue-600 bg-blue-50 border-blue-200 dark:bg-blue-950/30 dark:border-blue-800'
              },
              {
                label: 'Total RDV WhatsApp',
                value: whatsappAppointments.length,
                color: 'text-slate-700 bg-slate-50 border-slate-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-200'
              }
            ].map((kpi, idx) => (
              <div key={idx} className={`p-4 rounded-2xl border ${kpi.color}`}>
                <div className="text-[10px] font-black uppercase tracking-wider opacity-80">{kpi.label}</div>
                <div className="text-2xl font-black mt-1 tabular-nums">{kpi.value}</div>
              </div>
            ))}
          </div>

          <div
            className={`p-6 rounded-3xl border space-y-4 ${
              isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                  <Calendar size={16} className="text-emerald-600" />
                  <span>Rendez-vous pris via WhatsApp ({filteredWaRdvs.length})</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Synchronisés en temps réel avec l'Accueil (Check-in) et l'agenda des Médecins.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent('change-module', { detail: { module: 'RECEPTION', tab: 'rdv' } }))
                  }
                  className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <span>Vue Accueil</span>
                  <ArrowUpRight size={13} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent('change-module', { detail: { module: 'DOCTOR', tab: 'APPOINTMENTS' } }))
                  }
                  className="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <span>Vue Médecin</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'ALL', label: 'Tous' },
                  { id: 'PENDING', label: 'En attente Accueil' },
                  { id: 'CHECKED_IN', label: 'Arrivés (Accueil)' },
                  { id: 'IN_PROGRESS', label: 'En consultation' },
                  { id: 'COMPLETED', label: 'Terminés' }
                ].map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setRdvFilter(f.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black cursor-pointer ${
                      rdvFilter === f.id
                        ? 'bg-emerald-600 text-white'
                        : isDark
                        ? 'bg-zinc-800 text-zinc-400'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={rdvSearch}
                  onChange={e => setRdvSearch(e.target.value)}
                  placeholder="Patient, réf, service..."
                  className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs outline-none ${
                    isDark ? 'bg-zinc-950 border-zinc-800 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                />
              </div>
            </div>

            {filteredWaRdvs.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                Aucun rendez-vous WhatsApp trouvé pour les critères sélectionnés.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {filteredWaRdvs.map(rdv => {
                  const isBusy = processingRdvId === rdv.id;
                  const isPending = rdv.status === 'PENDING' || rdv.status === 'SCHEDULED';
                  return (
                    <div key={rdv.id} className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-center shrink-0">
                          <div className="text-xs font-black text-emerald-700 dark:text-emerald-400">{rdv.time || '--:--'}</div>
                          <div className="text-[10px] font-mono text-slate-500">{rdv.date}</div>
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-black text-slate-900 dark:text-white">{rdv.patient}</span>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                              {rdv.id}
                            </span>
                            <span
                              className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                                isPending
                                  ? 'bg-amber-100 text-amber-800'
                                  : rdv.status === 'CHECKED_IN'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : rdv.status === 'IN_PROGRESS'
                                  ? 'bg-blue-100 text-blue-800'
                                  : rdv.status === 'CANCELLED'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {isPending
                                ? 'Attente Accueil'
                                : rdv.status === 'CHECKED_IN'
                                ? 'Arrivé Accueil'
                                : rdv.status === 'IN_PROGRESS'
                                ? 'En consultation'
                                : rdv.status === 'COMPLETED'
                                ? 'Terminé'
                                : rdv.status === 'CANCELLED'
                                ? 'Annulé'
                                : rdv.status}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-700 dark:text-zinc-300">
                              {rdv.department || rdv.speciality || 'Consultation'}
                            </span>
                            {rdv.timeSlot && <span>• {rdv.timeSlot}</span>}
                            {(rdv.phone || rdv.contact) && (
                              <span className="font-mono text-emerald-600">• {rdv.phone || rdv.contact}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {rdv.status !== 'CANCELLED' && rdv.status !== 'COMPLETED' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRdvQuickAction(rdv, 'REMINDER')}
                              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Bell size={12} />
                              <span>Rappel WA</span>
                            </button>
                            {isPending && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRdvQuickAction(rdv, 'CONFIRMED')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Check size={12} />
                                <span>Confirmer</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRdvQuickAction(rdv, 'CANCELLED')}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <XCircle size={12} />
                              <span>Annuler</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3: META APPROVED MESSAGE TEMPLATES
      ========================================================= */}
      {subTab === 'TEMPLATES' && (
        <div className="space-y-5">
          {/* Active Templates Binding */}
          <div
            className={`p-6 rounded-3xl border space-y-4 ${
              isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                  <FileText size={16} className="text-emerald-600" />
                  <span>Modèles Actifs en Production (Hors fenêtre 24h)</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Sélectionnez les modèles Meta approuvés utilisés pour livrer les PDF et notifications aux nouveaux numéros patients.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchTemplates}
                disabled={isLoadingTemplates}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} className={isLoadingTemplates ? 'animate-spin' : ''} />
                <span>Synchroniser Meta</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                  Modèle Envoi Documents PDF (Reçus, Labo, Ordonnances)
                </label>
                <select
                  value={config.documentTemplateName}
                  onChange={e => setConfig({ ...config, documentTemplateName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-bold"
                >
                  {approvedTemplates.length > 0 ? (
                    approvedTemplates.map(t => (
                      <option key={t.id} value={t.name}>
                        {t.name} ({t.category} • {t.language})
                      </option>
                    ))
                  ) : (
                    <option value={config.documentTemplateName}>{config.documentTemplateName}</option>
                  )}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                  Modèle Notifications & Rappels RDV (Hors 24h)
                </label>
                <select
                  value={config.notificationTemplateName}
                  onChange={e => setConfig({ ...config, notificationTemplateName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-bold"
                >
                  {approvedTemplates.length > 0 ? (
                    approvedTemplates.map(t => (
                      <option key={t.id} value={t.name}>
                        {t.name} ({t.category} • {t.language})
                      </option>
                    ))
                  ) : (
                    <option value={config.notificationTemplateName}>{config.notificationTemplateName}</option>
                  )}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={isSavingConfig}
                onClick={() => handleSaveConfig()}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer"
              >
                <Save size={14} />
                <span>{isSavingConfig ? 'Enregistrement...' : 'Enregistrer les modèles actifs'}</span>
              </button>
            </div>
          </div>

          {templatesError && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 text-xs font-bold">
              {templatesError}
            </div>
          )}

          {/* Live Meta Templates Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {templates.map(tpl => {
              const bodyComp = tpl.components?.find((c: any) => c.type === 'BODY');
              const btnsComp = tpl.components?.find((c: any) => c.type === 'BUTTONS');
              const isApproved = tpl.status === 'APPROVED';
              const isPending = tpl.status === 'PENDING';
              return (
                <div
                  key={tpl.id}
                  className={`p-5 rounded-3xl border space-y-3 ${
                    isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-black font-mono text-slate-900 dark:text-white">{tpl.name}</h4>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {tpl.category} • Langue : <strong>{tpl.language}</strong>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        isApproved
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                          : isPending
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {tpl.status}
                    </span>
                  </div>
                  {bodyComp?.text && (
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 text-xs text-slate-700 dark:text-zinc-300 whitespace-pre-wrap">
                      {bodyComp.text}
                    </div>
                  )}
                  {btnsComp?.buttons?.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {btnsComp.buttons.map((b: any, bi: number) => (
                        <span
                          key={bi}
                          className="px-3 py-1 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[11px] font-bold border border-blue-200/70 dark:border-blue-800"
                        >
                          🔗 {b.text}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4: PRODUCTION META CLOUD API & AI CONFIGURATION
      ========================================================= */}
      {subTab === 'CONFIG' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveConfig}
            className={`lg:col-span-7 p-6 rounded-3xl border space-y-5 ${
              isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                  <Key size={16} className="text-emerald-600" />
                  <span>Paramètres Production Meta Cloud API & IA</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Synchronisés en temps réel avec Firestore et le serveur Webhook Express.
                </p>
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-xs font-black cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={e => setConfig({ ...config, enabled: e.target.checked })}
                    className="rounded text-emerald-600"
                  />
                  <span>Service Actif</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-black cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.patientBookingEnabled}
                    onChange={e => setConfig({ ...config, patientBookingEnabled: e.target.checked })}
                    className="rounded text-emerald-600"
                  />
                  <span>RDV Patients 24/7</span>
                </label>
              </div>
            </div>

            {/* Hospital Tenant Binding */}
            <div className="p-4 rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-800/40 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black text-blue-700 dark:text-blue-400 uppercase tracking-wider">
                <Building2 size={15} />
                <span>Rattachement Établissement (Routage Accueil & Médecins)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                    Établissement / Tenant ID
                  </label>
                  <select
                    value={config.tenantId}
                    onChange={e => {
                      const tid = e.target.value;
                      const found = hospitalTenants.find(h => h.tenantId === tid);
                      setConfig(prev => ({
                        ...prev,
                        tenantId: tid,
                        hospitalName: found?.name || prev.hospitalName,
                        hospitalAddress: found?.address || prev.hospitalAddress,
                        emergencyPhone: found?.phone || prev.emergencyPhone
                      }));
                    }}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs font-bold"
                  >
                    {hospitalTenants.map(h => (
                      <option key={h.tenantId} value={h.tenantId}>
                        {h.name} ({h.tenantId})
                      </option>
                    ))}
                    {config.tenantId && !hospitalTenants.some(h => h.tenantId === config.tenantId) && (
                      <option value={config.tenantId}>{config.tenantId}</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                    Nom affiché aux patients sur WhatsApp
                  </label>
                  <input
                    type="text"
                    value={config.hospitalName}
                    onChange={e => setConfig({ ...config, hospitalName: e.target.value })}
                    placeholder="Nom officiel de l'établissement"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                    Ligne Urgences / Standard affichée
                  </label>
                  <input
                    type="tel"
                    value={config.emergencyPhone}
                    onChange={e => setConfig({ ...config, emergencyPhone: e.target.value })}
                    placeholder="Téléphone des urgences"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 block mb-1">
                    Adresse / Consigne d'accès Accueil
                  </label>
                  <input
                    type="text"
                    value={config.hospitalAddress}
                    onChange={e => setConfig({ ...config, hospitalAddress: e.target.value })}
                    placeholder="Adresse ou point d'accueil"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                  Meta Phone Number ID
                </label>
                <input
                  type="text"
                  value={config.phoneNumberId}
                  onChange={e => setConfig({ ...config, phoneNumberId: e.target.value })}
                  placeholder="Identifiant Meta du numéro"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-mono"
                />
              </div>

              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                  WhatsApp Business Account ID (WABA ID)
                </label>
                <input
                  type="text"
                  value={config.businessAccountId}
                  onChange={e => setConfig({ ...config, businessAccountId: e.target.value })}
                  placeholder="Identifiant compte WABA"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                Jeton d'Accès Système Permanent Meta (System User Token)
              </label>
              <input
                type="password"
                value={config.accessToken}
                onChange={e => setConfig({ ...config, accessToken: e.target.value })}
                placeholder="Jeton d'accès permanent Meta Cloud API"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-mono"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                  Google Gemini API Key
                </label>
                <input
                  type="password"
                  value={config.geminiApiKey}
                  onChange={e => setConfig({ ...config, geminiApiKey: e.target.value })}
                  placeholder="Clé API Gemini"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-mono"
                />
              </div>

              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                  Modèle Gemini IA
                </label>
                <select
                  value={config.geminiModel}
                  onChange={e => setConfig({ ...config, geminiModel: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-bold"
                >
                  <option value="gemini-3.5-flash">gemini-3.5-flash (Recommandé)</option>
                  <option value="gemini-3.1-pro-preview">gemini-3.1-pro-preview (Raisonnement avancé)</option>
                  <option value="gemini-2.5-flash">gemini-2.5-flash (Stable)</option>
                </select>
              </div>
            </div>

            {/* Voice Synthesis */}
            <div className="p-4 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-800/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center">
                    <Volume2 size={16} />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-800 dark:text-zinc-100">Notes Vocales IA WhatsApp</h4>
                    <p className="text-[10px] text-slate-500">Compréhension audio et réponse vocale Gemini TTS pour le personnel</p>
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.voiceEnabled}
                    onChange={e => setConfig({ ...config, voiceEnabled: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-200 rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600" />
                </label>
              </div>
              {config.voiceEnabled && (
                <select
                  value={config.voiceName}
                  onChange={e => setConfig({ ...config, voiceName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-900 text-xs font-bold"
                >
                  <option value="Aoede">Aoede (Voix féminine professionnelle)</option>
                  <option value="Puck">Puck (Voix masculine claire)</option>
                  <option value="Charon">Charon (Voix posée et institutionnelle)</option>
                  <option value="Kore">Kore (Voix douce et rassurante)</option>
                  <option value="Fenrir">Fenrir (Voix grave et assurée)</option>
                </select>
              )}
            </div>

            <div>
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                Instructions Système de l’Agent Staff (Prompt)
              </label>
              <textarea
                rows={4}
                value={config.systemPrompt}
                onChange={e => setConfig({ ...config, systemPrompt: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSavingConfig || isLoadingConfig}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer"
              >
                <Save size={15} />
                <span>{isSavingConfig ? 'Enregistrement...' : 'Enregistrer la Configuration Production'}</span>
              </button>
            </div>
          </form>

          {/* Right Column: Live Meta Connection Card + Webhook Info */}
          <div className="lg:col-span-5 space-y-5">
            {/* Live Meta Connection Details */}
            <div
              className={`p-6 rounded-3xl border space-y-4 ${
                isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
              }`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2 text-emerald-600">
                  <Sparkles size={16} />
                  <span>État Connexion Meta Cloud API</span>
                </h3>
                <button
                  type="button"
                  onClick={fetchMetaStatus}
                  disabled={isCheckingStatus}
                  className="text-xs font-bold text-slate-500 hover:text-emerald-600 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw size={12} className={isCheckingStatus ? 'animate-spin' : ''} />
                  <span>Vérifier</span>
                </button>
              </div>

              {metaStatus?.connected ? (
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-800/40">
                    <span className="text-slate-500">Numéro officiel</span>
                    <span className="font-black font-mono text-emerald-700 dark:text-emerald-400">
                      {metaStatus.phone?.displayPhoneNumber}
                    </span>
                  </div>
                  <div className="flex justify-between p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800">
                    <span className="text-slate-500">Nom vérifié</span>
                    <span className="font-bold">{metaStatus.phone?.verifiedName || '—'}</span>
                  </div>
                  <div className="flex justify-between p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800">
                    <span className="text-slate-500">Qualité / Palier</span>
                    <span className="font-bold">
                      {metaStatus.phone?.qualityRating} • {metaStatus.phone?.messagingLimitTier}
                    </span>
                  </div>
                  {metaStatus.waba && (
                    <div className="flex justify-between p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800">
                      <span className="text-slate-500">Compte WABA</span>
                      <span className="font-bold">
                        {metaStatus.waba.name} ({metaStatus.waba.accountReviewStatus})
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                  {metaStatus?.reason || 'Connexion Meta non établie. Renseignez vos identifiants puis enregistrez.'}
                </div>
              )}
            </div>

            {/* Webhook Configuration Card */}
            <div
              className={`p-6 rounded-3xl border space-y-4 ${
                isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
              }`}
            >
              <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2 text-blue-600">
                <Shield size={16} />
                <span>Webhook Meta Production</span>
              </h3>

              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                      URL de Callback Production
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(webhookUrl, 'url')}
                      className="text-[11px] font-bold text-emerald-600 flex items-center gap-1 cursor-pointer"
                    >
                      <Copy size={12} />
                      <span>{copiedField === 'url' ? 'Copié !' : 'Copier'}</span>
                    </button>
                  </div>
                  <code className="text-xs font-mono break-all text-slate-800 dark:text-zinc-200">{webhookUrl}</code>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                      Verify Token (hub.verify_token)
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(config.verifyToken, 'token')}
                      className="text-[11px] font-bold text-emerald-600 flex items-center gap-1 cursor-pointer"
                    >
                      <Copy size={12} />
                      <span>{copiedField === 'token' ? 'Copié !' : 'Copier'}</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={config.verifyToken}
                    onChange={e => setConfig({ ...config, verifyToken: e.target.value })}
                    placeholder="Jeton de vérification webhook"
                    className="w-full bg-transparent text-xs font-mono font-bold text-slate-800 dark:text-zinc-200 outline-none"
                  />
                </div>
              </div>

              <a
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 text-xs font-black text-blue-600 hover:underline"
              >
                <span>Console Meta for Developers</span>
                <ExternalLink size={13} />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 5: STAFF WHATSAPP DIRECTORY
      ========================================================= */}
      {subTab === 'DIRECTORY' && (
        <div
          className={`p-6 rounded-3xl border space-y-4 ${
            isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                <Users size={16} className="text-emerald-600" />
                <span>Annuaire WhatsApp du Personnel ({usersList.length})</span>
              </h3>
              <p className="text-xs text-slate-400">
                Les collaborateurs liés sont reconnus automatiquement avec leurs droits RBAC lorsqu'ils écrivent au numéro officiel.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={directorySearch}
                onChange={e => setDirectorySearch(e.target.value)}
                placeholder="Rechercher collaborateur..."
                className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs outline-none ${
                  isDark ? 'bg-zinc-950 border-zinc-800 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
                }`}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-zinc-800 text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <th className="py-3 px-4">Collaborateur</th>
                  <th className="py-3 px-4">Rôle</th>
                  <th className="py-3 px-4">Numéro WhatsApp</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 text-xs">
                {usersList
                  .filter(u => {
                    if (!directorySearch.trim()) return true;
                    const q = directorySearch.toLowerCase();
                    return (
                      String(u.name || '').toLowerCase().includes(q) ||
                      String(u.role || '').toLowerCase().includes(q) ||
                      String(u.phone || '').includes(q)
                    );
                  })
                  .map(u => {
                    const isEditing = editingStaffPhoneId === u.id;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/40">
                        <td className="py-3 px-4 font-bold">
                          <div>{u.name}</div>
                          <div className="text-[10px] text-slate-400">@{u.username}</div>
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-blue-500/10 text-blue-600">
                            {u.role}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="tel"
                                value={editingStaffPhoneValue}
                                onChange={e => setEditingStaffPhoneValue(e.target.value)}
                                placeholder="Indicatif + numéro"
                                className="px-3 py-1.5 rounded-lg border border-emerald-500 text-xs font-mono"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveDirectoryStaffPhone(u.id)}
                                className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                              >
                                OK
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingStaffPhoneId(null)}
                                className="px-2 py-1.5 text-slate-400 text-[11px] cursor-pointer"
                              >
                                Annuler
                              </button>
                            </div>
                          ) : u.phone ? (
                            <span className="font-mono font-bold text-emerald-600 flex items-center gap-1.5">
                              <Phone size={13} />
                              {u.phone}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Non renseigné</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStaffPhoneId(u.id);
                              setEditingStaffPhoneValue(u.phone || '');
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 text-[11px] font-bold cursor-pointer"
                          >
                            {u.phone ? 'Modifier' : '+ Lier numéro'}
                          </button>
                          {u.phone && (
                            <button
                              type="button"
                              onClick={() => {
                                setMessageStaffTarget(u);
                                setStaffDirectMessage('');
                              }}
                              className="px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-[11px] font-black cursor-pointer"
                            >
                              Envoyer un message
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 6: PRODUCTION AUDIT LOGS
      ========================================================= */}
      {subTab === 'LOGS' && (
        <div
          className={`p-6 rounded-3xl border space-y-4 ${
            isDark ? 'bg-zinc-900/50 border-zinc-800' : 'bg-white border-slate-200 shadow-sm'
          }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-4">
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                <Terminal size={16} className="text-emerald-600" />
                <span>Journal d’Audit WhatsApp Production ({filteredAuditLogs.length})</span>
              </h3>
              <p className="text-xs text-slate-400">
                Flux en temps réel des webhooks Meta, réservations RDV, envois PDF et réponses soignants.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={logDirectionFilter}
                onChange={e => setLogDirectionFilter(e.target.value as any)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-bold"
              >
                <option value="ALL">Tous les sens</option>
                <option value="INBOUND">Entrants</option>
                <option value="OUTBOUND">Sortants</option>
              </select>
              <select
                value={logSourceFilter}
                onChange={e => setLogSourceFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs font-bold"
              >
                <option value="ALL">Toutes les sources</option>
                <option value="META_WEBHOOK">Webhook Meta</option>
                <option value="BOOKING_FLOW">Parcours RDV</option>
                <option value="RDV_UPDATE">Mises à jour RDV</option>
                <option value="DOCUMENT_DISPATCH">Envoi Documents PDF</option>
                <option value="HUMAN_AGENT">Réponse Humaine</option>
                <option value="NOTIFICATION">Notification Staff</option>
              </select>
              <input
                type="text"
                value={logSearch}
                onChange={e => setLogSearch(e.target.value)}
                placeholder="Filtrer..."
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 text-xs w-44"
              />
            </div>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Aucun événement WhatsApp enregistré pour ce filtre.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-1">
              {filteredAuditLogs.map(item => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl border border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                          item.direction === 'INBOUND'
                            ? 'bg-blue-500/10 text-blue-600'
                            : 'bg-emerald-500/10 text-emerald-600'
                        }`}
                      >
                        {item.direction === 'INBOUND' ? '⬅ Entrant' : '➡ Sortant'}
                      </span>
                      <span className="font-black">{item.staffName || 'Contact'}</span>
                      <span className="font-mono text-[11px] text-slate-400">({item.phone})</span>
                      <span className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-zinc-800 text-[10px] font-mono">
                        {item.source}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-zinc-300 whitespace-pre-wrap line-clamp-3">{item.message}</p>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 shrink-0">
                    {item.createdAt ? new Date(item.createdAt).toLocaleString('fr-FR') : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =========================================================
          MODAL: INVITE PATIENT FOR WHATSAPP APPOINTMENT
      ========================================================= */}
      {showInviteModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className={`rounded-3xl border shadow-2xl w-full max-w-md p-6 space-y-5 ${isDark ? 'bg-zinc-900 border-zinc-800 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
                  <Calendar size={18} />
                </div>
                <div>
                  <h3 className="text-base font-black">Inviter à prendre RDV</h3>
                  <p className="text-[11px] text-slate-500">Envoi direct sur le WhatsApp du patient</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSendBookingInvite} className="space-y-4">
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                  Nom du Patient (Optionnel)
                </label>
                <input
                  type="text"
                  value={invitePatientName}
                  onChange={e => setInvitePatientName(e.target.value)}
                  placeholder="Nom et prénom du patient"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                  Numéro WhatsApp *
                </label>
                <input
                  type="tel"
                  required
                  value={invitePhone}
                  onChange={e => setInvitePhone(e.target.value)}
                  placeholder="Indicatif pays + numéro"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs font-mono font-bold"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Si le patient est hors fenêtre 24h, le modèle Meta approuvé est utilisé automatiquement.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSendingInvite}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSendingInvite ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                  <span>{isSendingInvite ? 'Envoi...' : 'Envoyer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================
          MODAL: SEND DIRECT MESSAGE TO STAFF MEMBER
      ========================================================= */}
      {messageStaffTarget && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className={`rounded-3xl border shadow-2xl w-full max-w-md p-6 space-y-5 ${isDark ? 'bg-zinc-900 border-zinc-800 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-black">Message WhatsApp Collaborateur</h3>
                <p className="text-xs text-slate-500">
                  Destinataire : <strong>{messageStaffTarget.name}</strong> ({messageStaffTarget.phone})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMessageStaffTarget(null)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSendStaffDirectMessage} className="space-y-4">
              <textarea
                rows={4}
                required
                value={staffDirectMessage}
                onChange={e => setStaffDirectMessage(e.target.value)}
                placeholder="Saisissez votre message professionnel à envoyer via Meta Cloud API..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMessageStaffTarget(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSendingStaffMessage || !staffDirectMessage.trim()}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSendingStaffMessage ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                  <span>{isSendingStaffMessage ? 'Envoi...' : 'Envoyer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default WhatsAppAgentSettings;
