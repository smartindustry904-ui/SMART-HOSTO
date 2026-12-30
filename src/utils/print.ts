/**
 * SmartHosto SIH - Isolated Print Utility
 * Provides 100% airtight, clean printing for receipts, tickets, and official A4 medical documents.
 * Prints directly via an isolated invisible iframe to prevent any background dashboard/sidebar bleeding.
 */

export interface PrintOptions {
  format?: 'THERMAL_80MM' | 'A4' | 'BOOKLET_A5';
  title?: string;
  onAfterPrint?: () => void;
}

export const printElementDirectly = (
  elementId: string,
  options: PrintOptions | string = {}
): void => {
  const normalizedOptions: PrintOptions =
    typeof options === 'string' ? { format: 'A4', title: options } : options;
  const {
    format = 'THERMAL_80MM',
    title = 'Document SmartHosto',
    onAfterPrint,
  } = normalizedOptions;

  const sourceElement = document.getElementById(elementId);
  if (!sourceElement) {
    console.warn(`[SmartHosto Print] Element with ID "${elementId}" not found. Falling back to native print.`);
    window.print();
    if (onAfterPrint) onAfterPrint();
    return;
  }

  // Remove any previously leftover print frames
  const oldFrame = document.getElementById('smarthosto-print-isolated-frame');
  if (oldFrame) {
    oldFrame.remove();
  }

  // Create an invisible iframe positioned offscreen
  const iframe = document.createElement('iframe');
  iframe.id = 'smarthosto-print-isolated-frame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '-9999px';
  iframe.style.width = '1024px';
  iframe.style.height = '1400px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.zIndex = '-9999';

  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentWindow?.document;
  if (!iframeDoc) {
    console.warn('[SmartHosto Print] Could not access iframe document. Falling back to native print.');
    window.print();
    if (onAfterPrint) onAfterPrint();
    return;
  }

  // Extract all loaded CSS rules synchronously from document.styleSheets so Tailwind & custom classes
  // are immediately available inside the offscreen iframe without waiting on <link> network fetches.
  let stylesHtml = '';
  try {
    Array.from(document.styleSheets).forEach((sheet) => {
      try {
        const rules = sheet.cssRules;
        if (rules && rules.length > 0) {
          let cssText = '';
          for (let i = 0; i < rules.length; i++) {
            const ruleCss = rules[i].cssText;
            if (!ruleCss.includes('ticket-modal-backdrop')) {
              cssText += ruleCss + '\n';
            }
          }
          if (cssText) {
            stylesHtml += `<style>\n${cssText}</style>\n`;
          }
        }
      } catch {
        // Cross-origin stylesheet (e.g. Google Fonts) -> keep its <link> tag
        if (sheet.href) {
          stylesHtml += `<link rel="stylesheet" href="${sheet.href}">\n`;
        }
      }
    });
  } catch {
    // Fallback to raw DOM nodes if document.styleSheets iteration fails
  }

  if (!stylesHtml) {
    document.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => {
      if (!node.textContent?.includes('ticket-modal-backdrop')) {
        stylesHtml += node.outerHTML + '\n';
      }
    });
  }

  // Dedicated clean page rules (80mm thermal roll: 2mm page margin, 72mm printable content width)
  const thermalStyles = `
    @page {
      size: 80mm auto !important;
      margin: 2mm !important;
    }
    html, body {
      width: 76mm !important;
      max-width: 76mm !important;
      margin: 0 auto !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: 'Courier New', Courier, monospace !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      overflow-x: hidden !important;
    }
    #thermal-receipt,
    #thermal-orientation-slip {
      width: 72mm !important;
      max-width: 72mm !important;
      margin: 0 auto !important;
      padding: 1mm 0 !important;
      border: none !important;
      box-shadow: none !important;
      background: #ffffff !important;
      color: #000000 !important;
      box-sizing: border-box !important;
      overflow-wrap: break-word !important;
      word-break: break-word !important;
    }
    .no-print {
      display: none !important;
    }
  `;

  const a4Styles = `
    @page {
      size: A4 portrait !important;
      margin: 8mm 10mm !important;
    }
    html, body {
      width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    #a4-receipt,
    .a4-print-root {
      width: 100% !important;
      max-width: 190mm !important;
      margin: 0 auto !important;
      padding: 0 !important;
      border: none !important;
      box-shadow: none !important;
      background: #ffffff !important;
      color: #000000 !important;
    }
    .no-print,
    .print\\:hidden {
      display: none !important;
    }
    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
  `;

  const bookletA5Styles = `
    @page {
      size: A5 portrait !important;
      margin: 5mm 6mm !important;
    }
    html, body {
      width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif !important;
      font-size: 9pt !important;
      line-height: 1.3 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    #consultation-episode-print-area,
    #active-consultation-report-print-area,
    .booklet-print-root {
      width: 100% !important;
      max-width: 136mm !important;
      margin: 0 auto !important;
      padding: 2mm !important;
      border: none !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-size: 8.5pt !important;
      line-height: 1.28 !important;
    }
    #consultation-episode-print-area > * + *,
    #active-consultation-report-print-area > * + *,
    .booklet-print-root > * + * {
      margin-top: 2.5mm !important;
    }
    #consultation-episode-print-area section,
    #active-consultation-report-print-area section,
    .booklet-print-root section {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    #consultation-episode-print-area h1,
    #active-consultation-report-print-area h1 {
      font-size: 11pt !important;
      line-height: 1.15 !important;
    }
    #consultation-episode-print-area h2,
    #consultation-episode-print-area h3,
    #active-consultation-report-print-area h2,
    #active-consultation-report-print-area h3 {
      font-size: 8.5pt !important;
      margin-bottom: 1.5mm !important;
    }
    #consultation-episode-print-area p,
    #consultation-episode-print-area td,
    #consultation-episode-print-area th,
    #consultation-episode-print-area li,
    #active-consultation-report-print-area p,
    #active-consultation-report-print-area td,
    #active-consultation-report-print-area th,
    #active-consultation-report-print-area li {
      font-size: 8pt !important;
      line-height: 1.25 !important;
    }
    #consultation-episode-print-area img,
    #active-consultation-report-print-area img {
      max-height: 34px !important;
      max-width: 34px !important;
    }
    #consultation-episode-print-area .p-4,
    #consultation-episode-print-area .p-5,
    #consultation-episode-print-area .p-6,
    #active-consultation-report-print-area .p-4,
    #active-consultation-report-print-area .p-5,
    #active-consultation-report-print-area .p-6 {
      padding: 2mm 2.5mm !important;
    }
    #consultation-episode-print-area .space-y-5 > * + *,
    #consultation-episode-print-area .space-y-4 > * + *,
    #consultation-episode-print-area .space-y-3 > * + *,
    #active-consultation-report-print-area .space-y-5 > * + *,
    #active-consultation-report-print-area .space-y-4 > * + *,
    #active-consultation-report-print-area .space-y-3 > * + * {
      margin-top: 2mm !important;
    }
    .no-print,
    .print\\:hidden {
      display: none !important;
    }
    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
  `;

  const chosenPageStyles =
    format === 'THERMAL_80MM'
      ? thermalStyles
      : format === 'BOOKLET_A5'
      ? bookletA5Styles
      : a4Styles;

  // Clone source HTML cleanly (strip any outer hidden/scroll-clipping utilities on root)
  const cloned = sourceElement.cloneNode(true) as HTMLElement;
  cloned.classList.remove('hidden', 'overflow-hidden', 'max-h-[88vh]', 'max-h-[90vh]');
  cloned.style.display = 'block';
  cloned.style.overflow = 'visible';
  cloned.style.maxHeight = 'none';
  const contentHtml = cloned.outerHTML;

  // Build clean HTML document inside iframe
  iframeDoc.open();
  iframeDoc.write(`
    <!DOCTYPE html>
    <html lang="fr">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${title}</title>
      <link rel="preconnect" href="https://fonts.googleapis.com">
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
      <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700;800;900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
      ${stylesHtml}
      <style>
        ${chosenPageStyles}
      </style>
    </head>
    <body class="bg-white text-black p-0 m-0">
      ${contentHtml}
    </body>
    </html>
  `);
  iframeDoc.close();

  // Give Tailwind and fonts a moment to layout, then open print dialog
  const cleanupFrame = () => {
    if (iframe.parentNode) iframe.remove();
  };

  // Wait for any images (e.g. hospital logo) inside the iframe to finish loading (max 1500ms)
  const triggerPrint = () => {
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.onafterprint = () => {
          if (onAfterPrint) onAfterPrint();
          setTimeout(cleanupFrame, 500);
        };
        win.focus();
        win.print();
      }
    } catch (err) {
      console.error('[SmartHosto Print] Error invoking print on iframe:', err);
      window.print();
      if (onAfterPrint) onAfterPrint();
    } finally {
      // Safety fallback cleanup after 60s so Print Preview is never prematurely blanked
      setTimeout(cleanupFrame, 60000);
    }
  };

  let printed = false;
  const printOnce = () => {
    if (printed) return;
    printed = true;
    triggerPrint();
  };

  const imgs = Array.from(iframeDoc.images || []);
  const pendingImgs = imgs.filter((img) => !img.complete);
  if (pendingImgs.length > 0) {
    let loaded = 0;
    const onImgDone = () => {
      loaded++;
      if (loaded >= pendingImgs.length) {
        setTimeout(printOnce, 120);
      }
    };
    pendingImgs.forEach((img) => {
      img.addEventListener('load', onImgDone, { once: true });
      img.addEventListener('error', onImgDone, { once: true });
    });
  }

  const printTriggerTimeout = setTimeout(printOnce, pendingImgs.length > 0 ? 1500 : 250);

  // Fallback cleanup if printTriggerTimeout fails
  iframe.onerror = () => {
    clearTimeout(printTriggerTimeout);
    iframe.remove();
    window.print();
    if (onAfterPrint) onAfterPrint();
  };
};
