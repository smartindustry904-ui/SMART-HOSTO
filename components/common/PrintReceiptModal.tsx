import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Receipt, FileText, CheckCircle2, Building2, Phone, Mail, MapPin, User, ShieldCheck, MessageSquare, Loader2, Check, RotateCcw } from 'lucide-react';
import { EstablishmentConfig } from '../../types';
import { printElementDirectly } from '../../src/utils/print';
import { getApiUrl } from '../../src/utils/apiConfig';
import { getActiveTenantId } from '../../src/utils/tenant';
import { WhatsAppDocumentModal } from './WhatsAppDocumentModal';
import { PrintableHeader } from './PrintableHeader';
import {
  getPrintFontCss,
  hexToRgbTuple,
  resolveHospitalBranding,
  useHospitalBranding,
} from '../../src/utils/hospitalBranding';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const autoSentReceiptIds = new Set<string>();
const WA_AUTO_SENT_STORAGE_KEY = 'smarthosto_wa_auto_sent_receipts_v1';

function hasAutoSentReceipt(key: string): boolean {
  if (autoSentReceiptIds.has(key)) return true;
  try {
    const raw = localStorage.getItem(WA_AUTO_SENT_STORAGE_KEY);
    if (!raw) return false;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.includes(key);
  } catch {
    return false;
  }
}

function markAutoSentReceipt(key: string): void {
  autoSentReceiptIds.add(key);
  try {
    const raw = localStorage.getItem(WA_AUTO_SENT_STORAGE_KEY);
    const arr: string[] = raw ? JSON.parse(raw) : [];
    const next = Array.isArray(arr) ? arr.filter((k) => k !== key) : [];
    next.push(key);
    localStorage.setItem(WA_AUTO_SENT_STORAGE_KEY, JSON.stringify(next.slice(-300)));
  } catch {
    // ignore storage quota errors
  }
}

const buildReceiptPdfDoc = (
  receipt: PrintableReceiptData,
  establishment: EstablishmentConfig,
  currency: string
): jsPDF => {
  const branding = resolveHospitalBranding(establishment);
  const fmtAmt = (val: number) =>
    Math.round(Number(val) || 0)
      .toLocaleString('fr-FR')
      .replace(/[\u00A0\u202F]/g, ' ');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  // 1. Establishment Header Banner (with Hospital Logo & Custom Print Accent Color)
  const [accentR, accentG, accentB] = hexToRgbTuple(branding.printAccentColor);
  doc.setFillColor(accentR, accentG, accentB);
  doc.rect(0, 0, 210, 28, 'F');
  let titleX = 15;
  if (branding.logoSrc && /^data:image\/(png|jpeg|jpg|webp)/i.test(branding.logoSrc)) {
    try {
      const fmt = /jpeg|jpg/i.test(branding.logoSrc) ? 'JPEG' : 'PNG';
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14, 5, 18, 18, 2, 2, 'F');
      doc.addImage(branding.logoSrc, fmt, 15.5, 6.5, 15, 15);
      titleX = 36;
    } catch {
      // Fallback to text-only header if image format unsupported by jsPDF
    }
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(branding.name || 'SMART-HOSTO SIH', titleX, 13);
  if (branding.slogan) {
    doc.setFontSize(8);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(203, 213, 225);
    doc.text(branding.slogan.slice(0, 65), titleX, 18.5);
  }
  if (branding.taxId) {
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(148, 163, 184);
    doc.text(branding.taxId.slice(0, 65), titleX, 23.5);
  }

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225); // slate-300
  doc.text(`Tél: ${branding.phone || '+237 600 000 000'}`, 196, 11, { align: 'right' });
  doc.text((branding.address || 'Hôpital Général').slice(0, 46), 196, 16.5, { align: 'right' });
  if (branding.email) {
    doc.text(branding.email.slice(0, 46), 196, 22, { align: 'right' });
  }

  // 2. Receipt Title & Reference
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text('REÇU DE CAISSE & ENCAISSEMENT', 15, 36);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(`Réf : ${receipt.id}   |   Date : ${receipt.date} ${receipt.time || ''}`, 15, 42);

  // 3. Patient & Cashier Info Box (zero-overlap 2-row layout)
  const patientFullLabel = `${receipt.patientName || ''}${receipt.patientId ? ` (ID: ${receipt.patientId})` : ''}`.trim();
  doc.setFontSize(9);
  const patientLines = doc.splitTextToSize(patientFullLabel, 148);
  const infoBoxHeight = patientLines.length > 1 ? 26 : 21;

  doc.setFillColor(248, 250, 252); // slate-50
  doc.rect(15, 47, 180, infoBoxHeight, 'F');
  doc.setDrawColor(226, 232, 240);
  doc.rect(15, 47, 180, infoBoxHeight, 'S');

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.text('Patient :', 20, 54);
  doc.setFont('helvetica', 'normal');
  doc.text(patientLines, 38, 54);

  const row2Y = 54 + patientLines.length * 4.5 + 3;
  const pdfStaffLabel = receipt.staffRoleLabel || (
    receipt.type === 'VENTE_PHARMACIE' || /pharmac/i.test(receipt.operatorRole || receipt.department || '')
      ? 'Pharmacien(e)'
      : 'Caissier(e)'
  );
  doc.setFont('helvetica', 'bold');
  doc.text(`${pdfStaffLabel} :`, 20, row2Y);
  doc.setFont('helvetica', 'normal');
  const staffText = `${receipt.operatorName || 'Non renseigné'}${receipt.operatorRole ? ` (${receipt.operatorRole})` : ''}`;
  doc.text(staffText.slice(0, 55), 48, row2Y);

  if (receipt.paymentMethod) {
    doc.setFont('helvetica', 'bold');
    doc.text('Mode :', 142, row2Y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(receipt.paymentMethod).slice(0, 22), 190, row2Y, { align: 'right' });
  }

  // 4. Items Table (Detailed Itemized Prestations + Partner Advantage)
  const tableRows = (receipt.items || []).map(it => {
    const qty = Math.max(1, Number(it.quantity || 1));
    const unitP = Number(it.unitPrice ?? Math.round((it.grossTotal ?? it.totalPrice ?? 0) / qty));
    const descParts = [it.name];
    if (it.subLabel) descParts.push(it.subLabel);
    if (it.partnerAdvantage && it.partnerAdvantage > 0) {
      descParts.push(
        `Avantage Partenaire${it.partnerRate ? ` -${it.partnerRate}%` : ''} (-${fmtAmt(it.partnerAdvantage)} ${currency})`
      );
    }
    const netLine = it.netTotal !== undefined ? it.netTotal : (it.totalPrice || 0);
    return [
      descParts.join('\n'),
      String(qty),
      `${fmtAmt(unitP)} ${currency}`,
      `${fmtAmt(netLine)} ${currency}`
    ];
  });

  autoTable(doc, {
    startY: 47 + infoBoxHeight + 5,
    margin: { left: 15, right: 15 },
    tableWidth: 180,
    head: [['Désignation / Prestation', 'Qté', 'Prix Unitaire', 'Sous-total Net']],
    body: tableRows,
    theme: 'striped',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    styles: { fontSize: 8.5, cellPadding: 3 },
    columnStyles: {
      0: { cellWidth: 92 },
      1: { halign: 'center', cellWidth: 16 },
      2: { halign: 'right', cellWidth: 36 },
      3: { halign: 'right', cellWidth: 36, fontStyle: 'bold' }
    },
    didParseCell: (data) => {
      if (data.section === 'head') {
        if (data.column.index === 1) data.cell.styles.halign = 'center';
        if (data.column.index === 2 || data.column.index === 3) data.cell.styles.halign = 'right';
      }
    }
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 120;
  const pdfGross = Number(receipt.subtotal || receipt.totalAmount || 0);
  const pdfPartner = Number(receipt.insuranceCoverage || 0);
  const pdfCredit = Number(receipt.creditApplied || 0);
  const boxHeight = 32 + (pdfPartner > 0 ? 7 : 0) + (pdfCredit > 0 ? 7 : 0) + (receipt.changeGiven && receipt.changeGiven > 0 ? 7 : 0);

  // 5. Totals Section (aligned cleanly to x=110..195)
  doc.setFillColor(241, 245, 249);
  doc.rect(110, finalY + 6, 85, boxHeight, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.rect(110, finalY + 6, 85, boxHeight, 'S');

  let curY = finalY + 13;
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('Total Brut :', 115, curY);
  doc.text(`${fmtAmt(pdfGross)} ${currency}`, 190, curY, { align: 'right' });
  curY += 6.5;

  if (pdfPartner > 0) {
    doc.setTextColor(5, 150, 105);
    doc.setFont('helvetica', 'bold');
    doc.text('Total Avantage Partenaire :', 115, curY);
    doc.text(`-${fmtAmt(pdfPartner)} ${currency}`, 190, curY, { align: 'right' });
    curY += 6.5;
  }

  if (pdfCredit > 0) {
    doc.setTextColor(5, 150, 105);
    doc.text('Avoir / Avance déduit :', 115, curY);
    doc.text(`-${fmtAmt(pdfCredit)} ${currency}`, 190, curY, { align: 'right' });
    curY += 6.5;
  }

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Total Net Encaissé :', 115, curY + 1);
  doc.setTextColor(16, 185, 129);
  doc.text(`${fmtAmt(receipt.totalAmount || 0)} ${currency}`, 190, curY + 1, { align: 'right' });
  curY += 7;

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('Montant Reçu :', 115, curY);
  doc.text(`${fmtAmt(receipt.amountPaid || 0)} ${currency}`, 190, curY, { align: 'right' });
  curY += 6.5;

  if (receipt.changeGiven && receipt.changeGiven > 0) {
    doc.setTextColor(5, 150, 105);
    doc.setFont('helvetica', 'bold');
    doc.text('Monnaie Rendue :', 115, curY);
    doc.text(`${fmtAmt(receipt.changeGiven)} ${currency}`, 190, curY, { align: 'right' });
  }

  // 6. Security & Custom Hospital Footer
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(branding.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.', 15, 278);
  doc.setTextColor(148, 163, 184);
  doc.text('Ce reçu constitue une preuve officielle de paiement certifiée et enregistrée dans le système SMART-HOSTO.', 15, 283);

  return doc;
};

export interface ReceiptItem {
  id?: string;
  name: string;
  subLabel?: string;
  quantity: number;
  unitPrice?: number;
  grossTotal?: number;
  partnerRate?: number;
  partnerAdvantage?: number;
  netTotal?: number;
  totalPrice: number;
  category?: string;
}

export interface PrintableReceiptData {
  id: string;
  date: string;
  time?: string;
  type?: 'TICKET_ADMISSION' | 'RECU_ENCAISSEMENT' | 'VENTE_PHARMACIE' | 'FACTURE' | 'TICKET_PHARMACIE_CAISSE';
  title?: string;
  pharmacySourceTag?: 'PHARMACIE — VENTE DIRECTE' | 'PHARMACIE — ORDONNANCE';
  pharmacyPaymentStatusText?: string;
  pharmacistName?: string;
  printedByCaisseName?: string;
  printedAtText?: string;
  patientName: string;
  patientId?: string;
  dmeId?: string;
  patientPhone?: string;
  patientAddress?: string;
  operatorName?: string;
  operatorId?: string;
  operatorRole?: string;
  staffRoleLabel?: 'Caissier(e)' | 'Pharmacien(e)' | string;
  paymentMethod?: string;
  department?: string;
  doctorName?: string;
  items: ReceiptItem[];
  subtotal?: number;
  insuranceCoverage?: number;
  insuranceName?: string;
  discountLabel?: string;
  previousDebt?: number;
  totalAmount: number;
  amountPaid: number;
  changeGiven?: number;
  creditApplied?: number;
  newDebt?: number;
  newAdvance?: number;
  isPaid?: boolean;
  notes?: string;
  footer?: string;
}

interface PrintReceiptModalProps {
  receipt: PrintableReceiptData;
  establishment: EstablishmentConfig;
  initialFormat?: 'THERMAL_80MM' | 'A4';
  onClose: () => void;
  onAdminAdjust?: () => void;
  onAfterPrint?: () => void;
  disableAutoWhatsApp?: boolean;
}

export const PrintReceiptModal: React.FC<PrintReceiptModalProps> = ({
  receipt,
  establishment,
  initialFormat,
  onClose,
  onAdminAdjust,
  onAfterPrint,
  disableAutoWhatsApp = false
}) => {
  const defaultFormat = initialFormat || establishment.receiptFormat || 'THERMAL_80MM';
  const [selectedFormat, setSelectedFormat] = useState<'THERMAL_80MM' | 'A4'>(defaultFormat);
  const branding = useHospitalBranding(establishment);

  const currency = establishment.currency || 'FCFA';

  useEffect(() => {
    document.body.classList.add('has-print-modal');

    // Intercept keyboard shortcut Ctrl+P / Cmd+P to invoke isolated receipt printing
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrint();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.classList.remove('has-print-modal');
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedFormat]);

  const formatMoney = (val?: number) => {
    return (val || 0).toLocaleString('fr-FR');
  };

  const handlePrint = () => {
    // Triggers standard native browser print with zero background bleed
    window.print();
    onAfterPrint?.();
  };

  const [showWaModal, setShowWaModal] = useState(false);
  const [waSentSuccess, setWaSentSuccess] = useState(false);
  const [patientPhone, setPatientPhone] = useState(receipt.patientPhone || '');

  // Automatic WhatsApp send for Caisse Receipts & Invoices when enabled in Paramètres
  useEffect(() => {
    if (disableAutoWhatsApp) return;
    if (branding.whatsappReceiptMode !== 'AUTO') return;
    if (receipt.isPaid === false || receipt.type === 'TICKET_ADMISSION') return;
    const tenantId = getActiveTenantId(null, establishment);
    const dedupKey = `${tenantId}::${receipt.id}`;
    if (!receipt.id || hasAutoSentReceipt(dedupKey)) return;

    const rawPhone = String(receipt.patientPhone || '').replace(/[\s\-\(\)\.]/g, '').trim();
    if (!rawPhone || rawPhone.length < 8) return;
    const cleanPhone = /^[26][0-9]{8}$/.test(rawPhone) ? `237${rawPhone}` : rawPhone.replace(/^\+/, '');

    markAutoSentReceipt(dedupKey);
    (async () => {
      try {
        const pdfDoc = buildReceiptPdfDoc(receipt, establishment, currency);
        const rawPdf = pdfDoc.output('datauristring');
        const commaIdx = rawPdf.indexOf(',');
        const pdfBase64 = commaIdx !== -1 ? rawPdf.slice(commaIdx + 1).trim() : rawPdf.trim();
        const resp = await fetch(getApiUrl('/api/whatsapp/send-document'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: cleanPhone,
            documentType: 'RECEIPT',
            patientName: receipt.patientName,
            patientId: receipt.patientId || receipt.dmeId,
            title: receipt.title || 'Reçu de Paiement & Facture',
            summaryLines: [
              `Référence : ${receipt.id}`,
              `Date : ${receipt.date} ${receipt.time || ''}`,
              `Total réglé : ${(receipt.amountPaid || 0).toLocaleString('fr-FR')} ${currency}`,
            ],
            totalAmount: receipt.amountPaid,
            currency,
            pdfBase64,
            pdfFilename: `Recu_${receipt.id}.pdf`,
            staffName: receipt.operatorName,
            staffRole: receipt.staffRoleLabel || receipt.operatorRole,
            tenantId: getActiveTenantId(null, establishment),
          }),
        });
        if (resp.ok) {
          const json = await resp.json().catch(() => ({}));
          if (json?.success) {
            setWaSentSuccess(true);
            window.dispatchEvent(
              new CustomEvent('app-notification', {
                detail: `Reçu ${receipt.id} envoyé automatiquement par WhatsApp à ${receipt.patientName}.`,
              })
            );
          }
        }
      } catch (err) {
        console.warn('[Auto-WhatsApp Receipt] skipped:', err);
      }
    })();
  }, [branding.whatsappReceiptMode, receipt.id, receipt.patientPhone, receipt.isPaid, receipt.type]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div id="ticket-print-portal" className={`ticket-modal-backdrop fixed inset-0 z-[150] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto ${
      selectedFormat === 'THERMAL_80MM' ? 'print-format-thermal' : 'print-format-a4'
    }`}>
      {/* Dynamic Airtight Print CSS Isolation: hides dashboard background, sidebar & chrome entirely */}
      <style>{`
        @media print {
          /* Complete elimination of background app and root chrome */
          body.has-print-modal > #root,
          body.has-print-modal > *:not(#ticket-print-portal):not(script):not(style) {
            display: none !important;
          }

          html, body {
            background: #ffffff !important;
            color: #000000 !important;
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            min-height: auto !important;
            overflow: visible !important;
          }

          #ticket-print-portal,
          .ticket-modal-backdrop {
            position: static !important;
            background: transparent !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
            padding: 0 !important;
            margin: 0 !important;
            overflow: visible !important;
            display: block !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: auto !important;
          }

          .ticket-print-wrapper {
            position: static !important;
            margin: 0 auto !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
            max-height: none !important;
            height: auto !important;
            overflow: visible !important;
            display: block !important;
            width: 100% !important;
          }

          .ticket-scroll-area {
            max-height: none !important;
            height: auto !important;
            overflow: visible !important;
            padding: 0 !important;
            margin: 0 !important;
            background: transparent !important;
            display: block !important;
          }

          .no-print,
          .no-print *,
          .ticket-actions-bar,
          .ticket-actions-bar *,
          button {
            display: none !important;
          }

          tr, .avoid-break {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}</style>

      {/* Format-specific dynamic @page CSS rule for browser print preview */}
      {selectedFormat === 'THERMAL_80MM' ? (
        <style>{`
          @media print {
            @page {
              size: 80mm auto !important;
              margin: 0 !important;
            }
            #thermal-receipt {
              display: block !important;
              width: 76mm !important;
              max-width: 76mm !important;
              margin: 0 auto !important;
              padding: 2mm 1mm !important;
              border: none !important;
              box-shadow: none !important;
              background: #ffffff !important;
              color: #000000 !important;
              font-family: 'Courier New', Courier, monospace !important;
            }
            #a4-receipt {
              display: none !important;
            }
          }
        `}</style>
      ) : (
        <style>{`
          @media print {
            @page {
              size: A4 portrait !important;
              margin: 8mm 10mm !important;
            }
            #a4-receipt {
              display: block !important;
              width: 100% !important;
              max-width: 190mm !important;
              margin: 0 auto !important;
              padding: 0 !important;
              border: none !important;
              box-shadow: none !important;
              background: #ffffff !important;
              color: #000000 !important;
            }
            #thermal-receipt {
              display: none !important;
            }
          }
        `}</style>
      )}

      <div className={`ticket-print-wrapper bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200 transition-all ${
        selectedFormat === 'THERMAL_80MM' 
          ? 'w-full max-w-[86mm] max-h-[92vh] min-h-0 print-format-thermal' 
          : 'w-full max-w-4xl lg:max-w-5xl max-h-[92vh] min-h-0 print-format-a4'
      }`}>
        
        {/* MODAL CONTROL HEADER (NO-PRINT) */}
        <div className="no-print p-4 sm:p-5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs">
              <Printer size={18} />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 leading-tight">
                Aperçu Impression
              </h3>
              <p className="text-[10px] text-slate-500 font-mono">
                Réf: {receipt.id}
              </p>
            </div>
          </div>

          {/* FORMAT TOGGLE SWITCHER */}
          <div className="flex items-center gap-1.5 bg-slate-200/70 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSelectedFormat('THERMAL_80MM')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${
                selectedFormat === 'THERMAL_80MM'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Receipt size={14} />
              <span>Supermarché (80mm)</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedFormat('A4')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${
                selectedFormat === 'A4'
                  ? 'bg-white text-blue-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText size={14} />
              <span>Format A4</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
            title="Fermer"
          >
            <X size={18} />
          </button>
        </div>

        {/* TICKET / INVOICE BODY */}
        <div className={`ticket-scroll-area flex-1 min-h-0 overflow-y-auto custom-scrollbar flex items-start justify-center ${
          selectedFormat === 'THERMAL_80MM' 
            ? 'p-2 sm:p-3 bg-white' 
            : 'p-4 sm:p-6 bg-slate-100/60'
        }`}>

          {/* ========================================================= */}
          {/* OPTION A: SUPERMARKET THERMAL RECEIPT (80mm)             */}
          {/* ========================================================= */}
          {selectedFormat === 'THERMAL_80MM' && (
            <div 
              id="thermal-receipt"
              className="bg-white p-3 sm:p-4 text-slate-900 text-xs w-full max-w-[72mm] space-y-2.5 box-border shrink-0"
              style={{
                width: '72mm',
                maxWidth: '100%',
                margin: '0 auto',
                fontFamily: getPrintFontCss(branding.printFontFamily),
              }}
            >
              {/* Unified Hospital Branding Header (Logo + Name + Address + Phone + NIU) */}
              <PrintableHeader branding={branding} variant="THERMAL_80MM" />

              {/* Receipt Title */}
              {receipt.type === 'TICKET_PHARMACIE_CAISSE' ? (
                <div className="my-2 border-2 border-slate-900 text-center overflow-hidden">
                  <div className="bg-slate-900 text-white py-1 px-1.5 font-black text-[10.5px] uppercase tracking-wider">
                    TICKET PHARMACIE — DÉLIVRANCE
                  </div>
                  <div className="py-1 px-1.5 bg-slate-100 text-[9px] font-black uppercase tracking-wide text-slate-900 border-t border-slate-900">
                    [{receipt.pharmacySourceTag || 'PHARMACIE — VENTE DIRECTE'}]
                  </div>
                  <div className="py-0.5 text-[9.5px] font-bold text-slate-800 border-t border-dashed border-slate-400">
                    N° {receipt.id}
                  </div>
                </div>
              ) : (
                <div
                  className="text-center py-1.5 bg-slate-50 border-y border-dashed"
                  style={{ borderColor: branding.printAccentColor || '#0f172a' }}
                >
                  <p
                    className="font-black text-xs uppercase tracking-wider"
                    style={{ color: branding.printAccentColor || '#0f172a' }}
                  >
                    {receipt.title || (receipt.type === 'TICKET_ADMISSION' ? 'TICKET D\'ADMISSION' : 'REÇU DE PAIEMENT — CAISSE')}
                  </p>
                  <p className="text-[9.5px] font-bold text-slate-600">N° {receipt.id}</p>
                </div>
              )}

              {/* Patient & Date Meta */}
              <div className="text-[10px] space-y-1 pb-2 border-b border-dashed border-slate-300">
                <div className="flex justify-between">
                  <span className="text-slate-500">Date :</span>
                  <span className="font-bold">{receipt.date} {receipt.time ? `• ${receipt.time}` : ''}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Patient :</span>
                  <span className="font-black truncate max-w-[170px]">{receipt.patientName}</span>
                </div>
                {(receipt.patientId || receipt.dmeId) && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Identifiant :</span>
                    <span className="font-bold">{receipt.patientId || receipt.dmeId}</span>
                  </div>
                )}
                {receipt.department && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Service :</span>
                    <span className="font-bold">{receipt.department}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">
                    {receipt.staffRoleLabel || (receipt.type === 'VENTE_PHARMACIE' || /pharmac/i.test(receipt.operatorRole || receipt.department || '') ? 'Pharmacien(e)' : 'Caissier(e)')} :
                  </span>
                  <span className="font-black text-slate-900">{receipt.operatorName || 'Agent de Caisse'}</span>
                </div>
                {receipt.doctorName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Prescripteur :</span>
                    <span className="font-bold text-slate-800">{receipt.doctorName}</span>
                  </div>
                )}
              </div>

              {/* Prestations Table — Detailed Itemized Breakdown */}
              <div className="pb-2 border-b border-dashed border-slate-300">
                <table className="w-full text-[9.5px]">
                  <thead>
                    <tr className="border-b border-slate-300 text-slate-600 font-bold">
                      <th className="text-left pb-1">Désignation / P.U.</th>
                      <th className="text-center pb-1 px-1">Qté</th>
                      <th className="text-right pb-1">Net ({currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dotted divide-slate-200">
                    {receipt.items.map((item, idx) => {
                      const qty = Math.max(1, Number(item.quantity || 1));
                      const grossLine = Number(item.grossTotal ?? (item.unitPrice ? item.unitPrice * qty : item.totalPrice));
                      const unitP = Number(item.unitPrice ?? Math.round(grossLine / qty));
                      const partnerAdv = Number(item.partnerAdvantage || 0);
                      const netLine = item.netTotal !== undefined ? Number(item.netTotal) : Number(item.totalPrice || 0);
                      return (
                        <tr key={item.id || idx}>
                          <td className="py-1 pr-1 font-semibold leading-tight">
                            <div className="text-slate-900">{item.name}</div>
                            <div className="text-[8px] font-normal text-slate-500 leading-tight">
                              P.U.: {formatMoney(unitP)} {currency}
                              {item.subLabel ? ` • ${item.subLabel}` : ''}
                            </div>
                            {partnerAdv > 0 && (
                              <div className="text-[8px] font-bold text-emerald-700 leading-tight">
                                Partenaire{item.partnerRate ? ` (-${item.partnerRate}%)` : ''} : -{formatMoney(partnerAdv)} {currency}
                              </div>
                            )}
                          </td>
                          <td className="py-1 px-1 text-center font-bold align-top">{qty}</td>
                          <td className="py-1 text-right font-black align-top whitespace-nowrap">
                            {partnerAdv > 0 && grossLine !== netLine && (
                              <div className="text-[7.5px] font-normal text-slate-400 line-through">
                                {formatMoney(grossLine)}
                              </div>
                            )}
                            <div>{formatMoney(netLine)}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Financial Recap */}
              <div className="text-[10px] space-y-1 pb-2 border-b border-dashed border-slate-300">
                {(() => {
                  const computedGross =
                    receipt.subtotal !== undefined && receipt.subtotal > 0
                      ? receipt.subtotal
                      : receipt.items.reduce(
                          (s, it) => s + Number(it.grossTotal ?? it.totalPrice ?? 0),
                          0
                        ) || receipt.totalAmount;
                  const totalPartnerAdv = Number(receipt.insuranceCoverage || 0);
                  return (
                    <>
                      <div className="flex justify-between text-slate-600">
                        <span>Total Brut :</span>
                        <span className="font-bold">{formatMoney(computedGross)} {currency}</span>
                      </div>

                      {totalPartnerAdv > 0 && (
                        <div className="flex justify-between text-emerald-700 font-bold">
                          <span>{receipt.discountLabel || `Total Avantage Partenaire${receipt.insuranceName ? ` (${receipt.insuranceName})` : ''}`} :</span>
                          <span>-{formatMoney(totalPartnerAdv)} {currency}</span>
                        </div>
                      )}
                    </>
                  );
                })()}

                {receipt.previousDebt !== undefined && receipt.previousDebt > 0 && (
                  <div className="flex justify-between text-rose-600 font-bold">
                    <span>Dette antérieure incluse :</span>
                    <span>+{formatMoney(receipt.previousDebt)} {currency}</span>
                  </div>
                )}

                {receipt.creditApplied !== undefined && receipt.creditApplied > 0 && (
                  <div className="flex justify-between text-emerald-600 font-bold">
                    <span>Avoir / Avance déduit :</span>
                    <span>-{formatMoney(receipt.creditApplied)} {currency}</span>
                  </div>
                )}

                <div className="flex justify-between items-center text-xs font-black pt-1 border-t border-slate-300">
                  <span>TOTAL NET ENCAISSÉ :</span>
                  <span className="text-sm">{formatMoney(receipt.totalAmount)} {currency}</span>
                </div>

                <div className="flex justify-between text-slate-700 pt-1">
                  <span>Montant Reçu ({receipt.paymentMethod || 'Espèces'}) :</span>
                  <span className="font-bold">{formatMoney(receipt.amountPaid)} {currency}</span>
                </div>

                {receipt.changeGiven !== undefined && receipt.changeGiven > 0 && (
                  <div className="flex justify-between text-emerald-700 font-bold">
                    <span>Monnaie Rendue :</span>
                    <span>{formatMoney(receipt.changeGiven)} {currency}</span>
                  </div>
                )}

                {receipt.newAdvance !== undefined && receipt.newAdvance > 0 && (
                  <div className="flex justify-between text-blue-700 font-bold">
                    <span>Avance conservée :</span>
                    <span>+{formatMoney(receipt.newAdvance)} {currency}</span>
                  </div>
                )}

                {receipt.newDebt !== undefined && receipt.newDebt > 0 && (
                  <div className="flex justify-between text-rose-700 font-bold">
                    <span>Reste à payer (Dette) :</span>
                    <span>{formatMoney(receipt.newDebt)} {currency}</span>
                  </div>
                )}
              </div>

              {/* Footer */}
              {receipt.type === 'TICKET_PHARMACIE_CAISSE' ? (
                <div className="space-y-1.5 pt-1 font-sans">
                  <div className="border-2 border-slate-900 py-1 px-1.5 text-center font-black text-[9.5px] uppercase tracking-wide text-slate-900 bg-slate-50">
                    {receipt.pharmacyPaymentStatusText || 'STATUT : RÉGLÉ À LA PHARMACIE'}
                  </div>
                  <div className="text-[8.5px] text-slate-800 space-y-0.5 pt-1 border-t border-dashed border-slate-300 leading-snug">
                    <div>
                      <span className="font-semibold text-slate-600">Préparé / Délivré par (Pharmacie) : </span>
                      <span className="font-black">{receipt.pharmacistName || receipt.operatorName || 'Pharmacien(ne)'}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-600">Imprimé à la Caisse par : </span>
                      <span className="font-black">{receipt.printedByCaisseName || 'Agent de Caisse'}</span>
                      <span> — {receipt.printedAtText || new Date().toLocaleString('fr-FR')}</span>
                    </div>
                  </div>
                  <p className="text-center text-[8.5px] text-slate-500 pt-0.5">
                    {receipt.footer || branding.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.'}
                  </p>
                </div>
              ) : (
                <div className="text-center text-[9px] text-slate-500 space-y-1 pt-1 font-sans">
                  <p className="font-bold uppercase tracking-wider text-slate-700">
                    {receipt.isPaid !== false ? '✓ ACQUITTÉ & CERTIFIÉ' : 'EN ATTENTE DE RÈGLEMENT'}
                  </p>
                  <p>{receipt.footer || branding.invoiceFooter || 'Merci pour votre confiance — Prompt rétablissement.'}</p>
                  <p className="text-[8px] text-slate-400 font-mono">Imprimé via SmartHosto SIH • {new Date().toLocaleTimeString('fr-FR')}</p>
                </div>
              )}
            </div>
          )}

          {/* ========================================================= */}
          {/* OPTION B: STANDARD A4 INVOICE / RECEIPT                  */}
          {/* ========================================================= */}
          {selectedFormat === 'A4' && (
            <div 
              id="a4-receipt"
              className="bg-white p-6 sm:p-10 shadow-sm border border-slate-200 rounded-2xl text-slate-900 w-full max-w-full space-y-6"
              style={{ fontFamily: getPrintFontCss(branding.printFontFamily) }}
            >
              {/* A4 Official Hospital Header (Unified Logo Top-Left + Facility Registration Details) */}
              <PrintableHeader
                branding={branding}
                variant="A4"
                documentBadge="DOCUMENT OFFICIEL"
                documentTitle={
                  receipt.title ||
                  (receipt.type === 'TICKET_ADMISSION'
                    ? "FICHE D'ORIENTATION & ADMISSION"
                    : 'REÇU DE PAIEMENT & FACTURE')
                }
                documentRef={receipt.id}
                documentDate={`${receipt.date}${receipt.time ? ` • ${receipt.time}` : ''}`}
              />

              {/* Bilateral Information Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Left: Patient Details */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1.5">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Bénéficiaire des Soins</p>
                  <p className="text-base font-black text-slate-900">{receipt.patientName}</p>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pt-1">
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold">Identifiant / DME :</span>
                      <span className="font-mono font-bold">{receipt.patientId || receipt.dmeId || 'N/A'}</span>
                    </div>
                    {receipt.patientPhone && (
                      <div>
                        <span className="text-slate-400 block text-[10px] font-bold">Téléphone :</span>
                        <span>{receipt.patientPhone}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Payment & Administrative Details */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1.5">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Détails Administratifs</p>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pt-1">
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold">Service clinique :</span>
                      <span className="font-bold text-slate-900">{receipt.department || 'Consultations & Soins'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold">Mode de règlement :</span>
                      <span className="font-bold text-slate-900 uppercase">{receipt.paymentMethod || 'ESPÈCES'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold">
                        {receipt.staffRoleLabel || (receipt.type === 'VENTE_PHARMACIE' || /pharmac/i.test(receipt.operatorRole || receipt.department || '') ? 'Pharmacien(e)' : 'Caissier(e)')} :
                      </span>
                      <span className="font-black text-slate-900">{receipt.operatorName || 'Non renseigné'}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold">Statut de quittance :</span>
                      <span className="inline-flex items-center gap-1 font-black text-emerald-700">
                        <CheckCircle2 size={12} /> {receipt.isPaid !== false ? 'Soldé' : 'En attente'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Prestations Table */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-900 text-white font-black uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="py-3 px-4">#</th>
                      <th className="py-3 px-4">Prestation / Acte / Produit</th>
                      <th className="py-3 px-4 text-center">Quantité</th>
                      <th className="py-3 px-4 text-right">Prix Unitaire</th>
                      <th className="py-3 px-4 text-right">Montant Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receipt.items.map((item, idx) => (
                      <tr key={idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}>
                        <td className="py-2.5 px-4 font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">
                          <div>{item.name}</div>
                          {item.subLabel && (
                            <div className="text-[10px] font-medium text-slate-500">{item.subLabel}</div>
                          )}
                          {item.partnerAdvantage && item.partnerAdvantage > 0 && (
                            <div className="text-[10px] font-bold text-emerald-600">
                              Avantage Partenaire{item.partnerRate ? ` (-${item.partnerRate}%)` : ''} : -{formatMoney(item.partnerAdvantage)} {currency}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-center font-bold text-slate-700">{item.quantity}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                          {formatMoney(item.unitPrice || (item.totalPrice / Math.max(1, item.quantity)))} {currency}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-black text-slate-900">
                          {formatMoney(item.totalPrice)} {currency}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Financial Recap Table */}
              <div className="flex justify-end">
                <div className="w-full max-w-sm space-y-2 bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Total Prestations Brut :</span>
                    <span className="font-bold">{formatMoney(receipt.subtotal || receipt.totalAmount)} {currency}</span>
                  </div>

                  {receipt.previousDebt !== undefined && receipt.previousDebt > 0 && (
                    <div className="flex justify-between text-rose-600 font-bold">
                      <span>Dettes antérieures incluses :</span>
                      <span>+{formatMoney(receipt.previousDebt)} {currency}</span>
                    </div>
                  )}

                  {receipt.insuranceCoverage !== undefined && receipt.insuranceCoverage > 0 && (
                    <div className="flex justify-between text-emerald-600 font-bold">
                      <span>{receipt.discountLabel || `Prise en charge ${receipt.insuranceName || 'Assurance'}`} :</span>
                      <span>-{formatMoney(receipt.insuranceCoverage)} {currency}</span>
                    </div>
                  )}

                  {receipt.creditApplied !== undefined && receipt.creditApplied > 0 && (
                    <div className="flex justify-between text-emerald-600 font-bold">
                      <span>Avoir patient déduit :</span>
                      <span>-{formatMoney(receipt.creditApplied)} {currency}</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center text-sm font-black text-slate-900 pt-2 border-t-2 border-slate-300">
                    <span>MONTANT NET ACQUITTÉ :</span>
                    <span className="text-base text-blue-600 font-mono">{formatMoney(receipt.totalAmount)} {currency}</span>
                  </div>

                  <div className="flex justify-between text-slate-600 pt-1 border-t border-slate-200">
                    <span>Montant réglé ({receipt.paymentMethod || 'Espèces'}) :</span>
                    <span className="font-bold">{formatMoney(receipt.amountPaid)} {currency}</span>
                  </div>

                  {receipt.changeGiven !== undefined && receipt.changeGiven > 0 && (
                    <div className="flex justify-between text-emerald-600 font-bold">
                      <span>Monnaie rendue :</span>
                      <span>{formatMoney(receipt.changeGiven)} {currency}</span>
                    </div>
                  )}

                  {receipt.newDebt !== undefined && receipt.newDebt > 0 && (
                    <div className="flex justify-between text-rose-600 font-black">
                      <span>Reste dû (Dette en compte) :</span>
                      <span>{formatMoney(receipt.newDebt)} {currency}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Legal Footer */}
              <div className="pt-4 border-t border-slate-100 text-center text-[10px] text-slate-500 space-y-0.5">
                <p className="font-bold text-slate-700">
                  {establishment.name} — {establishment.taxId || 'Agrément Ministère de la Santé'}
                </p>
                <p>{receipt.footer || establishment.invoiceFooter || 'Merci de votre confiance. En cas de réclamation, veuillez contacter le service facturation.'}</p>
              </div>
            </div>
          )}

        </div>

        {/* MODAL BOTTOM ACTION BAR (NO-PRINT) */}
        <div className="ticket-actions-bar no-print p-4 sm:p-5 bg-white border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">Format actif :</span>
            <strong className="text-xs text-slate-800">{selectedFormat === 'THERMAL_80MM' ? 'Supermarché (80mm)' : 'Pleine Page (A4)'}</strong>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onAdminAdjust && (
              <button
                type="button"
                onClick={onAdminAdjust}
                className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 font-black text-xs transition-all flex items-center gap-2 cursor-pointer"
                title="Admin : Annuler cette facture ou retirer des articles individuels"
              >
                <RotateCcw size={14} />
                <span>Annuler / Retirer articles</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowWaModal(true)}
              className={`px-4 py-2.5 rounded-xl font-bold text-xs transition-all flex items-center gap-2 cursor-pointer shadow-xs active:scale-[0.98] ${
                waSentSuccess
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20'
              }`}
              title="Transmettre le reçu au patient sur son WhatsApp"
            >
              {waSentSuccess ? (
                <Check size={15} className="text-emerald-700 font-black" />
              ) : (
                <MessageSquare size={15} />
              )}
              <span>
                {waSentSuccess ? 'Reçu envoyé sur WhatsApp !' : 'Envoyer sur WhatsApp 📲'}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer shadow-xs shadow-blue-600/20 active:scale-[0.98]"
            >
              <Printer size={16} />
              <span>Imprimer ({selectedFormat === 'THERMAL_80MM' ? '80mm' : 'A4'})</span>
            </button>
          </div>
        </div>

      </div>

      {/* Styled In-App WhatsApp Dispatch & Persistence Modal */}
      <WhatsAppDocumentModal
        isOpen={showWaModal}
        onClose={() => setShowWaModal(false)}
        patientName={receipt.patientName}
        patientId={receipt.patientId || (receipt as any).dmeId}
        initialPhone={patientPhone || receipt.patientPhone}
        documentType="RECEIPT"
        documentTitle={receipt.title || 'Reçu de Paiement Hospitalier'}
        summaryLines={(receipt.items || []).map(
          it => `${it.name} (x${it.quantity}) : ${(it.totalPrice || 0).toLocaleString('fr-FR')} ${currency}`
        )}
        totalAmount={receipt.amountPaid}
        currency={currency}
        getPdfBase64={() => buildReceiptPdfDoc(receipt, establishment, currency).output('datauristring')}
        pdfFilename={`Recu_Caisse_${receipt.id || Date.now()}.pdf`}
        staffName={receipt.operatorName || 'La Caisse'}
        staffRole={receipt.operatorRole || 'CAISSIER'}
        onPhoneSaved={(newPhone) => {
          setPatientPhone(newPhone);
          receipt.patientPhone = newPhone;
        }}
        onSuccess={() => {
          setWaSentSuccess(true);
          setTimeout(() => setWaSentSuccess(false), 8000);
        }}
      />
    </div>,
    document.body
  );
};
