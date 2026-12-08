import { Device } from '../native/Device';
import { logConsentEvent, type Settings } from './storage';

/** Itemised notice, as required for DPDP-style informed consent. */
export const CONSENT_TEXT: Record<Settings['consentLanguage'], string> = {
  'en-IN':
    'Please note: this call will be recorded. The recording will be transcribed and summarised by AI ' +
    'on this phone for note-taking only. It is not shared with anyone. ' +
    'You can ask for it to be deleted at any time. If you do not agree, please tell me now.',
  'hi-IN':
    'कृपया ध्यान दें: यह कॉल रिकॉर्ड की जा रही है। रिकॉर्डिंग को केवल नोट्स बनाने के लिए इसी फ़ोन पर AI द्वारा ' +
    'लिखा और सारांशित किया जाएगा। इसे किसी के साथ साझा नहीं किया जाएगा। आप कभी भी इसे हटाने के लिए कह सकते हैं। ' +
    'अगर आप सहमत नहीं हैं, तो कृपया अभी बताएं।',
  'or-IN':
    'ଦୟାକରି ଧ୍ୟାନ ଦିଅନ୍ତୁ: ଏହି କଲ୍ ରେକର୍ଡ କରାଯାଉଛି। ରେକର୍ଡିଂକୁ କେବଳ ନୋଟ୍ ପାଇଁ ଏହି ଫୋନରେ AI ଦ୍ୱାରା ଲେଖାଯିବ ଓ ' +
    'ସାରାଂଶ କରାଯିବ। ଏହା କାହା ସହ ବାଣ୍ଟାଯିବ ନାହିଁ। ଆପଣ ଯେକୌଣସି ସମୟରେ ଏହାକୁ ବିଲୋପ କରିବାକୁ କହିପାରିବେ। ' +
    'ଯଦି ଆପଣ ସହମତ ନୁହଁନ୍ତି, ଦୟାକରି ଏବେ କୁହନ୍ତୁ।',
};

export const CONSENT_LANG_LABEL: Record<Settings['consentLanguage'], string> = {
  'en-IN': 'English',
  'hi-IN': 'हिन्दी (Hindi)',
  'or-IN': 'ଓଡ଼ିଆ (Odia)',
};

/**
 * Plays the consent announcement through the phone speaker (put the call on
 * speaker so the other person hears it) and logs the event.
 * Resolves with the language actually spoken, or null if speech was unavailable.
 */
export async function announceConsent(
  callId: string,
  settings: Settings,
): Promise<string | null> {
  const text = CONSENT_TEXT[settings.consentLanguage];
  let spokenLang: string | null = null;
  if (settings.speakConsent) {
    try {
      spokenLang = await Device.speak(text, settings.consentLanguage);
    } catch {
      spokenLang = null;
    }
  }
  await logConsentEvent({
    callId,
    kind: 'announced',
    language: spokenLang ?? settings.consentLanguage,
    text,
    spoken: spokenLang != null,
  });
  return spokenLang;
}
