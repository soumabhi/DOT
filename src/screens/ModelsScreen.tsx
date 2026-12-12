import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { ArrowLeft, ChevronDown, ChevronUp, KeyRound, Volume2 } from 'lucide-react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { downloadModel, isReady } from '../services/models';
import { chatWithSarvam } from '../services/stt';
import { transcribeWithShruti } from '../services/voiceInput';
import { speakAsDot } from '../services/dotVoice';
import { Device } from '../native/Device';
import { getSettings, saveSettings, type Settings } from '../services/storage';
import { Button, Card, Header, Input, Screen, Segmented, T } from '../ui/components';
import { radius, space, useTheme } from '../ui/theme';


export default function ModelsScreen({ onBack }: { onBack: () => void }) {
  const p = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [providerOpen, setProviderOpen] = useState(false);
  const [keyText, setKeyText] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [notesModels, setNotesModels] = useState<{ base: boolean; plus: boolean }>({ base: false, plus: false });

  const refreshNotesModels = () => Promise.all([isReady('llm'), isReady('llmPlus')])
    .then(([base, plus]) => setNotesModels({ base, plus })).catch(() => {});

  useEffect(() => {
    getSettings().then(current => {
      setSettings(current);
      setVoiceId(current.dotVoiceId);
    }).catch(() => Alert.alert('Settings unavailable', 'Reopen Call Config.'));
    void refreshNotesModels();
  }, []);

  if (!settings) return <Screen><Header title="Call Config" onBack={onBack} BackIcon={ArrowLeft} /></Screen>;
  const current = settings;
  const persist = async (patch: Partial<Settings>) => {
    try { setSettings(await saveSettings(patch)); }
    catch { setStatus({ text: 'DOT could not save this setting.', error: true }); }
  };

  const saveKey = async () => {
    const key = keyText.trim();
    if (!key) {
      setStatus({ text: 'Enter a Sarvam API key.', error: true });
      return;
    }
    setWorking(true);
    try {
      await chatWithSarvam(key, [{ role: 'user', content: 'Reply with OK.' }], 128);
      await persist({ sarvamKey: key });
      setProviderOpen(false);
      setStatus({ text: 'Sarvam connection verified.' });
    } catch {
      setStatus({ text: 'Connection failed. Check the Sarvam key.', error: true });
    } finally {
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
          { value: 'auto', label: 'Allow mixed-language fallback', disabled: !current.sarvamKey.trim() },
        ]} onChange={sttMode => void persist({ sttMode })} />
        <T v="caption" color={p.sub}>Shruti handles Hindi and English, and Odia and English, locally. With fallback enabled, audio can go to Sarvam when DOT detects both Hindi and Odia. Voice questions use the Hindi and English model.</T>
        <Button title="Test on-phone speech" kind="secondary" disabled={working} onPress={testSpeech} />
      </Card>

      <Card>
        <T v="heading">Call summaries</T>
        <Segmented value={current.cloudSummary ? 'cloud' : 'local'} options={[
          { value: 'local', label: 'On phone' },
          { value: 'cloud', label: 'Sarvam Hinglish', disabled: !current.sarvamKey.trim() },
        ]} onChange={value => void persist({ cloudSummary: value === 'cloud' })} />
        <T v="caption" color={p.sub}>The offline model writes Roman Hinglish notes after a one-time download. Sarvam receives transcript text when enabled.</T>
        <Button title={notesModels.base ? 'Offline notes model installed (484 MB)' : 'Download offline notes model (484 MB)'} kind="secondary" disabled={working || notesModels.base}
          onPress={async () => {
            setWorking(true);
            setStatus({ text: 'Preparing model download...' });
            try {
              await downloadModel('llm', (percent, phase) => setStatus({ text: `Offline notes: ${phase} ${percent}%` }));
              setStatus({ text: 'Offline notes model is ready.' });
            } catch (error) {
              setStatus({ text: error instanceof Error ? error.message : 'Model download failed.', error: true });
            } finally {
              setWorking(false);
              void refreshNotesModels();
            }
          }} />
        <T v="caption" color={p.sub}>Better quality: Qwen3 1.7B follows Hindi, Odia and Hinglish more closely and writes fuller notes. It needs about 1.1 GB of storage and roughly 2 GB of free memory while writing notes, so close other apps first. If memory runs short, DOT falls back to the small model. Download it on Wi-Fi.</T>
        <Button title={notesModels.plus ? 'Better notes model installed (1.1 GB)' : 'Download better notes model (1.1 GB)'} kind="secondary" disabled={working || notesModels.plus}
          onPress={async () => {
            setWorking(true);
            setStatus({ text: 'Preparing model download...' });
            try {
              await downloadModel('llmPlus', (percent, phase) => setStatus({ text: `Better notes: ${phase} ${percent}%` }));
              setStatus({ text: 'Better notes model is ready. DOT will use it for new meeting notes.' });
            } catch (error) {
              setStatus({ text: error instanceof Error ? error.message : 'Model download failed.', error: true });
            } finally {
              setWorking(false);
              void refreshNotesModels();
            }
          }} />
      </Card>

      <Card>
        <T v="heading">Sarvam connection</T>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: providerOpen }}
          style={[styles.connection, { backgroundColor: p.surfaceAlt }]}
          onPress={() => { setProviderOpen(!providerOpen); setKeyText(current.sarvamKey); }}>
          <KeyRound size={17} color={p.primary} />
          <T v="label" style={styles.grow}>{current.sarvamKey.trim() ? 'Key saved' : 'Add API key'}</T>
          {providerOpen ? <ChevronUp size={17} color={p.sub} /> : <ChevronDown size={17} color={p.sub} />}
        </Pressable>
        {providerOpen ? (
          <>
            <Input accessibilityLabel="Sarvam API key" value={keyText} onChangeText={setKeyText}
              placeholder="API key" secureTextEntry autoCapitalize="none" autoCorrect={false} editable={!working} />
            <Button title="Save and check connection" kind="secondary" disabled={working} onPress={saveKey} />
          </>
        ) : null}
        <T v="label">Ask DOT answers</T>
        <Segmented value={current.aiEngine === 'sarvam' ? 'sarvam' : 'device'} options={[
          { value: 'device', label: 'On phone' },
          { value: 'sarvam', label: 'Sarvam', disabled: !current.sarvamKey.trim() },
        ]} onChange={value => void persist({ aiEngine: value === 'sarvam' ? 'sarvam' : 'none' })} />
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
  connection: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50, borderRadius: radius.md, paddingHorizontal: space.md },
});
