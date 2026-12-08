import { Device } from '../native/Device';
import { transcribeCall, releaseSpeechModels } from './transcribe';
import { answerFrom, releaseLlm, summarizeCall } from './llm';
import { isSearchReady, releaseSearch, selfTestSearch } from './vectorIndex';
import { getSettings } from './storage';

export type TestLang = 'en-IN' | 'hi-IN' | 'or-IN';
export type TestStep = { name: string; ok: boolean; detail: string; seconds: number };

/**
 * English speech is made by the phone's voice; Hindi and Odia use public clips (FLEURS, CC-BY 4.0).
 * Summary and answer use the made-up sentence, so no private call is used for testing.
 */
const SAMPLE: Record<TestLang, { text: string; question: string }> = {
  'en-IN': {
    text: 'Hello, my name is Rahul. I am looking for a two bedroom flat in Patia. My budget is sixty lakh rupees. Please call me tomorrow.',
    question: 'What is the budget?',
  },
  'hi-IN': {
    text: 'नमस्ते, मेरा नाम राहुल है। मुझे पटिया में दो बेडरूम का फ्लैट चाहिए। मेरा बजट साठ लाख रुपये है। कल मुझे फोन कीजिए।',
    question: 'बजट कितना है?',
  },
  'or-IN': {
    text: 'ନମସ୍କାର, ମୋ ନାମ ରାହୁଲ। ମୋତେ ପଟିଆରେ ଦୁଇ ବେଡରୁମ ଫ୍ଲାଟ ଦରକାର। ମୋ ବଜେଟ ଷାଠିଏ ଲକ୍ଷ ଟଙ୍କା। କାଲି ଫୋନ କରନ୍ତୁ।',
    question: 'ବଜେଟ କେତେ?',
  },
};

/** Runs the chosen engine end to end: speech → text → summary → search → answer. */
export async function runSelfTest(lang: TestLang, onStep: (s: TestStep[]) => void): Promise<TestStep[]> {
  const steps: TestStep[] = [];
  const settings = await getSettings();
  const run = async (name: string, fn: () => Promise<string>): Promise<string | null> => {
    const t = Date.now();
    let step: TestStep;
    let out: string | null = null;
    try {
      out = await fn();
      step = { name, ok: true, detail: out, seconds: (Date.now() - t) / 1000 };
    } catch (e: any) {
      step = { name, ok: false, detail: e?.message ?? String(e), seconds: (Date.now() - t) / 1000 };
    }
    steps.push(step);
    console.log(`[AI test] ${name} ${step.ok ? 'OK' : 'FAIL'} ${step.seconds.toFixed(1)}s ${step.detail}`);
    onStep([...steps]);
    return out;
  };

  try {
    const sample = SAMPLE[lang];
    const wav = await run('Prepare sample', () =>
      lang === 'en-IN' ? Device.synthesizeSample(sample.text, lang) : Device.bundledSample(lang),
    );
    if (!wav) return steps;
    const text = await run('Speech to text', async () => {
      const r = await transcribeCall(wav, settings, () => {});
      if (!r.text.trim()) throw new Error('No words were recognised.');
      return r.text;
    });
    await releaseSpeechModels();
    const transcript = lang === 'en-IN' ? text ?? sample.text : sample.text;
    await run('Summary', async () => {
      const s = await summarizeCall(transcript, settings);
      return `Name: ${s.customerName} · Budget: ${s.budget} · Place: ${s.location} · Next: ${s.followUp}`;
    });
    await run('Answer', () => answerFrom(sample.question, [{ label: 'Test call', text: transcript }], settings));
    await releaseLlm();
    if (settings.aiEngine === 'local' && (await isSearchReady())) {
      await run('Search by meaning', () => selfTestSearch(sample.question));
    }
  } finally {
    await releaseSpeechModels();
    await releaseLlm();
    await releaseSearch();
  }
  return steps;
}
