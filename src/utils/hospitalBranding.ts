import { useEffect, useState } from 'react';
import { EstablishmentConfig } from '../../types';
import { offlineDb, OfflineHospitalBrandingRow } from '../offline/offlineDb';

export interface ResolvedHospitalBranding {
  hospital_id: string;
  name: string;
  slogan: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  city: string;
  country: string;
  website: string;
  bankInfo: string;
  invoiceFooter: string;
  logoSrc: string; // Optimized data URL or URL for <img>, empty if monogram only
  monogram: string;
  thermalLogoMonochrome: boolean;
  autoPrintOrientation: boolean;
  whatsappOrientationMode: 'MANUAL' | 'AUTO';
  whatsappReceiptMode: 'MANUAL' | 'AUTO';
}

export function isImageLogo(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/')
  );
}

/**
 * Optimizes an uploaded hospital logo (PNG, JPG, WebP, SVG) into a crisp, compact
 * base64 Data URL (max 320px width) suitable for both Firestore persistence and
 * offline IndexedDB thermal/A4 printing.
 */
export async function optimizeLogoToDataUrl(file: File, maxDim = 320): Promise<string> {
  if (!file) throw new Error('Aucun fichier sélectionné.');
  const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml'];
  if (file.type && !allowed.includes(file.type.toLowerCase())) {
    throw new Error('Format non supporté. Utilisez PNG, JPG, WebP ou SVG.');
  }

  // Keep SVG as-is (vector crispness on thermal & A4)
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Impossible de lire le fichier SVG.'));
      reader.readAsDataURL(file);
    });
  }

  // Rasterize & resize PNG/JPG/WebP via Canvas
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const targetW = Math.max(1, Math.round((img.width || 1) * scale));
          const targetH = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(String(reader.result || ''));
            return;
          }
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          // Preserve transparency with PNG for logos
          const optimized = canvas.toDataURL('image/png', 0.92);
          resolve(optimized);
        } catch {
          resolve(String(reader.result || ''));
        }
      };
      img.onerror = () => reject(new Error('Image invalide ou corrompue.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error("Erreur lors de la lecture de l'image."));
    reader.readAsDataURL(file);
  });
}

export async function saveHospitalBrandingOffline(
  hospitalId: string,
  establishment: Partial<EstablishmentConfig>
): Promise<void> {
  const safeHospitalId = String(
    hospitalId || establishment?.hospital_id || establishment?.tenantId || 'default'
  ).trim();
  if (!safeHospitalId) return;

  const rawLogo = establishment.logo_base64 || establishment.logo_url || establishment.logo || '';
  const row: OfflineHospitalBrandingRow = {
    hospital_id: safeHospitalId,
    name: String(establishment.name || 'SmartHosto SIH').trim(),
    slogan: String(establishment.slogan || '').trim(),
    address: String(establishment.address || '').trim(),
    phone: String(establishment.phone || '').trim(),
    email: String(establishment.email || '').trim(),
    taxId: String(establishment.taxId || '').trim(),
    city: String(establishment.city || '').trim(),
    country: String(establishment.country || '').trim(),
    website: String(establishment.website || '').trim(),
    bankInfo: String(establishment.bankInfo || '').trim(),
    invoiceFooter: String(establishment.invoiceFooter || '').trim(),
    logo_url: isImageLogo(establishment.logo_url) ? establishment.logo_url : isImageLogo(rawLogo) ? rawLogo : '',
    logo_base64: rawLogo.startsWith('data:image/') ? rawLogo : establishment.logo_base64 || '',
    thermalLogoMonochrome: Boolean(establishment.thermalLogoMonochrome),
    autoPrintOrientation: Boolean(establishment.autoPrintOrientation),
    whatsappOrientationMode: establishment.whatsappOrientationMode === 'AUTO' ? 'AUTO' : 'MANUAL',
    whatsappReceiptMode: establishment.whatsappReceiptMode === 'AUTO' ? 'AUTO' : 'MANUAL',
    updated_at: new Date().toISOString(),
  };

  try {
    await offlineDb.hospital_branding.put(row);
  } catch (err) {
    console.warn('[HospitalBranding] IndexedDB save skipped:', err);
  }
}

export async function getHospitalBrandingOffline(
  hospitalId?: string
): Promise<OfflineHospitalBrandingRow | null> {
  try {
    const key = String(hospitalId || 'default').trim();
    const exact = await offlineDb.hospital_branding.get(key);
    if (exact) return exact;
    const all = await offlineDb.hospital_branding.toArray();
    return all[0] || null;
  } catch {
    return null;
  }
}

export function resolveHospitalBranding(
  establishment?: Partial<EstablishmentConfig> | null,
  offlineCache?: OfflineHospitalBrandingRow | null
): ResolvedHospitalBranding {
  const name = String(establishment?.name || offlineCache?.name || 'SmartHosto SIH').trim();
  const rawLogo =
    establishment?.logo_base64 ||
    establishment?.logo_url ||
    (isImageLogo(establishment?.logo) ? establishment?.logo : '') ||
    offlineCache?.logo_base64 ||
    offlineCache?.logo_url ||
    '';

  const monogram =
    !isImageLogo(establishment?.logo) && establishment?.logo && establishment.logo.trim().length <= 4
      ? establishment.logo.trim().toUpperCase()
      : name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0])
          .join('')
          .toUpperCase() || 'SH';

  return {
    hospital_id: String(
      establishment?.hospital_id || establishment?.tenantId || offlineCache?.hospital_id || 'default'
    ),
    name,
    slogan: String(establishment?.slogan ?? offlineCache?.slogan ?? '').trim(),
    address: String(establishment?.address ?? offlineCache?.address ?? '').trim(),
    phone: String(establishment?.phone ?? offlineCache?.phone ?? '').trim(),
    email: String(establishment?.email ?? offlineCache?.email ?? '').trim(),
    taxId: String(establishment?.taxId ?? offlineCache?.taxId ?? '').trim(),
    city: String(establishment?.city ?? offlineCache?.city ?? '').trim(),
    country: String(establishment?.country ?? offlineCache?.country ?? '').trim(),
    website: String(establishment?.website ?? offlineCache?.website ?? '').trim(),
    bankInfo: String(establishment?.bankInfo ?? offlineCache?.bankInfo ?? '').trim(),
    invoiceFooter: String(
      establishment?.invoiceFooter ??
        offlineCache?.invoiceFooter ??
        'Merci pour votre confiance — Prompt rétablissement.'
    ).trim(),
    logoSrc: isImageLogo(rawLogo) ? rawLogo : '',
    monogram,
    thermalLogoMonochrome: Boolean(
      establishment?.thermalLogoMonochrome ?? offlineCache?.thermalLogoMonochrome ?? false
    ),
    autoPrintOrientation: Boolean(
      establishment?.autoPrintOrientation ?? offlineCache?.autoPrintOrientation ?? false
    ),
    whatsappOrientationMode:
      (establishment?.whatsappOrientationMode ?? offlineCache?.whatsappOrientationMode) === 'AUTO'
        ? 'AUTO'
        : 'MANUAL',
    whatsappReceiptMode:
      (establishment?.whatsappReceiptMode ?? offlineCache?.whatsappReceiptMode) === 'AUTO'
        ? 'AUTO'
        : 'MANUAL',
  };
}

/**
 * React hook that guarantees hospital logo & header metadata are available both online and offline,
 * syncing live establishment config into IndexedDB whenever updated.
 */
export function useHospitalBranding(
  establishment?: Partial<EstablishmentConfig> | null,
  hospitalId?: string
): ResolvedHospitalBranding {
  const effectiveHospitalId = String(
    hospitalId || establishment?.hospital_id || establishment?.tenantId || 'default'
  );
  const [cached, setCached] = useState<OfflineHospitalBrandingRow | null>(null);

  useEffect(() => {
    let active = true;
    getHospitalBrandingOffline(effectiveHospitalId).then((row) => {
      if (active && row) setCached(row);
    });
    return () => {
      active = false;
    };
  }, [effectiveHospitalId]);

  useEffect(() => {
    if (establishment && establishment.name) {
      saveHospitalBrandingOffline(effectiveHospitalId, establishment);
    }
  }, [
    effectiveHospitalId,
    establishment?.name,
    establishment?.logo,
    establishment?.logo_base64,
    establishment?.logo_url,
    establishment?.address,
    establishment?.phone,
    establishment?.email,
    establishment?.slogan,
    establishment?.taxId,
    establishment?.invoiceFooter,
    establishment?.thermalLogoMonochrome,
    establishment?.autoPrintOrientation,
    establishment?.whatsappOrientationMode,
    establishment?.whatsappReceiptMode,
  ]);

  return resolveHospitalBranding(establishment, cached);
}
