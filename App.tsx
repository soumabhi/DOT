import { removeRecordings } from './src/services/removeRecordings';
import { syncServerAccess } from './src/services/accessSync';
import { saveSettings } from './src/services/storage';
import { TermsModal } from './src/ui/TermsModal';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Pressable,
  StatusBar,
  StyleSheet,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AudioLines, Check, Settings } from 'lucide-react-native';
import RecordingsScreen from './src/screens/RecordingsScreen';
import PlayerScreen from './src/screens/PlayerScreen';
import ToolsScreen from './src/screens/ToolsScreen';
import RecorderSettingsScreen from './src/screens/RecorderSettingsScreen';
import ModelsScreen from './src/screens/ModelsScreen';
import AskScreen from './src/screens/AskScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import RecorderCharacter from './src/ui/RecorderCharacter';
import RemindersScreen from './src/screens/RemindersScreen';
import { Reminders, type ReminderDraft } from './src/native/Reminders';
import { requestRecorderPermissions } from './src/native/recorderPermissions';
import { CR, onEvent, type Live, type PendingPrompt, type Recording, type Status } from './src/native/CallRecorder';
import { getCall, getSettings, listCalls } from './src/services/storage';
import { processCall } from './src/services/pipeline';
import { canUseSpeech } from './src/services/voiceInput';
import { Button, DockBackdrop, GlassSurface, Sheet, T } from './src/ui/components';
import { duration, fullDate } from './src/ui/format';
import { dark, light, metrics, radius, space, ThemeContext, useTheme } from './src/ui/theme';
import { DEFAULT_UI, loadUi, saveUi, UiContext, useUi, type UiPrefs } from './src/ui/prefs';

type Tab = 'recordings' | 'chat' | 'settings';
type Overlay = { kind: 'player'; id: string; transcript?: boolean } | { kind: 'ask_call'; recording: Recording } | { kind: 'models' | 'setup' } | { kind: 'reminders'; draft?: ReminderDraft } | null;

function Main() {
  const p = useTheme();
  const { prefs, set } = useUi();
  const [showWelcome, setShowWelcome] = useState(true);
  const [launchReady, setLaunchReady] = useState(false);
  const [tab, setTab] = useState<Tab>('recordings');
  const previousTab = useRef<Exclude<Tab, 'chat'>>('recordings');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [activePrompt, setActivePrompt] = useState<PendingPrompt | null>(null);
  const [promptRecs, setPromptRecs] = useState<Recording[]>([]);
  const [transcriptReview, setTranscriptReview] = useState<Recording | null>(null);
  const [keepIds, setKeepIds] = useState<Set<string>>(new Set());

  const refreshStatus = useCallback(() => {
    CR.status().then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    let current = true;
    getSettings().then(settings => {
      if (current) return CR.setConfig({ cloudTranscriptReady: prefs.aiEnabled && !!canUseSpeech(settings) });
    }).catch(() => {});
    return () => { current = false; };
  }, [prefs.aiEnabled, overlay?.kind]);

  useEffect(() => {
    if (!launchReady || prefs.promptedForRecorderPermissions) return;
    set({ promptedForRecorderPermissions: true });
    requestRecorderPermissions().catch(() => {}).finally(refreshStatus);
  }, [launchReady, prefs.promptedForRecorderPermissions, refreshStatus, set]);

  const triggerTranscribe = useCallback(async (rec: Recording) => {
    try {
      const settings = await getSettings();
      if (!prefs.aiEnabled || !canUseSpeech(settings)) {
        Alert.alert(
          'Transcription unavailable',
          'Check Call Config in Settings to enable transcription.',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Open Cloud AI', onPress: () => setOverlay({ kind: 'models' }) },
          ],
        );
        return;
      }
      setOverlay({ kind: 'player', id: rec.id, transcript: true });
      await processCall(rec.id, rec);
    } catch (e: any) {
      Alert.alert('Transcript error', e.message ?? String(e));
    }
  }, [prefs.aiEnabled]);

  const checkingPrompts = useRef(false);
  const checkPrompts = useCallback(async () => {
    if (checkingPrompts.current) return;
    checkingPrompts.current = true;
    try {
      const prompts = await CR.pendingPrompts();
      if (!prompts.length) {
        setActivePrompt(null);
        return;
      }
      const list = await CR.list();
      const settings = await getSettings();
      for (const prompt of prompts) {
        if (prompt.kind !== 'transcript') continue;
        const rec = prompt.auto ? list.find(item => item.id === prompt.recordingId) : undefined;
        const saved = rec ? await getCall(rec.id) : undefined;
        if (!rec || saved?.status === 'done' || !prefs.aiEnabled || !canUseSpeech(settings)) {
          await CR.clearPrompt(prompt.id);
          continue;
        }
        // Leave the request queued until the job reaches a saved outcome.
        void processCall(rec.id, rec, true).then(() => CR.clearPrompt(prompt.id)).catch(() => {});
      }
      const first = prompts.find(prompt => prompt.kind === 'call_waiting');
      if (!first) {
        setActivePrompt(null);
        return;
      }
      if (first.kind === 'call_waiting') {
        const matched = first.recordingIds.map(id => list.find(r => r.id === id)).filter(Boolean) as Recording[];
        if (matched.length < 2) {
          await CR.clearPrompt(first.id);
          return;
        }
        setShowWelcome(false);
        setPromptRecs(matched);
        setKeepIds(new Set(matched.map(r => r.id)));
        setActivePrompt(first);
      }
    } catch {} finally {
      checkingPrompts.current = false;
    }
  }, [prefs.aiEnabled]);

  useEffect(() => {
    refreshStatus();
    checkPrompts();
    const openFromNotification = async () => {
      if (await Reminders.consumeLaunch().catch(() => false)) {
        setShowWelcome(false);
        setOverlay({ kind: 'reminders' });
        return;
      }
      const id = await CR.consumeLaunchRecording().catch(() => null);
      if (id) {
        const prefix = 'transcript:';
        const review = id.startsWith(prefix);
        const recordingId = review ? id.slice(prefix.length) : id;
        setShowWelcome(false);
        setOverlay({ kind: 'player', id: recordingId });
        if (review) {
          const [list, call, settings] = await Promise.all([CR.list(), getCall(recordingId), getSettings()]);
          const recording = list.find(item => item.id === recordingId);
          if (recording && !call?.transcript && call?.status !== 'processing' &&
              prefs.aiEnabled && canUseSpeech(settings)) setTranscriptReview(recording);
        }
      }
    };
    Promise.allSettled([
      openFromNotification(),
      CR.live().then(live => { if (live) setShowWelcome(false); }),
    ]).then(() => setLaunchReady(true));
    listCalls().then(cs => cs.filter(c => c.status === 'processing').forEach(c => processCall(c.id).catch(() => {}))).catch(() => {});
    syncServerAccess().catch(() => {});
    const offPrompt = onEvent('promptChanged', () => checkPrompts());
    const offLaunch = onEvent('recordingNotificationOpened', () => openFromNotification().catch(() => {}));
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') {
        refreshStatus();
        checkPrompts();
        openFromNotification().catch(() => {});
        syncServerAccess().catch(() => {});
      }
    });
    const t = setInterval(refreshStatus, 5000);
    return () => {
      offPrompt();
      offLaunch();
      sub.remove();
      clearInterval(t);
    };
  }, [refreshStatus, checkPrompts, prefs.aiEnabled]);

  useEffect(() => {
    if (!showWelcome) return;
    return onEvent<Live>('live', live => {
      if (live) setShowWelcome(false);
    });
  }, [showWelcome]);

  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showWelcome && launchReady) {
        setShowWelcome(false);
        return true;
      }
      if (overlay) {
        if (overlay.kind === 'ask_call') setOverlay({ kind: 'player', id: overlay.recording.id, transcript: true });
        else setOverlay(overlay.kind === 'player' && overlay.transcript ? { kind: 'player', id: overlay.id } : null);
        return true;
      }
      if (tab !== 'recordings') {
        setTab(tab === 'chat' ? previousTab.current : 'recordings');
        return true;
      }
      return false;
    });
    return () => h.remove();
  }, [launchReady, overlay, showWelcome, tab]);

  if (!launchReady) {
    return (
      <View style={[styles.fill, styles.center, { backgroundColor: p.bg }]}>
        <ActivityIndicator color={p.primary} />
      </View>
    );
  }
  if (showWelcome) return <WelcomeScreen onContinue={() => setShowWelcome(false)} />;

  const tabs = [
    { key: 'recordings', label: 'Calls', Icon: AudioLines },
    { key: 'chat', label: 'Ask DOT', Icon: null },
    { key: 'settings', label: 'Settings', Icon: Settings },
  ] as const;

  let screen: React.ReactNode;
  if (overlay?.kind === 'player') {
    screen = <PlayerScreen id={overlay.id} onBack={() => setOverlay(null)}
      transcriptOpen={!!overlay.transcript}
      onTranscriptChange={transcript => setOverlay({ kind: 'player', id: overlay.id, transcript })}
      onAskCall={recording => setOverlay({ kind: 'ask_call', recording })}
      onReminder={draft => setOverlay({ kind: 'reminders', draft })} />;
  } else if (overlay?.kind === 'ask_call') {
    screen = <AskScreen key={overlay.recording.id} recording={overlay.recording} cloudEnabled={prefs.aiEnabled}
      onBack={() => setOverlay({ kind: 'player', id: overlay.recording.id, transcript: true })}
      onOpenCall={id => setOverlay({ kind: 'player', id, transcript: true })}
      onReminder={draft => setOverlay({ kind: 'reminders', draft })} />;
  } else if (overlay?.kind === 'reminders') {
    screen = <RemindersScreen draft={overlay.draft} onBack={() => setOverlay(null)}
      onRecording={id => setOverlay({ kind: 'player', id })} />;
  } else if (overlay?.kind === 'models') {
    screen = <ModelsScreen onBack={() => setOverlay(null)} />;
  } else if (overlay?.kind === 'setup') {
    screen = (
      <ToolsScreen
        status={status}
        refreshStatus={refreshStatus}
        onBack={() => setOverlay(null)}
        welcome={!prefs.onboarded}
        onDoneWelcome={() => set({ onboarded: true })}
      />
    );
  } else if (tab === 'settings') {
    screen = <RecorderSettingsScreen onOpenModels={() => setOverlay({ kind: 'models' })} />;
  } else if (tab === 'chat') {
    screen = <AskScreen cloudEnabled={prefs.aiEnabled} onBack={() => setTab(previousTab.current)} onOpenCall={id => setOverlay({ kind: 'player', id })}
      onReminder={draft => setOverlay({ kind: 'reminders', draft })} />;
  } else {
    screen = (
      <RecordingsScreen
        status={status}
        onOpen={id => setOverlay({ kind: 'player', id })}
        onSetup={() => setOverlay({ kind: 'setup' })}
        onSettings={() => setTab('settings')}
        onReminders={() => setOverlay({ kind: 'reminders' })}
      />
    );
  }

  const dismissPrompt = async () => {
    if (activePrompt) await CR.clearPrompt(activePrompt.id);
    setActivePrompt(null);
    checkPrompts();
  };

  const confirmCallWaiting = async () => {
    if (!activePrompt || activePrompt.kind !== 'call_waiting') return;
    const toDelete = promptRecs.filter(r => !keepIds.has(r.id)).map(r => r.id);
    if (toDelete.length) await removeRecordings(toDelete);
    await CR.clearPrompt(activePrompt.id);
    setActivePrompt(null);
    checkPrompts();
  };

  const confirmTranscribe = async () => {
    const rec = transcriptReview;
    setTranscriptReview(null);
    if (rec) await triggerTranscribe(rec);
  };

  return (
    <View style={[styles.fill, { backgroundColor: p.bg }]}>
      <View style={styles.fill}>{screen}</View>

      {!overlay ? (
        <View pointerEvents="box-none" style={styles.navOuter}>
          <DockBackdrop />
          <View style={[styles.navPill, {
            borderColor: p.glassEdge,
            shadowColor: p.text,
            maxWidth: tabs.length * metrics.dockSlot + space.sm * 2,
          }]}>
            <GlassSurface />
            {tabs.map(({ key, label, Icon }) => {
              const active = tab === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
                  onPress={() => {
                    if (key === 'chat' && tab !== 'chat') previousTab.current = tab;
                    setTab(key);
                  }}
                >
                  {Icon ? (
                    <Icon size={metrics.glyph + 3} color={active ? p.text : p.faint} strokeWidth={active ? 2.5 : 1.8} />
                  ) : <RecorderCharacter size={38} variant="dock" decorative />}
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <Sheet
        visible={!!transcriptReview}
        title={transcriptReview?.direction === 'manual' ? 'Transcribe this voice note?' : 'Transcribe this call?'}
        horizontalInset={space.xl}
        onClose={() => setTranscriptReview(null)}
      >
        <View style={styles.transcriptReview}>
          <View style={[styles.transcriptRecording, { backgroundColor: p.surfaceAlt, borderColor: p.line }]}>
            <View style={[styles.transcriptIcon, { backgroundColor: p.primarySoft }]}>
              <AudioLines size={20} color={p.primary} />
            </View>
            <View style={styles.transcriptInfo}>
              <T v="heading" numberOfLines={2}>{transcriptReview?.displayName ?? 'Recording'}</T>
              {transcriptReview ? <T v="caption" color={p.sub}>{fullDate(transcriptReview.startedAt)} · {duration(transcriptReview.durationMs)}</T> : null}
            </View>
          </View>
          <T v="body" color={p.sub}>
            DOT uses your speech settings. Cloud modes can send audio to the selected provider.
          </T>
          <View style={styles.transcriptActions}>
            <Button title="Transcribe" onPress={confirmTranscribe} />
            <Button title="Not now" kind="secondary" onPress={() => setTranscriptReview(null)} />
          </View>
        </View>
      </Sheet>

      {/* Call-Waiting Dual Call Picker Pop-up */}
      <Sheet
        visible={activePrompt?.kind === 'call_waiting'}
        title="Two calls recorded — which to keep?"
        onClose={dismissPrompt}
      >
        <View style={{ gap: space.md, paddingBottom: space.sm }}>
          <T v="caption" color={p.sub}>
            A second call came in during your call. Untick any recording you want to discard.
          </T>
          {promptRecs.map((r, i) => {
            const checked = keepIds.has(r.id);
            return (
              <Pressable
                key={r.id}
                onPress={() =>
                  setKeepIds(prev => {
                    const next = new Set(prev);
                    if (next.has(r.id)) next.delete(r.id);
                    else next.add(r.id);
                    return next;
                  })
                }
                style={[
                  styles.cwRow,
                  {
                    backgroundColor: checked ? p.primarySoft : p.surfaceAlt,
                    borderColor: checked ? p.primary : p.line,
                  },
                ]}
              >
                <View style={[styles.cwCheck, { backgroundColor: checked ? p.action : 'transparent', borderColor: checked ? p.primary : p.faint }]}>
                  {checked ? <Check size={14} color={p.onPrimary} strokeWidth={3} /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <T v="heading" numberOfLines={1}>Call {i + 1}: {r.displayName}</T>
                  <T v="caption" color={p.sub}>{duration(r.durationMs)} · {r.codecLabel}</T>
                </View>
              </Pressable>
            );
          })}
          <Button title="Save selection" onPress={confirmCallWaiting} />
        </View>
      </Sheet>
    </View>
  );
}

export default function App() {
  const scheme = useColorScheme();
  const [prefs, setPrefs] = useState<UiPrefs>(DEFAULT_UI);
  const [loaded, setLoaded] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  useEffect(() => {
    if (!prefs.appLock) {
      setUnlocked(false);
      return;
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') setUnlocked(false);
    });
    return () => subscription.remove();
  }, [prefs.appLock]);

  const unlock = async () => {
    setUnlockError('');
    setUnlocking(true);
    try {
      if (await CR.confirmDeviceUnlock()) setUnlocked(true);
    } catch (error) {
      setUnlockError(error instanceof Error ? error.message : 'Could not open the Android unlock prompt.');
    } finally {
      setUnlocking(false);
    }
  };

  const [termsAccepted, setTermsAccepted] = useState<boolean | null>(null);

  useEffect(() => {
    Promise.all([
      loadUi(),
      getSettings().catch(() => null),
    ]).then(([v, s]) => {
      setPrefs(v);
      setTermsAccepted(s ? (s.termsAcceptedAt ?? 0) > 0 : false);
      setLoaded(true);
    });
  }, []);

  const set = (patch: Partial<UiPrefs>) =>
    setPrefs(prev => {
      const next = { ...prev, ...patch };
      saveUi(next);
      return next;
    });

  const palette = prefs.theme === 'dark' || (prefs.theme === 'system' && scheme === 'dark') ? dark : light;

  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={palette}>
        <UiContext.Provider value={{ prefs, set }}>
          <StatusBar barStyle={palette.dark ? 'light-content' : 'dark-content'} backgroundColor={palette.bg} />
          <SafeAreaView style={[styles.fill, { backgroundColor: palette.bg }]} edges={['top', 'bottom', 'left', 'right']}>
            {loaded && (!prefs.appLock || unlocked) ? <Main /> : null}
            <TermsModal
              visible={loaded && termsAccepted === false && (!prefs.appLock || unlocked)}
              onAccept={() => {
                setTermsAccepted(true);
                void saveSettings({ termsAcceptedAt: Date.now() });
              }}
            />
            {loaded && prefs.appLock && !unlocked ? (
              <View style={[styles.fill, styles.center, styles.locked]}>
                <T v="heading">DOT is locked</T>
                {unlockError ? <T v="body" color={palette.sub}>{unlockError}</T> : null}
                <Button title={unlocking ? 'Opening Android lock?' : 'Unlock DOT'} disabled={unlocking} onPress={unlock} />
              </View>
            ) : null}
          </SafeAreaView>
        </UiContext.Provider>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  locked: { gap: space.md, padding: space.lg },
  center: { alignItems: 'center', justifyContent: 'center' },
  transcriptReview: { paddingTop: space.xs, paddingBottom: space.sm, gap: space.lg },
  transcriptRecording: { flexDirection: 'row', alignItems: 'center', gap: space.md,
    borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md },
  transcriptIcon: { width: 42, height: 42, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  transcriptInfo: { flex: 1, minWidth: 0, gap: space.xs },
  transcriptActions: { gap: space.sm },
  navOuter: {
    position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center',
    paddingHorizontal: space.lg, paddingBottom: space.md,
  },
  navPill: {
    width: '100%',
    flexDirection: 'row',
    borderRadius: radius.xl,
    borderWidth: 1,
    elevation: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
  },
  tab: { flex: 1, minHeight: metrics.tap, alignItems: 'center', justifyContent: 'center' },
  tabPressed: { opacity: 0.62 },
  cwRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  cwCheck: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
