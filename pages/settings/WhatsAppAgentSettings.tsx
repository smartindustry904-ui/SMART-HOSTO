import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  MessageSquare,
  Send,
  Settings,
  CheckCheck,
  Search,
  Users,
  Calendar,
  Bot,
  UserCheck,
  Phone,
  X,
  RefreshCw,
  ExternalLink,
  Smartphone,
  Save,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  ArrowLeft,
  Sparkles,
  FileText,
  ArrowUpRight,
  PanelLeftClose,
  PanelLeftOpen,
  Megaphone,
  Paperclip,
  Mic,
  Square,
  Trash2,
  Image as ImageIcon,
  Film,
  Volume2,
  Download,
  MessageSquarePlus,
  AlertCircle
} from 'lucide-react';
import { User, EstablishmentConfig, Role } from '../../types';
import { useFestiveAmbiance } from '../../contexts/FestiveAmbianceContext';
import { db, sanitizeData } from '../../src/firebase';
import { getApiUrl, BACKEND_URL } from '../../src/utils/apiConfig';
import { getActiveTenantId, belongsToTenant } from '../../src/utils/tenant';
import { HospitalBiAnalystPanel } from '../../components/ai/HospitalBiAnalystPanel';
import { WhatsAppCampaignsStudio, MetaTemplateSummary } from '../../components/whatsapp/WhatsAppCampaignsStudio';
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

const DEFAULT_SYSTEM_PROMPT = `Tu es l'Assistant Hospitalier Officiel sur WhatsApp pour la plateforme hospitalière SMART-HOSTO.
Tu t'adresses aux praticiens, cadres de santé, infirmiers et directeurs administratifs de l'établissement.
Utilise un formatage Markdown WhatsApp fluide (*gras*, _italique_, puces simples, sans cadres ASCII), en FCFA, avec respect strict du cloisonnement RBAC.`;

const AVATAR_TONES = [
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-900/50 dark:text-teal-300',
  'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300',
  'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300',
  'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300',
  'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300'
];

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) % AVATAR_TONES.length;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function getInitials(name: string): string {
  const clean = String(name || '').replace(/^\+/, '').trim();
  if (!clean) return 'P';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function normalizePhoneDigits(phone?: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 9 && digits.startsWith('6')) return `237${digits}`;
  return digits;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function formatVoiceTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pickBestChatAudioMime(): { mimeType: string; ext: string } {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return { mimeType: 'audio/mp4', ext: 'm4a' };
  }
  const candidates = [
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mimeType: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' }
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    } catch {}
  }
  return { mimeType: '', ext: 'webm' };
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture fichier impossible'));
    reader.readAsDataURL(file);
  });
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

// Render authentic WhatsApp inline formatting (*bold*, _italic_) softly
function renderWhatsAppFormattedText(text: string): React.ReactNode {
  if (!text) return null;
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const tokens = line.split(/(\*[^*]+\*|_[^_]+_)/g);
    return (
      <React.Fragment key={lineIdx}>
        {tokens.map((tok, i) => {
          if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
            return (
              <strong key={i} className="font-semibold">
                {tok.slice(1, -1)}
              </strong>
            );
          }
          if (tok.startsWith('_') && tok.endsWith('_') && tok.length > 2) {
            return (
              <em key={i} className="italic opacity-90">
                {tok.slice(1, -1)}
              </em>
            );
          }
          return <React.Fragment key={i}>{tok}</React.Fragment>;
        })}
        {lineIdx < lines.length - 1 && <br />}
      </React.Fragment>
    );
  });
}

function formatDayChip(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const today = new Date();
  const yest = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return "Aujourd'hui";
  if (d.toDateString() === yest.toDateString()) return 'Hier';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatContactTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  const yest = new Date(Date.now() - 86400000);
  if (d.toDateString() === yest.toDateString()) return 'Hier';
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

// Subtle WhatsApp Web wallpaper SVG pattern
const WHATSAPP_WALLPAPER_LIGHT = `url("data:image/svg+xml,%3Csvg width='80' height='80' viewBox='0 0 80 80' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%238c7e6a' fill-opacity='0.065'%3E%3Cpath d='M20 20c0-2.2 1.8-4 4-4s4 1.8 4 4-1.8 4-4 4-4-1.8-4-4zm36 28c0-2.2 1.8-4 4-4s4 1.8 4 4-1.8 4-4 4-4-1.8-4-4zM14 58l6-6 6 6-6 6-6-6zm42-42l5-5 5 5-5 5-5-5z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`;
const WHATSAPP_WALLPAPER_DARK = `url("data:image/svg+xml,%3Csvg width='80' height='80' viewBox='0 0 80 80' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ffffff' fill-opacity='0.035'%3E%3Cpath d='M20 20c0-2.2 1.8-4 4-4s4 1.8 4 4-1.8 4-4 4-4-1.8-4-4zm36 28c0-2.2 1.8-4 4-4s4 1.8 4 4-1.8 4-4 4-4-1.8-4-4zM14 58l6-6 6 6-6 6-6-6zm42-42l5-5 5 5-5 5-5-5z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`;

export const WhatsAppAgentSettings: React.FC<WhatsAppAgentSettingsProps> = ({
  currentUser,
  usersList = [],
  establishment = null,
  staffOnlyMode = false,
  theme = 'light',
  onUserPhoneUpdated
}) => {
  const { isFestive } = useFestiveAmbiance();
  const isDark = theme === 'dark' || isFestive;
  const activeTenantId = useMemo(
    () => getActiveTenantId(currentUser as any, establishment as any),
    [currentUser, establishment]
  );
  const isSuperAdmin = useMemo(() => {
    if (!currentUser) return false;
    const roleStr = String(currentUser.role || '').toUpperCase();
    return (
      roleStr === 'SUPER_ADMIN' ||
      Boolean((currentUser as any).roles?.includes('role_super_admin')) ||
      currentUser.username === 'superadmin' ||
      currentUser.username === 'sa1'
    );
  }, [currentUser]);

  // Top workspace mode: WhatsApp Messaging, Mass Distribution Campaigns, or Live Hospital BI Analyst AI
  const [workspaceMode, setWorkspaceMode] = useState<'WHATSAPP' | 'CAMPAIGNS' | 'BI_ANALYST'>('WHATSAPP');

  // Clean sidebar view: CHATS (default WhatsApp Web) or CONTACTS (Staff phone linker)
  const [sidebarView, setSidebarView] = useState<'CHATS' | 'CONTACTS'>('CHATS');
  const [isContactsCollapsed, setIsContactsCollapsed] = useState(false);

  // Discreet Settings Modal (no technical clutter on main canvas)
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showAdvancedTech, setShowAdvancedTech] = useState(false);

  // Configuration state
  const [config, setConfig] = useState({
    enabled: true,
    patientBookingEnabled: true,
    phoneNumberId: '',
    businessAccountId: '',
    accessToken: '',
    verifyToken: '',
    nvidiaApiKey: '',
    nvidiaModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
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
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isLoadingTenantConfig, setIsLoadingTenantConfig] = useState(false);
  const [isBootstrappingTemplates, setIsBootstrappingTemplates] = useState(false);
  const [primaryTenantId, setPrimaryTenantId] = useState('');
  const [usingSharedToken, setUsingSharedToken] = useState(false);
  const [hasOwnAccessToken, setHasOwnAccessToken] = useState(false);
  const [metaStatusReason, setMetaStatusReason] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [hospitalTenants, setHospitalTenants] = useState<Array<{ tenantId: string; name: string; phone?: string; address?: string }>>([]);

  const effectiveTenantId = useMemo(() => {
    if (isSuperAdmin && config.tenantId && config.tenantId !== 'ALL') {
      return config.tenantId;
    }
    if (activeTenantId && activeTenantId !== 'ALL') {
      return activeTenantId;
    }
    return config.tenantId && config.tenantId !== 'ALL' ? config.tenantId : '';
  }, [isSuperAdmin, config.tenantId, activeTenantId]);

  // Connection status (minimal & subtle)
  const [metaConnected, setMetaConnected] = useState<boolean | null>(null);
  const [officialPhone, setOfficialPhone] = useState('');
  const [allMetaTemplates, setAllMetaTemplates] = useState<MetaTemplateSummary[]>([]);
  const approvedTemplates = useMemo(
    () => allMetaTemplates.filter(t => String(t.status || '').toUpperCase() === 'APPROVED'),
    [allMetaTemplates]
  );

  // Real-time Firestore data
  const [rawLogs, setRawLogs] = useState<Array<any>>([]);
  const [handoversMap, setHandoversMap] = useState<Record<string, any>>({});
  const [patientsList, setPatientsList] = useState<Array<any>>([]);

  // WhatsApp Web inbox state
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [chatFilter, setChatFilter] = useState<'ALL' | 'UNREAD' | 'PATIENT' | 'STAFF' | 'HUMAN'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);
  const [isTogglingMode, setIsTogglingMode] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Rich Chat Attachments & Voice Note Recorder state
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [stagedAttachment, setStagedAttachment] = useState<{
    base64: string;
    mimeType: string;
    filename: string;
    mediaType: 'image' | 'document' | 'audio' | 'video';
    size: number;
    previewUrl?: string;
    durationSec?: number;
  } | null>(null);
  const [sendDocTemplateCopy, setSendDocTemplateCopy] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const chatMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chatAudioChunksRef = useRef<Blob[]>([]);
  const chatVoiceTimerRef = useRef<number | null>(null);
  const chatVoiceStreamRef = useRef<MediaStream | null>(null);
  const chatVoiceDurationRef = useRef(0);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  // New Conversation Picker & Cold-Contact Template Modal
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [newChatManualPhone, setNewChatManualPhone] = useState('');
  const [showQuickTemplateModal, setShowQuickTemplateModal] = useState(false);
  const [quickTemplateName, setQuickTemplateName] = useState('');
  const [quickTemplateParams, setQuickTemplateParams] = useState<string[]>([]);
  const [isSendingTemplate, setIsSendingTemplate] = useState(false);

  // Staff directory inline phone editor
  const [personalPhone, setPersonalPhone] = useState(currentUser?.phone || '');
  const [isSavingPhone, setIsSavingPhone] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editingStaffPhone, setEditingStaffPhone] = useState('');

  // Invite Patient RDV modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [invitePhone, setInvitePhone] = useState('');
  const [invitePatientName, setInvitePatientName] = useState('');
  const [isSendingInvite, setIsSendingInvite] = useState(false);

  const webhookUrl = useMemo(() => {
    const base = BACKEND_URL || (typeof window !== 'undefined' ? window.location.origin : '');
    return `${base}/api/whatsapp/webhook`;
  }, []);

  useEffect(() => {
    if (currentUser?.phone) setPersonalPhone(currentUser.phone);
  }, [currentUser]);

  const notifyToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    window.dispatchEvent(new CustomEvent('app-notification', { detail: { message, type } }));
  };

  const buildTenantQuery = (tid?: string) => {
    const clean = String(tid || '').trim();
    return clean && clean !== 'ALL' ? `?tenantId=${encodeURIComponent(clean)}` : '';
  };

  const refreshMetaTemplates = async (overrideTenantId?: string) => {
    const tid = overrideTenantId !== undefined ? overrideTenantId : effectiveTenantId;
    try {
      const tRes = await fetch(getApiUrl(`/api/whatsapp/templates${buildTenantQuery(tid)}`));
      const tData = await safeParseJson(tRes);
      if (tRes.ok && tData?.success && Array.isArray(tData.templates)) {
        setAllMetaTemplates(tData.templates);
      } else {
        setAllMetaTemplates([]);
      }
    } catch {
      setAllMetaTemplates([]);
    }
  };

  const loadTenantWhatsAppState = async (targetTenantId: string) => {
    const cleanTid = targetTenantId && targetTenantId !== 'ALL' ? String(targetTenantId).trim() : '';
    const qs = buildTenantQuery(cleanTid);
    setIsLoadingTenantConfig(true);
    try {
      // 1. Load hospital-scoped WhatsApp configuration from backend (falls back to hospital doc in Firestore)
      let loadedFromApi = false;
      try {
        const cfgRes = await fetch(getApiUrl(`/api/whatsapp/config${qs}`));
        const cfgJson = await safeParseJson(cfgRes);
        if (cfgRes.ok && cfgJson?.success && cfgJson.config) {
          loadedFromApi = true;
          const data = cfgJson.config;
          if (cfgJson.primaryTenantId) setPrimaryTenantId(String(cfgJson.primaryTenantId));
          setUsingSharedToken(Boolean(data.usingSharedToken));
          setHasOwnAccessToken(Boolean(data.hasOwnAccessToken));
          setConfig(prev => ({
            ...prev,
            enabled: data.enabled ?? true,
            patientBookingEnabled: data.patientBookingEnabled !== undefined ? Boolean(data.patientBookingEnabled) : true,
            phoneNumberId: data.phoneNumberId || '',
            businessAccountId: data.businessAccountId || '',
            accessToken: data.accessToken || '',
            verifyToken: data.verifyToken || '',
            nvidiaApiKey: '',
            nvidiaModel: data.nvidiaModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
            geminiApiKey: data.geminiApiKey || '',
            geminiModel: data.geminiModel || 'gemini-3.5-flash',
            voiceEnabled: data.voiceEnabled !== undefined ? Boolean(data.voiceEnabled) : true,
            voiceName: data.voiceName || 'Aoede',
            documentTemplateName: data.documentTemplateName || 'smarthosto_document_patient',
            notificationTemplateName: data.notificationTemplateName || 'smarthosto_notification',
            tenantId: cleanTid || data.tenantId || '',
            hospitalName: data.hospitalName || (cleanTid === activeTenantId ? establishment?.name || '' : ''),
            hospitalAddress: data.hospitalAddress || (cleanTid === activeTenantId ? establishment?.address || '' : ''),
            emergencyPhone: data.emergencyPhone || (cleanTid === activeTenantId ? establishment?.phone || '' : ''),
            systemPrompt: data.systemPrompt || DEFAULT_SYSTEM_PROMPT
          }));
        }
      } catch {}

      if (!loadedFromApi) {
        try {
          const docId = cleanTid || 'settings';
          const snap = await getDoc(doc(db, 'whatsapp_config', docId));
          if (snap.exists()) {
            const data = snap.data() as any;
            setUsingSharedToken(false);
            setHasOwnAccessToken(Boolean(data.accessToken));
            setConfig(prev => ({
              ...prev,
              enabled: data.enabled ?? true,
              patientBookingEnabled: data.patientBookingEnabled !== undefined ? Boolean(data.patientBookingEnabled) : true,
              phoneNumberId: data.phoneNumberId || '',
              businessAccountId: data.businessAccountId || '',
              accessToken: data.accessToken || '',
              verifyToken: data.verifyToken || '',
              nvidiaApiKey: '',
              nvidiaModel: data.nvidiaModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b',
              geminiApiKey: data.geminiApiKey || '',
              geminiModel: data.geminiModel || 'gemini-3.5-flash',
              voiceEnabled: data.voiceEnabled !== undefined ? Boolean(data.voiceEnabled) : true,
              voiceName: data.voiceName || 'Aoede',
              documentTemplateName: data.documentTemplateName || 'smarthosto_document_patient',
              notificationTemplateName: data.notificationTemplateName || 'smarthosto_notification',
              tenantId: cleanTid || data.tenantId || '',
              hospitalName: data.hospitalName || establishment?.name || '',
              hospitalAddress: data.hospitalAddress || establishment?.address || '',
              emergencyPhone: data.emergencyPhone || establishment?.phone || '',
              systemPrompt: data.systemPrompt || DEFAULT_SYSTEM_PROMPT
            }));
          } else if (cleanTid) {
            setUsingSharedToken(false);
            setHasOwnAccessToken(false);
            setConfig(prev => ({
              ...prev,
              phoneNumberId: '',
              businessAccountId: '',
              accessToken: '',
              tenantId: cleanTid,
              hospitalName: cleanTid === activeTenantId ? establishment?.name || '' : '',
              hospitalAddress: cleanTid === activeTenantId ? establishment?.address || '' : '',
              emergencyPhone: cleanTid === activeTenantId ? establishment?.phone || '' : ''
            }));
          }
        } catch {}
      }

      // 2. Check live Meta Cloud API status for this specific hospital
      try {
        const res = await fetch(getApiUrl(`/api/whatsapp/status${qs}`));
        const data = await safeParseJson(res);
        if (data) {
          setMetaConnected(Boolean(data.connected));
          setOfficialPhone(data.connected && data.phone?.displayPhoneNumber ? data.phone.displayPhoneNumber : '');
          setMetaStatusReason(data.connected ? '' : (data.reason || ''));
          if (data.usingSharedToken !== undefined) {
            setUsingSharedToken(Boolean(data.usingSharedToken));
          }
        } else {
          setMetaConnected(false);
          setOfficialPhone('');
        }
      } catch {
        setMetaConnected(false);
        setOfficialPhone('');
      }

      if (!staffOnlyMode) {
        await refreshMetaTemplates(cleanTid);
      }
    } finally {
      setIsLoadingTenantConfig(false);
    }
  };

  // Initial load: config + live Meta status + tenants
  useEffect(() => {
    const init = async () => {
      const initialTid = activeTenantId && activeTenantId !== 'ALL' ? activeTenantId : '';
      await loadTenantWhatsAppState(initialTid);

      if (!staffOnlyMode) {
        try {
          const hSnap = await getDocs(query(collection(db, 'hospital_config'), limit(25)));
          const map = new Map<string, { tenantId: string; name: string; phone?: string; address?: string }>();
          hSnap.docs.forEach(d => {
            const hd = d.data() as any;
            const tid = String(hd.tenantId || hd.clinicId || hd.hospital_id || '').trim();
            if (tid && !map.has(tid)) {
              map.set(tid, { tenantId: tid, name: hd.name || tid, phone: hd.phone || '', address: hd.address || '' });
            }
          });
          setHospitalTenants(Array.from(map.values()));
        } catch {}
      }
    };
    init();
  }, [staffOnlyMode, activeTenantId]);

  // Real-time Firestore subscriptions for conversations, handover state, and patients (strictly tenant-isolated)
  useEffect(() => {
    const cleanEffTid = effectiveTenantId && effectiveTenantId !== 'ALL' ? String(effectiveTenantId).trim() : '';
    const cleanPrimaryTid = String(primaryTenantId || '').trim();
    const matchesWaTenant = (itemTid?: string) => {
      if (!cleanEffTid) return true;
      const cleanItem = String(itemTid || '').trim();
      if (cleanItem) return cleanItem === cleanEffTid;
      return cleanPrimaryTid ? cleanEffTid === cleanPrimaryTid : cleanEffTid === 'default_hospital';
    };

    const unsubLogs = onSnapshot(
      collection(db, 'whatsapp_logs'),
      snap => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as any) }))
          .filter(
            item =>
              item.source !== 'SIMULATOR' &&
              normalizePhoneDigits(item.phone) !== '237600000000' &&
              matchesWaTenant(item.tenantId)
          )
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setRawLogs(list);
      },
      () => {}
    );

    const unsubHandovers = onSnapshot(
      collection(db, 'whatsapp_handovers'),
      snap => {
        const map: Record<string, any> = {};
        const scopedDocs: Array<{ phone: string; data: any }> = [];
        snap.docs.forEach(d => {
          const data = d.data() as any;
          if (d.id.includes('__')) {
            const sepIdx = d.id.lastIndexOf('__');
            const docTid = d.id.slice(0, sepIdx);
            const docPhone = normalizePhoneDigits(d.id.slice(sepIdx + 2));
            if (docPhone && (!cleanEffTid || docTid === cleanEffTid)) {
              scopedDocs.push({ phone: docPhone, data });
            }
          } else {
            if (matchesWaTenant(data?.tenantId)) {
              const p = normalizePhoneDigits(data?.phone || d.id);
              if (p) map[p] = data;
            }
          }
        });
        // Scoped tenant handover docs take precedence over legacy untagged docs
        scopedDocs.forEach(entry => {
          map[entry.phone] = entry.data;
        });
        setHandoversMap(map);
      },
      () => {}
    );

    const unsubPatients = !staffOnlyMode
      ? onSnapshot(
          query(collection(db, 'patients'), limit(400)),
          snap => {
            const list = snap.docs
              .map(d => ({ id: d.id, ...(d.data() as any) }))
              .filter(p => belongsToTenant(p, cleanEffTid || activeTenantId));
            setPatientsList(list);
          },
          () => {}
        )
      : () => {};

    return () => {
      unsubLogs();
      unsubHandovers();
      unsubPatients();
    };
  }, [staffOnlyMode, activeTenantId, effectiveTenantId, primaryTenantId]);

  // Cleanup active voice recording stream on unmount
  useEffect(() => {
    return () => {
      if (chatVoiceTimerRef.current) window.clearInterval(chatVoiceTimerRef.current);
      chatVoiceStreamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, []);

  // Build WhatsApp Web contact threads (with lastInboundAt for 24h session indicator)
  const threads = useMemo(() => {
    const map = new Map<string, any>();
    for (const log of rawLogs) {
      const phone = normalizePhoneDigits(log.phone);
      if (!phone) continue;
      if (!map.has(phone)) {
        const ho = handoversMap[phone] || { mode: 'AI' };
        const matchedStaff = usersList.find(u => u.phone && phonesMatchClient(u.phone, phone));
        const matchedPatient = patientsList.find(p =>
          phonesMatchClient(p.phone || p.telephone || p.contact, phone)
        );
        const patientDisplayName = matchedPatient
          ? matchedPatient.name || `${matchedPatient.firstName || ''} ${matchedPatient.lastName || ''}`.trim()
          : '';
        // Find the best non-DOCUMENT_DISPATCH name from any log in this thread (e.g. inbound WhatsApp profile name)
        const threadLogs = rawLogs.filter(l => normalizePhoneDigits(l.phone) === phone);
        const inboundName = threadLogs.find(l => l.direction === 'INBOUND' && l.staffName)?.staffName || '';
        const nonDispatchLogName =
          threadLogs.find(
            l => !(l.direction === 'OUTBOUND' && l.source === 'DOCUMENT_DISPATCH') && l.staffName
          )?.staffName || '';

        const isStaff =
          Boolean(matchedStaff) ||
          (log.source !== 'DOCUMENT_DISPATCH' &&
            log.staffRole &&
            !['PATIENT', 'UNLINKED'].includes(String(log.staffRole).toUpperCase()));
        map.set(phone, {
          phone,
          contactName:
            patientDisplayName ||
            matchedStaff?.name ||
            inboundName ||
            nonDispatchLogName ||
            `+${phone}`,
          isStaff,
          staffRole: matchedStaff?.role || (isStaff ? log.staffRole : 'Patient'),
          lastMessage: log.message || '',
          lastDirection: log.direction,
          lastTimestamp: log.createdAt,
          lastInboundAt: log.direction === 'INBOUND' ? log.createdAt : null,
          mode: ho.mode || 'AI',
          assignedStaffName: ho.assignedStaffName,
          unread: log.direction === 'INBOUND'
        });
      } else {
        const existing = map.get(phone);
        if (!existing.lastInboundAt && log.direction === 'INBOUND') {
          existing.lastInboundAt = log.createdAt;
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.lastTimestamp || 0).getTime() - new Date(a.lastTimestamp || 0).getTime()
    );
  }, [rawLogs, handoversMap, usersList, patientsList]);

  const filteredThreads = useMemo(() => {
    return threads.filter(t => {
      if (chatFilter === 'UNREAD' && !t.unread) return false;
      if (chatFilter === 'PATIENT' && t.isStaff) return false;
      if (chatFilter === 'STAFF' && !t.isStaff) return false;
      if (chatFilter === 'HUMAN' && t.mode !== 'HUMAN') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          String(t.contactName || '').toLowerCase().includes(q) ||
          String(t.phone || '').includes(q) ||
          String(t.lastMessage || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [threads, chatFilter, searchQuery]);

  const activeThread = useMemo(() => {
    if (!selectedPhone) return null;
    const found = threads.find(t => t.phone === selectedPhone);
    if (found) return found;
    const staffMatch = usersList.find(u => u.phone && phonesMatchClient(u.phone, selectedPhone));
    const patMatch = patientsList.find(p => phonesMatchClient(p.phone || p.telephone || p.contact, selectedPhone));
    const patName = patMatch ? patMatch.name || `${patMatch.firstName || ''} ${patMatch.lastName || ''}`.trim() : '';
    const ho = handoversMap[selectedPhone] || { mode: 'AI' };
    return {
      phone: selectedPhone,
      contactName: staffMatch?.name || patName || `+${selectedPhone}`,
      isStaff: Boolean(staffMatch),
      staffRole: staffMatch?.role || 'Patient',
      lastInboundAt: null,
      mode: ho.mode || 'AI',
      assignedStaffName: ho.assignedStaffName
    };
  }, [selectedPhone, threads, usersList, patientsList, handoversMap]);

  const isActiveThreadIn24h = useMemo(() => {
    if (!activeThread?.lastInboundAt) return false;
    return Date.now() - new Date(activeThread.lastInboundAt).getTime() < 23.8 * 60 * 60 * 1000;
  }, [activeThread]);

  const activeMessages = useMemo(() => {
    if (!selectedPhone) return [];
    return rawLogs
      .filter(l => phonesMatchClient(l.phone, selectedPhone))
      .slice(0, 150)
      .reverse();
  }, [rawLogs, selectedPhone]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, selectedPhone]);

  const personalStaffLogs = useMemo(() => {
    if (!currentUser) return [];
    return rawLogs
      .filter(l => {
        if (currentUser.id && l.staffId === currentUser.id) return true;
        if (personalPhone && phonesMatchClient(l.phone, personalPhone)) return true;
        return false;
      })
      .slice(0, 40)
      .reverse();
  }, [rawLogs, currentUser, personalPhone]);

  // Actions
  const handleToggleHandover = async (phone: string, targetMode: 'AI' | 'HUMAN') => {
    setIsTogglingMode(true);
    try {
      const res = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(phone)}/mode`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: targetMode,
          staffName: currentUser?.name || 'Soignant',
          staffId: currentUser?.id,
          tenantId: effectiveTenantId || undefined
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        notifyToast(
          targetMode === 'HUMAN'
            ? 'Prise en main activée — réponses automatiques en pause pour cette discussion.'
            : 'Assistant automatique réactivé pour cette discussion.',
          'info'
        );
      } else {
        notifyToast(data?.message || 'Impossible de modifier le mode.', 'error');
      }
    } catch {
      notifyToast('Erreur réseau.', 'error');
    } finally {
      setIsTogglingMode(false);
    }
  };

  const clearStagedAttachment = () => {
    if (stagedAttachment?.previewUrl) URL.revokeObjectURL(stagedAttachment.previewUrl);
    setStagedAttachment(null);
    setSendDocTemplateCopy(false);
  };

  const handleChatFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>,
    forcedType?: 'image' | 'document' | 'audio' | 'video'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setShowAttachMenu(false);
    if (!file) return;
    if (file.size > 22 * 1024 * 1024) {
      notifyToast('Fichier trop volumineux (limite 22 Mo).', 'error');
      return;
    }
    try {
      const base64 = await readBlobAsDataUrl(file);
      const mime = file.type || 'application/octet-stream';
      const mediaType: 'image' | 'document' | 'audio' | 'video' =
        forcedType ||
        (mime.startsWith('image/')
          ? 'image'
          : mime.startsWith('video/')
          ? 'video'
          : mime.startsWith('audio/')
          ? 'audio'
          : 'document');
      if (stagedAttachment?.previewUrl) URL.revokeObjectURL(stagedAttachment.previewUrl);
      const previewUrl =
        mediaType === 'image' || mediaType === 'audio' || mediaType === 'video'
          ? URL.createObjectURL(file)
          : undefined;
      setStagedAttachment({
        base64,
        mimeType: mime,
        filename: file.name,
        mediaType,
        size: file.size,
        previewUrl
      });
      setSendDocTemplateCopy(!isActiveThreadIn24h && mediaType === 'document');
    } catch {
      notifyToast('Impossible de charger ce fichier.', 'error');
    }
  };

  const startChatVoiceRecording = async () => {
    if (!selectedPhone) return;
    setShowAttachMenu(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chatVoiceStreamRef.current = stream;
      const picked = pickBestChatAudioMime();
      const recorder = picked.mimeType
        ? new MediaRecorder(stream, { mimeType: picked.mimeType })
        : new MediaRecorder(stream);

      chatAudioChunksRef.current = [];
      chatVoiceDurationRef.current = 0;
      setVoiceSeconds(0);

      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) chatAudioChunksRef.current.push(ev.data);
      };

      chatMediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecordingVoice(true);
      chatVoiceTimerRef.current = window.setInterval(() => {
        chatVoiceDurationRef.current += 1;
        setVoiceSeconds(chatVoiceDurationRef.current);
      }, 1000);
    } catch {
      notifyToast('Accès au microphone refusé ou indisponible.', 'error');
    }
  };

  const finishChatVoiceRecording = (action: 'DISCARD' | 'STAGE' | 'SEND_NOW') => {
    if (chatVoiceTimerRef.current) {
      window.clearInterval(chatVoiceTimerRef.current);
      chatVoiceTimerRef.current = null;
    }
    setIsRecordingVoice(false);
    const rec = chatMediaRecorderRef.current;
    const stopStream = () => {
      chatVoiceStreamRef.current?.getTracks().forEach(t => t.stop());
      chatVoiceStreamRef.current = null;
    };

    if (!rec || rec.state === 'inactive') {
      stopStream();
      return;
    }

    rec.onstop = async () => {
      stopStream();
      if (action === 'DISCARD') return;
      const recMime = rec.mimeType || 'audio/webm';
      const blob = new Blob(chatAudioChunksRef.current, { type: recMime });
      if (blob.size < 200) {
        notifyToast('Note vocale trop courte.', 'info');
        return;
      }
      const base64 = await readBlobAsDataUrl(blob);
      const ext = recMime.includes('ogg') ? 'ogg' : recMime.includes('mp4') ? 'm4a' : 'webm';
      const durationSec = Math.max(1, chatVoiceDurationRef.current);
      const voiceFile = {
        base64,
        mimeType: recMime,
        filename: `note_vocale_${Date.now()}.${ext}`,
        mediaType: 'audio' as const,
        size: blob.size,
        previewUrl: URL.createObjectURL(blob),
        durationSec
      };

      if (action === 'STAGE') {
        if (stagedAttachment?.previewUrl) URL.revokeObjectURL(stagedAttachment.previewUrl);
        setStagedAttachment(voiceFile);
      } else {
        await dispatchStagedMedia(voiceFile, '');
      }
    };
    rec.stop();
  };

  const dispatchStagedMedia = async (
    att: NonNullable<typeof stagedAttachment>,
    captionText: string
  ) => {
    if (!selectedPhone || isSendingReply) return;
    setIsSendingReply(true);
    try {
      const res = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(selectedPhone)}/media`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaBase64: att.base64,
          mimeType: att.mimeType,
          filename: att.filename,
          mediaType: att.mediaType,
          caption: captionText.trim() || undefined,
          durationSec: att.durationSec,
          staffName: currentUser?.name || 'Soignant',
          staffRole: currentUser?.role || 'STAFF',
          staffId: currentUser?.id,
          contactName: activeThread?.contactName,
          sendDocumentTemplateCopy: sendDocTemplateCopy,
          tenantId: effectiveTenantId || undefined
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        setReplyText('');
        clearStagedAttachment();
      } else {
        notifyToast(data?.message || "Impossible d'envoyer la pièce jointe.", 'error');
      }
    } catch {
      notifyToast("Erreur réseau lors de l'envoi du média.", 'error');
    } finally {
      setIsSendingReply(false);
    }
  };

  const handleSendReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedPhone || isSendingReply) return;

    // If an attachment or recorded voice note is staged, send via /media
    if (stagedAttachment) {
      await dispatchStagedMedia(stagedAttachment, replyText);
      return;
    }

    if (!replyText.trim()) return;
    setIsSendingReply(true);
    const msg = replyText.trim();
    try {
      const res = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(selectedPhone)}/reply`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msg,
          staffName: currentUser?.name || 'Soignant',
          staffRole: currentUser?.role || 'STAFF',
          staffId: currentUser?.id,
          contactName: activeThread?.contactName,
          tenantId: effectiveTenantId || undefined
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        setReplyText('');
      } else {
        notifyToast(data?.message || "Impossible d'envoyer le message.", 'error');
      }
    } catch {
      notifyToast("Erreur réseau lors de l'envoi.", 'error');
    } finally {
      setIsSendingReply(false);
    }
  };

  const openQuickTemplateModal = () => {
    const preferred =
      approvedTemplates.find(t => t.name === config.notificationTemplateName) ||
      approvedTemplates[0];
    if (!preferred) {
      notifyToast('Aucun modèle Meta approuvé disponible. Créez-en un dans Campagnes → Modèles Meta.', 'info');
      return;
    }
    setQuickTemplateName(preferred.name);
    const bodyText = String(preferred.components?.find((c: any) => c.type === 'BODY')?.text || '');
    const varNums = Array.from(bodyText.matchAll(/\{\{(\d+)\}\}/g)).map(m => Number(m[1]));
    const count = varNums.length > 0 ? Math.max(...varNums) : 0;
    const defaultName =
      activeThread?.contactName && !activeThread.contactName.startsWith('+')
        ? activeThread.contactName
        : 'Patient';
    setQuickTemplateParams(
      Array.from({ length: count }, (_, idx) => (idx === 0 ? defaultName : ''))
    );
    setShowQuickTemplateModal(true);
  };

  const handleSendQuickTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPhone || !quickTemplateName || isSendingTemplate) return;
    const tplObj = approvedTemplates.find(t => t.name === quickTemplateName);
    setIsSendingTemplate(true);
    try {
      const res = await fetch(getApiUrl(`/api/whatsapp/threads/${encodeURIComponent(selectedPhone)}/reply`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateName: quickTemplateName,
          templateLanguage: tplObj?.language || 'fr',
          templateBodyParams: quickTemplateParams,
          staffName: currentUser?.name || 'Soignant',
          staffRole: currentUser?.role || 'STAFF',
          staffId: currentUser?.id,
          contactName: activeThread?.contactName,
          tenantId: effectiveTenantId || undefined
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        notifyToast(`Modèle "${quickTemplateName}" envoyé sur WhatsApp.`);
        setShowQuickTemplateModal(false);
      } else {
        notifyToast(data?.message || "Impossible d'envoyer le modèle Meta.", 'error');
      }
    } catch {
      notifyToast('Erreur réseau.', 'error');
    } finally {
      setIsSendingTemplate(false);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invitePhone.trim()) return;
    setIsSendingInvite(true);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/send-booking-invitation'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: invitePhone.trim(),
          patientName: invitePatientName.trim(),
          tenantId: effectiveTenantId || activeTenantId
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        notifyToast(data.message || 'Invitation RDV envoyée sur WhatsApp.');
        setShowInviteModal(false);
        setInvitePhone('');
        setInvitePatientName('');
      } else {
        notifyToast(data?.message || "Échec de l'envoi de l'invitation.", 'error');
      }
    } catch {
      notifyToast('Erreur réseau.', 'error');
    } finally {
      setIsSendingInvite(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingConfig(true);
    try {
      const saveTenantId = effectiveTenantId || (config.tenantId && config.tenantId !== 'ALL' ? config.tenantId : '');
      const payload: any = {
        ...config,
        tenantId: saveTenantId,
        allowUnregisteredPreview: false,
        updatedAt: new Date().toISOString()
      };
      if (!String(payload.nvidiaApiKey || '').trim()) {
        delete payload.nvidiaApiKey;
      }

      const res = await fetch(getApiUrl('/api/whatsapp/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await safeParseJson(res);

      if (res.ok && data?.success) {
        notifyToast(data.message || 'Paramètres WhatsApp enregistrés pour cet établissement.');
        await loadTenantWhatsAppState(saveTenantId);
        setShowSettingsModal(false);
      } else {
        // Fallback direct write strictly to this hospital's dedicated doc (never overwrite another hospital's global settings)
        const targetDocId = saveTenantId || 'settings';
        await setDoc(doc(db, 'whatsapp_config', targetDocId), sanitizeData(payload), { merge: true });
        notifyToast(data?.message || 'Paramètres WhatsApp enregistrés localement.');
        await loadTenantWhatsAppState(saveTenantId);
        setShowSettingsModal(false);
      }
    } catch {
      notifyToast("Erreur lors de l'enregistrement.", 'error');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleBootstrapTemplates = async () => {
    if (isBootstrappingTemplates) return;
    setIsBootstrappingTemplates(true);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/templates/bootstrap'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: effectiveTenantId || undefined
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        notifyToast(data.message || 'Modèles Meta officiels soumis avec succès !');
        await refreshMetaTemplates(effectiveTenantId);
      } else {
        notifyToast(data?.message || 'Impossible de soumettre les modèles Meta.', 'error');
      }
    } catch {
      notifyToast('Erreur réseau lors de la création des modèles Meta.', 'error');
    } finally {
      setIsBootstrappingTemplates(false);
    }
  };

  const handleSavePersonalPhone = async () => {
    if (!currentUser?.id || !personalPhone.trim()) return;
    setIsSavingPhone(true);
    try {
      const clean = personalPhone.trim();
      await Promise.all([
        setDoc(doc(db, 'hospital_users', currentUser.id), sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }), { merge: true }),
        setDoc(doc(db, 'users', currentUser.id), sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }), { merge: true })
      ]);
      onUserPhoneUpdated?.(clean);
      notifyToast('Numéro WhatsApp enregistré sur votre profil.');
    } catch {
      notifyToast('Erreur lors de la sauvegarde du numéro.', 'error');
    } finally {
      setIsSavingPhone(false);
    }
  };

  const handleSaveStaffPhone = async (staffId: string) => {
    const clean = editingStaffPhone.trim();
    try {
      await Promise.all([
        setDoc(doc(db, 'hospital_users', staffId), sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }), { merge: true }),
        setDoc(doc(db, 'users', staffId), sanitizeData({ phone: clean, updatedAt: new Date().toISOString() }), { merge: true })
      ]);
      setEditingStaffId(null);
      notifyToast('Numéro WhatsApp mis à jour.');
    } catch {
      notifyToast('Erreur lors de la mise à jour.', 'error');
    }
  };

  const handleCopy = (val: string, key: string) => {
    navigator.clipboard.writeText(val);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1800);
  };

  // =========================================================
  // STAFF-ONLY SOFT VIEW (Mon Profil -> WhatsApp)
  // =========================================================
  if (staffOnlyMode) {
    const waLink = officialPhone ? `https://wa.me/${normalizePhoneDigits(officialPhone)}` : '';
    return (
      <div className="wa-elegant-ui space-y-4 w-full min-w-0 max-w-full">
        {/* Soft Personal Phone Card */}
        <div
          className={`p-5 rounded-2xl border ${
            isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-full bg-[#00A884]/15 text-[#00A884] flex items-center justify-center shrink-0">
                <Smartphone size={20} />
              </div>
              <div>
                <h4 className={`text-sm font-semibold ${isDark ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                  Mon WhatsApp Professionnel
                </h4>
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  Liez votre numéro pour échanger directement avec l'assistant SMART-HOSTO depuis votre téléphone.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="tel"
                value={personalPhone}
                onChange={e => setPersonalPhone(e.target.value)}
                placeholder="Indicatif + numéro"
                className={`px-3.5 py-2 rounded-full text-xs outline-none w-44 border ${
                  isDark
                    ? 'bg-[#202C33] border-[#2A3942] text-[#E9EDEF]'
                    : 'bg-[#F0F2F5] border-transparent text-[#111B21] focus:border-[#00A884]'
                }`}
              />
              <button
                type="button"
                onClick={handleSavePersonalPhone}
                disabled={isSavingPhone}
                className="px-4 py-2 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <Save size={13} />
                <span>{isSavingPhone ? '...' : 'Enregistrer'}</span>
              </button>
            </div>
          </div>

          {waLink && (
            <div className={`mt-4 pt-4 border-t flex flex-wrap items-center justify-between gap-3 ${isDark ? 'border-[#222E35]' : 'border-[#E9EDEF]'}`}>
              <div className="flex items-center gap-2 text-xs text-[#667781] dark:text-[#8696A0]">
                <span className="w-2 h-2 rounded-full bg-[#25D366]" />
                <span>Ligne hôpital :</span>
                <strong className={isDark ? 'text-[#E9EDEF]' : 'text-[#111B21]'}>{officialPhone}</strong>
              </div>
              <a
                href={waLink}
                target="_blank"
                rel="noreferrer"
                className="px-4 py-1.5 rounded-full bg-[#E7FCE3] text-[#008069] hover:bg-[#D9FDD3] dark:bg-[#005C4B] dark:text-[#E9EDEF] text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <MessageSquare size={13} />
                <span>Ouvrir WhatsApp</span>
                <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>

        {/* Soft WhatsApp Bubble Preview of Personal History */}
        <div
          className={`rounded-2xl border overflow-hidden ${isDark ? 'border-[#222E35]' : 'border-[#E9EDEF]'}`}
        >
          <div className={`px-4 py-3 text-xs font-semibold flex items-center justify-between ${isDark ? 'bg-[#202C33] text-[#E9EDEF]' : 'bg-[#F0F2F5] text-[#111B21]'}`}>
            <span>Vos échanges récents</span>
            <span className="text-[11px] font-normal text-[#667781] dark:text-[#8696A0]">{personalStaffLogs.length} messages</span>
          </div>
          <div
            className="p-4 space-y-2 max-h-[320px] overflow-y-auto"
            style={{
              backgroundColor: isDark ? '#0B141A' : '#EFEAE2',
              backgroundImage: isDark ? WHATSAPP_WALLPAPER_DARK : WHATSAPP_WALLPAPER_LIGHT
            }}
          >
            {personalStaffLogs.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#667781] dark:text-[#8696A0]">
                Aucun échange enregistré pour votre numéro pour le moment.
              </div>
            ) : (
              personalStaffLogs.map(m => {
                const isMine = m.direction === 'INBOUND';
                return (
                  <div key={m.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[82%] px-3.5 py-2 rounded-[14px] text-[13px] leading-relaxed shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] ${
                        isMine
                          ? `${isDark ? 'bg-[#005C4B] text-[#E9EDEF]' : 'bg-[#D9FDD3] text-[#111B21]'} rounded-tr-[4px]`
                          : `${isDark ? 'bg-[#202C33] text-[#E9EDEF]' : 'bg-white text-[#111B21]'} rounded-tl-[4px]`
                      }`}
                    >
                      <div className="break-words">{renderWhatsAppFormattedText(m.message)}</div>
                      <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-[#667781] dark:text-[#8696A0]">
                        <span>
                          {m.createdAt ? new Date(m.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ''}
                        </span>
                        {isMine && <CheckCheck size={13} className="text-[#53BDEB]" />}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================
  // MAIN AUTHENTIC SOFT WHATSAPP WEB INTERFACE
  // =========================================================
  return (
    <div className="wa-elegant-ui relative flex-1 min-h-0 min-w-0 w-full max-w-full flex flex-col gap-2">
      {/* Compact Workspace Switcher: WhatsApp Messaging vs Campaigns vs Live Hospital BI Analyst AI */}
      <div
        className={`px-3 py-1.5 rounded-2xl border flex items-center justify-between gap-2 shrink-0 overflow-x-auto scrollbar-hide ${
          isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-slate-200/90 shadow-2xs'
        }`}
      >
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setWorkspaceMode('WHATSAPP')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              workspaceMode === 'WHATSAPP'
                ? 'bg-[#00A884] text-white shadow-xs'
                : isDark
                ? 'text-slate-300 hover:bg-white/5'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <MessageSquare size={14} />
            <span>Messagerie</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('CAMPAIGNS')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              workspaceMode === 'CAMPAIGNS'
                ? 'bg-[#00A884] text-white shadow-xs'
                : isDark
                ? 'text-emerald-300 hover:bg-white/5'
                : 'text-[#008069] bg-[#E7FCE3]/70 hover:bg-[#D9FDD3]'
            }`}
          >
            <Megaphone size={14} />
            <span>Diffusions & Campagnes</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('BI_ANALYST')}
            data-guide-title="Analyste BI IA (Données Live)"
            data-guide-desc="Discutez avec l'Agent IA connecté en temps réel aux données de l'établissement pour obtenir des analyses, synthèses et rapports PDF/Word."
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
              workspaceMode === 'BI_ANALYST'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                : isDark
                ? 'text-sky-300 hover:bg-white/5'
                : 'text-blue-700 bg-blue-50/70 hover:bg-blue-100/80 border border-blue-200/60'
            }`}
          >
            <Sparkles size={14} />
            <span>Analyste BI IA & Rapports</span>
          </button>
        </div>

        <span className="hidden lg:inline text-[11px] font-medium text-slate-400 truncate">
          {workspaceMode === 'BI_ANALYST'
            ? 'Analyste décisionnel connecté aux données live de l’établissement'
            : workspaceMode === 'CAMPAIGNS'
            ? 'Publicités, campagnes santé & diffusions de masse WhatsApp'
            : 'Messagerie, pièces jointes & notes vocales WhatsApp'}
        </span>
      </div>

      {workspaceMode === 'BI_ANALYST' ? (
        <div
          className={`rounded-2xl overflow-hidden border shadow-[0_2px_18px_rgba(11,20,26,0.06)] flex flex-1 min-h-0 min-w-0 w-full max-w-full ${
            isDark ? 'bg-[#0c131d] border-[#222E35]' : 'bg-white border-[#E2E8F0]'
          }`}
        >
          <HospitalBiAnalystPanel
            tenantId={activeTenantId}
            hospitalName={establishment?.name || 'SmartHosto SIH'}
            userName={currentUser?.name || currentUser?.username}
            theme={isDark ? 'dark' : 'light'}
            geminiApiKey={config.geminiApiKey}
          />
        </div>
      ) : workspaceMode === 'CAMPAIGNS' ? (
        <div
          className={`rounded-2xl overflow-hidden border shadow-[0_2px_18px_rgba(11,20,26,0.06)] flex flex-1 min-h-0 min-w-0 w-full max-w-full ${
            isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E2E8F0]'
          }`}
        >
          <WhatsAppCampaignsStudio
            currentUser={currentUser}
            usersList={usersList}
            patientsList={patientsList}
            threads={threads}
            templates={allMetaTemplates}
            onRefreshTemplates={() => refreshMetaTemplates(effectiveTenantId)}
            hospitalName={config.hospitalName || establishment?.name || 'SMART-HOSTO'}
            activeTenantId={effectiveTenantId || activeTenantId}
            primaryTenantId={primaryTenantId}
            isDark={isDark}
            onClose={() => setWorkspaceMode('WHATSAPP')}
            notifyToast={notifyToast}
          />
        </div>
      ) : (
      <div
        className={`rounded-2xl overflow-hidden border shadow-[0_2px_18px_rgba(11,20,26,0.06)] flex flex-1 min-h-0 min-w-0 w-full max-w-full ${
          isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E2E8F0]'
        }`}
      >
        {/* =====================================================
            LEFT PANE: CONTACTS & CHATS SIDEBAR (WHATSAPP WEB)
        ===================================================== */}
        {!isContactsCollapsed && (
        <aside
          className={`w-full md:w-[245px] lg:w-[275px] xl:w-[305px] flex flex-col border-r shrink-0 min-w-0 overflow-hidden transition-all duration-200 ${
            selectedPhone ? 'hidden md:flex' : 'flex'
          } ${isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'}`}
        >
          {/* Sidebar Header */}
          <div
            className={`h-[58px] px-3.5 flex items-center justify-between gap-2 shrink-0 ${
              isDark ? 'bg-[#202C33]' : 'bg-[#F0F2F5]'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="relative w-9 h-9 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0 shadow-[0_2px_8px_rgba(0,168,132,0.28)]">
                <MessageSquare size={17} />
                <span
                  title={metaConnected ? 'Connecté' : 'Statut en cours de vérification'}
                  className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 ${
                    isDark ? 'border-[#202C33]' : 'border-[#F0F2F5]'
                  } ${metaConnected ? 'bg-[#25D366]' : 'bg-amber-400'}`}
                />
              </div>
              <div className="min-w-0">
                <h2 className={`wa-heading text-[15px] font-semibold leading-tight truncate ${isDark ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                  WhatsApp
                </h2>
                <p className="text-[11px] tabular-nums text-[#667781] dark:text-[#8696A0] truncate">
                  {officialPhone || (metaConnected ? 'En ligne' : 'Connexion...')}
                </p>
              </div>
            </div>

            {/* Minimal Soft Header Actions */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setNewChatSearch('');
                  setNewChatManualPhone('');
                  setShowNewChatModal(true);
                }}
                title="Nouvelle discussion (Patient, Personnel ou Numéro)"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <MessageSquarePlus size={17} />
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceMode('CAMPAIGNS')}
                title="Diffusions de masse & Campagnes publicitaires"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#008069] dark:text-[#25D366] hover:bg-[#00A884]/12 transition-colors cursor-pointer"
              >
                <Megaphone size={17} />
              </button>
              <button
                type="button"
                onClick={() => setSidebarView(sidebarView === 'CONTACTS' ? 'CHATS' : 'CONTACTS')}
                title={sidebarView === 'CONTACTS' ? 'Retour aux discussions' : 'Contacts du personnel'}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  sidebarView === 'CONTACTS'
                    ? 'bg-[#D9FDD3] text-[#008069] dark:bg-[#005C4B] dark:text-white'
                    : 'text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <Users size={17} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setInvitePhone('');
                  setInvitePatientName('');
                  setShowInviteModal(true);
                }}
                title="Inviter un patient à prendre rendez-vous"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Calendar size={17} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAdvancedTech(!metaConnected);
                  setShowSettingsModal(true);
                }}
                title="Préférences WhatsApp"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Settings size={17} />
              </button>
            </div>
          </div>

          {/* Search & Soft Filter Chips */}
          <div className={`px-3 pt-2.5 pb-2 space-y-2 border-b ${isDark ? 'border-[#222E35]' : 'border-[#F0F2F5]'}`}>
            <div
              className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl transition-all focus-within:ring-1 focus-within:ring-[#00A884]/45 ${
                isDark ? 'bg-[#202C33]' : 'bg-[#F0F2F5]'
              }`}
            >
              <Search size={15} className="text-[#54656F] dark:text-[#8696A0] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={sidebarView === 'CONTACTS' ? 'Rechercher un collaborateur...' : 'Rechercher une discussion...'}
                className="wa-search-input bg-transparent w-full min-w-0 text-[13px] outline-none text-[#111B21] dark:text-[#E9EDEF] placeholder-[#667781] dark:placeholder-[#8696A0]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-[#667781] hover:text-[#111B21] dark:hover:text-white cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {sidebarView === 'CHATS' && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide">
                {[
                  { id: 'ALL', label: 'Toutes' },
                  { id: 'UNREAD', label: 'Non lues' },
                  { id: 'PATIENT', label: 'Patients' },
                  { id: 'STAFF', label: 'Personnel' },
                  { id: 'HUMAN', label: 'Humain' }
                ].map(chip => {
                  const active = chatFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setChatFilter(chip.id as any)}
                      className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#E7FCE3] text-[#008069] dark:bg-[#0A332C] dark:text-[#25D366]'
                          : isDark
                          ? 'bg-[#202C33] text-[#8696A0] hover:bg-[#2A3942]'
                          : 'bg-[#F0F2F5] text-[#54656F] hover:bg-[#E9EDEF]'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sidebar Body: Either Chats List OR Staff Contacts List */}
          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {sidebarView === 'CHATS' ? (
              filteredThreads.length === 0 ? (
                <div className="py-16 px-6 text-center space-y-2">
                  <div className="w-12 h-12 rounded-full bg-[#F0F2F5] dark:bg-[#202C33] text-[#8696A0] flex items-center justify-center mx-auto">
                    <MessageSquare size={22} />
                  </div>
                  <p className="text-[13px] font-medium text-[#54656F] dark:text-[#8696A0]">
                    Aucune discussion trouvée
                  </p>
                </div>
              ) : (
                filteredThreads.map(t => {
                  const isSelected = selectedPhone === t.phone;
                  const isHuman = t.mode === 'HUMAN';
                  return (
                    <button
                      key={t.phone}
                      type="button"
                      onClick={() => setSelectedPhone(t.phone)}
                      className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? isDark
                            ? 'bg-[#2A3942]'
                            : 'bg-[#F0F2F5]'
                          : isDark
                          ? 'hover:bg-[#202C33]'
                          : 'hover:bg-[#F5F6F6]'
                      }`}
                    >
                      {/* Soft Circular Avatar */}
                      <div
                        className={`w-[46px] h-[46px] rounded-full flex items-center justify-center font-semibold text-sm shrink-0 relative ${getAvatarTone(
                          t.contactName || t.phone
                        )}`}
                      >
                        {getInitials(t.contactName || t.phone)}
                        {isHuman && (
                          <span
                            title="Prise en main humaine active"
                            className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-amber-500 border-2 flex items-center justify-center ${
                              isDark ? 'border-[#111B21]' : 'border-white'
                            }`}
                          />
                        )}
                      </div>

                      {/* Contact Details with WhatsApp Hairline Separator */}
                      <div
                        className={`flex-1 min-w-0 pb-2.5 -mb-2.5 border-b ${
                          isDark ? 'border-[#222E35]' : 'border-[#F0F2F5]'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span
                            className={`wa-heading text-[14px] truncate ${
                              t.unread
                                ? isDark
                                  ? 'font-semibold text-white'
                                  : 'font-semibold text-[#111B21]'
                                : isDark
                                ? 'font-medium text-[#E9EDEF]'
                                : 'font-medium text-[#111B21]'
                            }`}
                          >
                            {t.contactName}
                          </span>
                          <span
                            className={`text-[11px] tabular-nums shrink-0 ${
                              t.unread ? 'text-[#1FA855] font-medium' : 'text-[#667781] dark:text-[#8696A0]'
                            }`}
                          >
                            {formatContactTime(t.lastTimestamp)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <p className="text-[12.5px] text-[#667781] dark:text-[#8696A0] truncate flex items-center gap-1 min-w-0">
                            {t.lastDirection === 'OUTBOUND' && (
                              <CheckCheck size={14} className="text-[#53BDEB] shrink-0" />
                            )}
                            <span className="truncate">{t.lastMessage || 'Discussion'}</span>
                          </p>
                          <div className="flex items-center gap-1 shrink-0">
                            {isHuman && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 font-medium">
                                Humain
                              </span>
                            )}
                            {t.unread && (
                              <span className="w-2.5 h-2.5 rounded-full bg-[#25D366]" />
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })
              )
            ) : (
              /* Staff Contacts View inside Sidebar */
              <div className="divide-y divide-[#F0F2F5] dark:divide-[#222E35]">
                <div className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#008069] dark:text-[#25D366]">
                  Personnel Hospitalier ({usersList.length})
                </div>
                {usersList
                  .filter(u => {
                    if (!searchQuery.trim()) return true;
                    const q = searchQuery.toLowerCase();
                    return (
                      String(u.name || '').toLowerCase().includes(q) ||
                      String(u.role || '').toLowerCase().includes(q) ||
                      String(u.phone || '').includes(q)
                    );
                  })
                  .map(u => {
                    const isEditing = editingStaffId === u.id;
                    const cleanDigits = normalizePhoneDigits(u.phone);
                    return (
                      <div key={u.id} className="px-3.5 py-3 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <div
                            onClick={() => {
                              if (cleanDigits) {
                                setSelectedPhone(cleanDigits);
                                setSidebarView('CHATS');
                              }
                            }}
                            className={`flex items-center gap-3 min-w-0 flex-1 ${cleanDigits ? 'cursor-pointer' : ''}`}
                          >
                            <div
                              className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-xs shrink-0 ${getAvatarTone(
                                u.name || u.id
                              )}`}
                            >
                              {getInitials(u.name || 'S')}
                            </div>
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                                {u.name}
                              </div>
                              <div className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                                {u.role} {u.phone ? `· ${u.phone}` : '· Non lié'}
                              </div>
                            </div>
                          </div>

                          {!isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStaffId(u.id);
                                setEditingStaffPhone(u.phone || '');
                              }}
                              className="px-2.5 py-1 rounded-full text-[11px] font-medium text-[#008069] dark:text-[#25D366] hover:bg-[#E7FCE3] dark:hover:bg-[#0A332C] cursor-pointer shrink-0"
                            >
                              {u.phone ? 'Modifier' : '+ Lier'}
                            </button>
                          )}
                        </div>

                        {isEditing && (
                          <div className="mt-2.5 flex items-center gap-1.5 pl-12">
                            <input
                              type="tel"
                              value={editingStaffPhone}
                              onChange={e => setEditingStaffPhone(e.target.value)}
                              placeholder="Indicatif + numéro"
                              className={`flex-1 px-3 py-1.5 rounded-full text-xs outline-none border ${
                                isDark
                                  ? 'bg-[#202C33] border-[#00A884] text-white'
                                  : 'bg-white border-[#00A884] text-[#111B21]'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveStaffPhone(u.id)}
                              className="p-1.5 rounded-full bg-[#00A884] text-white cursor-pointer"
                            >
                              <Check size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingStaffId(null)}
                              className="p-1.5 rounded-full text-[#667781] hover:bg-black/5 cursor-pointer"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </aside>
        )}

        {/* =====================================================
            RIGHT PANE: AUTHENTIC SOFT WHATSAPP WEB CHAT CANVAS
        ===================================================== */}
        <section
          className={`flex-1 flex flex-col min-w-0 w-full overflow-hidden ${
            selectedPhone || isContactsCollapsed ? 'flex' : 'hidden md:flex'
          }`}
        >
          {activeThread ? (
            <>
              {/* Chat Header */}
              <div
                className={`h-[58px] px-3.5 sm:px-4 flex items-center justify-between gap-2 border-b shrink-0 min-w-0 ${
                  isDark ? 'bg-[#202C33] border-[#222E35]' : 'bg-[#F0F2F5] border-[#E9EDEF]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setSelectedPhone(null)}
                    className="md:hidden p-1.5 rounded-full text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 cursor-pointer shrink-0"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsContactsCollapsed(v => !v)}
                    title={isContactsCollapsed ? 'Afficher les discussions' : 'Masquer la liste des discussions'}
                    className="hidden md:flex w-8 h-8 rounded-full items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                  >
                    {isContactsCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
                  </button>
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center font-semibold text-xs shrink-0 ${getAvatarTone(
                      activeThread.contactName || activeThread.phone
                    )}`}
                  >
                    {getInitials(activeThread.contactName || activeThread.phone)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={`wa-heading text-[14.5px] font-semibold truncate ${isDark ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                      {activeThread.contactName}
                    </div>
                    <div className="text-[11.5px] text-[#667781] dark:text-[#8696A0] truncate flex items-center gap-1.5 tabular-nums">
                      <span className="truncate">+{activeThread.phone}</span>
                      <span className="shrink-0">·</span>
                      <span className={`truncate ${activeThread.mode === 'HUMAN' ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-[#008069] dark:text-[#25D366]'}`}>
                        {activeThread.mode === 'HUMAN'
                          ? `Prise en main (${activeThread.assignedStaffName || 'Soignant'})`
                          : 'Assistant automatique actif'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Soft Header Controls */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setInvitePhone(activeThread.phone);
                      setInvitePatientName(activeThread.contactName?.startsWith('+') ? '' : activeThread.contactName);
                      setShowInviteModal(true);
                    }}
                    title="Proposer un rendez-vous"
                    className={`px-2.5 xl:px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'bg-[#2A3942] text-[#E9EDEF] hover:bg-[#374852]'
                        : 'bg-white text-[#54656F] hover:text-[#111B21] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    }`}
                  >
                    <Calendar size={14} className="text-[#00A884] shrink-0" />
                    <span className="hidden xl:inline">Inviter RDV</span>
                  </button>

                  {activeThread.mode === 'HUMAN' ? (
                    <button
                      type="button"
                      disabled={isTogglingMode}
                      onClick={() => handleToggleHandover(activeThread.phone, 'AI')}
                      className="px-3 py-1.5 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Bot size={14} className="shrink-0" />
                      <span className="hidden sm:inline">Réactiver Auto</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isTogglingMode}
                      onClick={() => handleToggleHandover(activeThread.phone, 'HUMAN')}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        isDark
                          ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                          : 'bg-amber-100/90 text-amber-800 hover:bg-amber-200/80'
                      }`}
                    >
                      <UserCheck size={14} className="shrink-0" />
                      <span className="hidden sm:inline">Prendre la main</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Messages Canvas (Authentic WhatsApp Wallpaper + Soft Bubbles) */}
              <div
                className="flex-1 overflow-y-auto overflow-x-hidden px-4 sm:px-6 lg:px-10 py-5 space-y-1.5 custom-scrollbar"
                style={{
                  backgroundColor: isDark ? '#0B141A' : '#EFEAE2',
                  backgroundImage: isDark ? WHATSAPP_WALLPAPER_DARK : WHATSAPP_WALLPAPER_LIGHT
                }}
              >
                {activeMessages.length === 0 ? (
                  <div className="h-full flex items-center justify-center">
                    <div className={`px-4 py-2 rounded-xl text-xs shadow-xs ${isDark ? 'bg-[#182229] text-[#8696A0]' : 'bg-white/85 text-[#54656F]'}`}>
                      Aucun message dans cette discussion.
                    </div>
                  </div>
                ) : (
                  activeMessages.map((m, idx) => {
                    const isInbound = m.direction === 'INBOUND';
                    const prevMsg = idx > 0 ? activeMessages[idx - 1] : null;
                    const dayChip = formatDayChip(m.createdAt);
                    const prevDayChip = prevMsg ? formatDayChip(prevMsg.createdAt) : '';
                    const showDateDivider = dayChip && dayChip !== prevDayChip;
                    const isGroupedWithPrev = prevMsg && prevMsg.direction === m.direction && !showDateDivider;

                    const sourceCaption =
                      !isInbound && m.source === 'HUMAN_AGENT'
                        ? m.staffName || 'Soignant'
                        : !isInbound && m.source === 'DOCUMENT_DISPATCH'
                        ? 'Document PDF'
                        : !isInbound && m.source === 'CAMPAIGN'
                        ? 'Campagne Diffusion'
                        : !isInbound && (m.source === 'BOOKING_FLOW' || m.source === 'RDV_UPDATE')
                        ? 'Rendez-vous'
                        : null;

                    const mediaUrl = m.metaMediaId
                      ? getApiUrl(
                          `/api/whatsapp/media/${encodeURIComponent(m.metaMediaId)}${buildTenantQuery(effectiveTenantId)}`
                        )
                      : '';
                    const hideAutoPlaceholderText =
                      Boolean(m.metaMediaId) &&
                      /^\[(Photo reçue|Vidéo reçue|Note vocale reçue|Document reçu)|^(🖼️ Photo|🎬 Vidéo|🎤 Note vocale|📄 )/.test(
                        String(m.message || '').trim()
                      );

                    return (
                      <React.Fragment key={m.id || idx}>
                        {showDateDivider && (
                          <div className="flex justify-center py-2.5">
                            <span className={`px-3 py-1 rounded-lg text-[11px] font-medium shadow-[0_1px_0.5px_rgba(11,20,26,0.1)] ${isDark ? 'bg-[#182229] text-[#8696A0]' : 'bg-white/90 text-[#54656F]'}`}>
                              {dayChip}
                            </span>
                          </div>
                        )}

                        <div className={`flex min-w-0 ${isInbound ? 'justify-start' : 'justify-end'} ${isGroupedWithPrev ? 'mt-0.5' : 'mt-2'}`}>
                          <div
                            className={`relative min-w-0 max-w-[85%] sm:max-w-[74%] px-3.5 py-2 text-[13.8px] leading-[1.52] font-normal shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] ${
                              isInbound
                                ? `${isDark ? 'bg-[#202C33] text-[#E9EDEF]' : 'bg-white text-[#111B21]'} ${
                                    isGroupedWithPrev ? 'rounded-[14px]' : 'rounded-[14px] rounded-tl-[4px]'
                                  }`
                                : `${isDark ? 'bg-[#005C4B] text-[#E9EDEF]' : 'bg-[#D9FDD3] text-[#111B21]'} ${
                                    isGroupedWithPrev ? 'rounded-[14px]' : 'rounded-[14px] rounded-tr-[4px]'
                                  }`
                            }`}
                          >
                            {sourceCaption && (
                              <div className="text-[10.5px] font-medium text-[#008069] dark:text-[#66E3C4] mb-1 flex items-center gap-1">
                                {m.source === 'DOCUMENT_DISPATCH' && <FileText size={11} />}
                                {m.source === 'CAMPAIGN' && <Megaphone size={11} />}
                                {m.source === 'BOOKING_FLOW' || m.source === 'RDV_UPDATE' ? <Calendar size={11} /> : null}
                                <span>{sourceCaption}</span>
                              </div>
                            )}

                            {/* Rich Media Rendering inside Bubble */}
                            {m.mediaType === 'image' && mediaUrl && (
                              <div className="mb-1.5">
                                <img
                                  src={mediaUrl}
                                  alt={m.mediaFilename || 'Photo WhatsApp'}
                                  loading="lazy"
                                  onClick={() => setLightboxImageUrl(mediaUrl)}
                                  className="rounded-xl max-h-[260px] max-w-full object-cover cursor-zoom-in border border-black/5"
                                />
                              </div>
                            )}

                            {m.mediaType === 'video' && mediaUrl && (
                              <div className="mb-1.5">
                                <video
                                  controls
                                  preload="metadata"
                                  src={mediaUrl}
                                  className="rounded-xl max-h-[260px] max-w-full bg-black/80"
                                />
                              </div>
                            )}

                            {m.mediaType === 'audio' && mediaUrl && (
                              <div className="mb-1 flex items-center gap-2 min-w-[210px] sm:min-w-[250px]">
                                <div className="w-8 h-8 rounded-full bg-[#00A884]/18 text-[#00A884] flex items-center justify-center shrink-0">
                                  <Mic size={15} />
                                </div>
                                <audio controls preload="metadata" src={mediaUrl} className="h-8 flex-1 min-w-0" />
                              </div>
                            )}

                            {m.mediaType === 'document' && mediaUrl && (
                              <a
                                href={mediaUrl}
                                target="_blank"
                                rel="noreferrer"
                                download={m.mediaFilename || 'document'}
                                className={`mb-1.5 p-2.5 rounded-xl flex items-center justify-between gap-2.5 transition-colors ${
                                  isDark ? 'bg-black/20 hover:bg-black/30' : 'bg-black/[0.045] hover:bg-black/[0.08]'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="w-9 h-9 rounded-lg bg-[#00A884]/15 text-[#00A884] flex items-center justify-center shrink-0">
                                    <FileText size={17} />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[12.5px] font-medium truncate">
                                      {m.mediaFilename || 'Document joint'}
                                    </div>
                                    <div className="text-[10.5px] opacity-70 tabular-nums">
                                      {formatFileSize(m.mediaSize) || 'Fichier WhatsApp'}
                                    </div>
                                  </div>
                                </div>
                                <Download size={15} className="opacity-75 shrink-0" />
                              </a>
                            )}

                            {(!hideAutoPlaceholderText || !mediaUrl) && m.message && (
                              <div className="break-words [overflow-wrap:anywhere]">{renderWhatsAppFormattedText(m.message)}</div>
                            )}

                            {m.metaStatus === 'failed' && m.metaError && (
                              <div className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-300 flex items-center gap-1">
                                <AlertCircle size={12} className="shrink-0" />
                                <span>{m.metaError}</span>
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-1 mt-1 -mb-0.5 select-none">
                              <span className="text-[10.5px] tabular-nums text-[#667781] dark:text-[#99BEB7]">
                                {m.createdAt
                                  ? new Date(m.createdAt).toLocaleTimeString('fr-FR', {
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })
                                  : ''}
                              </span>
                              {!isInbound && (
                                m.metaStatus === 'failed' ? (
                                  <AlertCircle size={13} className="text-rose-500" />
                                ) : m.metaStatus === 'read' ? (
                                  <CheckCheck size={14} className="text-[#53BDEB]" />
                                ) : m.metaStatus === 'delivered' ? (
                                  <CheckCheck size={14} className="text-[#667781] dark:text-[#99BEB7]" />
                                ) : (
                                  <Check size={14} className="text-[#667781] dark:text-[#99BEB7]" />
                                )
                              )}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Hidden file inputs for WhatsApp Attachment Picker */}
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={e => handleChatFilePicked(e, 'image')}
                className="hidden"
              />
              <input
                ref={docInputRef}
                type="file"
                accept="application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                onChange={e => handleChatFilePicked(e, 'document')}
                className="hidden"
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/3gpp"
                onChange={e => handleChatFilePicked(e, 'video')}
                className="hidden"
              />
              <input
                ref={audioFileInputRef}
                type="file"
                accept="audio/ogg,audio/mpeg,audio/mp4,audio/aac,audio/amr"
                onChange={e => handleChatFilePicked(e, 'audio')}
                className="hidden"
              />

              {/* Subtle 24h Session Helper Strip when contact hasn't written in 24h */}
              {!isActiveThreadIn24h && !stagedAttachment && !isRecordingVoice && (
                <div
                  className={`px-4 py-1.5 flex items-center justify-between gap-2 text-[11.5px] border-t shrink-0 ${
                    isDark
                      ? 'bg-[#182229] border-[#222E35] text-[#8696A0]'
                      : 'bg-[#FEF9EC] border-[#F3E5B8] text-[#7A5D15]'
                  }`}
                >
                  <span className="truncate">
                    Dernier message entrant &gt; 24h : pour garantir la réception, initiez avec un modèle Meta approuvé.
                  </span>
                  <button
                    type="button"
                    onClick={openQuickTemplateModal}
                    className="px-2.5 py-0.5 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-[11px] font-medium shrink-0 cursor-pointer"
                  >
                    Envoyer un modèle
                  </button>
                </div>
              )}

              {/* Staged Attachment / Voice Preview Strip */}
              {stagedAttachment && (
                <div
                  className={`px-4 py-2.5 border-t flex flex-wrap items-center justify-between gap-2.5 shrink-0 ${
                    isDark ? 'bg-[#182229] border-[#222E35]' : 'bg-[#F7F9FA] border-[#E9EDEF]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {stagedAttachment.mediaType === 'image' && stagedAttachment.previewUrl ? (
                      <img
                        src={stagedAttachment.previewUrl}
                        alt={stagedAttachment.filename}
                        className="w-11 h-11 rounded-lg object-cover shrink-0 border border-black/10"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-xl bg-[#00A884]/15 text-[#00A884] flex items-center justify-center shrink-0">
                        {stagedAttachment.mediaType === 'audio' ? (
                          <Volume2 size={17} />
                        ) : stagedAttachment.mediaType === 'video' ? (
                          <Film size={17} />
                        ) : (
                          <FileText size={17} />
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{stagedAttachment.filename}</div>
                      <div className="text-[11px] text-[#667781] tabular-nums">
                        {formatFileSize(stagedAttachment.size)}
                        {stagedAttachment.durationSec ? ` · ${formatVoiceTimer(stagedAttachment.durationSec)}` : ''}
                      </div>
                      {stagedAttachment.mediaType === 'audio' && stagedAttachment.previewUrl && (
                        <audio controls src={stagedAttachment.previewUrl} className="mt-1 h-7 w-full max-w-[250px]" />
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {stagedAttachment.mediaType === 'document' && (
                      <label className="flex items-center gap-1.5 text-[11px] text-[#54656F] dark:text-[#AEBAC1] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sendDocTemplateCopy}
                          onChange={e => setSendDocTemplateCopy(e.target.checked)}
                          className="rounded text-[#00A884] w-3.5 h-3.5"
                        />
                        <span>Lien hors 24h</span>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={clearStagedAttachment}
                      className="p-1.5 rounded-full text-[#667781] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                      title="Annuler la pièce jointe"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
              )}

              {/* WhatsApp Web Composer Bar (Attachments + Text + Live Voice Recorder) */}
              <div
                className={`relative px-3 sm:px-4 py-2.5 shrink-0 ${
                  isDark ? 'bg-[#202C33]' : 'bg-[#F0F2F5]'
                }`}
              >
                {/* Floating Soft Attachment Menu */}
                {showAttachMenu && (
                  <div
                    className={`absolute bottom-16 left-3 z-30 w-56 rounded-2xl border p-1.5 shadow-xl ${
                      isDark ? 'bg-[#233138] border-[#2A3942] text-[#E9EDEF]' : 'bg-white border-[#E2E8F0] text-[#111B21]'
                    }`}
                  >
                    {[
                      {
                        label: 'Photo / Image',
                        sub: 'JPG, PNG, WEBP (max 5 Mo)',
                        icon: ImageIcon,
                        color: 'text-sky-500 bg-sky-500/12',
                        onClick: () => imageInputRef.current?.click()
                      },
                      {
                        label: 'Document',
                        sub: 'PDF, Word, Excel, PPT...',
                        icon: FileText,
                        color: 'text-indigo-500 bg-indigo-500/12',
                        onClick: () => docInputRef.current?.click()
                      },
                      {
                        label: 'Vidéo',
                        sub: 'MP4, 3GP (max 16 Mo)',
                        icon: Film,
                        color: 'text-rose-500 bg-rose-500/12',
                        onClick: () => videoInputRef.current?.click()
                      },
                      {
                        label: 'Fichier Audio',
                        sub: 'MP3, M4A, OGG, AAC',
                        icon: Volume2,
                        color: 'text-amber-500 bg-amber-500/12',
                        onClick: () => audioFileInputRef.current?.click()
                      }
                    ].map(item => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          onClick={item.onClick}
                          className={`w-full px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                            isDark ? 'hover:bg-[#182229]' : 'hover:bg-[#F5F6F6]'
                          }`}
                        >
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${item.color}`}>
                            <Icon size={15} />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium">{item.label}</div>
                            <div className="text-[10.5px] text-[#667781] dark:text-[#8696A0] truncate">{item.sub}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {isRecordingVoice ? (
                  /* Authentic WhatsApp Live Voice Recording Bar */
                  <div className="flex items-center justify-between gap-3 py-1">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => finishChatVoiceRecording('DISCARD')}
                        title="Supprimer l'enregistrement"
                        className="w-9 h-9 rounded-full text-rose-500 hover:bg-rose-500/12 flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <Trash2 size={18} />
                      </button>
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                      <span className="text-[13px] font-semibold tabular-nums">
                        {formatVoiceTimer(voiceSeconds)}
                      </span>
                      <span className="text-xs text-[#667781] dark:text-[#8696A0] truncate hidden sm:inline">
                        Enregistrement vocal en cours...
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => finishChatVoiceRecording('STAGE')}
                        title="Arrêter et écouter avant d'envoyer"
                        className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                          isDark ? 'bg-[#2A3942] text-[#E9EDEF]' : 'bg-white text-[#54656F] shadow-2xs'
                        }`}
                      >
                        <Square size={12} />
                        <span>Écouter</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => finishChatVoiceRecording('SEND_NOW')}
                        title="Envoyer la note vocale"
                        className="w-10 h-10 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white flex items-center justify-center transition-all cursor-pointer shadow-xs"
                      >
                        <Send size={17} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSendReply} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAttachMenu(v => !v)}
                      title="Joindre photo, document, vidéo ou audio"
                      className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                        showAttachMenu
                          ? 'bg-[#00A884]/15 text-[#00A884]'
                          : 'text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      <Paperclip size={19} />
                    </button>

                    <input
                      type="text"
                      value={replyText}
                      onChange={e => setReplyText(e.target.value)}
                      onFocus={() => setShowAttachMenu(false)}
                      disabled={isSendingReply}
                      placeholder={
                        stagedAttachment
                          ? stagedAttachment.mediaType === 'audio'
                            ? 'Prêt à envoyer la note vocale...'
                            : 'Ajouter une légende (optionnel)...'
                          : 'Écrire un message...'
                      }
                      className={`flex-1 min-w-0 px-4 py-2.5 rounded-full text-[13.5px] outline-none transition-all ${
                        isDark
                          ? 'bg-[#2A3942] text-[#E9EDEF] placeholder-[#8696A0]'
                          : 'bg-white text-[#111B21] placeholder-[#667781] shadow-[0_1px_1px_rgba(11,20,26,0.06)]'
                      }`}
                    />

                    {replyText.trim() || stagedAttachment ? (
                      <button
                        type="submit"
                        disabled={isSendingReply}
                        title="Envoyer"
                        className="w-10 h-10 rounded-full bg-[#00A884] hover:bg-[#008F6F] disabled:opacity-40 text-white flex items-center justify-center transition-all cursor-pointer shrink-0 shadow-xs"
                      >
                        {isSendingReply ? <RefreshCw size={17} className="animate-spin" /> : <Send size={17} />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={startChatVoiceRecording}
                        disabled={isSendingReply}
                        title="Enregistrer une note vocale"
                        className="w-10 h-10 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white flex items-center justify-center transition-all cursor-pointer shrink-0 shadow-xs"
                      >
                        <Mic size={18} />
                      </button>
                    )}
                  </form>
                )}
              </div>
            </>
          ) : (
            /* Calm WhatsApp Web Welcome Canvas */
            <div
              className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 text-center relative"
              style={{
                backgroundColor: isDark ? '#222E35' : '#F0F2F5'
              }}
            >
              {isContactsCollapsed && (
                <button
                  type="button"
                  onClick={() => setIsContactsCollapsed(false)}
                  className={`absolute top-4 left-4 px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer shadow-xs ${
                    isDark ? 'bg-[#202C33] text-[#E9EDEF]' : 'bg-white text-[#54656F]'
                  }`}
                >
                  <PanelLeftOpen size={15} />
                  <span>Discussions</span>
                </button>
              )}
              <div className="w-20 h-20 rounded-full bg-[#00A884]/12 text-[#00A884] flex items-center justify-center mb-5">
                <MessageSquare size={36} />
              </div>
              <h3 className={`wa-heading text-[22px] font-normal tracking-tight ${isDark ? 'text-[#E9EDEF]' : 'text-[#41525D]'}`}>
                SMART-HOSTO WhatsApp
              </h3>
              <p className="text-[13.5px] text-[#667781] dark:text-[#8696A0] max-w-md mt-2 leading-relaxed">
                Sélectionnez une discussion à gauche pour suivre les échanges avec vos patients et votre équipe en temps réel.
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setNewChatSearch('');
                    setNewChatManualPhone('');
                    setShowNewChatModal(true);
                  }}
                  className="px-4 py-2 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-medium shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquarePlus size={14} />
                  <span>Nouvelle discussion</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('CAMPAIGNS')}
                  className={`px-4 py-2 rounded-full text-xs font-medium shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5 cursor-pointer ${
                    isDark ? 'bg-[#2A3942] text-[#25D366]' : 'bg-white text-[#008069]'
                  }`}
                >
                  <Megaphone size={14} />
                  <span>Diffusions & Campagnes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('change-module', { detail: { module: Role.RECEPTION, tab: 'rdv' } }));
                    setTimeout(() => window.dispatchEvent(new CustomEvent('open-reception-rdv')), 80);
                  }}
                  className={`px-4 py-2 rounded-full text-xs font-medium shadow-xs hover:shadow-sm transition-all flex items-center gap-1.5 cursor-pointer ${
                    isDark ? 'bg-[#2A3942] text-[#E9EDEF]' : 'bg-white text-[#54656F]'
                  }`}
                >
                  <Calendar size={14} />
                  <span>Valider les RDV à l'Accueil</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
      )}

      {/* =========================================================
          DISCREET SETTINGS MODAL (NO TECHNICAL CLUTTER ON MAIN UI)
      ========================================================= */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div
            className={`rounded-3xl border shadow-2xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden ${
              isDark ? 'bg-[#111B21] border-[#222E35] text-[#E9EDEF]' : 'bg-white border-slate-200 text-[#111B21]'
            }`}
          >
            <div className={`px-6 py-4 flex items-center justify-between border-b ${isDark ? 'border-[#222E35] bg-[#202C33]' : 'border-slate-100 bg-[#F0F2F5]'}`}>
              <div className="flex items-center gap-2.5">
                <Settings size={17} className="text-[#00A884]" />
                <h3 className="text-sm font-semibold">Préférences WhatsApp</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="p-6 space-y-4 overflow-y-auto custom-scrollbar">
              {/* Dedicated Per-Hospital Connection Banner */}
              <div
                className={`p-3.5 rounded-2xl border flex items-start justify-between gap-3 ${
                  metaConnected
                    ? isDark
                      ? 'bg-[#00A884]/10 border-[#00A884]/30'
                      : 'bg-emerald-50/80 border-emerald-200/80'
                    : isDark
                    ? 'bg-amber-500/10 border-amber-500/30'
                    : 'bg-amber-50/80 border-amber-200/80'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#008069] dark:text-[#25D366] flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${metaConnected ? 'bg-[#25D366]' : 'bg-amber-400'}`} />
                    <span>
                      {metaConnected
                        ? `Numéro connecté : ${officialPhone || config.phoneNumberId}`
                        : 'Numéro WhatsApp dédié non configuré'}
                    </span>
                  </div>
                  <div className="text-[11.5px] font-medium mt-0.5 truncate">
                    {config.hospitalName || establishment?.name || 'Établissement'}
                    {effectiveTenantId ? (
                      <span className="ml-1.5 text-[10px] font-mono text-[#667781] dark:text-[#8696A0]">
                        ({effectiveTenantId})
                      </span>
                    ) : null}
                  </div>
                  {metaStatusReason && !metaConnected && (
                    <div className="text-[10.5px] text-amber-700 dark:text-amber-300 mt-1">{metaStatusReason}</div>
                  )}
                </div>
                {metaConnected && (
                  <span
                    className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      usingSharedToken
                        ? isDark
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-sky-100 text-sky-700'
                        : isDark
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {usingSharedToken ? 'Jeton plateforme partagé' : hasOwnAccessToken ? 'Jeton dédié' : 'Actif'}
                  </span>
                )}
              </div>

              {/* Simple Everyday Toggles */}
              <div className="space-y-3">
                {[
                  {
                    label: 'Service WhatsApp actif',
                    desc: 'Recevoir et répondre aux messages patients et personnel',
                    checked: config.enabled,
                    onChange: (v: boolean) => setConfig({ ...config, enabled: v })
                  },
                  {
                    label: 'Demandes de RDV patients (avec validation Accueil)',
                    desc: "Permettre aux patients de demander un RDV sur WhatsApp avant validation par l'Accueil",
                    checked: config.patientBookingEnabled,
                    onChange: (v: boolean) => setConfig({ ...config, patientBookingEnabled: v })
                  },
                  {
                    label: 'Notes vocales IA (Personnel)',
                    desc: 'Compréhension et réponse vocale sur WhatsApp',
                    checked: config.voiceEnabled,
                    onChange: (v: boolean) => setConfig({ ...config, voiceEnabled: v })
                  }
                ].map((opt, idx) => (
                  <label
                    key={idx}
                    className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl border cursor-pointer ${
                      isDark ? 'bg-[#202C33]/60 border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200/70'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] text-[#667781] dark:text-[#8696A0]">{opt.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={e => opt.onChange(e.target.checked)}
                      className="rounded text-[#00A884] focus:ring-[#00A884] w-4 h-4 shrink-0"
                    />
                  </label>
                ))}
              </div>

              {/* Essential Hospital Identity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="text-[11px] font-medium text-[#667781] block mb-1">Nom affiché aux patients</label>
                  <input
                    type="text"
                    value={config.hospitalName}
                    onChange={e => setConfig({ ...config, hospitalName: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl text-xs border outline-none ${
                      isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200 focus:border-[#00A884]'
                    }`}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#667781] block mb-1">Téléphone Urgences / Accueil</label>
                  <input
                    type="tel"
                    value={config.emergencyPhone}
                    onChange={e => setConfig({ ...config, emergencyPhone: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl text-xs border outline-none ${
                      isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200 focus:border-[#00A884]'
                    }`}
                  />
                </div>
              </div>

              {/* Collapsed Technical Section (Hidden by Default) */}
              <div className={`pt-2 border-t ${isDark ? 'border-[#222E35]' : 'border-slate-100'}`}>
                <button
                  type="button"
                  onClick={() => setShowAdvancedTech(v => !v)}
                  className="text-xs font-medium text-[#667781] hover:text-[#111B21] dark:hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  {showAdvancedTech ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>Paramètres techniques (API Meta & Modèles)</span>
                </button>

                {showAdvancedTech && (
                  <div className="mt-3 space-y-3">
                    {isSuperAdmin && hospitalTenants.length > 0 && (
                      <div>
                        <label className="text-[11px] text-[#667781] block mb-1">
                          Établissement configuré (Multi-Hôpitaux)
                        </label>
                        <select
                          value={config.tenantId}
                          disabled={isLoadingTenantConfig}
                          onChange={e => {
                            const newTid = e.target.value;
                            setSelectedPhone(null);
                            loadTenantWhatsAppState(newTid);
                          }}
                          className={`w-full px-3 py-2 rounded-xl text-xs border ${
                            isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                          }`}
                        >
                          {hospitalTenants.map(h => (
                            <option key={h.tenantId} value={h.tenantId}>
                              {h.name} ({h.tenantId})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] text-[#667781] block mb-1">Phone Number ID (Dédié à cet hôpital)</label>
                        <input
                          type="text"
                          value={config.phoneNumberId}
                          onChange={e => setConfig({ ...config, phoneNumberId: e.target.value })}
                          placeholder="Ex: 1172475902608668"
                          className={`w-full px-3 py-2 rounded-xl text-xs font-mono border ${
                            isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[#667781] block mb-1">WABA ID (optionnel si WABA partagé)</label>
                        <input
                          type="text"
                          value={config.businessAccountId}
                          onChange={e => setConfig({ ...config, businessAccountId: e.target.value })}
                          placeholder="Laisser vide = WABA plateforme"
                          className={`w-full px-3 py-2 rounded-xl text-xs font-mono border ${
                            isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                          }`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] text-[#667781] block mb-1">Modèle IA (NVIDIA Nemotron)</label>
                        <select
                          value={config.nvidiaModel}
                          onChange={e => setConfig({ ...config, nvidiaModel: e.target.value })}
                          className={`w-full px-3 py-2 rounded-xl text-xs border ${
                            isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                          }`}
                        >
                          <option value="nvidia/nemotron-3.5-super-vl-120b-a12b">Nemotron 3.5 Super VL 120B (Recommandé)</option>
                          <option value="nvidia/nemotron-3.5-lightning-30b-a3b">Nemotron 3.5 Lightning 30B (Ultra-Rapide)</option>
                          <option value="nvidia/nemotron-3-ultra-550b-a55b">Nemotron 3 Ultra 550B (Raisonnement Max)</option>
                          <option value="nvidia/nemotron-3.5-bolt-e4b">Nemotron 3.5 Bolt 4B (Léger)</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] text-[#667781] block mb-1">Clé API NVIDIA (optionnel — gérée sur Cloud Run)</label>
                        <input
                          type="password"
                          value={config.nvidiaApiKey}
                          onChange={e => setConfig({ ...config, nvidiaApiKey: e.target.value })}
                          placeholder="nvapi-... (laisser vide = variable Cloud Run)"
                          className={`w-full px-3 py-2 rounded-xl text-xs font-mono border ${
                            isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                          }`}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] text-[#667781] block mb-1">
                        Jeton d'accès Meta (System User Token)
                      </label>
                      <input
                        type="password"
                        value={config.accessToken}
                        onChange={e => setConfig({ ...config, accessToken: e.target.value })}
                        placeholder="Laisser vide pour réutiliser le jeton plateforme partagé (même WABA)"
                        className={`w-full px-3 py-2 rounded-xl text-xs font-mono border ${
                          isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                        }`}
                      />
                      <p className="text-[10.5px] text-[#667781] dark:text-[#8696A0] mt-1">
                        Astuce : Si ce numéro est ajouté directement dans votre compte WhatsApp Business principal, laissez le WABA ID et le Jeton vides — seul le Phone Number ID suffit !
                      </p>
                    </div>

                    {approvedTemplates.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] text-[#667781] block mb-1">Modèle PDF</label>
                          <select
                            value={config.documentTemplateName}
                            onChange={e => setConfig({ ...config, documentTemplateName: e.target.value })}
                            className={`w-full px-3 py-2 rounded-xl text-xs border ${
                              isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                            }`}
                          >
                            {approvedTemplates.map(t => (
                              <option key={t.id} value={t.name}>{t.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-[#667781] block mb-1">Modèle Notifications</label>
                          <select
                            value={config.notificationTemplateName}
                            onChange={e => setConfig({ ...config, notificationTemplateName: e.target.value })}
                            className={`w-full px-3 py-2 rounded-xl text-xs border ${
                              isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                            }`}
                          >
                            {approvedTemplates.map(t => (
                              <option key={t.id} value={t.name}>{t.name}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    {/* One-Click Meta Utility Template Bootstrap (for hospitals with their own WABA) */}
                    <div
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-emerald-50/50 border-emerald-200/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-semibold">Modèles officiels Meta (PDF & Notifications)</div>
                        <div className="text-[10.5px] text-[#667781] dark:text-[#8696A0]">
                          Soumet automatiquement <code className="font-mono">smarthosto_notification</code> et{' '}
                          <code className="font-mono">smarthosto_document_patient</code> sur le WABA de cet établissement.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleBootstrapTemplates}
                        disabled={isBootstrappingTemplates || (!config.phoneNumberId && !metaConnected)}
                        className="shrink-0 px-3 py-1.5 rounded-xl bg-[#00A884] hover:bg-[#008F6F] text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isBootstrappingTemplates ? (
                          <RefreshCw size={12} className="animate-spin" />
                        ) : (
                          <Sparkles size={12} />
                        )}
                        <span>{isBootstrappingTemplates ? 'Création...' : 'Créer sur Meta'}</span>
                      </button>
                    </div>

                    <div className={`p-3 rounded-xl border text-[11px] space-y-2 ${isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-slate-50 border-slate-200'}`}>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[#667781]">Webhook URL (unique pour tous les hôpitaux)</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(webhookUrl, 'url')}
                            className="text-[#008069] font-medium flex items-center gap-1 cursor-pointer"
                          >
                            <Copy size={11} />
                            <span>{copiedField === 'url' ? 'Copié' : 'Copier'}</span>
                          </button>
                        </div>
                        <code className="font-mono break-all text-[10.5px]">{webhookUrl}</code>
                      </div>
                      {config.verifyToken && (
                        <div className={`pt-2 border-t ${isDark ? 'border-[#2A3942]' : 'border-slate-200/80'}`}>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[#667781]">Verify Token Meta</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(config.verifyToken, 'verifyToken')}
                              className="text-[#008069] font-medium flex items-center gap-1 cursor-pointer"
                            >
                              <Copy size={11} />
                              <span>{copiedField === 'verifyToken' ? 'Copié' : 'Copier'}</span>
                            </button>
                          </div>
                          <code className="font-mono break-all text-[10.5px]">{config.verifyToken}</code>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="px-4 py-2 rounded-full text-xs font-medium text-[#667781] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  Fermer
                </button>
                <button
                  type="submit"
                  disabled={isSavingConfig}
                  className="px-5 py-2 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save size={14} />
                  <span>{isSavingConfig ? 'Enregistrement...' : 'Enregistrer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================
          SOFT INVITE PATIENT MODAL
      ========================================================= */}
      {showInviteModal && (
        <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div
            className={`rounded-3xl border shadow-2xl w-full max-w-md overflow-hidden ${
              isDark ? 'bg-[#111B21] border-[#222E35] text-[#E9EDEF]' : 'bg-white border-slate-200 text-[#111B21]'
            }`}
          >
            <div className={`px-6 py-4 flex items-center justify-between border-b ${isDark ? 'border-[#222E35] bg-[#202C33]' : 'border-slate-100 bg-[#F0F2F5]'}`}>
              <div className="flex items-center gap-2.5">
                <Calendar size={17} className="text-[#00A884]" />
                <h3 className="text-sm font-semibold">Inviter un patient (RDV WhatsApp)</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSendInvite} className="p-6 space-y-4">
              <div>
                <label className="text-[11px] font-medium text-[#667781] block mb-1">Nom du patient (optionnel)</label>
                <input
                  type="text"
                  value={invitePatientName}
                  onChange={e => setInvitePatientName(e.target.value)}
                  placeholder="Nom et prénom"
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs border outline-none ${
                    isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200 focus:border-[#00A884]'
                  }`}
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-[#667781] block mb-1">Numéro WhatsApp *</label>
                <input
                  type="tel"
                  required
                  value={invitePhone}
                  onChange={e => setInvitePhone(e.target.value)}
                  placeholder="Indicatif pays + numéro"
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-mono border outline-none ${
                    isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200 focus:border-[#00A884]'
                  }`}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-4 py-2 rounded-full text-xs font-medium text-[#667781] hover:bg-black/5 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSendingInvite}
                  className="px-5 py-2 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSendingInvite ? <RefreshCw size={13} className="animate-spin" /> : <Send size={13} />}
                  <span>{isSendingInvite ? 'Envoi...' : 'Envoyer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* =========================================================
          NEW CONVERSATION PICKER MODAL (PATIENTS / STAFF / PHONE)
      ========================================================= */}
      {showNewChatModal && (
        <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div
            className={`rounded-3xl border shadow-2xl w-full max-w-md max-h-[82vh] flex flex-col overflow-hidden ${
              isDark ? 'bg-[#111B21] border-[#222E35] text-[#E9EDEF]' : 'bg-white border-slate-200 text-[#111B21]'
            }`}
          >
            <div className={`px-5 py-4 flex items-center justify-between border-b ${isDark ? 'border-[#222E35] bg-[#202C33]' : 'border-slate-100 bg-[#F0F2F5]'}`}>
              <div className="flex items-center gap-2.5">
                <MessageSquarePlus size={17} className="text-[#00A884]" />
                <h3 className="wa-heading text-sm font-semibold">Nouvelle discussion WhatsApp</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNewChatModal(false)}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 space-y-3 border-b border-[#F0F2F5] dark:border-[#222E35]">
              <form
                onSubmit={e => {
                  e.preventDefault();
                  const clean = normalizePhoneDigits(newChatManualPhone);
                  if (!clean || clean.length < 8) {
                    notifyToast('Saisissez un numéro valide (ex: 681051123 ou +237681051123).', 'error');
                    return;
                  }
                  setSelectedPhone(clean);
                  setShowNewChatModal(false);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="tel"
                  value={newChatManualPhone}
                  onChange={e => setNewChatManualPhone(e.target.value)}
                  placeholder="Saisir un numéro direct (+237 6...)"
                  className={`flex-1 px-3.5 py-2 rounded-xl text-xs font-mono border outline-none ${
                    isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                  }`}
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold cursor-pointer shrink-0"
                >
                  Ouvrir
                </button>
              </form>

              <div className={`flex items-center gap-2 px-3 py-2 rounded-xl ${isDark ? 'bg-[#202C33]' : 'bg-[#F0F2F5]'}`}>
                <Search size={14} className="text-[#667781] shrink-0" />
                <input
                  type="text"
                  value={newChatSearch}
                  onChange={e => setNewChatSearch(e.target.value)}
                  placeholder="Rechercher un patient ou collaborateur..."
                  className="wa-search-input bg-transparent w-full text-xs outline-none"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
              {[
                ...patientsList
                  .map(p => ({
                    phone: normalizePhoneDigits(p.phone || p.telephone || p.contact),
                    name: p.name || `${p.firstName || ''} ${p.lastName || ''}`.trim(),
                    badge: 'Patient'
                  }))
                  .filter(x => x.phone.length >= 8),
                ...usersList
                  .map(u => ({
                    phone: normalizePhoneDigits(u.phone),
                    name: u.name || '',
                    badge: u.role || 'Personnel'
                  }))
                  .filter(x => x.phone.length >= 8)
              ]
                .filter((item, index, arr) => arr.findIndex(x => x.phone === item.phone) === index)
                .filter(item => {
                  if (!newChatSearch.trim()) return true;
                  const q = newChatSearch.toLowerCase().trim();
                  return item.name.toLowerCase().includes(q) || item.phone.includes(q) || item.badge.toLowerCase().includes(q);
                })
                .slice(0, 60)
                .map(c => (
                  <button
                    key={c.phone}
                    type="button"
                    onClick={() => {
                      setSelectedPhone(c.phone);
                      setShowNewChatModal(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                      isDark ? 'hover:bg-[#202C33]' : 'hover:bg-[#F5F6F6]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${getAvatarTone(c.name || c.phone)}`}>
                        {getInitials(c.name || c.phone)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium truncate">{c.name || `+${c.phone}`}</div>
                        <div className="text-[11px] text-[#667781] tabular-nums">+{c.phone}</div>
                      </div>
                    </div>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${isDark ? 'bg-[#202C33] text-[#8696A0]' : 'bg-[#F0F2F5] text-[#54656F]'}`}>
                      {c.badge}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          SEND APPROVED META TEMPLATE MODAL (OUTSIDE 24H WINDOW)
      ========================================================= */}
      {showQuickTemplateModal && activeThread && (
        <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div
            className={`rounded-3xl border shadow-2xl w-full max-w-md overflow-hidden ${
              isDark ? 'bg-[#111B21] border-[#222E35] text-[#E9EDEF]' : 'bg-white border-slate-200 text-[#111B21]'
            }`}
          >
            <div className={`px-5 py-4 flex items-center justify-between border-b ${isDark ? 'border-[#222E35] bg-[#202C33]' : 'border-slate-100 bg-[#F0F2F5]'}`}>
              <div className="flex items-center gap-2.5">
                <Sparkles size={17} className="text-[#00A884]" />
                <h3 className="wa-heading text-sm font-semibold">Envoyer un modèle Meta approuvé</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickTemplateModal(false)}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSendQuickTemplate} className="p-5 space-y-3.5">
              <div className="text-xs text-[#667781] dark:text-[#8696A0]">
                Destinataire : <strong className={isDark ? 'text-white' : 'text-[#111B21]'}>{activeThread.contactName}</strong> (+{activeThread.phone})
              </div>
              <div>
                <label className="text-[11px] font-medium text-[#667781] block mb-1">Modèle approuvé</label>
                <select
                  value={quickTemplateName}
                  onChange={e => {
                    const name = e.target.value;
                    setQuickTemplateName(name);
                    const found = approvedTemplates.find(t => t.name === name);
                    const bodyText = String(found?.components?.find((c: any) => c.type === 'BODY')?.text || '');
                    const vars = Array.from(bodyText.matchAll(/\{\{(\d+)\}\}/g)).map(m => Number(m[1]));
                    const count = vars.length > 0 ? Math.max(...vars) : 0;
                    const defaultName =
                      activeThread.contactName && !activeThread.contactName.startsWith('+')
                        ? activeThread.contactName
                        : 'Patient';
                    setQuickTemplateParams(Array.from({ length: count }, (_, idx) => (idx === 0 ? defaultName : '')));
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs border outline-none ${
                    isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                  }`}
                >
                  {approvedTemplates.map(t => (
                    <option key={t.id || t.name} value={t.name}>
                      {t.name} ({t.category} · {t.language})
                    </option>
                  ))}
                </select>
              </div>

              {quickTemplateParams.map((val, idx) => (
                <div key={idx}>
                  <label className="text-[11px] font-medium text-[#667781] block mb-1">Paramètre {'{{' + (idx + 1) + '}}'}</label>
                  <input
                    type="text"
                    required
                    value={val}
                    onChange={e => {
                      const next = [...quickTemplateParams];
                      next[idx] = e.target.value;
                      setQuickTemplateParams(next);
                    }}
                    placeholder={`Valeur {{${idx + 1}}}`}
                    className={`w-full px-3.5 py-2 rounded-xl text-xs border outline-none ${
                      isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-slate-200'
                    }`}
                  />
                </div>
              ))}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuickTemplateModal(false)}
                  className="px-4 py-2 rounded-full text-xs text-[#667781] hover:bg-black/5 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSendingTemplate}
                  className="px-5 py-2 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSendingTemplate ? <RefreshCw size={13} className="animate-spin" /> : <Send size={13} />}
                  <span>Envoyer</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================
          IMAGE LIGHTBOX VIEWER
      ========================================================= */}
      {lightboxImageUrl && (
        <div
          onClick={() => setLightboxImageUrl(null)}
          className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X size={20} />
          </button>
          <img
            src={lightboxImageUrl}
            alt="Aperçu agrandi"
            onClick={e => e.stopPropagation()}
            className="max-w-[92vw] max-h-[88vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}
    </div>
  );
};

export default WhatsAppAgentSettings;
