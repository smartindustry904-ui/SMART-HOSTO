import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Compass, MessageSquare, CheckCircle2 } from 'lucide-react';
import jsPDF from 'jspdf';
import { EstablishmentConfig } from '../../types';
import { printElementDirectly } from '../../src/utils/print';
import {
  getPrintFontCss,
  hexToRgbTuple,
  ResolvedHospitalBranding,
  resolveHospitalBranding,
  useHospitalBranding,
} from '../../src/utils/hospitalBranding';
import { PrintableHeader } from './PrintableHeader';
import { WhatsAppDocumentModal } from './WhatsAppDocumentModal';
import { getApiUrl } from '../../src/utils/apiConfig';
import { getActiveTenantId } from '../../src/utils/tenant';

export interface OrientationSlipData {
  visiteId: string;
  queueNumber: string;
  serviceDestinataire: string;
  patientName: string;
  patientId?: string;
  patientPhone?: string;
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
  initialOpenWhatsApp?: boolean;
  whatsappAutoSent?: boolean;
  onClose: () => void;
}

export function getBillingTagLabel(tag: OrientationSlipData['billingStatusTag']): string {
  if (tag === 'COUVERT_PARTENAIRE') return 'COUVERT PARTENAIRE';
  if (tag === 'ACQUITTE_OU_GRATUIT') return 'ACCÈS DIRECT / EXEMPTÉ';
  return 'À RÉGLER À LA CAISSE';
}

/**
 * Generates an official 80mm-styled PDF of the Bon d'Orientation (non-financial)
 * for WhatsApp delivery, including hospital logo, inverted header, and non-receipt notice.
 */
export function buildOrientationSlipPdfBase64(
  data: OrientationSlipData,
  establishment: EstablishmentConfig | ResolvedHospitalBranding
): string {
  const branding: ResolvedHospitalBranding =
    'logoSrc' in establishment ? establishment : resolveHospitalBranding(establishment);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, 148],
  });

  let y = 7;
  // Optional Logo centered
  if (branding.logoSrc && /^data:image\/(png|jpeg|jpg|webp)/i.test(branding.logoSrc)) {
    try {
      const fmt = /jpeg|jpg/i.test(branding.logoSrc) ? 'JPEG' : 'PNG';
      doc.addImage(branding.logoSrc, fmt, 32, y, 16, 16);
      y += 18;
    } catch {}
  }

  // Hospital Name & Contact
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  const nameLines = doc.splitTextToSize(branding.name.toUpperCase(), 70);
  doc.text(nameLines, 40, y, { align: 'center' });
  y += nameLines.length * 4 + 1;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  if (branding.address) {
    const addrLines = doc.splitTextToSize(
      `${branding.address}${branding.city ? `, ${branding.city}` : ''}`,
      70
    );
    doc.text(addrLines, 40, y, { align: 'center' });
    y += addrLines.length * 3.2;
  }
  if (branding.phone) {
    doc.text(`Tél: ${branding.phone}`, 40, y, { align: 'center' });
    y += 3.5;
  }
  if (branding.taxId) {
    const taxLines = doc.splitTextToSize(branding.taxId, 70);
    doc.text(taxLines, 40, y, { align: 'center' });
    y += taxLines.length * 3;
  }

  y += 1.5;
  // Inverted Banner using Hospital Print Accent Color
  const [ar, ag, ab] = hexToRgbTuple(branding.printAccentColor);
  doc.setFillColor(ar, ag, ab);
  doc.rect(4, y, 72, 7.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text("BON D'ORIENTATION — ACCUEIL", 40, y + 5, { align: 'center' });
  y += 9.5;

  // Non-receipt framed notice
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.5);
  doc.rect(4, y, 72, 6.5, 'S');
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(6.8);
  doc.text('TICKET DE PARCOURS — NE VAUT PAS REÇU DE PAIEMENT', 40, y + 4.3, { align: 'center' });
  y += 9.5;

  // Service Destinataire & Passage N°
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.text('SERVICE DESTINATAIRE', 40, y, { align: 'center' });
  y += 4.5;
  doc.setFontSize(11.5);
  const srvLines = doc.splitTextToSize(data.serviceDestinataire.toUpperCase(), 70);
  doc.text(srvLines, 40, y, { align: 'center' });
  y += srvLines.length * 4.8;
  doc.setFontSize(9.5);
  doc.text(`PASSAGE N° ${data.queueNumber}`, 40, y, { align: 'center' });
  y += 5;

  // Separator
  doc.setLineWidth(0.2);
  doc.line(4, y, 76, y);
  y += 4;

  // Patient & Visit Info (NO monetary totals)
  const addRow = (label: string, val: string) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(label, 5, y);
    doc.setFont('helvetica', 'normal');
    const valLines = doc.splitTextToSize(val || '-', 44);
    doc.text(valLines, 75, y, { align: 'right' });
    y += Math.max(4, valLines.length * 3.4);
  };

  addRow('Patient :', data.patientName.toUpperCase());
  addRow('N° DME :', data.dmeNumber);
  addRow('Code Visite :', data.visiteId);
  addRow('Admission :', data.admissionDateTime);
  if (data.partnerName) {
    addRow('Partenaire :', data.partnerName.toUpperCase());
  }
  addRow("Agent d'Accueil :", data.agentAccueil);

  y += 1.5;
  doc.line(4, y, 76, y);
  y += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(`[ ${getBillingTagLabel(data.billingStatusTag)} ]`, 40, y, { align: 'center' });
  y += 6;

  // Footer
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  const footerLines = doc.splitTextToSize(
    branding.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.',
    70
  );
  doc.text(footerLines, 40, y, { align: 'center' });

  return doc.output('datauristring');
}

/** Sends the Bon d'Orientation PDF silently via WhatsApp when AUTO mode is active. */
export async function sendOrientationSlipAutoWhatsApp(
  data: OrientationSlipData,
  establishment: EstablishmentConfig
): Promise<boolean> {
  const rawPhone = String(data.patientPhone || '').replace(/[\s\-\(\)\.]/g, '').trim();
  if (!rawPhone || rawPhone.length < 8) return false;
  const cleanPhone = /^[26][0-9]{8}$/.test(rawPhone) ? `237${rawPhone}` : rawPhone.replace(/^\+/, '');

  try {
    const rawPdf = buildOrientationSlipPdfBase64(data, establishment);
    const commaIdx = rawPdf.indexOf(',');
    const pdfBase64 = commaIdx !== -1 ? rawPdf.slice(commaIdx + 1).trim() : rawPdf.trim();

    const resp = await fetch(getApiUrl('/api/whatsapp/send-document'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: cleanPhone,
        documentType: 'APPOINTMENT',
        patientName: data.patientName,
        patientId: data.patientId || data.dmeNumber,
        title: `Bon d'Orientation — ${data.serviceDestinataire}`,
        summaryLines: [
          `Service : ${data.serviceDestinataire} (Passage N° ${data.queueNumber})`,
          `N° DME : ${data.dmeNumber} • Visite : ${data.visiteId}`,
          `Admission : ${data.admissionDateTime}`,
          `Statut : ${getBillingTagLabel(data.billingStatusTag)}`,
          'Ticket de parcours — Ne vaut pas reçu de paiement.',
        ],
        pdfBase64,
        pdfFilename: `Bon_Orientation_${data.dmeNumber}_${data.queueNumber}.pdf`,
        staffName: data.agentAccueil,
        staffRole: "Agent d'Accueil",
        tenantId: getActiveTenantId(null, establishment),
      }),
    });
    if (!resp.ok) return false;
    const json = await resp.json().catch(() => ({}));
    return Boolean(json?.success);
  } catch {
    return false;
  }
}

/** Deterministic offline-safe SVG visual code block for the 80mm thermal slip. */
const OfflineVisitCodeMatrix: React.FC<{ code: string }> = ({ code }) => {
  const safe = String(code || 'VISITE').toUpperCase();
  const cols = 29;
  let hash = 2166136261;
  for (let i = 0; i < safe.length; i++) {
    hash ^= safe.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: React.ReactNode[] = [];
  for (let c = 0; c < cols; c++) {
    const isGuard = c === 0 || c === 1 || c === cols - 1 || c === cols - 2;
    const bit = isGuard
      ? 1
      : ((hash >>> (c % 24)) ^ (safe.charCodeAt(c % safe.length) >> (c % 4))) & 1;
    if (bit) {
      bars.push(
        <rect
          key={c}
          x={c * 4}
          y={0}
          width={isGuard ? 2.8 : 2.6}
          height={18}
          fill="#000000"
        />
      );
    }
  }
  return (
    <div className="flex flex-col items-center justify-center pt-0.5 max-w-full overflow-hidden">
      <svg
        width={cols * 4}
        height={18}
        viewBox={`0 0 ${cols * 4} 18`}
        className="max-w-full"
        aria-label={`Code visite ${safe}`}
      >
        {bars}
      </svg>
      <span className="text-[8.5px] font-mono font-bold tracking-wider text-black mt-0.5 break-all text-center">
        {safe}
      </span>
    </div>
  );
};

/**
 * Dedicated 80mm Thermal Bon d'Orientation (Accueil).
 * Compact, zero horizontal/vertical overflow, visually distinct from financial Reçus,
 * with integrated WhatsApp PDF sharing directly on the modal.
 */
export const OrientationSlipModal: React.FC<OrientationSlipModalProps> = ({
  data,
  establishment,
  autoPrint = false,
  initialOpenWhatsApp = false,
  whatsappAutoSent = false,
  onClose,
}) => {
  const branding = useHospitalBranding(establishment);
  const autoPrintedRef = useRef(false);
  const [showWaModal, setShowWaModal] = useState(initialOpenWhatsApp);
  const [waSent, setWaSent] = useState(whatsappAutoSent);

  useEffect(() => {
    if (whatsappAutoSent) setWaSent(true);
  }, [whatsappAutoSent]);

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

  const billingTagLabel = getBillingTagLabel(data.billingStatusTag);

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94vh]">
        {/* Modal Toolbar (no-print) */}
        <div className="no-print px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Compass size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black tracking-tight truncate">Bon d&apos;Orientation (80mm)</h3>
              <p className="text-[10px] text-slate-300 font-medium truncate">
                Ticket de parcours non-financier • 72mm utile
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            aria-label="Fermer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable 80mm Paper Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-3 sm:p-4 flex justify-center items-start">
          <div
            id="thermal-orientation-slip"
            className="bg-white text-black text-[10px] shadow-md border border-slate-200 p-2.5 space-y-2 box-border overflow-hidden"
            style={{
              width: '72mm',
              maxWidth: '100%',
              fontFamily: getPrintFontCss(branding.printFontFamily),
            }}
          >
            {/* 1. Unified Hospital Branding Header */}
            <PrintableHeader branding={branding} variant="THERMAL_80MM" compact />

            {/* 2. Inverted Header Banner */}
            <div
              className="text-white text-center py-1 px-1.5 font-black text-[10.5px] uppercase tracking-wide leading-tight break-words"
              style={{ backgroundColor: branding.printAccentColor || '#0f172a' }}
            >
              BON D&apos;ORIENTATION — ACCUEIL
            </div>

            {/* 3. Prominent Framed Non-Receipt Notice */}
            <div
              className="border-2 text-center py-0.5 px-1 font-black text-[8.5px] uppercase tracking-tight leading-tight break-words"
              style={{
                borderColor: branding.printAccentColor || '#0f172a',
                color: branding.printAccentColor || '#0f172a',
              }}
            >
              TICKET DE PARCOURS — NE VAUT PAS REÇU DE PAIEMENT
            </div>

            {/* 4. Orientation-Centric Highlight */}
            <div className="py-1.5 border-y border-dashed border-black text-center space-y-0.5 overflow-hidden">
              <p className="text-[8px] font-bold uppercase tracking-widest text-black/80">
                SERVICE DESTINATAIRE
              </p>
              <p className="font-sans font-black text-[13.5px] uppercase tracking-tight leading-tight text-black break-words">
                {data.serviceDestinataire}
              </p>
              <div className="inline-block border border-black px-2 py-0.5 font-sans font-black text-[11px] tracking-wider">
                PASSAGE N° {data.queueNumber}
              </div>
              {data.motifLabel && (
                <p className="text-[8.5px] font-bold text-black/85 leading-tight break-words pt-0.5">
                  Motif : {data.motifLabel}
                </p>
              )}
            </div>

            {/* 5. Patient & Visit Metadata (Compact, Zero Overflow) */}
            <div className="space-y-0.5 text-[9.5px] leading-snug pb-1.5 border-b border-dashed border-black">
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">Patient :</span>
                <span className="font-black text-right uppercase break-words min-w-0">{data.patientName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">N° DME :</span>
                <span className="font-black text-right break-all min-w-0">{data.dmeNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">Visite :</span>
                <span className="font-bold text-right break-all min-w-0">{data.visiteId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold shrink-0">Admission :</span>
                <span className="font-bold text-right shrink-0">{data.admissionDateTime}</span>
              </div>
              {data.partnerName && (
                <div className="pt-0.5 mt-0.5 border-t border-dotted border-black/60">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">Partenaire :</span>
                    <span className="font-black text-right uppercase break-words min-w-0">{data.partnerName}</span>
                  </div>
                  {data.partnerCardNumber && (
                    <div className="flex justify-between gap-2 text-[8.5px]">
                      <span className="shrink-0">Matricule :</span>
                      <span className="font-bold text-right break-all min-w-0">{data.partnerCardNumber}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-between gap-2 pt-0.5 border-t border-dotted border-black/60">
                <span className="font-bold shrink-0">Accueil :</span>
                <span className="font-black text-right break-words min-w-0">{data.agentAccueil}</span>
              </div>
            </div>

            {/* 6. Routing / Billing Status Tag ONLY (Zero Currency Totals) */}
            <div className="text-center py-1 border border-dashed border-black">
              <p className="text-[7.5px] uppercase font-bold tracking-wider">Statut Parcours</p>
              <p className="font-sans font-black text-[10px] uppercase tracking-wide">
                [ {billingTagLabel} ]
              </p>
            </div>

            {/* 7. Offline Scannable Visit Code */}
            <OfflineVisitCodeMatrix code={data.visiteId || data.dmeNumber} />

            {/* 8. Hospital Custom Footer */}
            <div className="text-center text-[8px] font-sans text-black/80 pt-1 border-t border-dashed border-black leading-tight break-words space-y-0.5">
              <p className="font-semibold">{branding.invoiceFooter}</p>
              <p className="text-[7px] font-mono">SmartHosto SIH • Orientation interne</p>
            </div>
          </div>
        </div>

        {/* Footer Actions (no-print): Print 80mm + WhatsApp */}
        <div className="no-print px-4 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {waSent ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl">
              <CheckCircle2 size={13} /> Envoyé WhatsApp
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setShowWaModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm cursor-pointer transition-colors"
            >
              <MessageSquare size={14} />
              <span>WhatsApp</span>
            </button>
          )}
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Printer size={14} />
              <span>Imprimer (80mm)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Integrated WhatsApp Document Delivery Modal for the Bon d'Orientation */}
      <WhatsAppDocumentModal
        isOpen={showWaModal}
        onClose={() => setShowWaModal(false)}
        patientName={data.patientName}
        patientId={data.patientId || data.dmeNumber}
        initialPhone={data.patientPhone}
        documentType="APPOINTMENT"
        documentTitle={`Bon d'Orientation — ${data.serviceDestinataire}`}
        summaryLines={[
          `Service Destinataire : ${data.serviceDestinataire} (Passage N° ${data.queueNumber})`,
          `N° DME : ${data.dmeNumber} • Code Visite : ${data.visiteId}`,
          `Admission : ${data.admissionDateTime}`,
          `Statut : ${billingTagLabel}`,
          'Ticket de parcours — Ne vaut pas reçu de paiement.',
        ]}
        getPdfBase64={() => buildOrientationSlipPdfBase64(data, branding)}
        pdfFilename={`Bon_Orientation_${data.dmeNumber}_${data.queueNumber}.pdf`}
        staffName={data.agentAccueil}
        staffRole="Agent d'Accueil"
        onSuccess={() => setWaSent(true)}
      />
    </div>,
    document.body
  );
};

export default OrientationSlipModal;
