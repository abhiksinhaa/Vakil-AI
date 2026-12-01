export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { createClient } from '@supabase/supabase-js';
import { PDFParse } from 'pdf-parse';
import { requireUser } from '../../../src/lib/supabaseAdmin';
import { DISCLAIMER, applyTargetedPatches, parseJsonObject, sanitizeStrings } from '../../../src/lib/documentAi';
import { DOCUMENT_AI_MODEL, documentAiHourlyLimit, documentAiDailyLimit } from '../../../src/lib/documentAiConfig';
import { checkDocumentAiRateLimit } from '../../../src/lib/documentAiRateLimit';

const DEFAULT_MODEL = DOCUMENT_AI_MODEL;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_PAGES = 50;

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;

  try {
    const authenticatedUser = await requireUser(req);
    const userId = authenticatedUser.id;
    if (!apiKey || String(apiKey).includes('your_gemini_api_key')) {
      return Response.json({ error: { message: 'Gemini API key not configured.' } }, { status: 500 });
    }

    const body = await req.json();
    const { draftId, actionType, userMessage, patches } = body;
    if (!draftId || !actionType) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (actionType !== 'fix_draft') {
      const limit = await checkDocumentAiRateLimit(
        supabaseAdmin,
        userId,
        documentAiHourlyLimit(),
        documentAiDailyLimit(),
      );
      if (!limit.allowed) {
        return Response.json(
          {
            error: 'Document AI usage limit reached. Please try again later.',
            limits: {
              hourly: documentAiHourlyLimit(),
              daily: documentAiDailyLimit(),
            },
          },
          {
            status: 429,
            headers: limit.retryAfterSeconds > 0
              ? { 'Retry-After': String(limit.retryAfterSeconds) }
              : undefined,
          },
        );
      }
    }

    const { data: draft, error: draftError } = await supabaseAdmin
      .from('drafts')
      .select('amount, situation')
      .eq('id', draftId)
      .eq('user_id', userId)
      .single();

    if (draftError || !draft?.amount) {
      return Response.json({ error: 'Document not found' }, { status: 404 });
    }

    const { data: fileData, error: fileError } = await supabaseAdmin.storage
      .from('documents')
      .download(draft.amount);
    if (fileError || !fileData) {
      return Response.json({ error: 'Failed to download document from storage' }, { status: 500 });
    }

    const buffer = Buffer.from(await fileData.arrayBuffer());
    const mimeType = draft.situation || 'application/pdf';
    if (mimeType !== 'application/pdf' || buffer.length > MAX_FILE_SIZE) {
      return Response.json({ error: 'Invalid PDF or file exceeds 10 MB.' }, { status: 400 });
    }

    const parser = new PDFParse({ data: buffer });
    let extractedText = '';
    try {
      const info = await parser.getInfo();
      if (info.total > MAX_PAGES) {
        return Response.json({ error: `PDF exceeds the ${MAX_PAGES}-page limit.` }, { status: 400 });
      }
      const textResult = await parser.getText();
      extractedText = textResult.text.trim();
    } catch {
      return Response.json(
        { error: 'This PDF contains no readable text. Scanned or image-only PDFs require OCR.' },
        { status: 422 },
      );
    } finally {
      await parser.destroy();
    }

    if (!extractedText) {
      return Response.json(
        { error: 'This PDF contains no readable text. Scanned or image-only PDFs require OCR.' },
        { status: 422 },
      );
    }

    if (actionType === 'fix_draft') {
      const applied = applyTargetedPatches(
        extractedText,
        Array.isArray(patches) ? patches : [],
      );
      return Response.json({
        result: sanitizeStrings({
          patched_text: applied.output,
          accepted: applied.accepted,
          skipped: applied.skipped,
          disclaimer: DISCLAIMER,
        }),
      });
    }

    const plainTextRule =
      'Plain text only. Never use markdown symbols, asterisks, hash headings, backticks, markdown tables, emojis, or dash bullets inside strings. Use short clear sentences in simple English.';
    let systemInstruction = '';
    let responseSchema: Record<string, unknown>;

    if (actionType === 'summary') {
      systemInstruction = `Summarize only the extracted document text. ${plainTextRule}`;
      responseSchema = {
        type: 'object',
        properties: { summary: { type: 'string' }, key_points: { type: 'array', items: { type: 'string' } }, disclaimer: { type: 'string' } },
        required: ['summary', 'key_points', 'disclaimer'],
      };
    } else if (actionType === 'analyze') {
      systemInstruction = `Analyze only the extracted document text. ${plainTextRule}`;
      responseSchema = {
        type: 'object',
        properties: {
          document_type: { type: 'string' },
          parties: { type: 'array', items: { type: 'string' } },
          obligations: { type: 'array', items: { type: 'string' } },
          key_information: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' } }, required: ['label', 'value'] } },
          disclaimer: { type: 'string' },
        },
        required: ['document_type', 'parties', 'obligations', 'key_information', 'disclaimer'],
      };
    } else if (actionType === 'risks' || actionType === 'find_mistakes') {
      systemInstruction = `Find issues only in the extracted document text. Copy exact original text. Never invent facts, party names, dates, amounts, section numbers or citations. ${plainTextRule}`;
      responseSchema = {
        type: 'object',
        properties: {
          issues: { type: 'array', items: { type: 'object', properties: {
            id: { type: 'string' },
            original_text: { type: 'string' },
            problem: { type: 'string' },
            suggested_replacement_text: { type: 'string' },
            severity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            clause_text: { type: 'string' },
          }, required: ['id', 'original_text', 'problem', 'suggested_replacement_text', 'severity'] } },
          disclaimer: { type: 'string' },
        },
        required: ['issues', 'disclaimer'],
      };
    } else if (actionType === 'extract') {
      systemInstruction = `Extract structured key information only from the extracted text. ${plainTextRule}`;
      responseSchema = {
        type: 'object',
        properties: {
          key_information: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' } }, required: ['label', 'value'] } },
          disclaimer: { type: 'string' },
        },
        required: ['key_information', 'disclaimer'],
      };
    } else if (actionType === 'chat') {
      systemInstruction = `Answer ONLY from the extracted document text. If the answer is absent, say so. ${plainTextRule}`;
      responseSchema = {
        type: 'object',
        properties: { answer: { type: 'string' }, disclaimer: { type: 'string' } },
        required: ['answer', 'disclaimer'],
      };
    } else {
      return Response.json({ error: 'Invalid action type' }, { status: 400 });
    }

    const payload = {
      contents: [{ role: 'user', parts: [
        { text: `EXTRACTED DOCUMENT TEXT:\n${extractedText}` },
        { text: actionType === 'chat' && userMessage ? `User Question: ${userMessage}` : 'Please perform the requested action.' },
      ] }],
      systemInstruction: { parts: [{ text: systemInstruction }] },
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema,
      },
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const upstream = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await upstream.json();
      if (!upstream.ok) {
        return Response.json({ error: data?.error?.message || `Gemini API returned status ${upstream.status}` }, { status: upstream.status });
      }
      const aiText = data.candidates?.[0]?.content?.parts?.map((part: any) => part.text || '').join('') || '';
      if (aiText) {
        try {
          const parsed = parseJsonObject(aiText);
          parsed.disclaimer = DISCLAIMER;
          return Response.json({ result: parsed }, { status: 200 });
        } catch {
          // Retry once below.
        }
      }
    }

    return Response.json(
      { error: 'Gemini returned invalid JSON after one retry. Please try again.' },
      { status: 502 },
    );
  } catch (error: any) {
    const status = error?.message === 'Unauthorized' || error?.message === 'No token provided' ? 401 : 500;
    return Response.json(
      { error: status === 401 ? 'Authentication required.' : error?.message || 'Internal server error' },
      { status },
    );
  }
}
