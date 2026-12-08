import { initLlama, type LlamaContext } from 'llama.rn';
import type { Embeddings, EmbedOptions, QueryResult } from 'react-native-rag';
import { OPSQLiteVectorStore } from '@react-native-rag/op-sqlite';
import { modelPath } from './models';
import type { CallRecord } from './storage';

/** react-native-rag Embeddings backed by a llama.rn embedding model (bge-m3). */
class LlamaEmbeddings implements Embeddings {
  private ctx: LlamaContext | null = null;

  async load(): Promise<this> {
    if (this.ctx) return this;
    const path = await modelPath('embed');
    if (!path) throw new Error('Search model not downloaded. Open Settings → Models.');
    this.ctx = await initLlama({
      model: path,
      embedding: true,
      pooling_type: 'cls',
      n_ctx: 1024,
      n_batch: 1024,
      n_ubatch: 1024,
      n_threads: 4,
      use_mlock: false,
    } as any);
    return this;
  }

  async unload(): Promise<void> {
    await this.ctx?.release().catch(() => {});
    this.ctx = null;
  }

  async embed(text: string, _options?: EmbedOptions): Promise<number[]> {
    if (!this.ctx) await this.load();
    const { embedding } = await this.ctx!.embedding(text, { embd_normalize: 2 });
    return embedding;
  }
}

let embeddings: LlamaEmbeddings | null = null;
let store: OPSQLiteVectorStore | null = null;

export async function isSearchReady(): Promise<boolean> {
  return (await modelPath('embed')) != null;
}

async function getStore(): Promise<OPSQLiteVectorStore> {
  if (store) return store;
  embeddings = new LlamaEmbeddings();
  store = await new OPSQLiteVectorStore({ name: 'calls-vectors', embeddings }).load();
  return store;
}

export async function releaseSearch(): Promise<void> {
  await store?.unload().catch(() => {});
  await embeddings?.unload().catch(() => {});
  store = null;
  embeddings = null;
}

/** Splits a transcript into ~500-character chunks on sentence boundaries. */
export function chunkTranscript(text: string, maxChars = 500): string[] {
  const sentences = text
    .split(/(?<=[.!?।])\s+|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).length > maxChars && cur) {
      chunks.push(cur);
      cur = s;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** Adds a call's transcript (and summary) to the vector store, replacing old entries. */
export async function indexCall(call: CallRecord): Promise<number> {
  if (!call.transcript?.trim()) return 0;
  const s = await getStore();
  await s.delete({ predicate: r => r.metadata?.callId === call.id });
  const chunks = chunkTranscript(call.transcript);
  if (call.summaryText) chunks.unshift(`Summary: ${call.summaryText}`);
  for (let i = 0; i < chunks.length; i++) {
    await s.add({
      document: chunks[i],
      metadata: { callId: call.id, startedAt: call.startedAt, chunk: i },
    });
  }
  return chunks.length;
}

export async function removeCallFromIndex(callId: string): Promise<void> {
  if (!(await isSearchReady())) return;
  const s = await getStore();
  await s.delete({ predicate: r => r.metadata?.callId === callId });
}

/** Checks the search model ranks the right sentence first, without touching saved data. */
export async function selfTestSearch(question: string): Promise<string> {
  const e = new LlamaEmbeddings();
  try {
    const docs = ['मेरा बजट साठ लाख रुपये है। My budget is sixty lakh rupees.', 'The weather is nice and the train was late.'];
    const q = await e.embed(question);
    const scores: number[] = [];
    for (const d of docs) {
      const v = await e.embed(d);
      scores.push(v.reduce((n, x, i) => n + x * q[i], 0));
    }
    if (!(scores[0] > scores[1])) throw new Error(`Wrong order: ${scores.map(x => x.toFixed(2)).join(' / ')}`);
    return `Right sentence found (${scores[0].toFixed(2)} vs ${scores[1].toFixed(2)})`;
  } finally {
    await e.unload();
  }
}

export type SearchHit = {
  callId: string;
  startedAt: number;
  text: string;
  similarity: number;
};

export async function semanticSearch(question: string, k = 5): Promise<SearchHit[]> {
  const s = await getStore();
  const results: QueryResult[] = await s.query({ queryText: question, nResults: k });
  return results.map(r => ({
    callId: String(r.metadata?.callId ?? ''),
    startedAt: Number(r.metadata?.startedAt ?? 0),
    text: r.document ?? '',
    similarity: r.similarity,
  }));
}
