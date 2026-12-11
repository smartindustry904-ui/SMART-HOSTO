import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Megaphone,
  Send,
  Users,
  UserCheck,
  Search,
  Check,
  CheckCheck,
  Paperclip,
  Image as ImageIcon,
  FileText,
  Film,
  Mic,
  Square,
  Trash2,
  X,
  Plus,
  RefreshCw,
  Clock,
  AlertCircle,
  Sparkles,
  Upload,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Copy,
  CheckCircle2,
  Radio,
  ArrowLeft,
  Volume2
} from 'lucide-react';
import { User } from '../../types';
import { db } from '../../src/firebase';
import { getApiUrl } from '../../src/utils/apiConfig';
import { collection, onSnapshot, query, limit } from 'firebase/firestore';

export interface MetaTemplateSummary {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  components?: Array<any>;
  rejected_reason?: string;
}

export interface WhatsAppRecipientItem {
  phone: string;
  name: string;
  subtitle?: string;
  patientId?: string;
  source: 'PATIENT' | 'STAFF' | 'THREAD' | 'CUSTOM';
  active24h?: boolean;
}

interface WhatsAppCampaignsStudioProps {
  currentUser: User | null;
  usersList: User[];
  patientsList: Array<any>;
  threads: Array<any>;
  templates: MetaTemplateSummary[];
  onRefreshTemplates: () => Promise<void> | void;
  hospitalName: string;
  activeTenantId: string;
  primaryTenantId?: string;
  isDark: boolean;
  onClose?: () => void;
  notifyToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function normalizePhoneDigits(phone?: string): string {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 9 && digits.startsWith('6')) return `237${digits}`;
  return digits;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pickBestAudioMimeType(): { mimeType: string; ext: string } {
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

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Impossible de lire le fichier'));
    reader.readAsDataURL(file);
  });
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

export const WhatsAppCampaignsStudio: React.FC<WhatsAppCampaignsStudioProps> = ({
  currentUser,
  usersList,
  patientsList,
  threads,
  templates,
  onRefreshTemplates,
  hospitalName,
  activeTenantId,
  primaryTenantId,
  isDark,
  onClose,
  notifyToast
}) => {
  const [subTab, setSubTab] = useState<'COMPOSE' | 'HISTORY' | 'TEMPLATES'>('COMPOSE');

  // Campaign live history & opt-outs from Firestore
  const [campaigns, setCampaigns] = useState<Array<any>>([]);
  const [optedOutPhones, setOptedOutPhones] = useState<Set<string>>(new Set());
  const [expandedCampaignId, setExpandedCampaignId] = useState<string | null>(null);

  // Audience state
  const [audienceSource, setAudienceSource] = useState<'PATIENTS' | 'THREADS' | 'STAFF' | 'CUSTOM'>('PATIENTS');
  const [audienceSearch, setAudienceSearch] = useState('');
  const [selectedPhones, setSelectedPhones] = useState<Set<string>>(new Set());
  const [customNumbersRaw, setCustomNumbersRaw] = useState('');

  // Compose state
  const [campaignName, setCampaignName] = useState('');
  const [campaignCategory, setCampaignCategory] = useState<'ADVERT' | 'HEALTH_CAMPAIGN' | 'ANNOUNCEMENT' | 'REMINDER'>('ADVERT');
  const [deliveryMode, setDeliveryMode] = useState<'DIRECT' | 'TEMPLATE'>('DIRECT');
  const [messageText, setMessageText] = useState('');
  const [autoTemplateFallback, setAutoTemplateFallback] = useState(true);

  // Template mode state
  const approvedTemplates = useMemo(
    () => templates.filter(t => String(t.status || '').toUpperCase() === 'APPROVED'),
    [templates]
  );
  const [selectedTemplateName, setSelectedTemplateName] = useState('');
  const [templateParams, setTemplateParams] = useState<string[]>([]);

  // Media / Voice attachment state for Campaign
  const [stagedMedia, setStagedMedia] = useState<{
    base64: string;
    mimeType: string;
    filename: string;
    mediaType: 'image' | 'document' | 'audio' | 'video';
    size: number;
    previewUrl?: string;
    durationSec?: number;
  } | null>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);

  // Voice recording inside Campaign studio
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordDurationRef = useRef(0);

  // Launch state
  const [isLaunching, setIsLaunching] = useState(false);

  // New Meta Template Creator state
  const [showCreateTemplate, setShowCreateTemplate] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplCategory, setNewTplCategory] = useState<'MARKETING' | 'UTILITY'>('MARKETING');
  const [newTplLang, setNewTplLang] = useState('fr');
  const [newTplHeader, setNewTplHeader] = useState('');
  const [newTplBody, setNewTplBody] = useState(
    'Bonjour {{1}},\n\nDécouvrez notre campagne spéciale {{2}} au sein de notre établissement.\n\nRépondez à ce message pour prendre rendez-vous ou obtenir plus d’informations.'
  );
  const [newTplFooter, setNewTplFooter] = useState('Répondez STOP pour vous désinscrire');
  const [newTplCtaLabel, setNewTplCtaLabel] = useState('');
  const [newTplCtaUrl, setNewTplCtaUrl] = useState('');
  const [isCreatingTemplate, setIsCreatingTemplate] = useState(false);
  const [isRefreshingTemplates, setIsRefreshingTemplates] = useState(false);

  // Subscribe to Firestore whatsapp_campaigns & whatsapp_optouts (strictly scoped to active hospital)
  useEffect(() => {
    const cleanActiveTid = activeTenantId && activeTenantId !== 'ALL' ? String(activeTenantId).trim() : '';
    const cleanPrimaryTid = String(primaryTenantId || '').trim();
    const unsubCampaigns = onSnapshot(
      query(collection(db, 'whatsapp_campaigns'), limit(60)),
      snap => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as any) }))
          .filter(item => {
            if (!cleanActiveTid) return true;
            const itemTid = String(item.tenantId || '').trim();
            if (itemTid) return itemTid === cleanActiveTid;
            return cleanPrimaryTid ? cleanActiveTid === cleanPrimaryTid : cleanActiveTid === 'default_hospital';
          })
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setCampaigns(list);
      },
      () => {}
    );

    const unsubOptouts = onSnapshot(
      collection(db, 'whatsapp_optouts'),
      snap => {
        const s = new Set<string>();
        snap.docs.forEach(d => {
          const data = d.data() as any;
          if (data?.optedOut) {
            const p = normalizePhoneDigits(data.phone || d.id);
            if (p) s.add(p);
          }
        });
        setOptedOutPhones(s);
      },
      () => {}
    );

    return () => {
      unsubCampaigns();
      unsubOptouts();
    };
  }, [activeTenantId, primaryTenantId]);

  // Auto-select first approved template when switching to TEMPLATE mode
  useEffect(() => {
    if (!selectedTemplateName && approvedTemplates.length > 0) {
      const preferred =
        approvedTemplates.find(t => t.category === 'MARKETING') ||
        approvedTemplates.find(t => t.name === 'smarthosto_notification') ||
        approvedTemplates[0];
      if (preferred) setSelectedTemplateName(preferred.name);
    }
  }, [approvedTemplates, selectedTemplateName]);

  const activeTemplateObj = useMemo(
    () => approvedTemplates.find(t => t.name === selectedTemplateName) || null,
    [approvedTemplates, selectedTemplateName]
  );

  // Sync parameter input slots whenever selected template changes
  const activeTemplateBodyText = useMemo(() => {
    const bodyComp = activeTemplateObj?.components?.find((c: any) => c.type === 'BODY');
    return String(bodyComp?.text || '');
  }, [activeTemplateObj]);

  const activeTemplateVarCount = useMemo(() => {
    const matches = Array.from(activeTemplateBodyText.matchAll(/\{\{(\d+)\}\}/g)).map(m => Number(m[1]));
    return matches.length > 0 ? Math.max(...matches) : 0;
  }, [activeTemplateBodyText]);

  useEffect(() => {
    if (activeTemplateVarCount > 0) {
      setTemplateParams(prev => {
        const next = Array.from({ length: activeTemplateVarCount }, (_, idx) => {
          if (prev[idx] !== undefined && prev[idx] !== '') return prev[idx];
          if (idx === 0) return '{{nom}}';
          return '';
        });
        return next;
      });
    } else {
      setTemplateParams([]);
    }
  }, [activeTemplateVarCount, selectedTemplateName]);

  // Build deduplicated recipient pools
  const active24hSet = useMemo(() => {
    const cutoff = Date.now() - 23.8 * 60 * 60 * 1000;
    const set = new Set<string>();
    threads.forEach(t => {
      if (t.lastInboundAt && new Date(t.lastInboundAt).getTime() >= cutoff) {
        set.add(t.phone);
      } else if (t.lastDirection === 'INBOUND' && t.lastTimestamp && new Date(t.lastTimestamp).getTime() >= cutoff) {
        set.add(t.phone);
      }
    });
    return set;
  }, [threads]);

  const patientRecipients = useMemo<WhatsAppRecipientItem[]>(() => {
    const map = new Map<string, WhatsAppRecipientItem>();
    patientsList.forEach(p => {
      const phone = normalizePhoneDigits(p.phone || p.telephone || p.contact);
      if (!phone || phone.length < 8) return;
      if (!map.has(phone)) {
        const fullName =
          p.name ||
          `${p.firstName || ''} ${p.lastName || ''}`.trim() ||
          `+${phone}`;
        map.set(phone, {
          phone,
          name: fullName,
          subtitle: p.dmeId || p.patientId || 'Patient',
          patientId: p.id || p.patientId,
          source: 'PATIENT',
          active24h: active24hSet.has(phone)
        });
      }
    });
    return Array.from(map.values());
  }, [patientsList, active24hSet]);

  const threadRecipients = useMemo<WhatsAppRecipientItem[]>(() => {
    return threads
      .filter(t => t.phone && t.phone.length >= 8)
      .map(t => ({
        phone: t.phone,
        name: t.contactName || `+${t.phone}`,
        subtitle: t.isStaff ? t.staffRole || 'Personnel' : 'Contact WhatsApp',
        source: 'THREAD' as const,
        active24h: active24hSet.has(t.phone)
      }));
  }, [threads, active24hSet]);

  const staffRecipients = useMemo<WhatsAppRecipientItem[]>(() => {
    const map = new Map<string, WhatsAppRecipientItem>();
    usersList.forEach(u => {
      const phone = normalizePhoneDigits(u.phone);
      if (!phone || phone.length < 8) return;
      if (!map.has(phone)) {
        map.set(phone, {
          phone,
          name: u.name || `+${phone}`,
          subtitle: u.role || 'Personnel',
          source: 'STAFF',
          active24h: active24hSet.has(phone)
        });
      }
    });
    return Array.from(map.values());
  }, [usersList, active24hSet]);

  const parsedCustomRecipients = useMemo<WhatsAppRecipientItem[]>(() => {
    if (!customNumbersRaw.trim()) return [];
    const lines = customNumbersRaw
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    const map = new Map<string, WhatsAppRecipientItem>();
    lines.forEach(line => {
      // Accept "Name, +2376..." or "Name; 6..." or just "+2376..."
      const parts = line.split(/[,;\t]+/).map(s => s.trim()).filter(Boolean);
      let rawPhone = '';
      let rawName = '';
      if (parts.length >= 2) {
        const p0Digits = normalizePhoneDigits(parts[0]);
        const p1Digits = normalizePhoneDigits(parts[1]);
        if (p1Digits.length >= 8) {
          rawName = parts[0];
          rawPhone = p1Digits;
        } else if (p0Digits.length >= 8) {
          rawPhone = p0Digits;
          rawName = parts[1];
        }
      } else {
        rawPhone = normalizePhoneDigits(line);
      }
      if (rawPhone && rawPhone.length >= 8 && !map.has(rawPhone)) {
        map.set(rawPhone, {
          phone: rawPhone,
          name: rawName || `+${rawPhone}`,
          subtitle: 'Import manuel',
          source: 'CUSTOM',
          active24h: active24hSet.has(rawPhone)
        });
      }
    });
    return Array.from(map.values());
  }, [customNumbersRaw, active24hSet]);

  // All known contacts lookup map (for name enrichment when launching)
  const allContactsLookup = useMemo(() => {
    const map = new Map<string, WhatsAppRecipientItem>();
    [...patientRecipients, ...staffRecipients, ...threadRecipients, ...parsedCustomRecipients].forEach(c => {
      if (!map.has(c.phone)) map.set(c.phone, c);
    });
    return map;
  }, [patientRecipients, staffRecipients, threadRecipients, parsedCustomRecipients]);

  const visiblePool = useMemo(() => {
    const src =
      audienceSource === 'PATIENTS'
        ? patientRecipients
        : audienceSource === 'THREADS'
        ? threadRecipients
        : audienceSource === 'STAFF'
        ? staffRecipients
        : parsedCustomRecipients;
    if (!audienceSearch.trim()) return src;
    const q = audienceSearch.toLowerCase().trim();
    return src.filter(
      item =>
        item.name.toLowerCase().includes(q) ||
        item.phone.includes(q) ||
        String(item.subtitle || '').toLowerCase().includes(q)
    );
  }, [audienceSource, patientRecipients, threadRecipients, staffRecipients, parsedCustomRecipients, audienceSearch]);

  const togglePhone = (phone: string) => {
    setSelectedPhones(prev => {
      const next = new Set(prev);
      if (next.has(phone)) next.delete(phone);
      else next.add(phone);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedPhones(prev => {
      const next = new Set(prev);
      visiblePool.forEach(item => {
        if (!optedOutPhones.has(item.phone)) next.add(item.phone);
      });
      return next;
    });
  };

  const clearSelection = () => setSelectedPhones(new Set());

  const addCustomToSelection = () => {
    if (parsedCustomRecipients.length === 0) {
      notifyToast('Aucun numéro valide détecté (ex: 681051123 ou Nom, +237681051123).', 'error');
      return;
    }
    setSelectedPhones(prev => {
      const next = new Set(prev);
      parsedCustomRecipients.forEach(r => {
        if (!optedOutPhones.has(r.phone)) next.add(r.phone);
      });
      return next;
    });
    notifyToast(`${parsedCustomRecipients.length} contact(s) ajouté(s) à la diffusion.`);
  };

  // Handle campaign file attachment
  const handlePickMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      notifyToast('Fichier trop volumineux (limite 20 Mo).', 'error');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      const mime = file.type || 'application/octet-stream';
      const mediaType: 'image' | 'document' | 'audio' | 'video' =
        mime.startsWith('image/') ? 'image' :
        mime.startsWith('video/') ? 'video' :
        mime.startsWith('audio/') ? 'audio' :
        'document';

      if (stagedMedia?.previewUrl) URL.revokeObjectURL(stagedMedia.previewUrl);
      const previewUrl = (mediaType === 'image' || mediaType === 'audio' || mediaType === 'video')
        ? URL.createObjectURL(file)
        : undefined;

      setStagedMedia({
        base64,
        mimeType: mime,
        filename: file.name,
        mediaType,
        size: file.size,
        previewUrl
      });
    } catch {
      notifyToast('Impossible de charger le fichier.', 'error');
    }
  };

  const clearStagedMedia = () => {
    if (stagedMedia?.previewUrl) URL.revokeObjectURL(stagedMedia.previewUrl);
    setStagedMedia(null);
  };

  // Campaign Voice Note recorder
  const startCampaignRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const picked = pickBestAudioMimeType();
      const recorder = picked.mimeType
        ? new MediaRecorder(stream, { mimeType: picked.mimeType })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recordDurationRef.current = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        recordStreamRef.current = null;
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || picked.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        const base64 = await readFileAsBase64(blob);
        const previewUrl = URL.createObjectURL(blob);
        const ext = (recorder.mimeType || picked.mimeType).includes('ogg')
          ? 'ogg'
          : (recorder.mimeType || picked.mimeType).includes('mp4')
          ? 'm4a'
          : 'webm';
        setStagedMedia({
          base64,
          mimeType: recorder.mimeType || picked.mimeType || 'audio/webm',
          filename: `campagne_vocale_${Date.now()}.${ext}`,
          mediaType: 'audio',
          size: blob.size,
          previewUrl,
          durationSec: Math.max(1, recordDurationRef.current)
        });
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        recordDurationRef.current += 1;
        setRecordSeconds(recordDurationRef.current);
      }, 1000);
    } catch {
      notifyToast("Accès au microphone refusé ou indisponible.", 'error');
    }
  };

  const stopCampaignRecording = (discard = false) => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    setIsRecording(false);
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      if (discard) {
        rec.onstop = () => {
          recordStreamRef.current?.getTracks().forEach(t => t.stop());
          recordStreamRef.current = null;
        };
      }
      rec.stop();
    } else {
      recordStreamRef.current?.getTracks().forEach(t => t.stop());
      recordStreamRef.current = null;
    }
  };

  // Cleanup recorder on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      recordStreamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, []);

  // Build final preview text
  const previewMessageText = useMemo(() => {
    const sampleReplace = (str: string) =>
      String(str || '')
        .replace(/\{\{\s*nom\s*\}\}|\{\s*nom\s*\}/gi, 'Mme Marie Ngono')
        .replace(/\{\{\s*hopital\s*\}\}|\{\s*hopital\s*\}/gi, hospitalName || 'SMART-HOSTO');

    if (deliveryMode === 'TEMPLATE' && activeTemplateObj) {
      let body = activeTemplateBodyText;
      templateParams.forEach((val, idx) => {
        body = body.replace(new RegExp(`\\{\\{${idx + 1}\\}\\}`, 'g'), sampleReplace(val || `{{${idx + 1}}}`));
      });
      return body;
    }
    return sampleReplace(messageText);
  }, [deliveryMode, activeTemplateObj, activeTemplateBodyText, templateParams, messageText, hospitalName]);

  // Launch broadcast campaign
  const handleLaunchCampaign = async () => {
    const recipientList = Array.from(selectedPhones)
      .filter(p => !optedOutPhones.has(p))
      .map(phone => {
        const info = allContactsLookup.get(phone);
        return {
          phone,
          name: info?.name || '',
          patientId: info?.patientId
        };
      });

    if (recipientList.length === 0) {
      notifyToast('Sélectionnez au moins un destinataire.', 'error');
      return;
    }

    if (deliveryMode === 'TEMPLATE' && !selectedTemplateName) {
      notifyToast('Choisissez un modèle Meta approuvé.', 'error');
      return;
    }

    if (deliveryMode === 'DIRECT' && !messageText.trim() && !stagedMedia) {
      notifyToast('Saisissez un message ou joignez un média / une note vocale.', 'error');
      return;
    }

    setIsLaunching(true);
    try {
      const payload: any = {
        name:
          campaignName.trim() ||
          (campaignCategory === 'ADVERT'
            ? `Publicité ${new Date().toLocaleDateString('fr-FR')}`
            : `Campagne ${new Date().toLocaleDateString('fr-FR')}`),
        category: campaignCategory,
        mode: deliveryMode,
        message: messageText.trim(),
        autoTemplateFallback,
        recipients: recipientList,
        createdBy: currentUser?.name || 'Administrateur',
        tenantId: activeTenantId
      };

      if (deliveryMode === 'TEMPLATE') {
        payload.templateName = selectedTemplateName;
        payload.templateLanguage = activeTemplateObj?.language || 'fr';
        payload.templateBodyParams = templateParams;
      }

      if (stagedMedia) {
        payload.media = {
          base64: stagedMedia.base64,
          mimeType: stagedMedia.mimeType,
          filename: stagedMedia.filename,
          mediaType: stagedMedia.mediaType,
          durationSec: stagedMedia.durationSec
        };
      }

      const res = await fetch(getApiUrl('/api/whatsapp/campaigns/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        notifyToast(data.message || `Campagne lancée vers ${recipientList.length} contact(s).`);
        setExpandedCampaignId(data.campaignId || null);
        setSubTab('HISTORY');
        setCampaignName('');
        setMessageText('');
        clearStagedMedia();
      } else {
        notifyToast(data?.message || 'Impossible de lancer la diffusion.', 'error');
      }
    } catch {
      notifyToast('Erreur réseau lors du lancement de la campagne.', 'error');
    } finally {
      setIsLaunching(false);
    }
  };

  // Create Meta Marketing/Utility template
  const handleCreateMetaTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTplName.trim() || !newTplBody.trim()) {
      notifyToast('Nom et corps du modèle obligatoires.', 'error');
      return;
    }
    setIsCreatingTemplate(true);
    try {
      const res = await fetch(getApiUrl('/api/whatsapp/templates/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newTplName.trim(),
          category: newTplCategory,
          language: newTplLang,
          headerText: newTplHeader.trim() || undefined,
          bodyText: newTplBody.trim(),
          footerText: newTplFooter.trim() || undefined,
          ctaButtonText: newTplCtaLabel.trim() || undefined,
          ctaButtonUrl: newTplCtaUrl.trim() || undefined,
          tenantId: activeTenantId && activeTenantId !== 'ALL' ? activeTenantId : undefined
        })
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success) {
        notifyToast(data.message || 'Modèle soumis à Meta pour validation.');
        setShowCreateTemplate(false);
        setNewTplName('');
        setNewTplHeader('');
        setNewTplCtaLabel('');
        setNewTplCtaUrl('');
        await onRefreshTemplates();
      } else {
        notifyToast(data?.message || 'Erreur lors de la création du modèle Meta.', 'error');
      }
    } catch {
      notifyToast('Erreur réseau.', 'error');
    } finally {
      setIsCreatingTemplate(false);
    }
  };

  const handleRefreshTemplatesClick = async () => {
    setIsRefreshingTemplates(true);
    try {
      await onRefreshTemplates();
      notifyToast('Modèles Meta synchronisés.', 'info');
    } finally {
      setIsRefreshingTemplates(false);
    }
  };

  const handleRetryFailedCampaign = (camp: any) => {
    const failedPhones = (camp.results || [])
      .filter((r: any) => r.status === 'FAILED' || r.metaStatus === 'failed')
      .map((r: any) => normalizePhoneDigits(r.phone))
      .filter(Boolean);
    if (failedPhones.length === 0) {
      notifyToast('Aucun échec à relancer sur cette campagne.', 'info');
      return;
    }
    setSelectedPhones(new Set(failedPhones));
    setCampaignName(`${camp.name} (Relance)`);
    if (camp.messagePreview) setMessageText(camp.messagePreview);
    if (camp.mode === 'TEMPLATE' && camp.templateName) {
      setDeliveryMode('TEMPLATE');
      setSelectedTemplateName(camp.templateName);
    } else {
      setDeliveryMode('DIRECT');
    }
    setSubTab('COMPOSE');
    notifyToast(`${failedPhones.length} destinataire(s) en échec pré-sélectionné(s).`, 'info');
  };

  const selectedCount = selectedPhones.size;
  const selectedIn24hCount = useMemo(() => {
    let n = 0;
    selectedPhones.forEach(p => {
      if (active24hSet.has(p)) n += 1;
    });
    return n;
  }, [selectedPhones, active24hSet]);

  return (
    <div className={`flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-hidden ${isDark ? 'bg-[#0B141A] text-[#E9EDEF]' : 'bg-[#F6F8F9] text-[#111B21]'}`}>
      {/* Studio Top Bar */}
      <div
        className={`px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5 border-b shrink-0 ${
          isDark ? 'bg-[#202C33] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Retour aux discussions"
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                isDark ? 'text-[#AEBAC1] hover:bg-white/10' : 'text-[#54656F] hover:bg-black/5'
              }`}
            >
              <ArrowLeft size={17} />
            </button>
          )}
          <div className="w-9 h-9 rounded-full bg-[#00A884]/15 text-[#00A884] flex items-center justify-center shrink-0">
            <Megaphone size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="wa-heading text-[15px] font-semibold leading-tight truncate">
              Diffusions & Campagnes WhatsApp
            </h2>
            <p className="text-[11.5px] text-[#667781] dark:text-[#8696A0] truncate">
              Publicités, campagnes santé, affiches, PDF et notes vocales en masse
            </p>
          </div>
        </div>

        {/* Clean Soft Studio Tabs */}
        <div className={`flex items-center gap-1 p-1 rounded-full ${isDark ? 'bg-[#111B21]' : 'bg-[#F0F2F5]'}`}>
          {[
            { id: 'COMPOSE', label: 'Nouvelle diffusion', icon: Send },
            { id: 'HISTORY', label: `Historique (${campaigns.length})`, icon: Radio },
            { id: 'TEMPLATES', label: `Modèles Meta (${approvedTemplates.length})`, icon: Sparkles }
          ].map(tab => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as any)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#00A884] text-white shadow-xs'
                    : isDark
                    ? 'text-[#8696A0] hover:text-[#E9EDEF]'
                    : 'text-[#54656F] hover:text-[#111B21]'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* =========================================================
          SUB-VIEW 1: COMPOSE & LAUNCH CAMPAIGN
      ========================================================= */}
      {subTab === 'COMPOSE' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 custom-scrollbar">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 max-w-[1380px] mx-auto">
            {/* LEFT COLUMN: AUDIENCE PICKER */}
            <div
              className={`xl:col-span-5 rounded-2xl border flex flex-col overflow-hidden max-h-[640px] ${
                isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
              }`}
            >
              <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${isDark ? 'border-[#222E35]' : 'border-[#F0F2F5]'}`}>
                <div>
                  <h3 className="wa-heading text-[13.5px] font-semibold flex items-center gap-1.5">
                    <Users size={15} className="text-[#00A884]" />
                    <span>1. Audience & Destinataires</span>
                  </h3>
                  <p className="text-[11px] text-[#667781] dark:text-[#8696A0] mt-0.5 tabular-nums">
                    {selectedCount} sélectionné(s) · {selectedIn24hCount} actif(s) 24h
                    {optedOutPhones.size > 0 ? ` · ${optedOutPhones.size} STOP exclus` : ''}
                  </p>
                </div>
                {selectedCount > 0 && (
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="text-[11px] font-medium text-rose-500 hover:underline cursor-pointer shrink-0"
                  >
                    Tout effacer
                  </button>
                )}
              </div>

              {/* Source Filter Pills */}
              <div className="px-3 pt-2.5 pb-2 space-y-2 border-b border-[#F0F2F5] dark:border-[#222E35]">
                <div className="flex items-center gap-1 overflow-x-auto scrollbar-hide">
                  {[
                    { id: 'PATIENTS', label: `Patients (${patientRecipients.length})` },
                    { id: 'THREADS', label: `WhatsApp (${threadRecipients.length})` },
                    { id: 'STAFF', label: `Personnel (${staffRecipients.length})` },
                    { id: 'CUSTOM', label: 'Importer liste' }
                  ].map(src => (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => setAudienceSource(src.id as any)}
                      className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        audienceSource === src.id
                          ? 'bg-[#E7FCE3] text-[#008069] dark:bg-[#0A332C] dark:text-[#25D366]'
                          : isDark
                          ? 'bg-[#202C33] text-[#8696A0] hover:bg-[#2A3942]'
                          : 'bg-[#F0F2F5] text-[#54656F] hover:bg-[#E9EDEF]'
                      }`}
                    >
                      {src.label}
                    </button>
                  ))}
                </div>

                {audienceSource !== 'CUSTOM' && (
                  <div className="flex items-center gap-2">
                    <div
                      className={`flex-1 flex items-center gap-2 px-3 py-1.5 rounded-xl ${
                        isDark ? 'bg-[#202C33]' : 'bg-[#F0F2F5]'
                      }`}
                    >
                      <Search size={14} className="text-[#667781] shrink-0" />
                      <input
                        type="text"
                        value={audienceSearch}
                        onChange={e => setAudienceSearch(e.target.value)}
                        placeholder="Filtrer par nom ou numéro..."
                        className="wa-search-input bg-transparent w-full min-w-0 text-xs outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-[#00A884]/12 text-[#008069] dark:text-[#25D366] hover:bg-[#00A884]/20 whitespace-nowrap cursor-pointer shrink-0"
                    >
                      Tout cocher
                    </button>
                  </div>
                )}
              </div>

              {/* Contacts Checklist or Custom Paste */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar min-h-[260px]">
                {audienceSource === 'CUSTOM' ? (
                  <div className="p-2 space-y-2.5">
                    <p className="text-xs text-[#667781] dark:text-[#8696A0] leading-relaxed">
                      Collez un numéro par ligne, ou <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10">Nom, Numéro</code> (indicatif +237 ajouté automatiquement pour les numéros à 9 chiffres) :
                    </p>
                    <textarea
                      rows={8}
                      value={customNumbersRaw}
                      onChange={e => setCustomNumbersRaw(e.target.value)}
                      placeholder={'Marie Ngono, +237681051123\nJean Mbarga, 699123456\n+237677001122'}
                      className={`w-full p-3 rounded-xl text-xs font-mono border outline-none resize-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942] text-[#E9EDEF]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#667781] tabular-nums">
                        {parsedCustomRecipients.length} numéro(s) valide(s) détecté(s)
                      </span>
                      <button
                        type="button"
                        onClick={addCustomToSelection}
                        className="px-3.5 py-1.5 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus size={13} />
                        <span>Ajouter à la sélection</span>
                      </button>
                    </div>
                  </div>
                ) : visiblePool.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#667781]">
                    Aucun contact avec numéro WhatsApp dans cette liste.
                  </div>
                ) : (
                  visiblePool.map(item => {
                    const isChecked = selectedPhones.has(item.phone);
                    const isOptOut = optedOutPhones.has(item.phone);
                    return (
                      <button
                        key={item.phone}
                        type="button"
                        disabled={isOptOut}
                        onClick={() => togglePhone(item.phone)}
                        className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors ${
                          isOptOut
                            ? 'opacity-45 cursor-not-allowed'
                            : isChecked
                            ? isDark
                              ? 'bg-[#0A332C]/80 cursor-pointer'
                              : 'bg-[#E7FCE3]/70 cursor-pointer'
                            : isDark
                            ? 'hover:bg-[#202C33] cursor-pointer'
                            : 'hover:bg-[#F5F6F6] cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-4.5 h-4.5 w-[18px] h-[18px] rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                              isChecked
                                ? 'bg-[#00A884] border-[#00A884] text-white'
                                : isDark
                                ? 'border-[#3B4A54]'
                                : 'border-[#CBD5E1]'
                            }`}
                          >
                            {isChecked && <Check size={12} />}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium truncate">{item.name}</div>
                            <div className="text-[11px] text-[#667781] dark:text-[#8696A0] tabular-nums truncate">
                              +{item.phone} {item.subtitle ? `· ${item.subtitle}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isOptOut ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-500 font-medium">
                              STOP
                            </span>
                          ) : item.active24h ? (
                            <span
                              title="Conversation active < 24h (médias & voix directs)"
                              className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#00A884]/15 text-[#008069] dark:text-[#25D366] font-medium"
                            >
                              24h
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: CAMPAIGN COMPOSER + LIVE PREVIEW */}
            <div className="xl:col-span-7 space-y-4 min-w-0">
              <div
                className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${
                  isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="wa-heading text-[13.5px] font-semibold">
                    2. Contenu de la Campagne / Publicité
                  </h3>
                  <div className="flex items-center gap-1 flex-wrap">
                    {[
                      { id: 'ADVERT', label: 'Publicité / Offre' },
                      { id: 'HEALTH_CAMPAIGN', label: 'Campagne Santé' },
                      { id: 'ANNOUNCEMENT', label: 'Annonce' },
                      { id: 'REMINDER', label: 'Rappel' }
                    ].map(cat => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCampaignCategory(cat.id as any)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                          campaignCategory === cat.id
                            ? 'bg-[#00A884] text-white'
                            : isDark
                            ? 'bg-[#202C33] text-[#8696A0]'
                            : 'bg-[#F0F2F5] text-[#54656F]'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Campaign Name + Mode Switch */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">
                      Nom de la campagne
                    </label>
                    <input
                      type="text"
                      value={campaignName}
                      onChange={e => setCampaignName(e.target.value)}
                      placeholder="Ex: Offre Bilan Complet -20% Décembre"
                      className={`w-full px-3.5 py-2 rounded-xl text-[13px] border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">
                      Mode d'envoi WhatsApp
                    </label>
                    <div className={`grid grid-cols-2 p-1 rounded-xl ${isDark ? 'bg-[#202C33]' : 'bg-[#F0F2F5]'}`}>
                      <button
                        type="button"
                        onClick={() => setDeliveryMode('DIRECT')}
                        className={`py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                          deliveryMode === 'DIRECT'
                            ? isDark
                              ? 'bg-[#2A3942] text-white shadow-xs'
                              : 'bg-white text-[#111B21] shadow-xs'
                            : 'text-[#667781]'
                        }`}
                      >
                        Média / Voix / Libre
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeliveryMode('TEMPLATE')}
                        className={`py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                          deliveryMode === 'TEMPLATE'
                            ? isDark
                              ? 'bg-[#2A3942] text-white shadow-xs'
                              : 'bg-white text-[#111B21] shadow-xs'
                            : 'text-[#667781]'
                        }`}
                      >
                        Modèle Meta
                      </button>
                    </div>
                  </div>
                </div>

                {/* MODE A: DIRECT RICH MEDIA / VOICE / TEXT */}
                {deliveryMode === 'DIRECT' ? (
                  <div className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-[11px] font-medium text-[#667781]">
                          Message ou légende de la publicité
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setMessageText(prev => `${prev}${prev ? ' ' : ''}{{nom}}`)}
                            className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[#00A884]/12 text-[#008069] dark:text-[#25D366] hover:bg-[#00A884]/20 cursor-pointer"
                          >
                            + {'{{nom}}'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setMessageText(prev => `${prev}${prev ? ' ' : ''}{{hopital}}`)}
                            className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[#00A884]/12 text-[#008069] dark:text-[#25D366] hover:bg-[#00A884]/20 cursor-pointer"
                          >
                            + {'{{hopital}}'}
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={4}
                        value={messageText}
                        onChange={e => setMessageText(e.target.value)}
                        placeholder="Bonjour {{nom}} ! Profitez de notre campagne de dépistage gratuit cette semaine chez {{hopital}}..."
                        className={`w-full px-3.5 py-2.5 rounded-xl text-[13px] leading-relaxed border outline-none resize-none ${
                          isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                        }`}
                      />
                    </div>

                    {/* Attachment & Voice Note Bar */}
                    <div className="space-y-2">
                      <input
                        ref={mediaInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,video/mp4,video/3gpp,audio/mpeg,audio/mp4,audio/ogg,audio/aac"
                        onChange={handlePickMedia}
                        className="hidden"
                      />

                      {!stagedMedia && !isRecording && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => mediaInputRef.current?.click()}
                            className={`px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isDark
                                ? 'bg-[#202C33] border-[#2A3942] hover:bg-[#2A3942]'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-[#F0F2F5]'
                            }`}
                          >
                            <Paperclip size={14} className="text-[#00A884]" />
                            <span>Joindre affiche, PDF, vidéo ou audio</span>
                          </button>

                          <button
                            type="button"
                            onClick={startCampaignRecording}
                            className={`px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isDark
                                ? 'bg-[#202C33] border-[#2A3942] hover:bg-[#2A3942]'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-[#F0F2F5]'
                            }`}
                          >
                            <Mic size={14} className="text-rose-500" />
                            <span>Enregistrer une note vocale</span>
                          </button>
                        </div>
                      )}

                      {isRecording && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                            <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              Enregistrement vocal en cours...
                            </span>
                            <span className="text-xs font-semibold tabular-nums">
                              {formatTimer(recordSeconds)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => stopCampaignRecording(true)}
                              className="p-1.5 rounded-full text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                              title="Annuler"
                            >
                              <Trash2 size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => stopCampaignRecording(false)}
                              className="px-3 py-1 rounded-full bg-[#00A884] text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
                            >
                              <Square size={11} />
                              <span>Terminer</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {stagedMedia && (
                        <div
                          className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                            isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            {stagedMedia.mediaType === 'image' && stagedMedia.previewUrl ? (
                              <img
                                src={stagedMedia.previewUrl}
                                alt={stagedMedia.filename}
                                className="w-12 h-12 rounded-lg object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-xl bg-[#00A884]/15 text-[#00A884] flex items-center justify-center shrink-0">
                                {stagedMedia.mediaType === 'audio' ? (
                                  <Volume2 size={18} />
                                ) : stagedMedia.mediaType === 'video' ? (
                                  <Film size={18} />
                                ) : (
                                  <FileText size={18} />
                                )}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium truncate">{stagedMedia.filename}</div>
                              <div className="text-[11px] text-[#667781] tabular-nums">
                                {stagedMedia.mediaType.toUpperCase()} · {formatBytes(stagedMedia.size)}
                                {stagedMedia.durationSec ? ` · ${formatTimer(stagedMedia.durationSec)}` : ''}
                              </div>
                              {stagedMedia.mediaType === 'audio' && stagedMedia.previewUrl && (
                                <audio controls src={stagedMedia.previewUrl} className="mt-1.5 h-8 w-full max-w-[260px]" />
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={clearStagedMedia}
                            className="p-1.5 rounded-full text-[#667781] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
                            title="Retirer"
                          >
                            <X size={15} />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Smart 24h fallback toggle */}
                    <label
                      className={`flex items-start justify-between gap-3 p-3 rounded-xl border cursor-pointer ${
                        isDark ? 'bg-[#202C33]/50 border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E9EDEF]'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-medium">
                          Relais automatique par modèle Meta approuvé (contacts hors 24h)
                        </div>
                        <div className="text-[11px] text-[#667781] dark:text-[#8696A0] mt-0.5">
                          Les contacts actifs (&lt;24h) reçoivent directement l'affiche, le PDF ou la note vocale ; les autres reçoivent votre modèle Meta approuvé pour garantir la réception.
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={autoTemplateFallback}
                        onChange={e => setAutoTemplateFallback(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded text-[#00A884] shrink-0"
                      />
                    </label>
                  </div>
                ) : (
                  /* MODE B: APPROVED META TEMPLATE */
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-medium text-[#667781]">
                        Modèle Meta approuvé (délivrabilité 100% hors fenêtre 24h)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSubTab('TEMPLATES');
                          setShowCreateTemplate(true);
                        }}
                        className="text-[11px] font-medium text-[#008069] dark:text-[#25D366] hover:underline cursor-pointer"
                      >
                        + Créer un modèle publicité
                      </button>
                    </div>
                    <select
                      value={selectedTemplateName}
                      onChange={e => setSelectedTemplateName(e.target.value)}
                      className={`w-full px-3.5 py-2.5 rounded-xl text-[13px] border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      {approvedTemplates.length === 0 && (
                        <option value="">Aucun modèle approuvé synchronisé</option>
                      )}
                      {approvedTemplates.map(t => (
                        <option key={t.id || t.name} value={t.name}>
                          {t.name} ({t.category} · {t.language})
                        </option>
                      ))}
                    </select>

                    {activeTemplateVarCount > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {templateParams.map((val, idx) => (
                          <div key={idx}>
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-[11px] text-[#667781]">Variable {'{{' + (idx + 1) + '}}'}</label>
                              {idx === 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const copy = [...templateParams];
                                    copy[idx] = '{{nom}}';
                                    setTemplateParams(copy);
                                  }}
                                  className="text-[10px] text-[#008069] dark:text-[#25D366] hover:underline cursor-pointer"
                                >
                                  Utiliser {'{{nom}}'}
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              value={val}
                              onChange={e => {
                                const copy = [...templateParams];
                                copy[idx] = e.target.value;
                                setTemplateParams(copy);
                              }}
                              placeholder={idx === 0 ? '{{nom}}' : `Valeur {{${idx + 1}}}`}
                              className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                                isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                              }`}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Soft Live WhatsApp Bubble Preview */}
                <div
                  className="rounded-xl p-3.5 border border-black/5"
                  style={{ backgroundColor: isDark ? '#0B141A' : '#EFEAE2' }}
                >
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#667781] mb-2">
                    Aperçu WhatsApp du patient
                  </div>
                  <div
                    className={`max-w-[88%] rounded-[14px] rounded-tl-[4px] px-3.5 py-2.5 text-[13px] leading-[1.48] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] ${
                      isDark ? 'bg-[#202C33] text-[#E9EDEF]' : 'bg-white text-[#111B21]'
                    }`}
                  >
                    {stagedMedia?.mediaType === 'image' && stagedMedia.previewUrl && (
                      <img
                        src={stagedMedia.previewUrl}
                        alt="Aperçu"
                        className="w-full max-h-[160px] object-cover rounded-lg mb-2"
                      />
                    )}
                    {stagedMedia && stagedMedia.mediaType !== 'image' && (
                      <div className={`px-2.5 py-2 rounded-lg mb-2 flex items-center gap-2 text-xs ${isDark ? 'bg-[#111B21]' : 'bg-[#F0F2F5]'}`}>
                        {stagedMedia.mediaType === 'audio' ? <Mic size={14} className="text-[#00A884]" /> : <FileText size={14} className="text-[#00A884]" />}
                        <span className="truncate">{stagedMedia.filename}</span>
                      </div>
                    )}
                    <div className="whitespace-pre-wrap break-words">
                      {previewMessageText || (
                        <span className="italic opacity-60">Votre message apparaîtra ici...</span>
                      )}
                    </div>
                    <div className="flex justify-end items-center gap-1 mt-1 text-[10px] text-[#667781] tabular-nums">
                      <span>{new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                      <CheckCheck size={13} className="text-[#53BDEB]" />
                    </div>
                  </div>
                </div>

                {/* Launch Action Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="text-xs text-[#667781] dark:text-[#8696A0]">
                    Les destinataires ayant répondu <strong>STOP</strong> sont automatiquement protégés.
                  </div>
                  <button
                    type="button"
                    disabled={isLaunching || selectedCount === 0}
                    onClick={handleLaunchCampaign}
                    className="px-5 py-2.5 rounded-full bg-[#00A884] hover:bg-[#008F6F] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-xs"
                  >
                    {isLaunching ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                    <span>
                      {isLaunching
                        ? 'Lancement en cours...'
                        : `Diffuser vers ${selectedCount} contact${selectedCount > 1 ? 's' : ''}`}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          SUB-VIEW 2: LIVE CAMPAIGN HISTORY & DELIVERY TRACKING
      ========================================================= */}
      {subTab === 'HISTORY' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 custom-scrollbar">
          <div className="max-w-[1100px] mx-auto space-y-3">
            {campaigns.length === 0 ? (
              <div
                className={`rounded-2xl border p-12 text-center ${
                  isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
                }`}
              >
                <Megaphone size={32} className="mx-auto text-[#00A884] mb-3 opacity-80" />
                <h3 className="wa-heading text-base font-medium">Aucune campagne diffusée</h3>
                <p className="text-xs text-[#667781] mt-1">
                  Créez votre première diffusion de masse pour envoyer des publicités, rappels ou affiches santé sur WhatsApp.
                </p>
                <button
                  type="button"
                  onClick={() => setSubTab('COMPOSE')}
                  className="mt-4 px-4 py-2 rounded-full bg-[#00A884] text-white text-xs font-semibold cursor-pointer"
                >
                  Créer une diffusion
                </button>
              </div>
            ) : (
              campaigns.map(camp => {
                const total = Math.max(1, Number(camp.totalRecipients || 0));
                const processed = Number(camp.processedCount || 0);
                const pct = Math.min(100, Math.round((processed / total) * 100));
                const isExpanded = expandedCampaignId === camp.id;
                const results = Array.isArray(camp.results) ? camp.results : [];
                return (
                  <div
                    key={camp.id}
                    className={`rounded-2xl border overflow-hidden transition-all ${
                      isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
                    }`}
                  >
                    <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="wa-heading text-[14px] font-semibold truncate">{camp.name}</span>
                          <span
                            className={`text-[10.5px] px-2 py-0.5 rounded-full font-medium ${
                              camp.status === 'COMPLETED'
                                ? 'bg-[#E7FCE3] text-[#008069] dark:bg-[#0A332C] dark:text-[#25D366]'
                                : camp.status === 'RUNNING'
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {camp.status === 'COMPLETED' ? 'Terminée' : camp.status === 'RUNNING' ? `En cours (${pct}%)` : 'Échec'}
                          </span>
                          {camp.mediaType && (
                            <span className={`text-[10.5px] px-2 py-0.5 rounded-full ${isDark ? 'bg-[#202C33] text-[#8696A0]' : 'bg-[#F0F2F5] text-[#54656F]'}`}>
                              {camp.mediaType.toUpperCase()}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate mt-1">
                          {camp.messagePreview || (camp.templateName ? `Modèle : ${camp.templateName}` : 'Diffusion média')}
                        </p>
                        <div className="text-[11px] text-[#8696A0] mt-1 tabular-nums">
                          {camp.createdAt ? new Date(camp.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''} · Par {camp.createdBy || 'Admin'}
                        </div>
                      </div>

                      {/* Real-time Delivery KPIs */}
                      <div className="flex items-center gap-3 sm:gap-4 shrink-0 tabular-nums">
                        <div className="text-center">
                          <div className="text-sm font-semibold">{camp.sentCount || 0}/{camp.totalRecipients || 0}</div>
                          <div className="text-[10.5px] text-[#667781]">Envoyés</div>
                        </div>
                        <div className="text-center">
                          <div className="text-sm font-semibold text-[#008069] dark:text-[#25D366]">{camp.deliveredCount || 0}</div>
                          <div className="text-[10.5px] text-[#667781]">Reçus</div>
                        </div>
                        <div className="text-center">
                          <div className="text-sm font-semibold text-[#53BDEB]">{camp.readCount || 0}</div>
                          <div className="text-[10.5px] text-[#667781]">Lus</div>
                        </div>
                        <div className="text-center">
                          <div className={`text-sm font-semibold ${(camp.failedCount || 0) > 0 ? 'text-rose-500' : 'text-[#667781]'}`}>
                            {camp.failedCount || 0}
                          </div>
                          <div className="text-[10.5px] text-[#667781]">Échecs</div>
                        </div>

                        <div className="flex items-center gap-1">
                          {(camp.failedCount || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => handleRetryFailedCampaign(camp)}
                              title="Relancer les destinataires en échec"
                              className="p-2 rounded-full text-amber-600 hover:bg-amber-500/10 cursor-pointer"
                            >
                              <RotateCcw size={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setExpandedCampaignId(isExpanded ? null : camp.id)}
                            className="p-2 rounded-full text-[#667781] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                          >
                            {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    {camp.status === 'RUNNING' && (
                      <div className="h-1 w-full bg-black/5 dark:bg-white/5">
                        <div className="h-full bg-[#00A884] transition-all duration-300" style={{ width: `${pct}%` }} />
                      </div>
                    )}

                    {isExpanded && results.length > 0 && (
                      <div className={`border-t px-4 py-3 max-h-[260px] overflow-y-auto custom-scrollbar ${isDark ? 'border-[#222E35] bg-[#0B141A]/60' : 'border-[#F0F2F5] bg-[#FAFAFA]'}`}>
                        <div className="space-y-1.5">
                          {results.map((r: any, idx: number) => (
                            <div key={idx} className="flex items-center justify-between gap-2 text-xs py-1">
                              <div className="min-w-0 flex items-center gap-2">
                                <span className="font-medium truncate">{r.name || `+${r.phone}`}</span>
                                <span className="text-[11px] text-[#667781] tabular-nums">+{r.phone}</span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {r.error && (
                                  <span className="text-[11px] text-rose-500 truncate max-w-[240px]" title={r.error}>
                                    {r.error}
                                  </span>
                                )}
                                <span
                                  className={`text-[10.5px] px-2 py-0.5 rounded-full font-medium ${
                                    r.metaStatus === 'read'
                                      ? 'bg-sky-500/15 text-sky-500'
                                      : r.metaStatus === 'delivered'
                                      ? 'bg-[#00A884]/15 text-[#008069] dark:text-[#25D366]'
                                      : r.status === 'FAILED' || r.metaStatus === 'failed'
                                      ? 'bg-rose-500/15 text-rose-500'
                                      : 'bg-slate-500/15 text-[#667781]'
                                  }`}
                                >
                                  {r.metaStatus === 'read'
                                    ? 'Lu'
                                    : r.metaStatus === 'delivered'
                                    ? 'Distribué'
                                    : r.status === 'FAILED' || r.metaStatus === 'failed'
                                    ? 'Échec'
                                    : 'Envoyé'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          SUB-VIEW 3: META ADVERTISING & CAMPAIGN TEMPLATES
      ========================================================= */}
      {subTab === 'TEMPLATES' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 custom-scrollbar">
          <div className="max-w-[1100px] mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="wa-heading text-[14.5px] font-semibold">
                  Modèles WhatsApp Officiels (Publicité & Campagnes)
                </h3>
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  Les modèles approuvés par Meta permettent de contacter 100% de vos patients même en dehors de la fenêtre de 24h.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRefreshTemplatesClick}
                  disabled={isRefreshingTemplates}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
                    isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-white border-[#E2E8F0]'
                  }`}
                >
                  <RefreshCw size={13} className={isRefreshingTemplates ? 'animate-spin' : ''} />
                  <span>Actualiser</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateTemplate(v => !v)}
                  className="px-3.5 py-1.5 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} />
                  <span>Nouveau modèle</span>
                </button>
              </div>
            </div>

            {showCreateTemplate && (
              <form
                onSubmit={handleCreateMetaTemplate}
                className={`rounded-2xl border p-4 sm:p-5 space-y-3.5 ${
                  isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
                }`}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">Nom technique *</label>
                    <input
                      type="text"
                      required
                      value={newTplName}
                      onChange={e => setNewTplName(e.target.value)}
                      placeholder="ex: campagne_bilan_sante"
                      className={`w-full px-3 py-2 rounded-xl text-xs font-mono border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">Catégorie Meta</label>
                    <select
                      value={newTplCategory}
                      onChange={e => setNewTplCategory(e.target.value as any)}
                      className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      <option value="MARKETING">MARKETING (Publicités, Offres, Campagnes)</option>
                      <option value="UTILITY">UTILITY (Rappels, Annonces Médicales)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">Langue</label>
                    <select
                      value={newTplLang}
                      onChange={e => setNewTplLang(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      <option value="fr">Français (fr)</option>
                      <option value="en_US">English (en_US)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[#667781] block mb-1">En-tête (optionnel)</label>
                  <input
                    type="text"
                    value={newTplHeader}
                    onChange={e => setNewTplHeader(e.target.value)}
                    placeholder="Ex: Campagne Santé SMART-HOSTO"
                    maxLength={60}
                    className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                      isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                    }`}
                  />
                </div>

                <div>
                  <label className="text-[11px] font-medium text-[#667781] block mb-1">
                    Corps du message * (utilisez {'{{1}}'}, {'{{2}}'} pour les variables personnalisées)
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={newTplBody}
                    onChange={e => setNewTplBody(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl text-xs leading-relaxed border outline-none resize-none ${
                      isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                    }`}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">Pied de page</label>
                    <input
                      type="text"
                      value={newTplFooter}
                      onChange={e => setNewTplFooter(e.target.value)}
                      maxLength={60}
                      className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">Bouton lien (optionnel)</label>
                    <input
                      type="text"
                      value={newTplCtaLabel}
                      onChange={e => setNewTplCtaLabel(e.target.value)}
                      placeholder="Ex: Voir l'offre"
                      maxLength={25}
                      className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[#667781] block mb-1">URL du bouton (https://...)</label>
                    <input
                      type="url"
                      value={newTplCtaUrl}
                      onChange={e => setNewTplCtaUrl(e.target.value)}
                      placeholder="https://..."
                      className={`w-full px-3 py-2 rounded-xl text-xs border outline-none ${
                        isDark ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCreateTemplate(false)}
                    className="px-4 py-1.5 rounded-full text-xs text-[#667781] hover:bg-black/5 cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingTemplate}
                    className="px-5 py-1.5 rounded-full bg-[#00A884] hover:bg-[#008F6F] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {isCreatingTemplate ? 'Soumission...' : 'Soumettre à Meta'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {templates.map(tpl => {
                const bodyComp = tpl.components?.find((c: any) => c.type === 'BODY');
                const status = String(tpl.status || '').toUpperCase();
                return (
                  <div
                    key={tpl.id || tpl.name}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-2.5 ${
                      isDark ? 'bg-[#111B21] border-[#222E35]' : 'bg-white border-[#E9EDEF]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold font-mono truncate">{tpl.name}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 ${
                            status === 'APPROVED'
                              ? 'bg-[#E7FCE3] text-[#008069] dark:bg-[#0A332C] dark:text-[#25D366]'
                              : status === 'PENDING'
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-500'
                          }`}
                        >
                          {status}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#667781] mt-0.5">
                        {tpl.category} · {tpl.language}
                      </div>
                      <p className="text-xs text-[#54656F] dark:text-[#AEBAC1] mt-2 line-clamp-3 whitespace-pre-wrap leading-relaxed">
                        {bodyComp?.text || 'Modèle structuré'}
                      </p>
                    </div>
                    {status === 'APPROVED' && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setDeliveryMode('TEMPLATE');
                            setSelectedTemplateName(tpl.name);
                            setSubTab('COMPOSE');
                          }}
                          className="text-xs font-medium text-[#008069] dark:text-[#25D366] hover:underline cursor-pointer"
                        >
                          Utiliser dans une campagne →
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WhatsAppCampaignsStudio;
