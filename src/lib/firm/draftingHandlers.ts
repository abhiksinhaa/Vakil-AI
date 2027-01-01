import { GoogleGenAI } from '@google/genai';
import { recordFirmAuditLog } from './audit';
import { canAccessMatterScope } from './permissions';
import { retrieveFirmKnowledge } from './rag';
import { assertFirmMatterAccess, resolveFirmAccess } from './workspace';
import { commitFirmDraft, releaseFirmDraft, reserveFirmDraft } from '../firmDraftUsage';
import {
  getIncidentLawGuide,
  getLanguageScriptInstruction,
  normalizeDraftLanguage,
  resolveFirmDraftSelection,
} from '../legalDraftingCatalog';
import {
  buildDynamicDocumentPrompt,
  validateDynamicDocument,
  type DynamicDocumentValues,
} from '../legal-documents/engine';
import { FIRM_POOLED_DRAFTS_LIMIT } from './pricing';

export type FirmDraftingDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
  generateText?: (params: { systemPrompt: string; userPrompt: string }) => Promise<{
    text: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }>;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmDraftingDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

export type DraftSafeguardAnalysis = {
  placeholders: string[];
  unverifiedCitationsFlagged: boolean;
  needsHumanReview: true;
  citationMatches: string[];
};

/**
 * Inspects generated legal drafts for unfilled placeholders and statutory/case citations
 * so the Firm Review screen surfaces verification warnings before approval.
 */
export function analyzeDraftSafeguards(content: string): DraftSafeguardAnalysis {
  const placeholders = Array.from(new Set(content.match(/\[[^\]]{2,80}\]/g) ?? [])).slice(0, 25);
  const citationMatches = Array.from(
    new Set(
      content.match(/\b(?:\(\d{4}\)\s*\d+\s*SCC\s*\d+|AIR\s+\d{4}\s+[A-Z]+\s+\d+|Section\s+\d+[A-Z]?\s+(?:of\s+)?(?:BNS|BNSS|BSA|IPC|CrPC|CPC))\b/gi) ?? [],
    ),
  ).slice(0, 25);

  return {
    placeholders,
    citationMatches,
    unverifiedCitationsFlagged: citationMatches.length > 0 || content.includes('[Case Law Required'),
    needsHumanReview: true,
  };
}

/**
 * GET /api/firm/drafts?orgId=...&status=...&matterId=...
 */
export async function handleListFirmDrafts(req: Request, deps: FirmDraftingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const statusFilter = url.searchParams.get('status')?.trim().toUpperCase() || '';
  const matterFilter = url.searchParams.get('matterId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'drafts.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [draftsRes, templatesRes, mattersRes, mmRes, wallsRes] = await Promise.all([
      db.from('drafts').select('*').eq('org_id', orgId).order('created_at', { ascending: false }).limit(100),
      db.from('firm_templates').select('id, name, document_type, jurisdiction, practice_area, status').eq('org_id', orgId).eq('status', 'approved'),
      db.from('matters').select('id, title, access_scope, created_by, assigned_partner').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);

    if (draftsRes.error) throw draftsRes.error;

    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const visibleDrafts = (draftsRes.data ?? []).filter((d: any) => {
      if (d.draft_type === '_TMP_UPLOAD_') return false;
      if (matterFilter && d.matter_id !== matterFilter) return false;
      const approvalStatus = d.approval_status || 'DRAFT';
      if (statusFilter && approvalStatus !== statusFilter) return false;
      if (d.matter_id) {
        if (wallSet.has(d.matter_id)) return false;
        const m = matterMap.get(d.matter_id);
        if (!m) return false;
        return canAccessMatterScope({
          userId: user.id,
          matter: m,
          isExplicitMember: memberSet.has(m.id),
          isEthicallyWalled: wallSet.has(m.id),
        });
      }
      return true;
    });

    return Response.json({
      drafts: visibleDrafts,
      templates: templatesRes.data ?? [],
    });
  } catch (error) {
    console.error('[firm/drafts/list]', error);
    return Response.json({ error: 'Unable to load firm drafts.' }, { status: 500 });
  }
}

/**
 * POST /api/firm/drafts
 * Generates an organization-scoped AI legal draft using one of the 4 PRD modes:
 * standard | firm_template | matter_context | precedent_assisted.
 * Never auto-approves; always stores DRAFT v1 and logs firm usage.
 */
export async function handleGenerateFirmDraft(req: Request, deps: FirmDraftingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const mode = ['standard', 'firm_template', 'matter_context', 'precedent_assisted'].includes(String(body?.mode || ''))
      ? String(body.mode)
      : 'standard';

    const hasExplicitLanguage = typeof body?.language === 'string' && body.language.trim().length > 0;
    const normalizedLanguage = hasExplicitLanguage
      ? normalizeDraftLanguage(body.language)
      : 'English';
    if (!normalizedLanguage) {
      return Response.json(
        { error: `Unsupported language: ${String(body.language).trim()}.` },
        { status: 400 },
      );
    }
    const language = normalizedLanguage;

    const selection = resolveFirmDraftSelection({
      legalMatterId: typeof body?.legalMatterId === 'string' ? body.legalMatterId : null,
      draftTypeId: typeof body?.draftTypeId === 'string' ? body.draftTypeId : null,
      dynamicDocumentKey: typeof body?.dynamicDocumentKey === 'string' ? body.dynamicDocumentKey : null,
      documentType: typeof body?.documentType === 'string' ? body.documentType : null,
    });
    if (selection.ok === false) {
      return Response.json({ error: selection.error }, { status: 400 });
    }
    const documentType = selection.documentType;

    const rawDynamicFields =
      body?.dynamicFields && typeof body.dynamicFields === 'object' && !Array.isArray(body.dynamicFields)
        ? (body.dynamicFields as Record<string, unknown>)
        : {};
    const dynamicFields: DynamicDocumentValues = {};
    for (const [k, v] of Object.entries(rawDynamicFields)) {
      if (typeof v === 'string') {
        dynamicFields[k] = v;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        dynamicFields[k] = String(v);
      }
    }

    const facts = typeof body?.facts === 'string' ? body.facts.trim() : '';
    const matterId = typeof body?.matterId === 'string' && body.matterId.trim() ? body.matterId.trim() : null;
    const templateId = typeof body?.templateId === 'string' && body.templateId.trim() ? body.templateId.trim() : null;
    const state = typeof body?.state === 'string' ? body.state.trim() : '';
    const courtLevel = typeof body?.courtLevel === 'string' ? body.courtLevel.trim() : '';
    const incidentTiming =
      body?.incidentTiming === 'before' || body?.incidentTiming === 'after' || body?.incidentTiming === 'unspecified'
        ? body.incidentTiming
        : 'unspecified';
    const partyMentionStyle =
      body?.partyMentionStyle === 'include' ||
      body?.partyMentionStyle === 'party1_only' ||
      body?.partyMentionStyle === 'simple'
        ? body.partyMentionStyle
        : selection.draftTypeId === 'affidavit' || selection.dynamicDocument
          ? 'simple'
          : 'include';
    const advocateName = typeof body?.advocateName === 'string' ? body.advocateName.trim() : '';
    const barCouncilNumber = typeof body?.barCouncilNumber === 'string' ? body.barCouncilNumber.trim() : '';
    const advocateCity = typeof body?.advocateCity === 'string' ? body.advocateCity.trim() : '';
    const party1Address = typeof body?.party1Address === 'string' ? body.party1Address.trim() : '';
    const party2Address = typeof body?.party2Address === 'string' ? body.party2Address.trim() : '';

    if (!orgId) {
      return Response.json({ error: 'orgId is required.' }, { status: 400 });
    }

    const hasDynamicValues = Object.values(dynamicFields).some((value) => value.trim().length > 0);
    if (selection.dynamicDocument && (hasDynamicValues || !facts)) {
      const validationErrors = validateDynamicDocument(selection.dynamicDocument, dynamicFields);
      if (validationErrors.length > 0) {
        return Response.json({ error: validationErrors.join(' '), errors: validationErrors }, { status: 400 });
      }
    } else if (!facts) {
      return Response.json({ error: 'orgId and case facts are required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'drafts.generate');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    let matterContextBlock = '';
    let clientId: string | null = null;
    let party1Name = typeof body?.party1Name === 'string' ? body.party1Name.trim() : '';
    let party2Name = typeof body?.party2Name === 'string' ? body.party2Name.trim() : '';

    if (matterId) {
      const mAccess = await assertFirmMatterAccess(db, authz.access, matterId, {
        requireMatterViewPermission: false,
      });
      if (!mAccess.allowed) {
        return Response.json({ error: mAccess.reason || 'Matter access denied.' }, { status: 403 });
      }
      const matter = mAccess.matter;
      clientId = matter.client_id ?? null;
      if (!party2Name && matter.opposite_party) party2Name = matter.opposite_party;

      let clientSummary = '';
      if (clientId) {
        const { data: cl } = await db
          .from('clients')
          .select('full_name, address, state, district, city')
          .eq('id', clientId)
          .eq('org_id', orgId)
          .maybeSingle();
        if (cl) {
          if (!party1Name) party1Name = cl.full_name;
          clientSummary = `Client: ${cl.full_name} (${[cl.city, cl.district, cl.state].filter(Boolean).join(', ')})`;
        }
      }

      const { data: recentHearings } = await db
        .from('hearings')
        .select('hearing_date, court_name, purpose')
        .eq('org_id', orgId)
        .eq('matter_id', matterId)
        .order('hearing_date', { ascending: false })
        .limit(3);

      matterContextBlock = [
        `MATTER CONTEXT:`,
        `Title: ${matter.title}`,
        `Practice Area: ${matter.practice_area || 'General'} | Case Type: ${matter.case_type || 'N/A'}`,
        `Court: ${matter.court_name || 'N/A'} | State: ${matter.state || 'India'}`,
        `Case No: ${matter.case_number || 'N/A'} | CNR: ${matter.cnr_number || 'N/A'}`,
        `Opposite Party: ${matter.opposite_party || 'N/A'}`,
        clientSummary,
        matter.description ? `Description: ${matter.description}` : '',
        (recentHearings ?? []).length > 0
          ? `Recent Hearings: ${(recentHearings ?? []).map((h: any) => `${h.hearing_date} (${h.purpose || h.court_name || 'Hearing'})`).join('; ')}`
          : '',
      ].filter(Boolean).join('\n');
    }

    let templateBlock = '';
    if (mode === 'firm_template' && templateId) {
      const { data: tpl } = await db
        .from('firm_templates')
        .select('name, document_type, content, instructions, status')
        .eq('id', templateId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (!tpl || tpl.status !== 'approved') {
        return Response.json({ error: 'Selected firm template was not found or is not approved.' }, { status: 400 });
      }
      templateBlock = `APPROVED FIRM TEMPLATE (${tpl.name}):\n${tpl.instructions || ''}\n${tpl.content.slice(0, 6000)}`;
    }

    // Reserve Firm monthly pooled draft quota transactionally BEFORE calling Gemini
    const limit = Number(authz.access.organization.drafts_limit ?? FIRM_POOLED_DRAFTS_LIMIT);
    let reservationId: string | null = null;
    let reservationCommitted = false;

    const isMissingReserveRpc = (err: any) => {
      const code = String(err?.code || '');
      const msg = String(err?.message || '');
      return code === '42883' || code === 'PGRST202' || msg.includes('reserve_firm_draft');
    };

    if (typeof db.rpc === 'function') {
      try {
        const reservation = await reserveFirmDraft(db, orgId, user.id);
        if (!reservation.allowed) {
          return Response.json(
            {
              error:
                reservation.reason ||
                `Firm monthly draft limit (${limit}) reached. Upgrade your Firm plan or wait for renewal.`,
            },
            { status: 402 },
          );
        }
        reservationId = reservation.reservation_id ?? null;
      } catch (reserveErr) {
        if (!isMissingReserveRpc(reserveErr)) {
          throw reserveErr;
        }
      }
    }

    if (!reservationId) {
      const periodStart = authz.access.organization.plan_started_at || new Date(Date.now() - 30 * 86400_000).toISOString();
      const { count: usedCount } = await db
        .from('drafts')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .gte('created_at', periodStart);
      if ((usedCount ?? 0) >= limit) {
        return Response.json(
          { error: `Firm monthly draft limit (${limit}) reached. Upgrade your Firm plan or wait for renewal.` },
          { status: 402 },
        );
      }
    }

    try {
      let precedentCitations: any[] = [];
      let precedentBlock = '';
      if (mode === 'precedent_assisted' || mode === 'matter_context') {
        precedentCitations = await retrieveFirmKnowledge({
          db,
          orgId,
          userId: user.id,
          permissions: authz.access.permissions,
          query: `${documentType} ${facts}`,
          matterId,
          limit: 5,
        });

        if (precedentCitations.length > 0) {
          precedentBlock =
            'INTERNAL FIRM KNOWLEDGE BASE EXCERPTS (These are internal firm precedents/notes ONLY — NOT binding statutes or court judgments):\n' +
            precedentCitations
              .map(
                (c, idx) =>
                  `[Source ${idx + 1}: ${c.title} | ${c.provenanceLabel}]\n${c.chunkContent.slice(0, 900)}`,
              )
              .join('\n\n');
        }
      }

      const firmInstructions = authz.access.organization.ai_instructions
        ? `FIRM DRAFTING POLICY:\n${authz.access.organization.ai_instructions}`
        : '';
      const incidentLawGuide = getIncidentLawGuide(incidentTiming);
      const languageScriptInstruction = getLanguageScriptInstruction(language);

      let styleInstruction = '';
      if (partyMentionStyle === 'simple') {
        styleInstruction = 'Generate this document in first person simple format without mentioning opposing parties.';
      } else if (partyMentionStyle === 'party1_only') {
        styleInstruction = `Generate this document with clear ${selection.party1Label} details as provided. Do not mention opposing parties directly.`;
      } else {
        styleInstruction = `Generate this document with clear ${selection.party1Label}${selection.party2Label ? ` and ${selection.party2Label}` : ''} details as provided.`;
      }

      const partyDetailsLines: string[] = [];
      if (partyMentionStyle !== 'simple') {
        if (party1Name || party1Address) {
          partyDetailsLines.push(
            `${selection.party1Label.toUpperCase()}:\nName: ${party1Name || '[To be filled]'}\nAddress: ${party1Address || '[To be filled]'}`,
          );
        }
        if (partyMentionStyle === 'include' && selection.party2Label && (party2Name || party2Address)) {
          partyDetailsLines.push(
            `${selection.party2Label.toUpperCase()}:\nName: ${party2Name || '[To be filled]'}\nAddress: ${party2Address || '[To be filled]'}`,
          );
        }
      }
      const advocateDetailsBlock =
        advocateName || barCouncilNumber || advocateCity
          ? [
              'ADVOCATE DETAILS:',
              advocateName ? `Name: ${advocateName}` : '',
              barCouncilNumber ? `Bar Council No: ${barCouncilNumber}` : '',
              advocateCity ? `City/Court: ${advocateCity}` : '',
            ].filter(Boolean).join('\n')
          : '';
      const jurisdictionBlock = [
        state ? `Jurisdiction State: ${state}` : '',
        courtLevel ? `Court Level: ${courtLevel}` : '',
      ].filter(Boolean).join('\n');

      let systemPrompt: string;
      let userPrompt: string;

      if (selection.dynamicDocument) {
        const dynamicPrompt = buildDynamicDocumentPrompt(
          selection.dynamicDocument,
          {
            ...dynamicFields,
            __jurisdiction:
              [courtLevel, state].filter(Boolean).join(', ') || 'Not specified by user',
          },
          language,
        );
        systemPrompt = [
          dynamicPrompt.systemPrompt,
          'You are assisting inside Draftee Firm Edition.',
          'MANDATORY SAFEGUARDS:',
          '- Never invent case citations, case numbers, dates, amounts, or statutory sections.',
          `- Criminal law guide: ${incidentLawGuide}. Do not mix IPC/CrPC/IEA with BNS/BNSS/BSA 2023 in the same draft.`,
          '- Use explicit bracketed placeholders like [DATE], [COURT NAME], [AMOUNT] for any missing facts.',
          '- Distinguish internal firm precedents from binding legal authorities.',
          `LANGUAGE REQUIREMENT: Generate the draft strictly in ${language}. ${languageScriptInstruction} Output clean plain legal document text without markdown syntax.`,
          firmInstructions,
        ].filter(Boolean).join('\n\n');

        userPrompt = [
          dynamicPrompt.userPrompt,
          `Drafting Mode: ${mode}`,
          jurisdictionBlock,
          advocateDetailsBlock,
          ...partyDetailsLines,
          matterContextBlock,
          templateBlock,
          precedentBlock,
          facts ? `ADDITIONAL FACTS & INSTRUCTIONS:\n${facts}` : '',
          `LANGUAGE INSTRUCTION: Generate the entire legal draft strictly in ${language}. ${languageScriptInstruction}`,
        ].filter(Boolean).join('\n\n');
      } else {
        const structureList = selection.structure
          .map((section, index) => `${index + 1}. ${section}`)
          .join('\n');

        systemPrompt = [
          `You are an experienced Indian advocate drafting documents inside Draftee Firm Edition.`,
          `Your task is to generate a professional, court-ready ${documentType} document under Indian law.`,
          'CRITICAL INSTRUCTIONS:',
          '1. Cover EVERY section listed in the required structure provided below.',
          '2. Write original, legally sound content for each section using the provided facts.',
          '3. Never invent case citations, case numbers, dates, amounts, or statutory sections.',
          `4. Criminal law citations: ${incidentLawGuide}. For pre-1 July 2024 incidents apply IPC/CrPC/IEA; for post-1 July 2024 incidents apply BNS/BNSS/BSA 2023; do not mix old and new codes in the same draft.`,
          '5. Use explicit bracketed placeholders like [DATE], [COURT NAME], [AMOUNT] for any missing facts.',
          '6. Distinguish internal firm precedents from binding legal authorities.',
          `7. LANGUAGE REQUIREMENT: Generate the draft strictly in ${language}. ${languageScriptInstruction} Keep all legal terminology accurate for Indian courts.`,
          `8. Style: ${styleInstruction}`,
          '9. Output clean plain legal document text without markdown syntax.',
          firmInstructions,
        ].filter(Boolean).join('\n');

        userPrompt = [
          `Document Type: ${documentType}`,
          selection.legalMatterId ? `Legal Matter: ${selection.legalMatterId}` : '',
          `Drafting Mode: ${mode}`,
          `INCIDENT TIMING (applicable criminal law): ${incidentLawGuide}`,
          jurisdictionBlock,
          advocateDetailsBlock,
          ...partyDetailsLines,
          `REQUIRED STRUCTURE:\n${structureList}`,
          matterContextBlock,
          templateBlock,
          precedentBlock,
          `USER FACTS & INSTRUCTIONS:\n${facts}`,
          `LANGUAGE INSTRUCTION: Generate the entire legal draft strictly in ${language}. ${languageScriptInstruction}`,
          `Style: ${styleInstruction}`,
        ].filter(Boolean).join('\n\n');
      }

      const startMs = Date.now();
      let generatedText = '';
      let modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      let inputTokens = 0;
      let outputTokens = 0;

      if (deps.generateText) {
        const out = await deps.generateText({ systemPrompt, userPrompt });
        generatedText = out.text;
        modelName = out.model;
        inputTokens = out.inputTokens;
        outputTokens = out.outputTokens;
      } else {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          return Response.json({ error: 'AI service key not configured.' }, { status: 500 });
        }
        const ai = new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
          model: modelName,
          contents: `${systemPrompt}\n\n${userPrompt}`,
        });
        generatedText = response.text || '';
        inputTokens = Number(response.usageMetadata?.promptTokenCount ?? 0);
        outputTokens = Number(response.usageMetadata?.candidatesTokenCount ?? 0);
      }

      if (!generatedText.trim()) {
        return Response.json({ error: 'AI returned an empty draft. Please retry.' }, { status: 502 });
      }

      const generationMs = Date.now() - startMs;
      const safeguards = analyzeDraftSafeguards(generatedText);
      const generationMetadata = {
        mode,
        model: modelName,
        generationMs,
        language,
        legalMatterId: selection.legalMatterId,
        draftTypeId: selection.draftTypeId,
        dynamicDocumentKey: selection.dynamicDocumentKey,
        incidentTiming,
        partyMentionStyle,
        state: state || null,
        courtLevel: courtLevel || null,
        safeguards,
        provenance: precedentCitations.map((c) => ({
          sourceId: c.sourceId,
          title: c.title,
          provenanceLabel: c.provenanceLabel,
        })),
      };

      const now = new Date().toISOString();
      const draftTitle = title || `${documentType} (${new Date().toISOString().slice(0, 10)})`;
      const situationSummary =
        facts ||
        Object.entries(dynamicFields)
          .filter(([, val]) => val.trim())
          .map(([k, val]) => `${k}: ${val.trim()}`)
          .join('\n');

      const { data: draft, error: draftErr } = await db
        .from('drafts')
        .insert({
          user_id: user.id,
          org_id: orgId,
          created_by: user.id,
          matter_id: matterId,
          client_id: clientId,
          title: draftTitle,
          draft_type: documentType,
          document_type: documentType,
          party1_name: party1Name || 'Client',
          party2_name: party2Name || 'Opposite Party',
          situation: situationSummary.slice(0, 2000),
          generated_draft: generatedText,
          drafting_mode: mode,
          approval_status: 'DRAFT',
          current_version: 1,
          generation_metadata: generationMetadata,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (draftErr) throw draftErr;

      if (reservationId) {
        reservationCommitted = true;
        await commitFirmDraft(db, reservationId).catch((commitErr) => {
          console.error('[firm/drafts/commit-reservation]', commitErr);
        });
      }

      await Promise.all([
        db.from('firm_draft_versions').insert({
          org_id: orgId,
          draft_id: draft.id,
          version_number: 1,
          content: generatedText,
          generation_metadata: generationMetadata,
          created_by: user.id,
          created_at: now,
        }),
        db.from('firm_usage_records').insert({
          org_id: orgId,
          user_id: user.id,
          usage_type: 'firm_draft_generation',
          quantity: 1,
          model: modelName,
          provider: 'gemini',
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          created_at: now,
        }),
        recordFirmAuditLog(db, {
          orgId,
          actorId: user.id,
          entityType: 'draft',
          entityId: draft.id,
          action: 'draft.generated',
          metadata: {
            mode,
            documentType,
            legalMatterId: selection.legalMatterId,
            draftTypeId: selection.draftTypeId,
            dynamicDocumentKey: selection.dynamicDocumentKey,
            language,
            matterId,
            model: modelName,
          },
        }),
      ]);

      return Response.json({ draft, safeguards, provenance: generationMetadata.provenance }, { status: 201 });
    } finally {
      if (reservationId && !reservationCommitted) {
        await releaseFirmDraft(db, reservationId).catch((releaseErr) => {
          console.error('[firm/drafts/release-reservation]', releaseErr);
        });
      }
    }
  } catch (error) {
    console.error('[firm/drafts/generate]', error);
    return Response.json({ error: 'Unable to generate firm draft.' }, { status: 500 });
  }
}

export async function handleGetFirmDraftDetail(req: Request, draftId: string, deps: FirmDraftingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'drafts.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: draft, error } = await db
      .from('drafts')
      .select('*')
      .eq('id', draftId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (error) throw error;
    if (!draft) return Response.json({ error: 'Draft not found.' }, { status: 404 });

    if (draft.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, draft.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
    }

    const [versionsRes, approvalsRes, commentsRes] = await Promise.all([
      db.from('firm_draft_versions').select('*').eq('org_id', orgId).eq('draft_id', draftId).order('version_number', { ascending: false }),
      db.from('firm_draft_approvals').select('*').eq('org_id', orgId).eq('draft_id', draftId).order('created_at', { ascending: false }),
      db.from('firm_draft_comments').select('*').eq('org_id', orgId).eq('draft_id', draftId).order('created_at', { ascending: true }),
    ]);

    return Response.json({
      draft,
      versions: versionsRes.data ?? [],
      approvals: approvalsRes.data ?? [],
      comments: commentsRes.data ?? [],
      safeguards: analyzeDraftSafeguards(draft.generated_draft || ''),
    });
  } catch (error) {
    console.error('[firm/drafts/detail]', error);
    return Response.json({ error: 'Unable to load draft details.' }, { status: 500 });
  }
}

/**
 * PATCH /api/firm/drafts/[id]
 * Supports: save_version | submit_review | request_changes | approve | finalize | add_comment
 */
export async function handleMutateFirmDraft(req: Request, draftId: string, deps: FirmDraftingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : '';
    if (!orgId || !action) return Response.json({ error: 'orgId and action are required.' }, { status: 400 });

    const permMap: Record<string, string> = {
      save_version: 'drafts.edit',
      submit_review: 'drafts.edit',
      add_comment: 'drafts.view',
      request_changes: 'drafts.review',
      approve: 'drafts.approve',
      finalize: 'drafts.finalize',
    };
    const requiredPerm = permMap[action] as any;
    if (!requiredPerm) return Response.json({ error: 'Unsupported draft action.' }, { status: 400 });

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm);
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: draft, error: dErr } = await db
      .from('drafts')
      .select('*')
      .eq('id', draftId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (dErr) throw dErr;
    if (!draft) return Response.json({ error: 'Draft not found.' }, { status: 404 });

    if (draft.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, draft.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
    }

    const now = new Date().toISOString();

    if (action === 'add_comment') {
      const commentText = typeof body?.comment === 'string' ? body.comment.trim() : '';
      if (!commentText) return Response.json({ error: 'Comment text is required.' }, { status: 400 });
      const { data: comment, error: cErr } = await db
        .from('firm_draft_comments')
        .insert({
          org_id: orgId,
          draft_id: draftId,
          author_id: user.id,
          comment_text: commentText,
          anchor_text: typeof body?.anchorText === 'string' ? body.anchorText.trim() || null : null,
          created_at: now,
        })
        .select('*')
        .single();
      if (cErr) throw cErr;
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'draft', entityId: draftId, action: 'draft.commented' });
      return Response.json({ comment });
    }

    if (action === 'save_version') {
      const content = typeof body?.content === 'string' ? body.content : '';
      if (!content.trim()) return Response.json({ error: 'Draft content cannot be empty.' }, { status: 400 });
      if (draft.approval_status === 'FINALIZED') {
        return Response.json({ error: 'Finalized drafts cannot be overwritten. Duplicate as a new draft instead.' }, { status: 409 });
      }

      const nextVersion = Number(draft.current_version || 1) + 1;
      // Editing an already APPROVED draft automatically invalidates approval per PRD policy!
      const nextStatus = draft.approval_status === 'APPROVED' ? 'DRAFT' : (draft.approval_status || 'DRAFT');
      const richHtml =
        typeof body?.richHtml === 'string' && body.richHtml.length > 0 && body.richHtml.length <= 500_000
          ? body.richHtml
          : null;
      const versionMetadata = {
        editedBy: user.id,
        invalidatedPriorApproval: draft.approval_status === 'APPROVED',
        ...(richHtml ? { richHtml } : {}),
      };
      const mergedDraftMetadata = {
        ...(draft.generation_metadata && typeof draft.generation_metadata === 'object'
          ? draft.generation_metadata
          : {}),
        ...(richHtml ? { richHtml } : {}),
      };

      await db.from('firm_draft_versions').insert({
        org_id: orgId,
        draft_id: draftId,
        version_number: nextVersion,
        content,
        generation_metadata: versionMetadata,
        created_by: user.id,
        created_at: now,
      });

      const { data: updated } = await db
        .from('drafts')
        .update({
          generated_draft: content,
          title: typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : draft.title,
          current_version: nextVersion,
          approval_status: nextStatus,
          approved_version: nextStatus === 'DRAFT' ? null : draft.approved_version,
          generation_metadata: mergedDraftMetadata,
          updated_at: now,
        })
        .eq('id', draftId)
        .eq('org_id', orgId)
        .select('*')
        .single();

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'draft',
        entityId: draftId,
        action: 'draft.version_saved',
        metadata: { version: nextVersion, status: nextStatus },
      });

      return Response.json({ draft: updated });
    }

    if (action === 'submit_review') {
      const reviewerId = typeof body?.reviewerId === 'string' && body.reviewerId.trim() ? body.reviewerId.trim() : null;
      const version = Number(draft.current_version || 1);
      await db.from('firm_draft_approvals').insert({
        org_id: orgId,
        draft_id: draftId,
        version_number: version,
        reviewer_id: reviewerId,
        decision: 'SUBMITTED',
        notes: typeof body?.notes === 'string' ? body.notes.trim() || null : null,
        created_at: now,
      });
      const { data: updated } = await db
        .from('drafts')
        .update({ approval_status: 'IN_REVIEW', assigned_reviewer: reviewerId, updated_at: now })
        .eq('id', draftId)
        .eq('org_id', orgId)
        .select('*')
        .single();
      if (reviewerId) {
        await db.from('notifications').insert({
          user_id: reviewerId,
          category: 'general',
          title: 'Draft submitted for your review',
          body: `${draft.title || draft.document_type} is waiting for legal review.`,
          link: `/firm/drafts/${draftId}`,
          created_at: now,
        });
      }
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'draft', entityId: draftId, action: 'draft.submitted_for_review' });
      return Response.json({ draft: updated });
    }

    if (action === 'request_changes') {
      const reason = typeof body?.notes === 'string' ? body.notes.trim() : '';
      if (!reason) return Response.json({ error: 'Please explain what changes are required.' }, { status: 400 });
      const version = Number(draft.current_version || 1);
      await db.from('firm_draft_approvals').insert({
        org_id: orgId,
        draft_id: draftId,
        version_number: version,
        reviewer_id: user.id,
        decision: 'CHANGES_REQUESTED',
        notes: reason,
        created_at: now,
      });
      const { data: updated } = await db
        .from('drafts')
        .update({ approval_status: 'CHANGES_REQUESTED', updated_at: now })
        .eq('id', draftId)
        .eq('org_id', orgId)
        .select('*')
        .single();
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'draft', entityId: draftId, action: 'draft.changes_requested' });
      return Response.json({ draft: updated });
    }

    if (action === 'approve') {
      const version = Number(draft.current_version || 1);
      await db.from('firm_draft_approvals').insert({
        org_id: orgId,
        draft_id: draftId,
        version_number: version,
        reviewer_id: user.id,
        decision: 'APPROVED',
        notes: typeof body?.notes === 'string' ? body.notes.trim() || null : null,
        created_at: now,
      });
      const { data: updated } = await db
        .from('drafts')
        .update({ approval_status: 'APPROVED', approved_version: version, updated_at: now })
        .eq('id', draftId)
        .eq('org_id', orgId)
        .select('*')
        .single();
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'draft', entityId: draftId, action: 'draft.approved', metadata: { version } });
      return Response.json({ draft: updated });
    }

    if (action === 'finalize') {
      if (draft.approval_status !== 'APPROVED') {
        return Response.json({ error: 'Only an APPROVED draft can be finalized.' }, { status: 409 });
      }
      const version = Number(draft.current_version || 1);
      await db.from('firm_draft_approvals').insert({
        org_id: orgId,
        draft_id: draftId,
        version_number: version,
        reviewer_id: user.id,
        decision: 'FINALIZED',
        created_at: now,
      });
      const { data: updated } = await db
        .from('drafts')
        .update({ approval_status: 'FINALIZED', updated_at: now })
        .eq('id', draftId)
        .eq('org_id', orgId)
        .select('*')
        .single();
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'draft', entityId: draftId, action: 'draft.finalized', metadata: { version } });
      return Response.json({ draft: updated });
    }

    return Response.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (error) {
    console.error('[firm/drafts/mutate]', error);
    return Response.json({ error: 'Unable to update draft.' }, { status: 500 });
  }
}
