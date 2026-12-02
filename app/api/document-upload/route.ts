export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { createClient } from '@supabase/supabase-js';
import { PDFParse } from 'pdf-parse';
import { requireUser } from '../../../src/lib/supabaseAdmin';
import { prepareExtractedPdfText } from '../../../src/lib/documentAi';
import { DOCUMENT_UPLOAD_SIZE_ERROR, MAX_DOCUMENT_UPLOAD_BYTES } from '../../../src/lib/documentUploadConfig';

const MAX_PAGES = 50;

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return Response.json({ error: 'PDF file is required.' }, { status: 400 });
    }
    if (file.type !== 'application/pdf') {
      return Response.json({ error: 'Only PDF documents are supported.' }, { status: 400 });
    }
    if (file.size >= MAX_DOCUMENT_UPLOAD_BYTES) {
      return Response.json({ error: DOCUMENT_UPLOAD_SIZE_ERROR }, { status: 413 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parser = new PDFParse({ data: buffer });
    try {
      const info = await parser.getInfo();
      if (info.total > MAX_PAGES) {
        return Response.json({ error: `PDF exceeds the ${MAX_PAGES}-page limit.` }, { status: 400 });
      }
      const text = await parser.getText();
      const preparedText = prepareExtractedPdfText(text.text);
      if (preparedText.error) {
        return Response.json(
          { error: preparedText.error },
          { status: 422 },
        );
      }
    } finally {
      await parser.destroy();
    }

    const extension = 'pdf';
    const uniqueId = crypto.randomUUID();
    const filePath = `${user.id}/${uniqueId}.${extension}`;
    const { error: uploadError } = await supabaseAdmin.storage
      .from('documents')
      .upload(filePath, buffer, { contentType: 'application/pdf', upsert: false });
    if (uploadError) {
      return Response.json({ error: 'Failed to store uploaded document.' }, { status: 500 });
    }

    const sizeLabel = file.size < 1024 * 1024
      ? `${(file.size / 1024).toFixed(1)} KB`
      : `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    const { data: draft, error: dbError } = await supabaseAdmin
      .from('drafts')
      .insert({
        user_id: user.id,
        draft_type: '_TMP_UPLOAD_',
        party1_name: file.name,
        party2_name: sizeLabel,
        situation: 'application/pdf',
        amount: filePath,
        generated_draft: '',
        created_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (dbError || !draft) {
      await supabaseAdmin.storage.from('documents').remove([filePath]);
      return Response.json({ error: 'Failed to register uploaded document.' }, { status: 500 });
    }

    return Response.json({ draftId: draft.id }, { status: 200 });
  } catch (error: any) {
    const status = error?.message === 'Unauthorized' || error?.message === 'No token provided' ? 401 : 500;
    return Response.json(
      { error: status === 401 ? 'Authentication required.' : error?.message || 'Internal server error' },
      { status },
    );
  }
}
