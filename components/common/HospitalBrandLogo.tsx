import React from 'react';
import { useSettings } from '../../hooks/useSettings';
import { useHospitalBranding } from '../../src/utils/hospitalBranding';
import { getActiveTenantId } from '../../src/utils/tenant';
import { EstablishmentConfig } from '../../types';

interface HospitalBrandLogoProps {
  /** Optional explicit establishment override (defaults to active useSettings()) */
  establishment?: EstablishmentConfig | null;
  /** Visual size preset */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Dark/light surface hint */
  isDark?: boolean;
  /** Optional class override on the logo wrapper */
  className?: string;
  /** Optional extra overlay node (e.g. FestiveLogoAccent) */
  overlay?: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<HospitalBrandLogoProps['size']>, { box: string; imgPad: string; text: string }> = {
  xs: { box: 'w-7 h-7 rounded-lg', imgPad: 'p-0.5', text: 'text-[10px]' },
  sm: { box: 'w-8 h-8 rounded-lg', imgPad: 'p-0.5', text: 'text-[11px]' },
  md: { box: 'w-9 h-9 rounded-xl', imgPad: 'p-0.5', text: 'text-xs' },
  lg: { box: 'w-11 h-11 rounded-2xl', imgPad: 'p-1', text: 'text-sm' },
};

/**
 * Reusable hospital brand logo rendered across the sidebar, launcher header,
 * and module top bars. Hydrates immediately from IndexedDB offline cache
 * (via useHospitalBranding) and falls back cleanly to a hospital monogram
 * when no logo has been uploaded yet.
 */
export const HospitalBrandLogo: React.FC<HospitalBrandLogoProps> = ({
  establishment: establishmentProp,
  size = 'md',
  isDark = false,
  className = '',
  overlay,
}) => {
  const { establishment: settingsEstablishment } = useSettings();
  const effectiveEstablishment = establishmentProp || settingsEstablishment;
  const activeTenantId = getActiveTenantId(null, effectiveEstablishment);
  const branding = useHospitalBranding(effectiveEstablishment, activeTenantId);

  const dims = SIZE_CLASSES[size];

  if (branding.logoSrc) {
    return (
      <div
        className={`relative ${dims.box} ${dims.imgPad} flex items-center justify-center shrink-0 overflow-hidden border transition-transform ${
          isDark
            ? 'bg-white/95 border-white/25 shadow-[0_3px_12px_rgba(0,0,0,0.45)]'
            : 'bg-white border-slate-200/90 shadow-[0_3px_10px_rgba(15,23,42,0.12)]'
        } ${className}`}
        title={branding.name}
      >
        <img
          src={branding.logoSrc}
          alt={branding.name}
          className="w-full h-full object-contain rounded-[inherit]"
        />
        {overlay}
      </div>
    );
  }

  return (
    <div
      className={`relative ${dims.box} flex items-center justify-center shrink-0 font-black tracking-tight text-white bg-gradient-to-br from-[#2899f5] to-[#005fb8] shadow-[0_3px_12px_rgba(0,120,212,0.42),inset_0_1px_0_rgba(255,255,255,0.32)] ${dims.text} ${className}`}
      title={branding.name}
    >
      <span className="leading-none select-none">{branding.monogram || 'H'}</span>
      {overlay}
    </div>
  );
};

export default HospitalBrandLogo;
