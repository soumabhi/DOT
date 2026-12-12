import { useEffect, useState } from 'react';
import * as RNFS from '@dr.pogodin/react-native-fs';
import {
  ModelCategory,
  deleteModel as deleteSherpaModel,
  deleteIncompleteDownload,
  extractModel,
  getModelPath,
  isModelDownloaded,
  refreshModels,
} from 'react-native-sherpa-onnx/download';

export type ModelKey = 'stt' | 'enhance' | 'llm' | 'llmPlus' | 'embed';

type SherpaDef = {
  kind: 'sherpa';
  category: ModelCategory;
  id: string;
};

type GgufDef = {
  kind: 'gguf';
  url: string;
  fileName: string;
  bytes: number;
};

export type ModelDef = {
  key: ModelKey;
  title: string;
  description: string;
  sizeMb: number;
  required: boolean;
} & (SherpaDef | GgufDef);

/**
 * On-device models. Sherpa models come from the k2-fsa sherpa-onnx GitHub
 * releases; GGUF models come from Hugging Face.
 */
export const MODELS: ModelDef[] = [
  {
    key: 'stt',
    title: 'Speech-to-text (Hindi, Odia, English + 1600 languages)',
    description: 'Meta Omnilingual ASR 300M, int8, via sherpa-onnx. Fully offline.',
    sizeMb: 279,
    required: true,
    kind: 'sherpa',
    category: ModelCategory.Stt,
    id: 'sherpa-onnx-omnilingual-asr-1600-languages-300M-ctc-v2-int8-2026-02-05',
  },
  {
    key: 'enhance',
    title: 'Noise reduction',
    description: 'GTCRN speech enhancement applied before transcription.',
    sizeMb: 1,
    required: false,
    kind: 'gguf',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/gtcrn_simple.onnx',
    fileName: 'gtcrn/gtcrn_simple.onnx', // own folder: the speech library loads folders
    bytes: 0,
  },
  {
    key: 'llm',
    title: 'Offline meeting notes (Qwen3 0.6B)',
    description: 'Runs locally with llama.rn to write call summaries and answer questions.',
    sizeMb: 484,
    required: true,
    kind: 'gguf',
    url: 'https://huggingface.co/bartowski/Qwen_Qwen3-0.6B-GGUF/resolve/60b85c0e3d8fe0f6474f406922a26d12aca4550d/Qwen_Qwen3-0.6B-Q4_K_M.gguf',
    fileName: 'Qwen_Qwen3-0.6B-Q4_K_M.gguf',
    bytes: 484220320,
  },
  {
    key: 'llmPlus',
    title: 'Better offline meeting notes (Qwen3 1.7B)',
    description: 'Larger notes model: follows Hindi, Odia and Hinglish better and writes fuller recaps. Used instead of the 0.6B model when installed.',
    sizeMb: 1056,
    required: false,
    kind: 'gguf',
    url: 'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf',
    fileName: 'Qwen3-1.7B-Q4_K_M.gguf',
    bytes: 1107409472,
  },
  {
    key: 'embed',
    title: 'Semantic search (bge-m3, multilingual)',
    description: 'Embeddings for searching past calls by meaning in Hindi, Odia or English.',
    sizeMb: 417,
    required: false,
    kind: 'gguf',
    url: 'https://huggingface.co/gpustack/bge-m3-GGUF/resolve/main/bge-m3-Q4_K_M.gguf',
    fileName: 'bge-m3-Q4_K_M.gguf',
    bytes: 0,
  },
];

const GGUF_DIR = `${RNFS.DocumentDirectoryPath}/models`;

export function modelDef(key: ModelKey): ModelDef {
  const def = MODELS.find(m => m.key === key);
  if (!def) throw new Error(`Unknown model ${key}`);
  return def;
}

function ggufPath(def: GgufDef): string {
  return `${GGUF_DIR}/${def.fileName}`;
}

/** Absolute path of a ready model, or null if it is not downloaded. */
export async function modelPath(key: ModelKey): Promise<string | null> {
  const def = modelDef(key);
  if (def.kind === 'sherpa') {
    if (!(await isModelDownloaded(def.category, def.id))) return null;
    return (await getModelPath(def.category, def.id)) ?? null;
  }
  const p = ggufPath(def);
  if (await RNFS.exists(p)) return p;
  if (key !== 'llm') return null;
  const previous = `${GGUF_DIR}/qwen2.5-0.5b-instruct-q4_k_m.gguf`;
  return (await RNFS.exists(previous)) ? previous : null;
}

export async function isReady(key: ModelKey): Promise<boolean> {
  return (await modelPath(key)) != null;
}

/** The best installed notes model: the 1.7B one when present, otherwise the 0.6B one. */
export async function notesModel(): Promise<{ path: string; plus: boolean } | null> {
  const plus = await modelPath('llmPlus');
  if (plus) return { path: plus, plus: true };
  const base = await modelPath('llm');
  return base ? { path: base, plus: false } : null;
}

/** Downloads (and extracts) a model; [onProgress] receives 0..100. */
export async function downloadModel(
  key: ModelKey,
  onProgress: (percent: number, phase: string) => void,
): Promise<string> {
  const def = modelDef(key);
  if (def.kind === 'sherpa') {
    await refreshModels(def.category); // the library only knows models from its online list
    // The library's own downloader hangs on this phone, so fetch the file ourselves
    // and let the library unpack it.
    const file = `${def.id}.tar.bz2`;
    const archive = `${RNFS.DocumentDirectoryPath}/sherpa-onnx/models/${def.category}/${file}`;
    if (!(await RNFS.exists(archive + '.ok'))) {
      await deleteIncompleteDownload(def.category, def.id).catch(() => {});
      await fetchFile(
        `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${file}`, archive, 0, onProgress,
      );
      await RNFS.writeFile(archive + '.ok', '1');
    }
    try {
      const res = await extractModel(def.category, def.id, {
        onProgress: p => onProgress(Math.round(p.percent), 'unpacking'),
        deleteArchiveAfterExtract: true,
      });
      return res.localPath;
    } finally {
      await RNFS.unlink(archive + '.ok').catch(() => {});
    }
  }
  return fetchFile(def.url, ggufPath(def), def.bytes, onProgress);
}

async function fetchFile(
  url: string,
  finalPath: string,
  minBytes: number,
  onProgress: (percent: number, phase: string) => void,
): Promise<string> {
  const dir = finalPath.slice(0, finalPath.lastIndexOf('/'));
  if (!(await RNFS.exists(dir))) await RNFS.mkdir(dir);
  const partPath = `${finalPath}.part`;
  if (await RNFS.exists(partPath)) await RNFS.unlink(partPath);

  let expected = minBytes;
  const job = RNFS.downloadFile({
    fromUrl: url,
    toFile: partPath,
    background: true,
    discretionary: false,
    progressInterval: 500,
    begin: r => {
      if (r.contentLength > 0) expected = r.contentLength;
      onProgress(0, 'downloading');
    },
    progress: r => {
      if (r.contentLength > 0) {
        onProgress(Math.round((r.bytesWritten / r.contentLength) * 100), 'downloading');
      }
    },
  });
  const result = await job.promise;
  if (result.statusCode < 200 || result.statusCode >= 300) {
    await RNFS.unlink(partPath).catch(() => {});
    throw new Error(`Download failed with HTTP ${result.statusCode}`);
  }
  if (expected > 0 && result.bytesWritten < expected) {
    await RNFS.unlink(partPath).catch(() => {});
    throw new Error('Download incomplete, please retry');
  }
  await RNFS.moveFile(partPath, finalPath);
  onProgress(100, 'ready');
  return finalPath;
}

export async function removeModel(key: ModelKey): Promise<void> {
  const def = modelDef(key);
  if (def.kind === 'sherpa') {
    await deleteSherpaModel(def.category, def.id);
    return;
  }
  const p = ggufPath(def);
  if (await RNFS.exists(p)) await RNFS.unlink(p);
}

export async function freeSpaceMb(): Promise<number> {
  const info = await RNFS.getFSInfo();
  return Math.round(info.freeSpace / (1024 * 1024));
}

// ------------------------------------------------ one-tap install (survives leaving the page)

export type InstallRow = { ready: boolean; busy: boolean; percent: number; phase: string; error?: string };
let state: { rows: Record<string, InstallRow>; installing: boolean; freeMb: number | null } = {
  rows: {}, installing: false, freeMb: null,
};
const subs = new Set<() => void>();
function setState(next: Partial<typeof state>) {
  state = { ...state, ...next };
  subs.forEach(f => f());
}
function setRow(key: ModelKey, patch: Partial<InstallRow>) {
  const old = state.rows[key] ?? { ready: false, busy: false, percent: 0, phase: '' };
  setState({ rows: { ...state.rows, [key]: { ...old, ...patch } } });
}

export function useInstalls() {
  const [v, setV] = useState(state);
  useEffect(() => {
    const f = () => setV(state);
    subs.add(f);
    f();
    return () => { subs.delete(f); };
  }, []);
  return v;
}

export async function refreshInstalls(): Promise<void> {
  for (const m of MODELS) {
    if (!state.rows[m.key]?.busy) setRow(m.key, { ready: await isReady(m.key) });
  }
  setState({ freeMb: await freeSpaceMb().catch(() => null) });
}

/** Installs every missing model, one after another. Tapping twice does nothing. */
export async function installMissing(): Promise<void> {
  if (state.installing) return;
  setState({ installing: true });
  try {
    for (const m of MODELS) {
      if (!m.required && m.key === 'llmPlus') continue; // optional upgrade, installed on request
      if (await isReady(m.key)) { setRow(m.key, { ready: true }); continue; }
      setRow(m.key, { busy: true, percent: 0, phase: 'starting', error: undefined });
      try {
        await downloadModel(m.key, (percent, phase) => setRow(m.key, { percent, phase }));
        if (!(await isReady(m.key))) throw new Error('The file did not install correctly. Try again.');
        setRow(m.key, { busy: false, ready: true });
        console.log(`[AI install] ${m.key} OK`);
      } catch (e: any) {
        setRow(m.key, { busy: false, error: e?.message ?? String(e) });
        console.log(`[AI install] ${m.key} FAIL ${e?.message ?? e}`);
      }
    }
  } finally {
    setState({ installing: false });
    await refreshInstalls();
  }
}
