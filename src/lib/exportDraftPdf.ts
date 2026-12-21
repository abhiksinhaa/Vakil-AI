import { stripMarkdown } from './stripMarkdown';

function buildPdfFilename(formData) {
  const type = formData?.draftType?.replace(/\s+/g, '_') || 'legal_draft';
  return `${type}_${Date.now()}.pdf`;
}

function buildPdfDocument(draft) {
  const root = document.createElement('div');
  root.className = 'draftee-pdf-root';

  root.innerHTML = `
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Noto+Serif+Devanagari:wght@400;600&family=Noto+Serif:ital,wght@0,400;0,600;1,400&display=swap"
      rel="stylesheet"
    />
    <style>
      @font-face {
        font-family: 'Noto Serif Devanagari';
        src: url('/fonts/NotoSerifDevanagari-Regular.ttf') format('truetype');
        font-weight: 400;
        font-style: normal;
        font-display: swap;
      }
      @font-face {
        font-family: 'Noto Serif Devanagari';
        src: url('/fonts/NotoSerifDevanagari-SemiBold.ttf') format('truetype');
        font-weight: 600;
        font-style: normal;
        font-display: swap;
      }
      @font-face {
        font-family: 'Noto Serif Bengali';
        src: url('/fonts/NotoSerifBengali-Regular.ttf') format('truetype');
        font-weight: 400;
        font-style: normal;
        font-display: swap;
      }
      @font-face {
        font-family: 'Noto Serif Bengali';
        src: url('/fonts/NotoSerifBengali-SemiBold.ttf') format('truetype');
        font-weight: 600;
        font-style: normal;
        font-display: swap;
      }
      .draftee-pdf-root {
        width: 210mm;
        min-height: 297mm;
        box-sizing: border-box;
        padding: 18mm 20mm 22mm;
        background: #ffffff;
        color: #1a1a1a;
        font-family: 'Noto Serif', 'Noto Serif Devanagari', 'Noto Serif Bengali', 'Times New Roman', Times, serif;
        font-size: 11pt;
        line-height: 1.55;
      }
      .draftee-pdf-body {
        white-space: pre-wrap;
        word-wrap: break-word;
        text-align: justify;
        margin: 0;
        padding: 0;
      }
    </style>
    <div class="draftee-pdf-body"></div>
  `;

  const bodyEl = root.querySelector('.draftee-pdf-body');
  if (bodyEl) {
    bodyEl.textContent = stripMarkdown(draft);
  }

  return root;
}

export async function createDraftPdfBlob(draft) {
  if (!draft?.trim()) throw new Error('Draft content is empty.');
  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'position:fixed;left:-10000px;top:0;z-index:-1;pointer-events:none;';

  const doc = buildPdfDocument(draft);
  wrapper.appendChild(doc);
  document.body.appendChild(wrapper);

  try {
    await Promise.allSettled([
      document.fonts.load('400 11pt "Noto Serif Devanagari"'),
      document.fonts.load('400 11pt "Noto Serif Bengali"'),
      document.fonts.ready,
    ]);
    await new Promise((r) => setTimeout(r, 300));

    const html2pdf = (await import('html2pdf.js')).default;

    const blob = await html2pdf()
      .set({
        margin: [10, 10, 12, 10],
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          backgroundColor: '#ffffff',
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] },
      } as any)
      .from(doc)
      .outputPdf('blob');
    return blob as Blob;
  } finally {
    document.body.removeChild(wrapper);
  }
}

export async function downloadDraftPdf(draft, formData) {
  const blob = await createDraftPdfBlob(draft);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildPdfFilename(formData);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
