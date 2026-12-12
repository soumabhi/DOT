import * as RNFS from '@dr.pogodin/react-native-fs';
import { Device } from '../native/Device';
import type { Settings } from './storage';

const preview = `${RNFS.CachesDirectoryPath}/dot-voice.wav`;

export async function stopDotVoice(): Promise<void> {
  await Device.stopAudio().catch(() => {});
  await RNFS.unlink(preview).catch(() => {});
}

export async function speakAsDot(answer: string, settings: Settings, signal?: AbortSignal): Promise<number> {
  const custom = settings.dotVoicePreset === 'custom' && !!settings.dotVoiceId.trim();
  const script = Array.from(answer.replace(/\[\d+\]/g, '').replace(/\*\*/g, '').trim()).slice(0, 950).join('');
  if (!script) return 0;
  const language = settings.answerLanguage === 'en' ? 'en-IN' : settings.answerLanguage === 'od' ? 'od-IN' : 'hi-IN';
  if (settings.sttMode === 'device' || !settings.sarvamKey.trim()) {
    if (!signal?.aborted) await Device.speak(script, language === 'od-IN' ? 'or-IN' : language);
    return 0;
  }
  const headers = { 'api-subscription-key': settings.sarvamKey.trim() };
  let audio: unknown;
  if (custom) {
    const form = new FormData();
    form.append('voice_id', settings.dotVoiceId.trim());
    form.append('language_code', settings.dotVoiceLanguage);
    form.append('text', script);
    const response = await fetch('https://api.sarvam.ai/voices/clone', { method: 'POST', headers, body: form, signal });
    if (!response.ok) throw new Error(`Custom voice returned HTTP ${response.status}.`);
    audio = (await response.json()).audio_b64;
  } else {
    const response = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ text: script, language_code: language, model: 'bulbul:v3',
        speaker: settings.dotVoicePreset === 'ritu' ? 'ritu' : 'shubh',
        pace: 0.96, speech_sample_rate: 24000, output_audio_codec: 'wav', enable_preprocessing: true }),
    });
    if (!response.ok) throw new Error(`Sarvam voice returned HTTP ${response.status}.`);
    audio = (await response.json()).audios?.[0];
  }
  if (typeof audio !== 'string' || !audio) throw new Error('No speech audio was returned.');
  if (signal?.aborted) return 0;
  await stopDotVoice();
  if (signal?.aborted) return 0;
  await RNFS.writeFile(preview, audio, 'base64');
  if (signal?.aborted) { await stopDotVoice(); return 0; }
  return Device.play(preview);
}
