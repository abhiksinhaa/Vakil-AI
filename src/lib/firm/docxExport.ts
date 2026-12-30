import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

/**
 * Generates a `.docx` Blob directly in the browser using `docx` for clean
 * advocate-ready legal document downloads without server roundtrips.
 */
export async function createFirmDraftDocxBlob(params: {
  title: string;
  firmName?: string;
  content: string;
}): Promise<Blob> {
  const lines = String(params.content || '').replace(/\r\n/g, '\n').split('\n');

  const paragraphs: Paragraph[] = [];
  if (params.firmName) {
    paragraphs.push(
      new Paragraph({
        text: params.firmName,
        heading: HeadingLevel.HEADING_3,
        spacing: { after: 120 },
      }),
    );
  }
  paragraphs.push(
    new Paragraph({
      text: params.title || 'Legal Draft',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 240 },
    }),
  );

  for (const line of lines) {
    paragraphs.push(
      new Paragraph({
        children: [
          new TextRun({
            text: line,
            font: 'Times New Roman',
            size: 24,
          }),
        ],
        spacing: { after: 120, line: 320 },
      }),
    );
  }

  const doc = new Document({
    sections: [{ children: paragraphs }],
  });
  return Packer.toBlob(doc);
}
