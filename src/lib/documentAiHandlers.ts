import { createHash } from 'node:crypto';
import { PDFParse } from 'pdf-parse';
import {
  DISCLAIMER,
  UNREADABLE_PDF_ERROR,
  applyTargetedPatches,
  buildRevisedDraftTitle,
  locateIssuesInText,
  parseJsonObject,
  prepareExtractedPdfText,
  sanitizePlainText,
  sanitizeRegeneratedDraftText,
  sanitizeStrings,
  stripUiDisclaimerFromText,
  verifyUnchangedPartsPreserved,
  type AnalyzedIssue,
  type SelectedIssueForRegeneration,
} from './documentAi';
import {
  DOCUMENT_AI_MODEL,
  documentAiDailyLimit,
  documentAiHourlyLimit,
} from './documentAiConfig';
import { DOCUMENT_UPLOAD_SIZE_ERROR, MAX_DOCUMENT_UPLOAD_BYTES } from './documentUploadConfig';

const DEFAULT_MODEL = DOCUMENT_AI_MODEL;
const MAX_PAGES = 50;

export type AuthenticatedDocumentUser = {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
};

export type DocumentAiHandlerDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedDocumentUser>;
  adminDb: () => any;
  checkDocumentAiRateLimit: (
    adminDb: any,
    userId: string,
    hourlyLimit: number,
    dailyLimit: number,
  ) => Promise<{
    allowed: boolean;
    hourCount: number;
    dayCount: number;
    retryAfterSeconds: number;
  }>;
  handleCreateRecord: (
    req: Request,
    deps: { requireUser: (req: Request) => Promise<{ id: string }>; adminDb: () => any },
  ) => Promise<Response>;
  fetchImpl?: typeof fetch;
  apiKey?: string;
  extractPdf?: (buffer: Buffer) => Promise<{ totalPages: number; rawText: string }>;
};

export function computeDocumentHash(extractedText: string): string {
  return createHash('sha256').update(extractedText, 'utf8').digest('hex');
}

async function defaultExtractPdf(buffer: Buffer): Promise<{ totalPages: number; rawText: string }> {
  const parser = new PDFParse({ data: buffer });
  try {
    const info = await parser.getInfo();
    const textResult = await parser.getText();
    return {
      totalPages: Number(info?.total || 0),
      rawText: textResult?.text || '',
    };
  } finally {
    await parser.destroy();
  }
}

async function saveDocumentAiResultBestEffort(
  db: any,
  entry: {
    draftId: string;
    userId: string;
    actionType: string;
    result: Record<string, unknown>;
  },
) {
  try {
    const { error } = await db.from('document_ai_results').insert({
      draft_id: entry.draftId,
      user_id: entry.userId,
      action_type: entry.actionType,
      result: entry.result,
    });
    if (error) {
      console.error('[api/document-ai] Result store unavailable; continuing', {
        draftId: entry.draftId,
        actionType: entry.actionType,
        error: error.message,
      });
    }
  } catch (error: any) {
    console.error('[api/document-ai] Result store error; continuing', {
      draftId: entry.draftId,
      actionType: entry.actionType,
      error: error?.message || 'Unknown error',
    });
  }
}

function parseRawJsonObject(text: string): Record<string, unknown> {
  const cleaned = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error('Gemini returned invalid JSON');
  }
  return parsed as Record<string, unknown>;
}

async function verifyDocumentOwnership(db: any, userId: string, draft: any): Promise<boolean> {
  if (!draft || draft.user_id !== userId) return false;

  const rowOrgId = draft.org_id ?? null;
  const rowCreatedBy = draft.created_by ?? null;
  if (rowOrgId == null && rowCreatedBy == null) {
    return true;
  }

  const { data: profile, error } = await db
    .from('profiles')
    .select('org_id')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return Boolean(profile?.org_id && rowOrgId === profile.org_id && rowCreatedBy === userId);
}

async function callGeminiJson(params: {
  fetchImpl: typeof fetch;
  apiKey: string;
  systemInstruction: string;
  userParts: Array<{ text: string }>;
  responseSchema: Record<string, unknown>;
  temperature?: number;
}) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_MODEL}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
  const payload = {
    contents: [{ role: 'user', parts: params.userParts }],
    systemInstruction: { parts: [{ text: params.systemInstruction }] },
    generationConfig: {
      temperature: params.temperature ?? 0.2,
      responseMimeType: 'application/json',
      responseSchema: params.responseSchema,
    },
  };

  const upstream = await params.fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    return {
      ok: false as const,
      status: upstream.status,
      error: data?.error?.message || `Gemini API returned status ${upstream.status}`,
    };
  }
  const aiText = data?.candidates?.[0]?.content?.parts?.map((part: any) => part?.text || '').join('') || '';
  return {
    ok: true as const,
    aiText,
  };
}

export async function handleDocumentAiPost(req: Request, deps: DocumentAiHandlerDependencies): Promise<Response> {
  const apiKey = deps.apiKey ?? process.env.GEMINI_API_KEY;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const extractPdf = deps.extractPdf ?? defaultExtractPdf;

  try {
    const authenticatedUser = await deps.requireUser(req);
    const userId = authenticatedUser.id;
    if (!apiKey || String(apiKey).includes('your_gemini_api_key')) {
      return Response.json({ error: { message: 'Gemini API key not configured.' } }, { status: 500 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'Invalid request body.' }, { status: 400 });
    }

    const { draftId, actionType, userMessage, patches, selectedIssues, documentHash } = body as {
      draftId?: string;
      actionType?: string;
      userMessage?: string;
      patches?: unknown;
      selectedIssues?: unknown;
      documentHash?: string;
    };

    if (!draftId || !actionType) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (actionType !== 'fix_draft') {
      const limit = await deps.checkDocumentAiRateLimit(
        deps.adminDb(),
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

    const db = deps.adminDb();
    const { data: draft, error: draftError } = await db
      .from('drafts')
      .select('id, user_id, org_id, created_by, amount, situation, party1_name, matter_id')
      .eq('id', draftId)
      .maybeSingle();

    if (draftError || !draft?.amount || !(await verifyDocumentOwnership(db, userId, draft))) {
      return Response.json({ error: 'Document not found' }, { status: 404 });
    }

    const { data: fileData, error: fileError } = await db.storage
      .from('documents')
      .download(draft.amount);
    if (fileError || !fileData) {
      return Response.json({ error: 'Failed to download document from storage' }, { status: 500 });
    }

    const buffer = Buffer.from(await fileData.arrayBuffer());
    const mimeType = draft.situation || 'application/pdf';
    if (mimeType !== 'application/pdf') {
      return Response.json({ error: 'Invalid PDF.' }, { status: 400 });
    }
    if (buffer.length >= MAX_DOCUMENT_UPLOAD_BYTES) {
      return Response.json({ error: DOCUMENT_UPLOAD_SIZE_ERROR }, { status: 413 });
    }

    let extractedText = '';
    try {
      const extracted = await extractPdf(buffer);
      if (extracted.totalPages > MAX_PAGES) {
        return Response.json({ error: `PDF exceeds the ${MAX_PAGES}-page limit.` }, { status: 400 });
      }
      const preparedText = prepareExtractedPdfText(extracted.rawText);
      if (preparedText.error) {
        return Response.json({ error: preparedText.error }, { status: 422 });
      }
      extractedText = preparedText.text;
    } catch {
      return Response.json({ error: UNREADABLE_PDF_ERROR }, { status: 422 });
    }

    if (!extractedText) {
      return Response.json({ error: UNREADABLE_PDF_ERROR }, { status: 422 });
    }

    const containsIndicText = /[\u0900-\u097F\u0980-\u09FF]/.test(extractedText);
    const serverDocumentHash = computeDocumentHash(extractedText);

    if (actionType === 'fix_draft') {
      const applied = applyTargetedPatches(
        extractedText,
        Array.isArray(patches) ? (patches as Array<{ id: string; original_text: string; replacement_text: string }>) : [],
      );
      return Response.json({
        result: sanitizeStrings({
          patched_text: applied.output,
          accepted: applied.accepted,
          skipped: applied.skipped,
          disclaimer: DISCLAIMER,
        }),
        containsIndicText,
      });
    }

    const plainTextRule =
      'Plain text only. Never use markdown symbols, asterisks, hash headings, backticks, markdown tables, emojis, or dash bullets inside strings. Use short clear sentences in simple English.';
    const extractionSpacingRule =
      'Ignore spacing, character-segmentation and line-break artifacts caused by PDF text extraction. Do not report them as mistakes.';

    if (actionType === 'find_mistakes') {
      const systemInstruction =
        `Review the legal document text strictly and identify concrete drafting, legal, factual-gap, ambiguity, or consistency problems. Copy each problem excerpt verbatim as original_text from EXTRACTED DOCUMENT TEXT (exact character match, never alter spacing or punctuation inside original_text). Explain what is wrong in problem and provide the exact revised clause/phrase in suggested_replacement_text. Keep suggested_replacement_text in the same language as the document. Never invent facts, party names, dates, amounts, section numbers, or case citations; use clear bracketed placeholders such as [DATE TO BE CONFIRMED] or [AMOUNT TO BE CONFIRMED] if required information is missing. ${extractionSpacingRule} ${plainTextRule}`;
      const responseSchema = {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          issues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                original_text: { type: 'string' },
                problem: { type: 'string' },
                suggested_replacement_text: { type: 'string' },
                severity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
              },
              required: ['id', 'original_text', 'problem', 'suggested_replacement_text', 'severity'],
            },
          },
          disclaimer: { type: 'string' },
        },
        required: ['summary', 'issues', 'disclaimer'],
      };

      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await callGeminiJson({
          fetchImpl,
          apiKey,
          systemInstruction,
          userParts: [
            { text: `EXTRACTED DOCUMENT TEXT:\n${extractedText}` },
            {
              text: attempt === 0
                ? 'Identify all drafting issues with exact verbatim original_text excerpts from EXTRACTED DOCUMENT TEXT.'
                : 'Return strictly valid JSON matching the schema with verbatim original_text excerpts.',
            },
          ],
          responseSchema,
          temperature: 0.1,
        });
        if (!res.ok) {
          return Response.json({ error: res.error }, { status: res.status });
        }
        if (!res.aiText) continue;

        try {
          const parsed = parseRawJsonObject(res.aiText);
          const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];
          const issues: AnalyzedIssue[] = locateIssuesInText(extractedText, rawIssues);
          const resultPayload = {
            summary: sanitizePlainText(parsed.summary) || (issues.length === 0 ? 'No issues found in this document.' : ''),
            issues,
            extractedText,
            documentHash: serverDocumentHash,
            filename: sanitizePlainText(draft.party1_name) || 'Document',
            disclaimer: DISCLAIMER,
          };

          await saveDocumentAiResultBestEffort(db, {
            draftId,
            userId,
            actionType: 'find_mistakes',
            result: {
              summary: resultPayload.summary,
              issueCount: issues.length,
              anchoredCount: issues.filter((item) => item.anchored).length,
              documentHash: serverDocumentHash,
            },
          });

          return Response.json(
            {
              result: resultPayload,
              containsIndicText,
            },
            { status: 200 },
          );
        } catch {
          // Retry once on invalid JSON.
        }
      }

      return Response.json(
        { error: 'Gemini returned invalid JSON after one retry. Please try again.' },
        { status: 502 },
      );
    }

    if (actionType === 'regenerate_draft') {
      if (typeof documentHash !== 'string' || documentHash !== serverDocumentHash) {
        return Response.json(
          {
            error: 'The document has changed since it was reviewed. Please run the review again.',
            code: 'STALE_REVIEW',
          },
          { status: 409 },
        );
      }

      if (!Array.isArray(selectedIssues) || selectedIssues.length === 0) {
        return Response.json(
          { error: 'Select at least one matched issue to regenerate the draft.' },
          { status: 400 },
        );
      }

      const normalizedSelected: SelectedIssueForRegeneration[] = selectedIssues
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `issue-${idx + 1}`,
          original_text: typeof item.original_text === 'string' ? item.original_text : '',
          problem: typeof item.problem === 'string' ? sanitizePlainText(item.problem) : '',
          suggested_replacement_text:
            typeof item.suggested_replacement_text === 'string'
              ? sanitizePlainText(item.suggested_replacement_text)
              : '',
        }));

      const anchoredSelection = locateIssuesInText(extractedText, normalizedSelected);
      const unanchored = anchoredSelection.filter((item) => !item.anchored);
      if (anchoredSelection.length === 0 || unanchored.length > 0) {
        return Response.json(
          { error: 'Only uniquely matched document issues can be regenerated.' },
          { status: 400 },
        );
      }

      const systemInstruction =
        `Revise EXTRACTED DOCUMENT TEXT by fixing ONLY the listed SELECTED ISSUES. Keep EVERY OTHER WORD, clause, numbering, heading, line structure, and punctuation strictly identical and verbatim. Preserve the exact language of the original document (e.g. English, Hindi, or Bengali). NEVER invent facts, party names, dates, amounts, section numbers, or case citations; replace missing information with a visible placeholder such as [DATE TO BE CONFIRMED]. Output plain text only inside revised_draft with zero markdown symbols, asterisks, hash headings, backticks, or markdown bullets. NEVER include the line "${DISCLAIMER}" inside revised_draft.`;
      const responseSchema = {
        type: 'object',
        properties: {
          revised_draft: { type: 'string' },
        },
        required: ['revised_draft'],
      };

      const issuesBlock = anchoredSelection
        .map(
          (item, index) =>
            `${index + 1}. ID: ${item.id}\n   Exact Original Text: ${item.original_text}\n   Problem: ${item.problem}\n   Suggested Fix Direction: ${item.suggested_replacement_text}`,
        )
        .join('\n\n');

      let lastDiffFailure = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        const retryCorrection = attempt === 1 && lastDiffFailure
          ? `\n\nSTRICT CORRECTION REQUIRED: Your previous attempt failed validation (${lastDiffFailure}). Reproduce every unselected character outside the SELECTED ISSUES strictly verbatim.`
          : '';
        const res = await callGeminiJson({
          fetchImpl,
          apiKey,
          systemInstruction,
          userParts: [
            { text: `EXTRACTED DOCUMENT TEXT:\n${extractedText}` },
            { text: `SELECTED ISSUES TO FIX (change ONLY these parts):\n${issuesBlock}${retryCorrection}` },
          ],
          responseSchema,
          temperature: 0.1,
        });
        if (!res.ok) {
          return Response.json({ error: res.error }, { status: res.status });
        }
        if (!res.aiText) continue;

        let parsed: Record<string, unknown>;
        try {
          parsed = parseRawJsonObject(res.aiText);
        } catch {
          lastDiffFailure = 'invalid JSON';
          continue;
        }

        if (typeof parsed.revised_draft !== 'string' || !parsed.revised_draft.trim()) {
          lastDiffFailure = 'empty revised_draft';
          continue;
        }

        const cleanedDraft = stripUiDisclaimerFromText(
          sanitizeRegeneratedDraftText(parsed.revised_draft, extractedText),
        );
        const diffCheck = verifyUnchangedPartsPreserved(
          extractedText,
          anchoredSelection,
          cleanedDraft,
        );
        if (!diffCheck.ok) {
          lastDiffFailure = diffCheck.reason || 'unselected parts modified';
          continue;
        }

        const revisedTitle = buildRevisedDraftTitle(draft.party1_name);
        const authHeader = req.headers.get('authorization') ?? '';
        const createRecordPayload = (matterId: string | null) =>
          new Request(req.url, {
            method: 'POST',
            headers: {
              Authorization: authHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              type: 'draft',
              draft: {
                draft_type: revisedTitle,
                document_type: revisedTitle,
                party1_name: typeof draft.party1_name === 'string' ? draft.party1_name.slice(0, 500) : '',
                situation: 'Revised from uploaded document',
                matter_id: matterId,
                generated_draft: cleanedDraft,
              },
            }),
          });

        const recordDeps = {
          requireUser: async () => authenticatedUser,
          adminDb: () => db,
        };

        let saveRes = await deps.handleCreateRecord(
          createRecordPayload(draft.matter_id ?? null),
          recordDeps,
        );
        if (saveRes.status === 404 && draft.matter_id) {
          // If original upload's matter belongs to a previous context, still save the revised draft cleanly.
          saveRes = await deps.handleCreateRecord(createRecordPayload(null), recordDeps);
        }
        const savedData = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok || !savedData?.id) {
          return Response.json(
            { error: savedData?.error || 'Failed to save revised draft.' },
            { status: saveRes.status >= 400 ? saveRes.status : 500 },
          );
        }

        const resultPayload = {
          revised_draft: cleanedDraft,
          draft_id: savedData.id as string,
          title: revisedTitle,
          applied_issue_ids: anchoredSelection.map((item) => item.id),
          disclaimer: DISCLAIMER,
        };

        await saveDocumentAiResultBestEffort(db, {
          draftId,
          userId,
          actionType: 'regenerate_draft',
          result: {
            revisedDraftId: savedData.id,
            title: revisedTitle,
            appliedIssueIds: resultPayload.applied_issue_ids,
            documentHash: serverDocumentHash,
          },
        });

        return Response.json(
          {
            result: resultPayload,
            containsIndicText,
          },
          { status: 200 },
        );
      }

      if (lastDiffFailure && lastDiffFailure !== 'invalid JSON' && lastDiffFailure !== 'empty revised_draft') {
        return Response.json(
          { error: 'AI changed parts of the document outside your selected issues. Please retry regeneration.' },
          { status: 422 },
        );
      }

      return Response.json(
        { error: 'Gemini returned invalid JSON after one retry. Please try again.' },
        { status: 502 },
      );
    }

    // Existing 4 AI actions + Ask AI (unchanged prompts and schemas).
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
    } else if (actionType === 'risks') {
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
      systemInstruction = `Answer ONLY from the extracted document text. If the answer is absent, say so. ${extractionSpacingRule} ${plainTextRule}`;
      responseSchema = {
        type: 'object',
        properties: { answer: { type: 'string' }, disclaimer: { type: 'string' } },
        required: ['answer', 'disclaimer'],
      };
    } else {
      return Response.json({ error: 'Invalid action type' }, { status: 400 });
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await callGeminiJson({
        fetchImpl,
        apiKey,
        systemInstruction,
        userParts: [
          { text: `EXTRACTED DOCUMENT TEXT:\n${extractedText}` },
          { text: actionType === 'chat' && userMessage ? `User Question: ${userMessage}` : 'Please perform the requested action.' },
        ],
        responseSchema,
        temperature: 0.2,
      });
      if (!res.ok) {
        return Response.json({ error: res.error }, { status: res.status });
      }
      if (res.aiText) {
        try {
          const parsed = parseJsonObject(res.aiText);
          parsed.disclaimer = DISCLAIMER;
          return Response.json({
            result: parsed,
            containsIndicText,
          }, { status: 200 });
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
