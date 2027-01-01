import { GoogleGenAI } from '@google/genai';
import { canAccessMatterScope } from './permissions';

export const GEMINI_EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';
export const GEMINI_EMBEDDING_DIMENSIONS = 768;

export type KnowledgeChunkResult = {
  chunkId: string;
  sourceId: string;
  title: string;
  sourceType: string;
  jurisdiction: string | null;
  matterId: string | null;
  approvalStatus: string;
  chunkContent: string;
  score: number;
  provenanceLabel: string;
};

/**
 * Splits extracted legal text into overlapping semantic chunks for Firm RAG retrieval.
 */
export function chunkLegalText(text: string, maxChars = 1100, overlap = 160): string[] {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let buffer = '';

  for (const para of paragraphs) {
    if (buffer.length + para.length + 2 <= maxChars) {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
      continue;
    }

    if (buffer) {
      chunks.push(buffer);
      const tail = buffer.slice(Math.max(0, buffer.length - overlap));
      buffer = tail ? `${tail}\n\n${para}` : para;
    } else {
      buffer = para;
    }

    while (buffer.length > maxChars) {
      chunks.push(buffer.slice(0, maxChars));
      buffer = buffer.slice(Math.max(1, maxChars - overlap));
    }
  }

  if (buffer.trim()) {
    chunks.push(buffer.trim());
  }

  return chunks;
}

export async function generateGeminiEmbeddings(
  texts: string[],
  apiKey = process.env.GEMINI_API_KEY,
): Promise<Array<number[] | null>> {
  if (!apiKey || texts.length === 0) {
    return texts.map(() => null);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const results: Array<number[] | null> = [];
    for (const chunk of texts) {
      const resp = await ai.models.embedContent({
        model: GEMINI_EMBEDDING_MODEL,
        contents: chunk.slice(0, 8000),
        config: { outputDimensionality: GEMINI_EMBEDDING_DIMENSIONS },
      });
      const vec = resp?.embeddings?.[0]?.values ?? null;
      results.push(Array.isArray(vec) && vec.length > 0 ? vec : null);
    }
    return results;
  } catch (error) {
    console.warn('[firm/rag] Embedding generation skipped:', error instanceof Error ? error.message : String(error));
    return texts.map(() => null);
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function lexicalScore(query: string, content: string): number {
  const terms = Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9\u0900-\u097f\u0980-\u09ff]+/i)
        .filter((t) => t.length >= 3),
    ),
  );
  if (terms.length === 0) return 0;
  const hay = content.toLowerCase();
  let hits = 0;
  for (const t of terms) {
    if (hay.includes(t)) hits += 1;
  }
  return hits / terms.length;
}

function parseVector(val: unknown): number[] | null {
  if (Array.isArray(val)) return val.map(Number);
  if (typeof val === 'string' && val.startsWith('[')) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(Number) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function buildProvenanceLabel(sourceType: string): string {
  return sourceType === 'approved_template'
    ? 'Approved Firm Template'
    : sourceType === 'internal_note'
      ? 'Internal Firm Note'
      : sourceType === 'reference_document'
        ? 'Reference Document (Verify Separately)'
        : 'Internal Firm Precedent (Not Binding Authority)';
}

function isMissingRagRpcError(error: any): boolean {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return code === '42883' || code === 'PGRST202' || message.includes('match_firm_knowledge');
}

/**
 * Retrieves knowledge chunks strictly scoped to one organization (`orgId`),
 * obeying approval state, matter permissions, and ethical walls BEFORE ranking.
 * Prefers the pgvector HNSW SQL RPC (`match_firm_knowledge`) so retrieval scales
 * past in-memory limits; falls back to JS scoring only when the RPC or query
 * embedding is unavailable.
 */
export async function retrieveFirmKnowledge(params: {
  db: any;
  orgId: string;
  userId: string;
  permissions: readonly string[];
  query: string;
  matterId?: string | null;
  includeUnapproved?: boolean;
  limit?: number;
  apiKey?: string;
}): Promise<KnowledgeChunkResult[]> {
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 15);
  const [queryEmbedding] = await generateGeminiEmbeddings([params.query], params.apiKey);

  if (queryEmbedding && typeof params.db.rpc === 'function') {
    const rpcRes = await params.db.rpc('match_firm_knowledge', {
      p_org_id: params.orgId,
      p_user_id: params.userId,
      p_query_embedding: `[${queryEmbedding.join(',')}]`,
      p_matter_id: params.matterId ?? null,
      p_include_unapproved: Boolean(params.includeUnapproved),
      p_match_count: limit,
    });

    if (!rpcRes?.error && Array.isArray(rpcRes?.data)) {
      return rpcRes.data
        .filter((row: any) => Number(row.similarity ?? 0) > 0)
        .map((row: any) => ({
          chunkId: row.chunk_id,
          sourceId: row.source_id,
          title: row.title,
          sourceType: row.source_type,
          jurisdiction: row.jurisdiction ?? null,
          matterId: row.matter_id ?? null,
          approvalStatus: row.approval_status,
          chunkContent: row.chunk_content,
          score: Number(row.similarity ?? 0),
          provenanceLabel: buildProvenanceLabel(String(row.source_type || '')),
        })) satisfies KnowledgeChunkResult[];
    }

    if (rpcRes?.error && !isMissingRagRpcError(rpcRes.error)) {
      throw rpcRes.error;
    }
  }

  const [sourcesRes, mattersRes, mmRes, wallsRes] = await Promise.all([
    params.db.from('knowledge_sources').select('*').eq('org_id', params.orgId),
    params.db.from('matters').select('id, access_scope, created_by, assigned_partner').eq('org_id', params.orgId),
    params.db.from('matter_members').select('matter_id').eq('org_id', params.orgId).eq('user_id', params.userId),
    params.db.from('ethical_walls').select('matter_id').eq('org_id', params.orgId).eq('user_id', params.userId),
  ]);

  if (sourcesRes.error) throw sourcesRes.error;

  const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
  const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
  const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

  const authorizedSources = (sourcesRes.data ?? []).filter((src: any) => {
    if (src.approval_status === 'archived') return false;
    if (!params.includeUnapproved && src.approval_status !== 'approved') return false;
    if (params.matterId && src.matter_id && src.matter_id !== params.matterId) return false;
    if (src.matter_id) {
      if (wallSet.has(src.matter_id)) return false;
      const m = matterMap.get(src.matter_id);
      if (!m) return false;
      return canAccessMatterScope({
        userId: params.userId,
        matter: m,
        isExplicitMember: memberSet.has(m.id),
        isEthicallyWalled: wallSet.has(m.id),
      });
    }
    return true;
  });

  if (authorizedSources.length === 0) return [];
  const sourceMap = new Map<string, any>(authorizedSources.map((s: any) => [s.id, s]));
  const sourceIds = authorizedSources.map((s: any) => s.id);

  const FALLBACK_CHUNK_LIMIT = 1000;
  const { data: chunks, error: chunkErr } = await params.db
    .from('knowledge_chunks')
    .select('id, source_id, matter_id, chunk_content, embedding')
    .eq('org_id', params.orgId)
    .in('source_id', sourceIds)
    .limit(FALLBACK_CHUNK_LIMIT);

  if (chunkErr) throw chunkErr;
  if (!chunks || chunks.length === 0) return [];
  if (chunks.length >= FALLBACK_CHUNK_LIMIT) {
    console.warn('[firm/rag] Fallback chunk scan reached 1000-row cap; apply pgvector migration for full recall.');
  }

  const scored = chunks
    .map((chunk: any) => {
      const src = sourceMap.get(chunk.source_id);
      if (!src) return null;
      const vec = queryEmbedding ? parseVector(chunk.embedding) : null;
      const vecScore = queryEmbedding && vec ? cosineSimilarity(queryEmbedding, vec) : 0;
      const lex = lexicalScore(params.query, chunk.chunk_content || '');
      const score = vec ? vecScore * 0.75 + lex * 0.25 : lex;

      return {
        chunkId: chunk.id,
        sourceId: src.id,
        title: src.title,
        sourceType: src.source_type,
        jurisdiction: src.jurisdiction ?? null,
        matterId: src.matter_id ?? null,
        approvalStatus: src.approval_status,
        chunkContent: chunk.chunk_content,
        score,
        provenanceLabel: buildProvenanceLabel(String(src.source_type || '')),
      } satisfies KnowledgeChunkResult;
    })
    .filter((item: KnowledgeChunkResult | null): item is KnowledgeChunkResult => item !== null && item.score > 0);

  scored.sort((a: KnowledgeChunkResult, b: KnowledgeChunkResult) => b.score - a.score);
  return scored.slice(0, limit);
}
