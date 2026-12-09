import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Compass, ShieldAlert } from 'lucide-react';
import { EstablishmentConfig } from '../../types';
import { printElementDirectly } from '../../src/utils/print';
import { useHospitalBranding } from '../../src/utils/hospitalBranding';
import { PrintableHeader } from './PrintableHeader';

export interface OrientationSlipData {
  visiteId: string;
  queueNumber: string;
  serviceDestinataire: string;
  patientName: string;
  dmeNumber: string;
  partnerName?: string;
  partnerCardNumber?: string;
  admissionDateTime: string; // DD/MM/YYYY à HH:mm
  agentAccueil: string;
  billingStatusTag: 'A_REGLER_CAISSE' | 'COUVERT_PARTENAIRE' | 'ACQUITTE_OU_GRATUIT';
  motifLabel?: string;
}

interface OrientationSlipModalProps {
  data: OrientationSlipData;
  establishment: EstablishmentConfig;
  autoPrint?: boolean;
  onClose: () => void;
}

/** Deterministic offline-safe SVG visual code block for the 80mm thermal slip (zero external network dependency). */
const OfflineVisitCodeMatrix: React.FC<{ code: string }> = ({ code }) => {
  const safe = String(code || 'VISITE').toUpperCase();
  const cols = 29;
  const rows = 7;
  let hash = 2166136261;
  for (let i = 0; i < safe.length; i++) {
    hash ^= safe.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: React.ReactNode[] = [];
  for (let c = 0; c < cols; c++) {
    // Guard bars on edges + deterministic bit pattern
    const isGuard = c === 0 || c === 1 || c === cols - 1 || c === cols - 2;
    const bit = isGuard ? 1 : ((hash >>> (c % 24)) ^ (safe.charCodeAt(c % safe.length) >> (c % 4))) & 1;
    if (bit) {
      bars.push(
        <rect
          key={c}
          x={c * 4}
          y={0}
          width={isGuard ? 2.8 : 2.6}
          height={rows * 3.5}
          fill="#000000"
        />
      );
    }
  }
  return (
    <div className="flex flex-col items-center justify-center py-1">
      <svg
        width={cols * 4}
        height={rows * 3.5}
        viewBox={`0 0 ${cols * 4} ${rows * 3.5}`}
        aria-label={`Code visite ${safe}`}
      >
        {bars}
      </svg>
      <span className="text-[9px] font-mono font-bold tracking-widest text-black mt-0.5">
        {safe}
      </span>
    </div>
  );
};

/**
 * Dedicated 80mm Thermal Bon d'Orientation (Accueil).
 * Visually distinct from financial Reçus de Caisse:
 * - Inverted dark header banner: BON D'ORIENTATION — ACCUEIL
 * - Framed non-receipt warning: TICKET DE PARCOURS — NE VAUT PAS REÇU DE PAIEMENT
 * - Zero monetary totals — only routing/billing status tag
 */
export const OrientationSlipModal: React.FC<OrientationSlipModalProps> = ({
  data,
  establishment,
  autoPrint = false,
  onClose,
}) => {
  const branding = useHospitalBranding(establishment);
  const autoPrintedRef = useRef(false);

  const handlePrint = () => {
    printElementDirectly('thermal-orientation-slip', {
      format: 'THERMAL_80MM',
      title: `Bon d'Orientation - ${data.patientName}`,
    });
  };

  useEffect(() => {
    if (autoPrint && !autoPrintedRef.current) {
      autoPrintedRef.current = true;
      const t = window.setTimeout(() => {
        handlePrint();
      }, 280);
      return () => window.clearTimeout(t);
    }
  }, [autoPrint]);

  const billingTagLabel =
    data.billingStatusTag === 'COUVERT_PARTENAIRE'
      ? 'COUVERT PARTENAIRE'
      : data.billingStatusTag === 'ACQUITTE_OU_GRATUIT'
      ? 'ACCÈS DIRECT / EXEMPTÉ'
      : 'À RÉGLER À LA CAISSE';

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Toolbar (no-print) */}
        <div className="no-print px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center">
              <Compass size={16} />
            </div>
            <div>
              <h3 className="text-sm font-black tracking-tight">Bon d'Orientation (80mm)</h3>
              <p className="text-[10px] text-slate-300 font-medium">
                Ticket de parcours non-financier • Largeur utile 72mm
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Fermer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable 80mm Paper Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 flex justify-center">
          <div
            id="thermal-orientation-slip"
            className="bg-white text-black font-mono text-[11px] shadow-md border border-slate-200 p-3 space-y-2.5"
            style={{ width: '72mm', maxWidth: '100%' }}
          >
            {/* 1. Unified Hospital Branding Header (Logo + Name + Address + Phone + NIU) */}
            <PrintableHeader branding={branding} variant="THERMAL_80MM" />

            {/* 2. Inverted Dark Header Banner */}
            <div className="bg-black text-white text-center py-1.5 px-2 font-sans font-black text-[11.5px] uppercase tracking-wider">
              BON D&apos;ORIENTATION — ACCUEIL
            </div>

            {/* 3. Prominent Framed Non-Receipt Notice */}
            <div className="border-2 border-black text-center py-1 px-1.5 font-sans font-black text-[9.5px] uppercase tracking-tight leading-snug">
              TICKET DE PARCOURS — NE VAUT PAS REÇU DE PAIEMENT
            </div>

            {/* 4. Orientation-Centric Highlight: Service Destinataire + N° de Passage */}
            <div className="py-2 border-y border-dashed border-black text-center space-y-1">
              <p className="text-[9px] font-bold uppercase tracking-widest text-black/80">
                SERVICE DESTINATAIRE
              </p>
              <p className="font-sans font-black text-[16px] uppercase tracking-tight leading-tight text-black">
                {data.serviceDestinataire}
              </p>
              <div className="inline-block border border-black px-2.5 py-0.5 mt-0.5 font-sans font-black text-[12px] tracking-wider">
                PASSAGE N° {data.queueNumber}
              </div>
              {data.motifLabel && (
                <p className="text-[9.5px] font-bold text-black/85 pt-0.5">
                  Motif : {data.motifLabel}
                </p>
              )}
            </div>

            {/* 5. Patient & Visit Metadata (No Monetary Breakdown) */}
            <div className="space-y-1 text-[10px] pb-2 border-b border-dashed border-black">
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">Patient :</span>
                <span className="font-black text-right uppercase">{data.patientName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">N° DME :</span>
                <span className="font-black text-right">{data.dmeNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">Code Visite :</span>
                <span className="font-bold text-right">{data.visiteId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">Admission :</span>
                <span className="font-bold text-right">{data.admissionDateTime}</span>
              </div>
              {data.partnerName && (
                <div className="pt-1 mt-1 border-t border-dotted border-black/60">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">Partenaire :</span>
                    <span className="font-black text-right uppercase">{data.partnerName}</span>
                  </div>
                  {data.partnerCardNumber && (
                    <div className="flex justify-between gap-2 text-[9px]">
                      <span>Matricule :</span>
                      <span className="font-bold text-right">{data.partnerCardNumber}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-between gap-2 pt-1 border-t border-dotted border-black/60">
                <span className="font-bold shrink-0">Agent d&apos;Accueil :</span>
                <span className="font-black text-right">{data.agentAccueil}</span>
              </div>
            </div>

            {/* 6. Routing / Billing Status Tag ONLY (Zero Currency Totals) */}
            <div className="text-center py-1.5 border border-dashed border-black">
              <p className="text-[8.5px] uppercase font-bold tracking-wider">Statut Parcours</p>
              <p className="font-sans font-black text-[11px] uppercase tracking-wide mt-0.5">
                [ {billingTagLabel} ]
              </p>
            </div>

            {/* 7. Offline Scannable Visit Code */}
            <OfflineVisitCodeMatrix code={data.visiteId || data.dmeNumber} />

            {/* 8. Hospital Custom Footer */}
            <div className="text-center text-[8.5px] font-sans text-black/80 pt-1.5 border-t border-dashed border-black space-y-0.5">
              <p className="font-semibold">{branding.invoiceFooter}</p>
              <p className="text-[7.5px] font-mono">
                SmartHosto SIH • Document d&apos;orientation interne
              </p>
            </div>
          </div>
        </div>

        {/* Footer Actions (no-print) */}
        <div className="no-print px-5 py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-700">
            <ShieldAlert size={14} className="shrink-0" />
            <span>Sans montants financiers</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-2 shadow-sm cursor-pointer"
            >
              <Printer size={14} />
              <span>Imprimer le Bon (80mm)</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default OrientationSlipModal;
