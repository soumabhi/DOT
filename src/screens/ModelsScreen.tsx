import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { ArrowLeft, AudioLines, ChevronDown, ChevronUp, KeyRound, MessageCircle, Sparkles, Volume2, Workflow } from 'lucide-react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { chatWithSarvam } from '../services/stt';
import { chatWithGoogle, transcribeWithGoogle } from '../services/googleAi';
import { transcribeWithShruti } from '../services/voiceInput';
import { speakAsDot } from '../services/dotVoice';
import { splitProviders } from '../services/providerRoles';
import { Device } from '../native/Device';
import { getSettings, saveSettings, type Settings } from '../services/storage';
import { Button, Card, Header, Input, Screen, Segmented, T } from '../ui/components';
import { radius, space, useTheme } from '../ui/theme';

type Provider = 'google' | 'sarvam';
type Mode = 'split' | Provider | 'none';

export default function ModelsScreen({ onBack }: { onBack: () => void }) {
  const p = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [providerOpen, setProviderOpen] = useState<Provider | null>(null);
  const [keyText, setKeyText] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    getSettings().then(current => {
      setSettings(current);
      setVoiceId(current.dotVoiceId);
    }).catch(() => Alert.alert('Settings unavailable', 'Reopen Call Config.'));
  }, []);

  if (!settings) return <Screen><Header title="Call Config" onBack={onBack} BackIcon={ArrowLeft} /></Screen>;
  const current = settings;
  const both = !!current.googleKey.trim() && !!current.sarvamKey.trim();
  const mode: Mode = splitProviders(current) ? 'split' : current.aiEngine === 'local' ? 'none' : current.aiEngine;
  const summary = mode === 'split' ? 'Audio and answers use separate providers.' : mode === 'none'
    ? 'Cloud transcription and answers are off.' : mode === 'google'
      ? 'Google provides transcription and answers.' : 'Sarvam provides transcription and answers.';

  const persist = async (patch: Partial<Settings>) => {
    try { setSettings(await saveSettings(patch)); }
    catch { setStatus({ text: 'DOT could not save this setting.', error: true }); }
  };

  const selectMode = (next: Mode) => {
    setStatus(null);
    const engine = current.aiEngine === 'google' || current.aiEngine === 'sarvam' ? current.aiEngine : 'google';
    void persist(next === 'split' ? { aiWorkflow: 'split', aiEngine: engine } : { aiWorkflow: 'single', aiEngine: next });
  };

  const saveKey = async (provider: Provider) => {
    const key = keyText.trim();
    if (!key) {
      setStatus({ text: 'Enter an API key.', error: true });
      return;
    }
    setWorking(true);
    setStatus({ text: 'Checking the connection…' });
    try {
      if (provider === 'google') await chatWithGoogle(key, [{ role: 'user', content: 'Reply with OK.' }], 128);
      else await chatWithSarvam(key, [{ role: 'user', content: 'Reply with OK.' }], 512);
      const patch: Partial<Settings> = provider === 'google' ? { googleKey: key } : { sarvamKey: key };
      if (current.aiEngine === 'none' && !current.googleKey && !current.sarvamKey) {
        patch.aiEngine = provider;
        patch.aiWorkflow = 'split';
      }
      setSettings(await saveSettings(patch));
      setProviderOpen(null);
      setStatus({ text: provider === 'google' ? 'Google connection verified.' : 'Sarvam connection verified.' });
    } catch {
      setStatus({ text: 'Connection failed. Check the provider key and try again.', error: true });
    } finally {
      setWorking(false);
    }
  };

  const testWorkflow = async () => {
    let path: string | undefined;
    setWorking(true);
    setStatus({ text: 'Checking Gemini Transcribe…' });
    try {
      path = await Device.synthesizeSample('DOT testing. The blue folder is on the desk.', 'en-IN');
      const result = await transcribeWithGoogle(current.googleKey, path);
      if (!/blue folder/i.test(result.text)) throw new Error('Gemini returned an unexpected sample transcript.');
      if (mode === 'split') {
        setStatus({ text: 'Gemini Transcribe passed. Checking Sarvam answers…' });
        const answer = await chatWithSarvam(current.sarvamKey, [
          { role: 'user', content: `Read this synthetic transcript and reply with the colour only: ${result.text}` },
        ], 1024);
        if (!/^blue[.!]?$/i.test(answer.trim())) throw new Error('Sarvam returned an unexpected sample answer.');
        setStatus({ text: 'Test passed. Gemini transcribed the sample and Sarvam answered correctly.' });
      } else {
        setStatus({ text: 'Test passed. Gemini transcribed the sample.' });
      }
    } catch (error) {
      setStatus({ text: (error as Error).message, error: true });
    } finally {
      if (path) await RNFS.unlink(path).catch(() => {});
      setWorking(false);
    }
  };

  const testSpeech = async () => {
    setWorking(true);
    setStatus({ text: 'Testing Shruti on this phone…' });
    let path: string | undefined;
    try {
      if (current.speechLanguage === 'auto') {
        for (const [tag, expected] of [['hi-IN', 'hi'], ['or-IN', 'or']] as const) {
          path = await Device.bundledSample(tag);
          const { text, route } = await transcribeWithShruti(path, current);
          await RNFS.unlink(path).catch(() => {});
          path = undefined;
          if (!text || route.evidence !== 'detected' || route.language !== expected) {
            throw new Error(`Automatic detection did not verify ${expected === 'hi' ? 'Hindi' : 'Odia'}.`);
          }
        }
        setStatus({ text: 'Automatic detection passed for Hindi and Odia. Both samples were transcribed on this phone.' });
        return;
      }
      path = current.speechLanguage === 'en'
        ? await Device.synthesizeSample('Please call Akash tomorrow.', 'en-IN')
        : await Device.bundledSample(current.speechLanguage === 'or' ? 'or-IN' : 'hi-IN');
      const { text } = await transcribeWithShruti(path, current);
      if (!text) throw new Error('Shruti returned no speech for the sample.');
      setStatus({ text: `On-phone result: ${text}` });
    } catch (error) {
      setStatus({ text: (error as Error).message, error: true });
    } finally {
      if (path) await RNFS.unlink(path).catch(() => {});
      setWorking(false);
    }
  };

  const preview = () => {
    const examples = {
      en: 'Here are the main points from your last call.',
      hi: 'नमस्ते। आपकी कॉल की मुख्य बातें यहाँ हैं।',
      hinglish: 'Hi. Aapki last call ke main points yahan hain.',
      od: 'ନମସ୍କାର। ଆପଣଙ୍କ କଲ୍‌ର ମୁଖ୍ୟ କଥାଗୁଡ଼ିକ ଏଠାରେ ଅଛି।',
    };
    void speakAsDot(examples[current.answerLanguage], current).catch(error => Alert.alert('Voice preview', error.message));
  };

  return (
    <Screen scrollTitle="Call Config">
      <Header title="Call Config" onBack={onBack} BackIcon={ArrowLeft} />
      {status ? <Card><View accessibilityLiveRegion="polite"><T v="caption" color={status.error ? p.rec : p.primary}>{status.text}</T></View></Card> : null}

      <Card>
        <T v="heading">Speech recognition</T>
        <T v="caption" color={p.sub}>Auto checks the spoken language on this phone before choosing a Shruti model. DOT transcribes the whole recording with that model.</T>
        <Segmented value={current.speechLanguage} options={[
          { value: 'auto', label: 'Auto' },
          { value: 'hi', label: 'Hindi / Hinglish' },
          { value: 'or', label: 'Odia' },
          { value: 'en', label: 'English' },
        ]} onChange={speechLanguage => void persist({ speechLanguage })} />
        <Segmented value={current.sttMode} options={[
          { value: 'device', label: 'On phone' },
          { value: 'auto', label: 'Fallback' },
          { value: 'cloud', label: 'Cloud' },
        ]} onChange={sttMode => void persist({ sttMode })} />
        <T v="caption" color={p.sub}>Fallback can send audio to your configured provider if local transcription fails or returns no text.</T>
        <Button title="Test on-phone speech" kind="secondary" disabled={working} onPress={testSpeech} />
      </Card>

      <Card>
        <T v="heading">Call summaries</T>
        <Segmented value={current.cloudSummary ? 'cloud' : 'local'} options={[
          { value: 'local', label: 'Basic recap' },
          { value: 'cloud', label: 'Cloud Hinglish' },
        ]} onChange={value => void persist({ cloudSummary: value === 'cloud' })} />
        <T v="caption" color={p.sub}>Cloud Hinglish sends the transcript text for a Roman Hinglish recap. It also offers an edited copy for short transcripts. The original stays available.</T>
      </Card>

      <Card>
        <View style={styles.row}>
          <View style={[styles.icon, { backgroundColor: p.primarySoft }]}><Workflow color={p.primary} size={20} /></View>
          <View style={styles.grow}>
            <T v="heading">AI workflow</T>
            <T v="caption" color={p.sub}>{summary}</T>
          </View>
        </View>
        <Segmented value={mode} options={[
          { value: 'split', label: 'Split', disabled: !both || working },
          { value: 'google', label: 'Google', disabled: working },
          { value: 'sarvam', label: 'Sarvam', disabled: working },
          { value: 'none', label: 'Off', disabled: working },
        ]} onChange={selectMode} />
        {mode === 'split' ? (
          <View style={[styles.roles, { backgroundColor: p.surfaceAlt }]}>
            <View style={styles.row}><AudioLines size={16} color={p.primary} /><T v="label" style={styles.grow}>Cloud speech</T><T v="caption" color={p.sub}>Gemini 3.5</T></View>
            <View style={styles.row}><MessageCircle size={16} color={p.primary} /><T v="label" style={styles.grow}>Cloud answers</T><T v="caption" color={p.sub}>Sarvam</T></View>
            <View style={styles.row}><Sparkles size={16} color={p.primary} /><T v="label" style={styles.grow}>Tool selection</T><T v="caption" color={p.sub}>Needle 3 · on device</T></View>
          </View>
        ) : null}
        {!both ? <T v="caption" color={p.sub}>Save both provider keys to enable Split.</T> : null}
        {mode === 'split' || (mode === 'google' && !!current.googleKey.trim()) ? (
          <Button title={mode === 'split' ? 'Test split workflow' : 'Test Gemini Transcribe'} kind="secondary" disabled={working} onPress={testWorkflow} />
        ) : null}

      </Card>

      <Card>
        <T v="heading">API connections</T>
        {(['google', 'sarvam'] as const).map(provider => {
          const key = provider === 'google' ? current.googleKey : current.sarvamKey;
          const name = provider === 'google' ? 'Google Gemini' : 'Sarvam';
          const open = providerOpen === provider;
          const Chevron = open ? ChevronUp : ChevronDown;
          return (
            <View key={provider} style={styles.provider}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Manage ${name} connection`}
                accessibilityState={{ expanded: open }} disabled={working}
                style={[styles.connection, { backgroundColor: p.surfaceAlt }]}
                onPress={() => { setProviderOpen(open ? null : provider); setKeyText(key); setStatus(null); }}>
                <KeyRound size={17} color={p.primary} />
                <T v="label" style={styles.grow}>{name}</T>
                <T v="caption" color={key.trim() ? p.ok : p.sub}>{key.trim() ? 'Key saved' : 'Add key'}</T>
                <Chevron size={17} color={p.sub} />
              </Pressable>
              {open ? (
                <>
                  <Input accessibilityLabel={`${name} API key`} value={keyText} onChangeText={setKeyText}
                    placeholder="API key" secureTextEntry autoCapitalize="none" autoCorrect={false} editable={!working} />
                  <Button title="Save and check connection" kind="secondary" disabled={working} onPress={() => void saveKey(provider)} />
                </>
              ) : null}
            </View>
          );
        })}
        {mode === 'sarvam' && both ? (
          <>
            <T v="caption" color={p.sub}>Answer provider for Ask this call</T>
            <Segmented value={current.callAnswerEngine} options={[{ value: 'selected', label: 'Sarvam' }, { value: 'google', label: 'Gemini' }]}
              onChange={callAnswerEngine => void persist({ callAnswerEngine })} />
          </>
        ) : null}
      </Card>

      <Card>
        <View style={styles.row}><Volume2 size={20} color={p.primary} /><T v="heading">DOT’s voice</T></View>
        <Segmented value={current.dotVoicePreset}
          options={[{ value: 'shubh', label: 'Shubh' }, { value: 'ritu', label: 'Ritu' },
            { value: 'custom', label: 'Custom', disabled: !current.dotVoiceId.trim() }]}
          onChange={dotVoicePreset => void persist({ dotVoicePreset })} />
        <Button title="Preview DOT voice" kind="secondary" onPress={preview} />
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: customOpen }}
          style={styles.row} onPress={() => setCustomOpen(!customOpen)}>
          <T v="label" style={styles.grow}>Custom voice settings</T>
          {customOpen ? <ChevronUp size={17} color={p.sub} /> : <ChevronDown size={17} color={p.sub} />}
        </Pressable>
        {customOpen ? (
          <>
            <Input accessibilityLabel="Sarvam voice ID" placeholder="Voice ID" value={voiceId} onChangeText={setVoiceId} autoCapitalize="none" />
            <Segmented value={current.dotVoiceLanguage}
              options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'Hindi' }, { value: 'od-IN', label: 'Odia' }]}
              onChange={dotVoiceLanguage => void persist({ dotVoiceLanguage })} />
            <Button title="Save custom voice" kind="secondary" onPress={() => {
              void persist({ dotVoiceId: voiceId.trim(), dotVoicePreset: voiceId.trim() ? 'custom' : 'shubh' });
            }} />
          </>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  grow: { flex: 1 },
  icon: { width: 42, height: 42, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  roles: { padding: space.md, borderRadius: radius.md, gap: space.xs },
  provider: { gap: space.sm },
  connection: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50, borderRadius: radius.md, paddingHorizontal: space.md },
});
