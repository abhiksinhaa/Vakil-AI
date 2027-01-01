import { recordFirmAuditLog } from './audit';
import { canAccessMatterScope } from './permissions';
import { chunkLegalText, generateGeminiEmbeddings, retrieveFirmKnowledge } from './rag';
import { assertFirmMatterAccess, resolveFirmAccess } from './workspace';

const MAX_KB_FILE_BYTES = 15 * 1024 * 1024;

export type FirmKbDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
  extractFileText?: (file: { name: string; type: string; buffer: Buffer }) => Promise<string>;
};

async function defaultExtractKnowledgeFileText(file: {
  name: string;
  type: string;
  buffer: Buffer;
}): Promise<{ text?: string; error?: string; status?: number }> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = String(file.type || '').toLowerCase();

  if (ext === 'txt' || mime === 'text/plain') {
    return { text: file.buffer.toString('utf8').trim() };
  }

  if (ext === 'pdf' || mime === 'application/pdf') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: file.buffer });
    try {
      const textResult = await parser.getText();
      const text = String(textResult?.text || '')
        .replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, '')
        .trim();
      if (text.replace(/\s/g, '').length < 30) {
        return {
          error: 'This PDF contains no readable text. Scanned or image-only PDFs require OCR before indexing.',
          status: 400,
        };
      }
      return { text };
    } finally {
      if (typeof parser.destroy === 'function') {
        await parser.destroy().catch(() => {});
      }
    }
  }

  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    const text = String(result?.value || '').trim();
    if (text.replace(/\s/g, '').length < 30) {
      return { error: 'This DOCX file does not contain enough readable text to index.', status: 400 };
    }
    return { text };
  }

  return { error: 'Unsupported file format. Allowed: PDF, DOCX, TXT.', status: 400 };
}

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmKbDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

export async function handleListFirmKnowledge(req: Request, deps: FirmKbDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const query = url.searchParams.get('q')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'drafts.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [sourcesRes, templatesRes, mattersRes, mmRes, wallsRes] = await Promise.all([
      db.from('knowledge_sources').select('*').eq('org_id', orgId).order('created_at', { ascending: false }),
      db.from('firm_templates').select('*').eq('org_id', orgId).order('created_at', { ascending: false }),
      db.from('matters').select('id, access_scope, created_by, assigned_partner').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);

    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const visibleSources = (sourcesRes.data ?? []).filter((src: any) => {
      if (src.approval_status === 'archived') return false;
      if (src.matter_id) {
        if (wallSet.has(src.matter_id)) return false;
        const m = matterMap.get(src.matter_id);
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

    let searchResults: any[] = [];
    if (query) {
      searchResults = await retrieveFirmKnowledge({
        db,
        orgId,
        userId: user.id,
        permissions: authz.access.permissions,
        query,
        includeUnapproved: authz.access.permissions.includes('firm.ai.manage'),
        limit: 8,
      });
    }

    return Response.json({
      sources: visibleSources,
      templates: templatesRes.data ?? [],
      searchResults,
    });
  } catch (error) {
    console.error('[firm/kb/get]', error);
    return Response.json({ error: 'Unable to load Firm AI Library.' }, { status: 500 });
  }
}

export async function handleMutateFirmKnowledge(req: Request, deps: FirmKbDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const contentType = req.headers.get('content-type') || '';
    let body: Record<string, any> = {};
    let uploadedFile: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const rawFile = form.get('file');
      if (rawFile instanceof File) uploadedFile = rawFile;
      body = {
        orgId: String(form.get('orgId') || ''),
        action: String(form.get('action') || 'ingest_source'),
        title: String(form.get('title') || ''),
        source_type: String(form.get('source_type') || 'firm_precedent'),
        jurisdiction: String(form.get('jurisdiction') || 'India'),
        practice_area: String(form.get('practice_area') || 'General'),
        matter_id: String(form.get('matter_id') || '').trim() || null,
        content: String(form.get('content') || ''),
        autoApprove: String(form.get('autoApprove') || '') === 'true',
      };
    } else {
      body = await req.json().catch(() => ({}));
    }

    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : 'ingest_source';
    if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'firm.ai.manage');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const now = new Date().toISOString();

    if (action === 'create_template') {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const documentType = typeof body?.document_type === 'string' ? body.document_type.trim() : 'Legal Notice';
      const content = typeof body?.content === 'string' ? body.content.trim() : '';
      if (!name || !content) {
        return Response.json({ error: 'Template name and content are required.' }, { status: 400 });
      }
      const { data: tpl, error } = await db
        .from('firm_templates')
        .insert({
          org_id: orgId,
          name,
          document_type: documentType,
          jurisdiction: typeof body?.jurisdiction === 'string' ? body.jurisdiction.trim() || 'India' : 'India',
          practice_area: typeof body?.practice_area === 'string' ? body.practice_area.trim() || 'Civil' : 'Civil',
          content,
          instructions: typeof body?.instructions === 'string' ? body.instructions.trim() || null : null,
          status: 'approved',
          created_by: user.id,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) throw error;

      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'firm_template', entityId: tpl.id, action: 'template.created' });
      return Response.json({ template: tpl }, { status: 201 });
    }

    if (action === 'ingest_source') {
      const title = typeof body?.title === 'string' ? body.title.trim() : (uploadedFile?.name || '');
      let content = typeof body?.content === 'string' ? body.content.trim() : '';
      const sourceType = typeof body?.source_type === 'string' ? body.source_type.trim() : 'firm_precedent';
      const matterId = typeof body?.matter_id === 'string' && body.matter_id.trim() ? body.matter_id.trim() : null;

      if (matterId) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, matterId, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) {
          return Response.json({ error: mCheck.reason || 'Matter access denied.' }, { status: 403 });
        }
      }

      if (uploadedFile) {
        if (uploadedFile.size <= 0 || uploadedFile.size > MAX_KB_FILE_BYTES) {
          return Response.json({ error: 'Knowledge base file must be under 15 MB.' }, { status: 413 });
        }
        const buffer = Buffer.from(await uploadedFile.arrayBuffer());
        if (deps.extractFileText) {
          content = (await deps.extractFileText({ name: uploadedFile.name, type: uploadedFile.type, buffer })).trim();
        } else {
          const extracted = await defaultExtractKnowledgeFileText({
            name: uploadedFile.name,
            type: uploadedFile.type,
            buffer,
          });
          if (extracted.error) {
            return Response.json({ error: extracted.error }, { status: extracted.status || 400 });
          }
          content = (extracted.text || '').trim();
        }
      }

      if (!title || content.length < 30) {
        return Response.json({ error: 'Title and at least 30 characters of legal text are required.' }, { status: 400 });
      }

      const chunks = chunkLegalText(content);
      const embeddings = await generateGeminiEmbeddings(chunks);

      const { data: source, error: sErr } = await db
        .from('knowledge_sources')
        .insert({
          org_id: orgId,
          matter_id: matterId,
          source_type: sourceType,
          title,
          jurisdiction: typeof body?.jurisdiction === 'string' ? body.jurisdiction.trim() || 'India' : 'India',
          practice_area: typeof body?.practice_area === 'string' ? body.practice_area.trim() || 'General' : 'General',
          approval_status: body?.autoApprove ? 'approved' : 'pending',
          approved_by: body?.autoApprove ? user.id : null,
          chunk_count: chunks.length,
          created_by: user.id,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (sErr) throw sErr;

      if (chunks.length > 0) {
        await db.from('knowledge_chunks').insert(
          chunks.map((chunk_content, idx) => ({
            org_id: orgId,
            source_id: source.id,
            matter_id: source.matter_id,
            chunk_index: idx,
            chunk_content,
            embedding: embeddings[idx] ? `[${embeddings[idx]!.join(',')}]` : null,
            metadata: { title, source_type: sourceType, ...(uploadedFile ? { fileName: uploadedFile.name } : {}) },
            created_at: now,
          })),
        );
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'knowledge_source',
        entityId: source.id,
        action: 'kb.source_ingested',
        metadata: { chunkCount: chunks.length, sourceType, matterId, fileName: uploadedFile?.name ?? null },
      });

      return Response.json({ source }, { status: 201 });
    }

    if (action === 'approve_source' || action === 'archive_source') {
      const sourceId = typeof body?.sourceId === 'string' ? body.sourceId.trim() : '';
      if (!sourceId) return Response.json({ error: 'sourceId is required.' }, { status: 400 });

      const { data: existingSource, error: findErr } = await db
        .from('knowledge_sources')
        .select('id, matter_id')
        .eq('id', sourceId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (findErr) throw findErr;
      if (!existingSource) {
        return Response.json({ error: 'Knowledge source not found.' }, { status: 404 });
      }
      if (existingSource.matter_id) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, existingSource.matter_id, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) {
          return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
        }
      }

      const nextStatus = action === 'approve_source' ? 'approved' : 'archived';
      await db
        .from('knowledge_sources')
        .update({
          approval_status: nextStatus,
          approved_by: action === 'approve_source' ? user.id : null,
          updated_at: now,
        })
        .eq('id', sourceId)
        .eq('org_id', orgId);

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'knowledge_source',
        entityId: sourceId,
        action: `kb.source_${nextStatus}`,
      });
      return Response.json({ success: true });
    }

    return Response.json({ error: 'Unsupported knowledge base action.' }, { status: 400 });
  } catch (error) {
    console.error('[firm/kb/post]', error);
    return Response.json({ error: 'Unable to save to Firm AI Library.' }, { status: 500 });
  }
}
