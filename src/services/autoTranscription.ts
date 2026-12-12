import { CR } from '../native/CallRecorder';
import { loadUi } from '../ui/prefs';
import { processCall } from './pipeline';
import { getSettings } from './storage';
import { canUseSpeech } from './voiceInput';

export async function autoTranscribeRecording({ recordingId }: { recordingId: string }): Promise<void> {
  const [prefs, settings, config] = await Promise.all([loadUi(), getSettings(), CR.getConfig()]);
  if (!prefs.aiEnabled || !canUseSpeech(settings) || config.transcriptMode !== 'auto') return;
  const recording = (await CR.list()).find(item => item.id === recordingId);
  if (!recording) return;
  await processCall(recordingId, recording, true);
  const prompts = await CR.pendingPrompts();
  await Promise.all(prompts.filter(prompt => prompt.kind === 'transcript' && prompt.auto && prompt.recordingId === recordingId)
    .map(prompt => CR.clearPrompt(prompt.id)));
}
