import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { EstablishmentConfig } from '../../types';
import { hexToRgbTuple, resolveHospitalBranding } from './hospitalBranding';

export interface ConsultationReportPdfInput {
  establishment: EstablishmentConfig;
  referenceId?: string;
  dateStr: string;
  timeStr?: string;
  statusLabel?: string;
  patientName: string;
  patientId?: string;
  age?: string | number;
  gender?: string;
  doctorName?: string;
  serviceName?: string;
  motif?: string;
  observation?: string;
  diagnosticPrincipal?: string;
  diagnosticDifferentiels?: string[];
  vitals?: {
    temp?: string | number;
    bp?: string;
    pulse?: string | number;
    spo2?: string | number;
    weight?: string | number;
  };
  examens?: Array<{ name: string; status?: string; resultSummary?: string }>;
  prescriptions?: Array<{
    name: string;
    posologie?: string;
    quantity?: number;
    conditionnement?: string;
    est_externe?: boolean;
  }>;
  soins?: Array<{ name: string; instructions?: string; quantity?: number }>;
}

export function buildConsultationReportPdfDoc(input: ConsultationReportPdfInput): jsPDF {
  const branding = resolveHospitalBranding(input.establishment);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const [accentR, accentG, accentB] = hexToRgbTuple(branding.printAccentColor);

  // Header Banner
  doc.setFillColor(accentR, accentG, accentB);
  doc.rect(0, 0, 210, 28, 'F');
  let titleX = 14;
  if (branding.logoSrc && /^data:image\/(png|jpeg|jpg|webp)/i.test(branding.logoSrc)) {
    try {
      const fmt = /jpeg|jpg/i.test(branding.logoSrc) ? 'JPEG' : 'PNG';
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14, 5, 18, 18, 2, 2, 'F');
      doc.addImage(branding.logoSrc, fmt, 15.5, 6.5, 15, 15);
      titleX = 36;
    } catch {
      // Fallback to text-only header
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(branding.name || 'SMART-HOSTO SIH', titleX, 13);
  if (branding.slogan) {
    doc.setFontSize(8);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(226, 232, 240);
    doc.text(branding.slogan.slice(0, 62), titleX, 18.5);
  }
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(`Tel: ${branding.phone || ''}`, 196, 11, { align: 'right' });
  doc.text((branding.address || '').slice(0, 44), 196, 16.5, { align: 'right' });
  if (branding.email) {
    doc.text(branding.email.slice(0, 44), 196, 22, { align: 'right' });
  }

  // Document Title
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('COMPTE-RENDU DE CONSULTATION MÉDICALE', 14, 37);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Réf : ${input.referenceId || 'CONSULTATION'}   |   Date : ${input.dateStr}${input.timeStr ? ` ${input.timeStr}` : ''}${
      input.statusLabel ? `   |   Statut : ${input.statusLabel}` : ''
    }`,
    14,
    43
  );

  // Patient Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, 47, 182, 20, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Patient : ${input.patientName}`, 18, 53.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `DME : ${input.patientId || 'N/R'}   |   Âge : ${input.age || 'N/R'}   |   Sexe : ${input.gender || 'N/R'}`,
    18,
    59
  );
  doc.text(
    `Médecin : ${input.doctorName || 'Médecin'}   |   Service : ${input.serviceName || 'Consultation'}`,
    18,
    64
  );

  let y = 73;

  // Vitals if present
  const v = input.vitals;
  if (v && (v.temp || v.bp || v.pulse || v.spo2 || v.weight)) {
    const vitParts = [
      v.temp ? `T°: ${v.temp}°C` : '',
      v.bp ? `TA: ${v.bp}` : '',
      v.pulse ? `Pouls: ${v.pulse} bpm` : '',
      v.spo2 ? `SpO2: ${v.spo2}%` : '',
      v.weight ? `Poids: ${v.weight} kg` : '',
    ].filter(Boolean);
    if (vitParts.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`Constantes Vitales : ${vitParts.join('  •  ')}`, 14, y);
      y += 6;
    }
  }

  const addTextBlock = (heading: string, content: string) => {
    if (!content?.trim()) return;
    if (y > 258) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(accentR, accentG, accentB);
    doc.text(heading, 14, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    const lines = doc.splitTextToSize(content.trim(), 182);
    for (const line of lines) {
      if (y > 275) {
        doc.addPage();
        y = 18;
      }
      doc.text(line, 14, y);
      y += 4.1;
    }
    y += 3;
  };

  addTextBlock('Motif de Consultation', input.motif || '');
  addTextBlock(
    'Diagnostic Retenu',
    [
      input.diagnosticPrincipal || '',
      input.diagnosticDifferentiels?.length
        ? `Hypothèses différentielles : ${input.diagnosticDifferentiels.join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  addTextBlock('Observations Cliniques', input.observation || '');

  // Prescriptions table
  if (input.prescriptions && input.prescriptions.length > 0) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }
    autoTable(doc, {
      startY: y,
      head: [['Médicament / Produit', 'Posologie / Indication', 'Qté']],
      body: input.prescriptions.map((p) => [
        `${p.name}${p.est_externe ? ' (Externe)' : ''}`,
        p.posologie || 'Selon prescription',
        `${p.quantity || 1}${p.conditionnement ? ` ${p.conditionnement}` : ''}`,
      ]),
      theme: 'grid',
      margin: { left: 14, right: 14 },
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [accentR, accentG, accentB], textColor: [255, 255, 255] },
    });
    y = ((doc as any).lastAutoTable?.finalY || y) + 6;
  }

  // Lab Exams table
  if (input.examens && input.examens.length > 0) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }
    autoTable(doc, {
      startY: y,
      head: [['Examen de Laboratoire', 'Statut', 'Résultat / Conclusion']],
      body: input.examens.map((ex) => [
        ex.name,
        ex.status || 'Demandé',
        ex.resultSummary || '—',
      ]),
      theme: 'grid',
      margin: { left: 14, right: 14 },
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255] },
    });
    y = ((doc as any).lastAutoTable?.finalY || y) + 6;
  }

  // Nursing Care
  if (input.soins && input.soins.length > 0) {
    addTextBlock(
      'Soins Infirmiers Prescrits',
      input.soins.map((s) => `• ${s.name}${s.instructions ? ` (${s.instructions})` : ''}`).join('\n')
    );
  }

  // Footer
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    branding.invoiceFooter || `${branding.name || 'SmartHosto SIH'} — Document médical confidentiel.`,
    14,
    287
  );

  return doc;
}
