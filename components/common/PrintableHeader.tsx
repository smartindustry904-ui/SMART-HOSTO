import React from 'react';
import { Phone, Mail, MapPin, Globe } from 'lucide-react';
import { getPrintFontCss, ResolvedHospitalBranding } from '../../src/utils/hospitalBranding';

interface PrintableHeaderProps {
  branding: ResolvedHospitalBranding;
  variant: 'THERMAL_80MM' | 'A4';
  documentTitle?: string;
  documentBadge?: string;
  documentRef?: string;
  documentDate?: string;
  compact?: boolean;
}

/**
 * Unified Hospital Branding Header reused across 80mm Thermal Bons d'Orientation,
 * 80mm Thermal Reçus de Caisse, and A4 Factures / Relevés Partenaires.
 * Supports uploaded image logos (PNG/JPG/WebP/SVG) cached offline in IndexedDB,
 * plus an optional monochrome high-contrast filter for thermal printers.
 */
export const PrintableHeader: React.FC<PrintableHeaderProps> = ({
  branding,
  variant,
  documentTitle,
  documentBadge,
  documentRef,
  documentDate,
  compact = false,
}) => {
  const thermalFilterStyle: React.CSSProperties =
    variant === 'THERMAL_80MM' && branding.thermalLogoMonochrome
      ? { filter: 'grayscale(100%) contrast(220%)' }
      : {};
  const accentColor = branding.printAccentColor || '#0f172a';
  const fontFamilyCss = getPrintFontCss(branding.printFontFamily);

  if (variant === 'THERMAL_80MM') {
    return (
      <div
        className={`w-full max-w-full overflow-hidden text-center ${compact ? 'pb-1.5' : 'pb-2'} border-b border-dashed`}
        style={{ borderColor: accentColor, fontFamily: fontFamilyCss }}
      >
        <div className="flex justify-center mb-1">
          {branding.logoSrc ? (
            <img
              src={branding.logoSrc}
              alt={branding.name}
              style={thermalFilterStyle}
              className={`${compact ? 'max-h-9 max-w-[38mm]' : 'max-h-11 max-w-[46mm]'} object-contain mx-auto`}
            />
          ) : (
            <div
              className="w-9 h-9 mx-auto text-white rounded-lg flex items-center justify-center font-black text-xs tracking-tight"
              style={{ backgroundColor: accentColor }}
            >
              {branding.monogram}
            </div>
          )}
        </div>
        <h2
          className={`font-black uppercase tracking-tight leading-tight break-words ${compact ? 'text-[10.5px]' : 'text-[12px]'}`}
          style={{ color: accentColor }}
        >
          {branding.name}
        </h2>
        {branding.slogan && (
          <p className="text-[8.5px] italic text-black/80 mt-0.5 font-sans leading-tight break-words">
            &laquo; {branding.slogan} &raquo;
          </p>
        )}
        {branding.address && (
          <p className="text-[8.5px] text-black/85 mt-0.5 leading-tight break-words">
            {branding.address}
            {branding.city ? `, ${branding.city}` : ''}
          </p>
        )}
        {branding.phone && (
          <p className="text-[8.5px] text-black/85 leading-tight break-words">
            Tél: {branding.phone}
          </p>
        )}
        {branding.email && (
          <p className="text-[8px] text-black/80 leading-tight break-all">
            {branding.email}
          </p>
        )}
        {branding.taxId && (
          <p className="text-[7.5px] font-bold text-black/75 mt-0.5 uppercase tracking-tight leading-tight break-words">
            {branding.taxId}
          </p>
        )}
      </div>
    );
  }

  // A4 / A5 Official Header (Logo Top-Left + Facility Registration Details + Right Document Block)
  return (
    <div
      className={`flex items-start justify-between border-b-2 ${compact ? 'pb-3 gap-3' : 'pb-5 gap-6'}`}
      style={{ borderColor: accentColor, fontFamily: fontFamilyCss }}
    >
      <div className="flex items-start gap-3.5 min-w-0">
        {branding.logoSrc ? (
          <div className={`${compact ? 'w-12 h-12 p-1' : 'w-16 h-16 p-1.5'} bg-white border border-slate-200 rounded-xl flex items-center justify-center shrink-0 overflow-hidden`}>
            <img
              src={branding.logoSrc}
              alt={branding.name}
              className="w-full h-full object-contain"
            />
          </div>
        ) : (
          <div
            className={`${compact ? 'w-12 h-12 text-sm' : 'w-16 h-16 text-xl'} text-white rounded-2xl flex items-center justify-center font-black tracking-tighter shrink-0`}
            style={{ backgroundColor: accentColor }}
          >
            {branding.monogram}
          </div>
        )}
        <div className="min-w-0">
          <h1
            className={`${compact ? 'text-sm' : 'text-xl sm:text-2xl'} font-black uppercase tracking-tight leading-tight`}
            style={{ color: accentColor }}
          >
            {branding.name}
          </h1>
          {branding.slogan && (
            <p className={`${compact ? 'text-[9px]' : 'text-[11px]'} italic font-semibold text-slate-500 mt-0.5`}>
              {branding.slogan}
            </p>
          )}
          {branding.address && (
            <p className={`${compact ? 'text-[9px]' : 'text-xs'} font-semibold text-slate-600 mt-1 flex items-center gap-1`}>
              <MapPin size={compact ? 9 : 11} className="shrink-0 text-slate-400" />
              <span>
                {branding.address}
                {branding.city ? `, ${branding.city}` : ''}
                {branding.country ? ` (${branding.country})` : ''}
              </span>
            </p>
          )}
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 ${compact ? 'text-[9px]' : 'text-xs'} text-slate-500 mt-1`}>
            {branding.phone && (
              <span className="flex items-center gap-1">
                <Phone size={compact ? 9 : 11} /> {branding.phone}
              </span>
            )}
            {branding.email && (
              <span className="flex items-center gap-1">
                <Mail size={compact ? 9 : 11} /> {branding.email}
              </span>
            )}
            {branding.website && (
              <span className="flex items-center gap-1">
                <Globe size={compact ? 9 : 11} /> {branding.website}
              </span>
            )}
          </div>
          {branding.taxId && (
            <p className={`${compact ? 'text-[8.5px]' : 'text-[10.5px]'} font-bold text-slate-500 mt-1 uppercase tracking-wider`}>
              {branding.taxId}
            </p>
          )}
        </div>
      </div>

      {(documentTitle || documentRef || documentDate) && (
        <div className="text-right shrink-0">
          {documentBadge && (
            <span
              className={`inline-block ${compact ? 'px-2 py-0.5 text-[8px]' : 'px-3 py-1 text-[10px]'} text-white font-black uppercase tracking-widest rounded-lg mb-1.5`}
              style={{ backgroundColor: accentColor }}
            >
              {documentBadge}
            </span>
          )}
          {documentTitle && (
            <p className={`${compact ? 'text-xs' : 'text-base sm:text-lg'} font-black text-slate-900 uppercase leading-tight`}>
              {documentTitle}
            </p>
          )}
          {documentRef && (
            <p
              className={`${compact ? 'text-[9.5px]' : 'text-xs'} font-mono font-bold mt-0.5`}
              style={{ color: accentColor }}
            >
              N° {documentRef}
            </p>
          )}
          {documentDate && (
            <p className={`${compact ? 'text-[9px]' : 'text-xs'} text-slate-500 font-medium`}>
              {documentDate}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default PrintableHeader;
