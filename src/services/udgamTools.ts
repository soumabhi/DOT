import * as RNFS from '@dr.pogodin/react-native-fs';
import { initLlama } from 'llama.rn';

const FILE = 'Udgam-384M-Chat-Q4_K_M.gguf';
const SIZE = 238124448;

let active = false;

export async function proposeWithUdgam(prompt: string, instructions: string, signal?: AbortSignal): Promise<unknown> {
  if (active || signal?.aborted) return null;
  active = true;
  try {
    const path = `${RNFS.DocumentDirectoryPath}/${FILE}`;
    if (!(await RNFS.exists(path)) || Number((await RNFS.stat(path)).size) !== SIZE) {
      const asset = `dot-udgam/${FILE}`;
      if (!(await RNFS.existsAssets(asset))) return null;
      const temporary = `${path}.partial`;
      try {
        await RNFS.unlink(temporary).catch(() => {});
        await RNFS.copyFileAssets(asset, temporary);
        if (Number((await RNFS.stat(temporary)).size) !== SIZE) throw new Error('Incomplete Udgam model.');
        await RNFS.unlink(path).catch(() => {});
        await RNFS.moveFile(temporary, path);
      } finally {
        await RNFS.unlink(temporary).catch(() => {});
      }
    }
    if (signal?.aborted) return null;
    const model = await initLlama({ model: path, n_ctx: 2048, n_batch: 128, n_threads: 2, n_gpu_layers: 0 });
    const stop = () => { void model.stopCompletion().catch(() => {}); };
    signal?.addEventListener('abort', stop, { once: true });
    try {
      if (signal?.aborted) return null;
      const result = await model.completion({
        messages: [{ role: 'system', content: instructions }, { role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        temperature: 0,
        n_predict: 96,
        enable_thinking: false,
      });
      return signal?.aborted ? null : JSON.parse(result.text);
    } finally {
      signal?.removeEventListener('abort', stop);
      await model.release();
    }
  } finally {
    active = false;
  }
}
