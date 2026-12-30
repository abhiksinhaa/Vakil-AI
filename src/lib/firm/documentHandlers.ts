import { randomUUID } from 'node:crypto';
import { recordFirmAuditLog } from './audit';
import { assertFirmMatterAccess, resolveFirmAccess } from './workspace';
import { canAccessMatterScope } from './permissions';

export const MAX_FIRM_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const SIGNED_URL_EXPIRY_SECONDS = 120;

export const ALLOWED_FIRM_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'image/jpeg',
  'image/png',
  'text/plain',
]);

export const ALLOWED_FIRM_EXTENSIONS = new Set(['pdf', 'docx', 'doc', 'jpg', 'jpeg', 'png', 'txt']);

export type FirmDocumentDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmDocumentDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

export function isSupportedFirmUpload(fileName: string, mimeType: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ALLOWED_FIRM_MIME_TYPES.has(mimeType)) return true;
  if (ALLOWED_FIRM_EXTENSIONS.has(ext) && (!mimeType || mimeType === 'application/octet-stream')) {
    return true;
  }
  return false;
}

/**
 * GET /api/firm/documents?orgId=...&matterId=...&q=...&classification=...
 */
export async function handleListFirmDocuments(req: Request, deps: FirmDocumentDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const matterId = url.searchParams.get('matterId')?.trim() || '';
  const classification = url.searchParams.get('classification')?.trim().toLowerCase() || '';
  const q = url.searchParams.get('q')?.trim().toLowerCase() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'documents.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [docsRes, mattersRes, mmRes, wallsRes] = await Promise.all([
      db.from('firm_documents').select('*').eq('org_id', orgId).order('created_at', { ascending: false }),
      db.from('matters').select('id, title, access_scope, created_by, assigned_partner').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);
    if (docsRes.error) throw docsRes.error;

    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const visible = (docsRes.data ?? []).filter((doc: any) => {
      if (doc.status === 'archived') return false;
      if (matterId && doc.matter_id !== matterId) return false;
      if (doc.matter_id) {
        if (wallSet.has(doc.matter_id)) return false;
        const m = matterMap.get(doc.matter_id);
        if (!m) return false;
        const ok = canAccessMatterScope({
          userId: user.id,
          matter: m,
          isExplicitMember: memberSet.has(m.id),
          isEthicallyWalled: wallSet.has(m.id),
        });
        if (!ok) return false;
      }
      if (classification && String(doc.classification || '').toLowerCase() !== classification) return false;
      if (q && !String(doc.file_name || '').toLowerCase().includes(q)) return false;
      return true;
    });

    return Response.json({ documents: visible });
  } catch (error) {
    console.error('[firm/documents/list]', error);
    return Response.json({ error: 'Unable to load documents.' }, { status: 500 });
  }
}

/**
 * POST /api/firm/documents
 * Multipart upload storing confidential file in private `documents` bucket + metadata.
 */
export async function handleUploadFirmDocument(req: Request, deps: FirmDocumentDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const form = await req.formData();
    const orgId = String(form.get('orgId') || '').trim();
    const matterId = String(form.get('matterId') || '').trim() || null;
    const clientId = String(form.get('clientId') || '').trim() || null;
    const classification = String(form.get('classification') || 'general').trim() || 'general';
    const folder = String(form.get('folder') || 'General').trim() || 'General';
    const file = form.get('file');

    if (!orgId || !(file instanceof File)) {
      return Response.json({ error: 'orgId and file are required.' }, { status: 400 });
    }
    if (!isSupportedFirmUpload(file.name, file.type)) {
      return Response.json(
        { error: 'Unsupported file format. Allowed: PDF, DOCX, DOC, JPG, PNG, TXT.' },
        { status: 400 },
      );
    }
    if (file.size <= 0 || file.size > MAX_FIRM_DOCUMENT_BYTES) {
      return Response.json({ error: 'File must be under 15 MB.' }, { status: 413 });
    }

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'documents.upload');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    if (clientId) {
      const { data: clientRow } = await db
        .from('clients')
        .select('id')
        .eq('id', clientId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (!clientRow) {
        return Response.json({ error: 'Client not found in this organization.' }, { status: 400 });
      }
    }

    if (matterId) {
      const mAccess = await assertFirmMatterAccess(db, authz.access, matterId, {
        requireMatterViewPermission: false,
      });
      if (!mAccess.allowed) {
        return Response.json({ error: mAccess.reason || 'Matter access denied.' }, { status: 403 });
      }
    }

    const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const storagePath = `firm/${orgId}/${matterId || 'general'}/${randomUUID()}_${safeFileName}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const { error: uploadErr } = await db.storage
      .from('documents')
      .upload(storagePath, buffer, {
        contentType: file.type || 'application/octet-stream',
        upsert: false,
      });
    if (uploadErr) throw uploadErr;

    const now = new Date().toISOString();
    const { data: doc, error: dbErr } = await db
      .from('firm_documents')
      .insert({
        org_id: orgId,
        matter_id: matterId,
        client_id: clientId,
        file_name: file.name,
        storage_path: storagePath,
        mime_type: file.type || 'application/octet-stream',
        file_size: file.size,
        classification,
        folder,
        uploaded_by: user.id,
        created_at: now,
        updated_at: now,
      })
      .select('*')
      .single();

    if (dbErr) {
      await db.storage.from('documents').remove([storagePath]);
      throw dbErr;
    }

    await db.from('firm_document_versions').insert({
      org_id: orgId,
      document_id: doc.id,
      version_number: 1,
      storage_path: storagePath,
      file_size: file.size,
      uploaded_by: user.id,
      created_at: now,
    });

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'firm_document',
      entityId: doc.id,
      action: 'document.uploaded',
      metadata: { matterId, mimeType: doc.mime_type, size: doc.file_size },
    });

    return Response.json({ document: doc }, { status: 201 });
  } catch (error) {
    console.error('[firm/documents/upload]', error);
    return Response.json({ error: 'Unable to upload document.' }, { status: 500 });
  }
}

/**
 * GET /api/firm/documents/[id]/signed-url?orgId=...&mode=preview|download
 * Authorizes membership, permission (`documents.view` or `documents.download`),
 * and matter ethical walls BEFORE issuing a short-lived (120s) signed URL.
 */
export async function handleGetSignedDocumentUrl(
  req: Request,
  documentId: string,
  deps: FirmDocumentDeps,
) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const mode = url.searchParams.get('mode') === 'download' ? 'download' : 'preview';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const requiredPerm = mode === 'download' ? 'documents.download' : 'documents.view';
    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm, {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: doc, error } = await db
      .from('firm_documents')
      .select('*')
      .eq('id', documentId)
      .eq('org_id', orgId)
      .maybeSingle();

    if (error) throw error;
    if (!doc || doc.status === 'archived') {
      return Response.json({ error: 'Document not found.' }, { status: 404 });
    }

    if (doc.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, doc.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) {
        return Response.json({ error: mCheck.reason || 'Document access restricted.' }, { status: 403 });
      }
    }

    const { data: signed, error: signErr } = await db.storage
      .from('documents')
      .createSignedUrl(doc.storage_path, SIGNED_URL_EXPIRY_SECONDS, {
        download: mode === 'download' ? doc.file_name : false,
      });

    if (signErr || !signed?.signedUrl) {
      throw signErr || new Error('Signed URL generation failed.');
    }

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'firm_document',
      entityId: doc.id,
      action: mode === 'download' ? 'document.downloaded' : 'document.previewed',
    });

    return Response.json({
      signedUrl: signed.signedUrl,
      expiresInSeconds: SIGNED_URL_EXPIRY_SECONDS,
      fileName: doc.file_name,
      mimeType: doc.mime_type,
    });
  } catch (error) {
    console.error('[firm/documents/signed-url]', error);
    return Response.json({ error: 'Unable to authorize document URL.' }, { status: 500 });
  }
}

export async function handleArchiveFirmDocument(
  req: Request,
  documentId: string,
  deps: FirmDocumentDeps,
) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'documents.delete');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: doc } = await db
      .from('firm_documents')
      .select('id, matter_id')
      .eq('id', documentId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (!doc) return Response.json({ error: 'Document not found.' }, { status: 404 });

    if (doc.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, doc.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: 'Access denied.' }, { status: 403 });
    }

    await db
      .from('firm_documents')
      .update({ status: 'archived', updated_at: new Date().toISOString() })
      .eq('id', documentId)
      .eq('org_id', orgId);

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'firm_document',
      entityId: documentId,
      action: 'document.archived',
    });

    return Response.json({ success: true });
  } catch (error) {
    console.error('[firm/documents/archive]', error);
    return Response.json({ error: 'Unable to archive document.' }, { status: 500 });
  }
}

export async function handleListFirmDocumentVersions(
  req: Request,
  documentId: string,
  deps: FirmDocumentDeps,
) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'documents.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: doc } = await db
      .from('firm_documents')
      .select('id, matter_id, file_name, current_version, status')
      .eq('id', documentId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (!doc) return Response.json({ error: 'Document not found.' }, { status: 404 });
    if (doc.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, doc.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: 'Access denied.' }, { status: 403 });
    }

    const { data: versions, error } = await db
      .from('firm_document_versions')
      .select('id, version_number, file_size, uploaded_by, created_at')
      .eq('org_id', orgId)
      .eq('document_id', documentId)
      .order('version_number', { ascending: false });
    if (error) throw error;

    return Response.json({ document: doc, versions: versions ?? [] });
  } catch (error) {
    console.error('[firm/documents/versions/list]', error);
    return Response.json({ error: 'Unable to load document versions.' }, { status: 500 });
  }
}

export async function handleUploadFirmDocumentVersion(
  req: Request,
  documentId: string,
  deps: FirmDocumentDeps,
) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const form = await req.formData();
    const orgId = String(form.get('orgId') || '').trim();
    const file = form.get('file');
    if (!orgId || !(file instanceof File)) {
      return Response.json({ error: 'orgId and file are required.' }, { status: 400 });
    }
    if (!isSupportedFirmUpload(file.name, file.type)) {
      return Response.json(
        { error: 'Unsupported file format. Allowed: PDF, DOCX, DOC, JPG, PNG, TXT.' },
        { status: 400 },
      );
    }
    if (file.size <= 0 || file.size > MAX_FIRM_DOCUMENT_BYTES) {
      return Response.json({ error: 'File must be under 15 MB.' }, { status: 413 });
    }

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'documents.upload');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: doc } = await db
      .from('firm_documents')
      .select('*')
      .eq('id', documentId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (!doc || doc.status === 'archived') {
      return Response.json({ error: 'Document not found.' }, { status: 404 });
    }
    if (doc.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, doc.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: 'Access denied.' }, { status: 403 });
    }

    const nextVersion = Number(doc.current_version || 1) + 1;
    const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const storagePath = `firm/${orgId}/${doc.matter_id || 'general'}/${randomUUID()}_v${nextVersion}_${safeFileName}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const { error: uploadErr } = await db.storage
      .from('documents')
      .upload(storagePath, buffer, {
        contentType: file.type || 'application/octet-stream',
        upsert: false,
      });
    if (uploadErr) throw uploadErr;

    const now = new Date().toISOString();
    const { data: versionRow, error: vErr } = await db
      .from('firm_document_versions')
      .insert({
        org_id: orgId,
        document_id: documentId,
        version_number: nextVersion,
        storage_path: storagePath,
        file_size: file.size,
        uploaded_by: user.id,
        created_at: now,
      })
      .select('*')
      .single();

    if (vErr) {
      await db.storage.from('documents').remove([storagePath]);
      throw vErr;
    }

    const { data: updatedDoc, error: uErr } = await db
      .from('firm_documents')
      .update({
        file_name: file.name,
        storage_path: storagePath,
        mime_type: file.type || 'application/octet-stream',
        file_size: file.size,
        current_version: nextVersion,
        updated_at: now,
      })
      .eq('id', documentId)
      .eq('org_id', orgId)
      .select('*')
      .single();
    if (uErr) throw uErr;

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'firm_document',
      entityId: documentId,
      action: 'document.version_uploaded',
      metadata: { version: nextVersion, size: file.size },
    });

    return Response.json({ document: updatedDoc, version: versionRow }, { status: 201 });
  } catch (error) {
    console.error('[firm/documents/versions/upload]', error);
    return Response.json({ error: 'Unable to upload new document version.' }, { status: 500 });
  }
}
