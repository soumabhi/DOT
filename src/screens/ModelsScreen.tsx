import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { ArrowLeft, ChevronDown, ChevronUp, KeyRound } from 'lucide-react-native';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { chatWithGoogle, GEMINI_MODEL_LABELS } from '../services/googleAi';
import { transcribeWithBodhan } from '../services/transcribe';
import { Bodhan, onBodhanDownloadProgress } from '../native/Bodhan';
import { Device } from '../native/Device';
import { getSettings, saveSettings, type Settings } from '../services/storage';
import { Button, Card, Header, Input, Screen, Segmented, T } from '../ui/components';
import { radius, space, useTheme } from '../ui/theme';

export default function ModelsScreen({ onBack }: { onBack: () => void }) {
  const p = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [googleKeyText, setGoogleKeyText] = useState('');
  const [working, setWorking] = useState(false);
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    getSettings().then(current => {
      setSettings(current);
    }).catch(() => Alert.alert('Settings unavailable', 'Reopen Call Config.'));
    Bodhan?.isReady().then(setModelReady).catch(() => setModelReady(false));
    return onBodhanDownloadProgress(({ label }) => setStatus({ text: label }));
  }, []);

  if (!settings) return <Screen><Header title="Call Config" onBack={onBack} BackIcon={ArrowLeft} /></Screen>;
  const current = settings;
  const persist = async (patch: Partial<Settings>) => {
    try { setSettings(await saveSettings(patch)); }
    catch { setStatus({ text: 'DOT could not save this setting.', error: true }); }
  };

  const saveGoogleKey = async () => {
    const key = googleKeyText.trim();
    if (!key) {
      setStatus({ text: 'Enter a Google Gemini API key.', error: true });
      return;
    }
    setWorking(true);
    try {
      await chatWithGoogle(key, [{ role: 'user', content: 'Reply with OK.' }], 64, undefined, false, current.googleModel);
      await persist({ googleKey: key, aiEngine: 'google', cloudSummary: true });
      setGoogleOpen(false);
      setStatus({ text: `${GEMINI_MODEL_LABELS[current.googleModel]} verified and enabled.` });
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : 'Gemini check failed.', error: true });
    } finally {
      setWorking(false);
    }
  };

  const testOnPhone = async () => {
    setWorking(true);
    setStatus({ text: 'Running Indic-Transcribe Flex INT8 on phone…' });
    let path: string | undefined;
    try {
      const t0 = Date.now();
      path = await Device.synthesizeSample('Hello, please call Akash tomorrow at five PM.', 'en-IN');
      const text = await transcribeWithBodhan(path, { ...current, speechLanguage: 'en' });
      if (!text) throw new Error('On-phone model returned an empty transcript.');
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      setStatus({ text: `On-phone OK (${secs}s): ${text}` });
    } catch (error) {
      setStatus({ text: (error as Error).message, error: true });
    } finally {
      if (path) await RNFS.unlink(path).catch(() => {});
      setWorking(false);
    }
  };

  const downloadSpeechModel = async () => {
    if (!Bodhan) return;
    setWorking(true);
    setStatus({ text: 'Starting download (1.71 GB)… Keep Wi-Fi on.' });
    try {
      await Bodhan.downloadModel();
      setModelReady(true);
      setStatus({ text: 'Indic-Transcribe Flex INT8 installed and ready on this phone.' });
    } catch (error) {
      setStatus({ text: (error as Error).message, error: true });
    } finally {
      setWorking(false);
    }
  };

  const clearOld = async () => {
    setWorking(true);
    try {
      const bytes = (await Bodhan?.clearOldModels()) ?? 0;
      const mb = (bytes / (1024 * 1024)).toFixed(1);
      setStatus({ text: bytes > 0 ? `Cleared ${mb} MB of old Shruti/Qwen models.` : 'No old Shruti/Qwen models found.' });
    } catch (error) {
      setStatus({ text: (error as Error).message, error: true });
    } finally {
      setWorking(false);
    }
  };

  return (
    <Screen scrollTitle="Call Config">
      <Header title="Call Config" onBack={onBack} BackIcon={ArrowLeft} />
      {status ? <Card><View accessibilityLiveRegion="polite"><T v="caption" color={status.error ? p.rec : p.primary}>{status.text}</T></View></Card> : null}

      <Card>
        <T v="heading">On-Phone Speech (₹0 offline)</T>
        <T v="caption" color={p.sub}>
          {modelReady === true
            ? 'Indic-Transcribe Flex INT8 (1.71 GB) installed on this phone. Transcribes Hindi, Odia & English into English/Roman script with zero PC.'
            : 'Model not installed yet. Push or download Indic-Transcribe Flex INT8 (1.71 GB) onto this phone.'}
        </T>
        <Segmented value={current.speechLanguage === 'auto' ? 'hi' : current.speechLanguage} options={[
          { value: 'hi', label: 'Hinglish (Roman)' },
          { value: 'or', label: 'Odia (Roman)' },
          { value: 'en', label: 'English' },
        ]} onChange={speechLanguage => void persist({ speechLanguage })} />
        <Segmented value={current.sttMode === 'cloud' ? 'cloud' : 'device'} options={[
          { value: 'device', label: 'On phone (₹0)' },
          { value: 'cloud', label: 'Gemini STT', disabled: !current.googleKey?.trim() },
        ]} onChange={sttMode => void persist({ sttMode })} />
        {modelReady === false ? (
          <Button title="Download speech model (1.71 GB)" disabled={working} onPress={downloadSpeechModel} />
        ) : null}
        <Button title="Test on-phone speech" kind="secondary" disabled={working || modelReady === false} onPress={testOnPhone} />
        <Button title="Clear old Shruti / Qwen models" kind="secondary" disabled={working} onPress={clearOld} />
      </Card>

      <Card>
        <T v="heading">Gemini AI (Summary & Ask DOT)</T>
        <T v="caption" color={p.sub}>Receives text transcripts only (~₹0.01/call on 3.5 Flash-Lite). Local queries cost ₹0.</T>
        <Segmented value={current.googleModel} options={[
          { value: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite' },
          { value: 'gemini-4-hydrogen', label: '4 Hydrogen' },
          { value: 'gemini-helium', label: 'Helium' },
        ]} onChange={googleModel => void persist({ googleModel })} />
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: googleOpen }}
          style={[styles.connection, { backgroundColor: p.surfaceAlt }]}
          onPress={() => { setGoogleOpen(!googleOpen); setGoogleKeyText(current.googleKey ?? ''); }}>
          <KeyRound size={17} color={p.primary} />
          <T v="label" style={styles.grow}>{current.googleKey?.trim() ? 'Gemini key saved' : 'Add Gemini API key'}</T>
          {googleOpen ? <ChevronUp size={17} color={p.sub} /> : <ChevronDown size={17} color={p.sub} />}
        </Pressable>
        {googleOpen ? (
          <>
            <Input accessibilityLabel="Gemini API key" value={googleKeyText} onChangeText={setGoogleKeyText}
              placeholder="AIza..." secureTextEntry autoCapitalize="none" autoCorrect={false} editable={!working} />
            <Button title="Save and check Gemini" kind="secondary" disabled={working} onPress={saveGoogleKey} />
          </>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  connection: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
});
