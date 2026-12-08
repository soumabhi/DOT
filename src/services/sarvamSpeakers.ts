import * as RNFS from '@dr.pogodin/react-native-fs';
import type { TranscriptSegment } from './storage';

const base = 'https://api.sarvam.ai/speech-to-text/job/v1';
const filename = 'call.wav';

function signedUrl(value: unknown): string {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) {
    throw new Error('Sarvam did not provide a secure file link.');
  }
  return value;
}

export function speakerTurns(payload: any): TranscriptSegment[] {
  if (!Array.isArray(payload?.diarized_transcript?.entries)) return [];
  const rows = payload.diarized_transcript.entries
    .filter((row: any) => typeof row?.transcript === 'string' && row.transcript.trim() &&
      Number.isFinite(row.start_time_seconds) && row.start_time_seconds >= 0)
    .sort((a: any, b: any) => a.start_time_seconds - b.start_time_seconds);
  const labels = new Map<string, string>();
  return rows.map((row: any) => {
    const id = typeof row.speaker_id === 'string' || typeof row.speaker_id === 'number' ? String(row.speaker_id) : '';
    if (id && !labels.has(id)) labels.set(id, `Speaker ${labels.size + 1}`);
    return {
      text: row.transcript.trim(),
      startMs: Math.round(row.start_time_seconds * 1000),
      endMs: Number.isFinite(row.end_time_seconds) && row.end_time_seconds >= row.start_time_seconds
        ? Math.round(row.end_time_seconds * 1000) : undefined,
      speaker: labels.get(id),
    };
  });
}

export async function analyzeSpeakers(
  apiKey: string,
  wavPath: string,
  previousJobId: string | undefined,
  rememberJob: (id: string | undefined) => Promise<void>,
  progress: (message: string) => void,
): Promise<TranscriptSegment[]> {
  const request = async (suffix: string, body?: object) => {
    const response = await fetch(`${base}${suffix}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`Sarvam speaker analysis returned HTTP ${response.status}.`);
    return response.json();
  };

  let jobId = previousJobId;
  if (!jobId) {
    const created = await request('', { job_parameters: {
      model: 'saaras:v4', mode: 'transcribe', with_diarization: true,
    } });
    if (typeof created.job_id !== 'string' || !created.job_id.trim()) throw new Error('Sarvam did not return a job ID.');
    jobId = created.job_id;
    progress('Uploading audio for speaker analysis…');
    const links = await request('/upload-files', { job_id: jobId, files: [filename] });
    const url = signedUrl(links.upload_urls?.[filename]?.file_url);
    const headers: Record<string, string> = { 'Content-Type': 'audio/wav' };
    if (/^Azure/i.test(links.storage_container_type ?? created.storage_container_type ?? '')) headers['x-ms-blob-type'] = 'BlockBlob';
    const upload = await RNFS.uploadFiles({ toUrl: url, method: 'PUT', binaryStreamOnly: true,
      files: [{ filename, filepath: wavPath, filetype: 'audio/wav' }], headers }).promise;
    if (upload.statusCode < 200 || upload.statusCode >= 300) throw new Error(`Audio upload returned HTTP ${upload.statusCode}.`);
    await request(`/${encodeURIComponent(jobId!)}/start`, {});
    await rememberJob(jobId);
  }

  progress('Separating speakers…');
  for (let attempt = 0; attempt < 45; attempt++) {
    const status = await request(`/${encodeURIComponent(jobId!)}/status`);
    if (status.job_state === 'Failed') {
      await rememberJob(undefined);
      throw new Error('Sarvam could not process this recording.');
    }
    if (status.job_state === 'Completed' || status.job_state === 'PartiallyCompleted') {
      const file = status.job_details?.flatMap((entry: any) => entry.outputs ?? [])
        .find((output: any) => typeof output.file_name === 'string' && output.file_name.endsWith('.json'))?.file_name;
      if (!file) {
        await rememberJob(undefined);
        throw new Error('Sarvam returned no speaker transcript.');
      }
      const links = await request('/download-files', { job_id: jobId, files: [file] });
      const response = await fetch(signedUrl(links.download_urls?.[file]?.file_url));
      if (!response.ok) throw new Error(`Transcript download returned HTTP ${response.status}.`);
      const turns = speakerTurns(await response.json());
      if (!turns.some(turn => turn.speaker)) {
        await rememberJob(undefined);
        throw new Error('No distinct speech could be labeled in this recording.');
      }
      return turns;
    }
    await new Promise<void>(resolve => setTimeout(resolve, 4000));
  }
  throw new Error('Speaker analysis is still running. Tap Identify speakers later to resume this job.');
}
