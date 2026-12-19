import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import {
  ArrowDownLeft,
  ArrowUpRight,
  AudioWaveform,
  Bell,
  BellRing,
  Contact,
  Disc3,
  FileAudio,
  FolderDown,
  Gauge,
  Hourglass,
  Layers,
  Moon,
  PhoneOff,
  Radio,
  Sparkles,
  Timer,
  Trash,
  UserX,
  Vibrate,
  Volume2,
  X,
  Cpu,
} from 'lucide-react-native';
import { CR, type CodecInfo, type RecorderConfig } from '../native/CallRecorder';
import { Button, Chip, Header, Input, PickerSheet, Row, Screen, Section, Segmented, Sheet, T, ToggleRow } from '../ui/components';
import { metrics, space, useTheme } from '../ui/theme';
import { useUi } from '../ui/prefs';
import { getSettings, saveSettings, type Settings } from '../services/storage';
import { hasBakedCloud, isTeamReady, syncAllToTeam } from '../services/teamSync';
import { syncServerAccess } from '../services/accessSync';

type PickerKey = null | 'capture' | 'codec' | 'bitrate' | 'rate' | 'gainYou' | 'gainCaller' | 'delay' | 'min' | 'name' | 'purge' | 'skipContacts';

const PRESETS: { label: string; hint: string; patch: Partial<RecorderConfig> }[] = [
  { label: 'Studio', hint: 'WAV · 48 kHz · stereo', patch: { codec: 'wav', sampleRate: 48000, channels: 'stereo', captureMode: 'stereo' } },
  { label: 'High', hint: 'AAC 192 kbps · stereo', patch: { codec: 'aac', bitrate: 192000, sampleRate: 48000, channels: 'stereo', captureMode: 'stereo' } },
  { label: 'Balanced', hint: 'Opus 64 kbps · stereo', patch: { codec: 'opus', bitrate: 64000, sampleRate: 48000, channels: 'stereo', captureMode: 'stereo' } },
  { label: 'AMR-WB', hint: '23.85 kbps · HD voice', patch: { codec: 'amr_wb', bitrate: 23850, sampleRate: 16000, channels: 'mono' } },
  { label: 'AMR-NB', hint: '12.2 kbps · smallest', patch: { codec: 'amr_nb', bitrate: 12200, sampleRate: 8000, channels: 'mono' } },
];

const NAME_TEMPLATES = [
  { value: '{date}_{time}_{name}_{direction}', label: 'Date · Time · Name · Direction' },
  { value: '{name}_{date}_{time}', label: 'Name · Date · Time' },
  { value: '{date}_{time}_{number}', label: 'Date · Time · Number' },
  { value: '{direction}_{name}_{number}_{date}_{time}', label: 'Direction · Name · Number · Date' },
];

const kbps = (b: number) => (b >= 1000 ? `${(b / 1000).toString().replace(/\.0+$/, '')} kbps` : `${b} bps`);
const db = (v: number) => (v === 0 ? 'Off' : `${v > 0 ? '+' : ''}${v} dB`);

export default function RecorderSettingsScreen({ onOpenModels }: { onOpenModels: () => void }) {
  const p = useTheme();
  const { prefs, set } = useUi();
  const [cfg, setCfg] = useState<RecorderConfig | null>(null);
  const configRevision = useRef(0);
  const [codecs, setCodecs] = useState<CodecInfo[]>([]);
  const [picker, setPicker] = useState<PickerKey>(null);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const [newNumber, setNewNumber] = useState('');
  const [log, setLog] = useState<Awaited<ReturnType<typeof CR.consentLog>> | null>(null);
  const [answerLanguage, setAnswerLanguage] = useState<Settings['answerLanguage'] | null>(null);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof CR.accessStatus>> | null>(null);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [accessMsg, setAccessMsg] = useState('');
  const [teamSettings, setTeamSettings] = useState<Pick<Settings, 'teamMode' | 'teamSupabaseUrl' | 'teamSupabaseKey' | 'teamCompanyCode' | 'teamDeviceId' | 'teamAgentName'> | null>(null);
  const [teamSyncing, setTeamSyncing] = useState(false);
  const [teamStatus, setTeamStatus] = useState('');

  useEffect(() => {
    CR.getConfig().then(setCfg);
    CR.codecs().then(setCodecs);
    CR.accessStatus().then(setAccess).catch(() => {});
    getSettings().then(settings => {
      setAnswerLanguage(settings.answerLanguage);
      setTeamSettings({
        teamMode: settings.teamMode,
        teamSupabaseUrl: settings.teamSupabaseUrl,
        teamSupabaseKey: settings.teamSupabaseKey,
        teamCompanyCode: settings.teamCompanyCode,
        teamDeviceId: settings.teamDeviceId,
        teamAgentName: settings.teamAgentName,
      });
    }).catch(() => {});
  }, []);

  if (!cfg) return <Screen bottomInset={metrics.dockInset}><Header title="Settings" /></Screen>;

  const update = async (patch: Partial<RecorderConfig>) => {
    const revision = ++configRevision.current;
    setCfg(previous => previous ? { ...previous, ...patch } : previous);
    try {
      const saved = await CR.setConfig(patch);
      if (revision === configRevision.current) setCfg(saved);
    } catch {
      if (revision !== configRevision.current) return;
      Alert.alert('Could not save the setting', 'Try changing it again.');
      const current = await CR.getConfig().catch(() => null);
      if (current && revision === configRevision.current) setCfg(current);
    }
  };

  const codec = codecs.find(c => c.key === cfg.codec);
  const monoForced = !!codec?.monoOnly || cfg.captureMode === 'mixed';
  const captureLabel = { stereo: 'Stereo · You + Caller', mixed: 'Mixed · one track', micdown: 'Mic + Caller' }[cfg.captureMode];

  const applyPreset = (patch: Partial<RecorderConfig>) => {
    const c = codecs.find(x => x.key === patch.codec);
    if (c && !c.supported) {
      Alert.alert('Not supported', `${c.label} encoding is not available on this phone.`);
      return;
    }
    update(patch);
  };

  const activePreset = PRESETS.find(pr =>
    Object.entries(pr.patch).every(([k, v]) => (cfg as any)[k] === v),
  )?.label;

  return (
    <Screen scrollTitle="Settings" bottomInset={metrics.dockInset}>
      <Header title="Settings" />

      <Section title="How recording works" fieldGroup>
        <View style={styles.field}>
          <T v="label">When should recording start?</T>
          <Segmented
            value={cfg.recordMode ?? 'auto'}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'ask', label: 'Ask me' },
            ]}
            onChange={v => update({ recordMode: v })}
          />
        </View>
        <View style={styles.field}>
          <T v="label">If a second call comes in</T>
          <Segmented
            value={cfg.callWaitingMode ?? 'ask'}
            options={[
              { value: 'ask', label: 'Ask which to keep' },
              { value: 'keep_both', label: 'Keep both' },
            ]}
            onChange={v => update({ callWaitingMode: v })}
          />
        </View>
        <View style={styles.field}>
          <T v="label">Turn calls into text after recording</T>
          <Segmented
            value={cfg.transcriptMode ?? 'auto'}
            options={[
              { value: 'ask', label: 'Ask me' },
              { value: 'auto', label: 'Automatic' },
              { value: 'off', label: 'Off' },
            ]}
            onChange={v => update({ transcriptMode: v })}
          />
          {cfg.transcriptMode === 'ask' ? <T v="caption" color={p.sub}>DOT sends an Android notification when a recording is ready to transcribe.</T> : null}
        </View>
      </Section>

      <Section title="Automatic recording">
        <ToggleRow Icon={ArrowDownLeft} iconColor={p.incoming} title="Incoming calls" value={cfg.autoIncoming} onChange={v => update({ autoIncoming: v })} />
        <ToggleRow Icon={ArrowUpRight} iconColor={p.outgoing} title="Outgoing calls" value={cfg.autoOutgoing} onChange={v => update({ autoOutgoing: v })} />
        <ToggleRow
          Icon={BellRing}
          title="Show a Record button"
          subtitle="Start recording from the call notification when automatic recording is off."
          value={cfg.askToRecordWhenOff}
          onChange={v => update({ askToRecordWhenOff: v })}
        />
        <ToggleRow
          Icon={PhoneOff}
          title="Skip the ringing sound"
          subtitle="Wait for outgoing calls to connect before opening the recorder."
          value={cfg.skipRinging}
          onChange={v => update({ skipRinging: v })}
        />
        <Row Icon={Timer} title="Wait before recording" value={cfg.startDelaySec ? `${cfg.startDelaySec} s` : 'None'} onPress={() => setPicker('delay')} />
        <Row Icon={Hourglass} title="Skip saving very short calls" value={cfg.minDurationSec ? `< ${cfg.minDurationSec} s` : 'Keep all'} onPress={() => setPicker('min')} />
      </Section>

      <Section title="Choose whose calls to record" footer="These choices also apply when a call ends.">
        <Row Icon={Contact} title="Saved contacts" value={cfg.skipContacts === 'all' ? "Don't record" : 'Record'} onPress={() => setPicker('skipContacts')} />
        <ToggleRow Icon={UserX} title="Skip unknown numbers" value={cfg.skipUnknown} onChange={v => update({ skipUnknown: v })} />
        <ToggleRow Icon={PhoneOff} title="Skip callers who hide their number" value={cfg.skipPrivate} onChange={v => update({ skipPrivate: v })} />
        <Row
          Icon={X}
          iconColor={p.rec}
          title="Never record these numbers"
          value={cfg.skippedNumbers.length ? `${cfg.skippedNumbers.length}` : 'None'}
          onPress={() => setNumbersOpen(true)}
        />
      </Section>

      <Section
        title="Tell people about the recording"
        footer="Your phone shows and reads the notice aloud. The other person may not hear the announcement from your phone, so read it to them during the call."
      >
        <ToggleRow
          Icon={BellRing}
          title="Recording notice"
          subtitle="Speak and show a notice when a call starts recording"
          value={cfg.consentNotice}
          onChange={v => update({ consentNotice: v })}
        />
        {cfg.consentNotice ? (
          <View style={{ padding: space.lg }}>
            <Segmented
              value={cfg.consentLanguage}
              options={[{ value: 'en-IN', label: 'English' }, { value: 'hi-IN', label: 'हिन्दी' }, { value: 'or-IN', label: 'ଓଡ଼ିଆ' }]}
              onChange={v => update({ consentLanguage: v })}
            />
          </View>
        ) : null}
        <Row Icon={Bell} title="Past recording notices" onPress={() => CR.consentLog().then(setLog)} />
      </Section>

      <Section title="Audio quality">
        <View style={styles.field}>
          <T v="caption" color={p.sub}>Choose a sound quality</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {PRESETS.map(pr => (
              <Chip key={pr.label} label={pr.label} active={activePreset === pr.label} onPress={() => applyPreset(pr.patch)} />
            ))}
          </View>
          {activePreset ? (
            <T v="caption" color={p.faint}>{PRESETS.find(x => x.label === activePreset)?.hint}</T>
          ) : null}
        </View>
        <Row Icon={Layers} title="Which voices to record" subtitle="Stereo puts your voice and the caller's voice on separate audio tracks." value={captureLabel} onPress={() => setPicker('capture')} />
        <Row Icon={FileAudio} title="Audio file type" value={codec?.label ?? cfg.codec} onPress={() => setPicker('codec')} />
        {codec && codec.bitrates.length ? (
          <Row Icon={Gauge} title="Sound detail (bitrate)" value={kbps(cfg.bitrate)} onPress={() => setPicker('bitrate')} />
        ) : null}
        <Row
          Icon={AudioWaveform}
          title="Sound detail (sample rate)"
          value={codec?.fixedRate ? `${codec.fixedRate / 1000} kHz (fixed)` : `${cfg.sampleRate / 1000} kHz`}
          onPress={codec?.fixedRate ? undefined : () => setPicker('rate')}
        />
        <View style={styles.field}>
          <T v="caption" color={p.sub}>Audio tracks{monoForced ? ' (this setting uses one track)' : ''}</T>
          <Segmented
            value={monoForced ? 'mono' : cfg.channels}
            options={[{ value: 'stereo', label: 'Stereo', disabled: monoForced }, { value: 'mono', label: 'Mono' }]}
            onChange={v => update({ channels: v })}
          />
        </View>
        <Row Icon={Volume2} iconColor={p.outgoing} title="Adjust your voice volume" value={db(cfg.gainYouDb)} onPress={() => setPicker('gainYou')} />
        <Row Icon={Volume2} iconColor={p.incoming} title="Adjust caller volume" value={db(cfg.gainCallerDb)} onPress={() => setPicker('gainCaller')} />
      </Section>

      <Section title="Files" footer="Recordings stay private in the app. Saved copies go to Music/CallRecorder.">
        <Row Icon={Disc3} title="File name" value={NAME_TEMPLATES.find(t => t.value === cfg.fileNameTemplate)?.label.split(' · ')[0] ?? 'Custom'} onPress={() => setPicker('name')} />
        <ToggleRow Icon={FolderDown} title="Also save to Music folder" subtitle="Visible in file managers and players" value={cfg.autoExport} onChange={v => update({ autoExport: v })} />
        <Row Icon={Trash} title="Auto-delete old recordings" subtitle="Starred recordings are kept" value={cfg.autoDeleteDays ? `After ${cfg.autoDeleteDays} days` : 'Never'} onPress={() => setPicker('purge')} />
      </Section>

      <Section title="Notifications">
        <ToggleRow Icon={Bell} title="Show when a recording is saved" subtitle="Play, share or delete right after the call" value={cfg.notifyAfterCall} onChange={v => update({ notifyAfterCall: v })} />
        <ToggleRow Icon={Vibrate} title="Vibrate when recording starts" value={cfg.vibrateOnStart} onChange={v => update({ vibrateOnStart: v })} />
      </Section>

      <Section title="Privacy">
        <Button title={prefs.appLock ? 'Disable app lock' : 'Enable app lock'} kind="secondary" onPress={async () => {
          try {
            if (await CR.confirmDeviceUnlock()) set({ appLock: !prefs.appLock });
          } catch {
            Alert.alert('Screen lock required', 'Set a PIN, pattern, or password in Android Settings.');
          }
        }} />
      </Section>

      <Section title="Appearance">
        <View style={styles.field}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Moon size={16} color={p.sub} />
            <T v="caption" color={p.sub}>App appearance</T>
          </View>
          <Segmented
            value={prefs.theme}
            options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
            onChange={v => set({ theme: v })}
          />
        </View>
      </Section>

      <Section title="Call tools" footer="Choose on-phone speech or a cloud provider. Summary and answer language are managed separately.">
        <ToggleRow Icon={Sparkles} title="AI answers and transcription" subtitle="Enables generated answers in Ask DOT and the transcription action on saved calls." value={prefs.aiEnabled} onChange={v => set({ aiEnabled: v })} />
        <View style={styles.field}>
          <T v="label">Answer language</T>
          <Segmented
            value={answerLanguage ?? 'hinglish'}
            options={[
              { value: 'hi', label: 'Hindi', disabled: savingLanguage || !answerLanguage },
              { value: 'hinglish', label: 'Hinglish', disabled: savingLanguage || !answerLanguage },
              { value: 'od', label: 'Odia', disabled: savingLanguage || !answerLanguage },
            ]}
            onChange={async value => {
              setSavingLanguage(true);
              try {
                const saved = await saveSettings({ answerLanguage: value });
                setAnswerLanguage(saved.answerLanguage);
              } catch {
                Alert.alert('Could not save the answer language', 'Try choosing it again.');
              } finally {
                setSavingLanguage(false);
              }
            }}
          />
        </View>
        <Row Icon={Cpu} title="Call Config" subtitle="Choose a speech language, cloud fallback, and summary style." onPress={onOpenModels} />
      </Section>

      <Section
        title="Team Sync"
        footer="Individual runs 100% standalone. Team mode sends lightweight call summaries (~10 KB text, zero audio) to your DOT workspace."
      >
        <View style={styles.field}>
          <T v="label">Mode</T>
          <Segmented
            value={teamSettings?.teamMode ?? 'solo'}
            options={[
              { value: 'solo', label: 'Individual (Solo)' },
              { value: 'team', label: 'Team (Boss Sync)' },
            ]}
            onChange={async mode => {
              const next = { ...(teamSettings ?? { teamSupabaseUrl: '', teamSupabaseKey: '', teamCompanyCode: '', teamDeviceId: '', teamAgentName: '' }), teamMode: mode };
              setTeamSettings(next);
              await saveSettings({ teamMode: mode }).catch(() => {});
            }}
          />
        </View>
        {teamSettings?.teamMode === 'team' ? (
          <View style={styles.field}>
            <Input
              value={teamSettings.teamCompanyCode}
              onChangeText={v => {
                const next = { ...teamSettings, teamCompanyCode: v };
                setTeamSettings(next);
                void saveSettings({ teamCompanyCode: v });
              }}
              placeholder="Company code (e.g. BBSR01)"
              autoCapitalize="characters"
            />
            <Input
              value={teamSettings.teamAgentName}
              onChangeText={v => {
                const next = { ...teamSettings, teamAgentName: v };
                setTeamSettings(next);
                void saveSettings({ teamAgentName: v });
              }}
              placeholder="Your name (e.g. Abhishek)"
            />
            <Input
              value={teamSettings.teamDeviceId}
              onChangeText={v => {
                const next = { ...teamSettings, teamDeviceId: v };
                setTeamSettings(next);
                void saveSettings({ teamDeviceId: v });
              }}
              placeholder={access?.deviceCode ? `Device ID (auto: ${access.deviceCode})` : 'Device ID (optional)'}
              autoCapitalize="characters"
            />
            {teamStatus ? <T v="caption" color={p.sub}>{teamStatus}</T> : null}
            <Button
              title={teamSyncing ? 'Syncing…' : 'Sync calls to DOT'}
              kind="secondary"
              disabled={teamSyncing}
              onPress={async () => {
                setTeamSyncing(true);
                setTeamStatus('');
                try {
                  const full = await getSettings();
                  if (!hasBakedCloud()) {
                    setTeamStatus('Team cloud is not configured in this build.');
                    return;
                  }
                  if (!isTeamReady(full)) {
                    setTeamStatus('Enter Company code and Your name.');
                    return;
                  }
                  const res = await syncAllToTeam(full);
                  await syncServerAccess(full).catch(() => {});
                  const updated = await CR.accessStatus().catch(() => null);
                  if (updated) setAccess(updated);
                  setTeamStatus(`Synced ${res.synced} calls${res.failed ? ` (${res.failed} queued)` : ''}.`);
                } catch (e: any) {
                  setTeamStatus(e?.message ?? 'Sync failed');
                } finally {
                  setTeamSyncing(false);
                }
              }}
            />
          </View>
        ) : null}
      </Section>

      <Section title="Recording access">
        <View style={styles.field}>
          {access?.deviceCode ? (
            <T v="caption" color={p.faint} selectable>Device ID: {access.deviceCode}</T>
          ) : null}
          {access?.unlocked ? (
            <>
              <T v="label" color={p.ok}>Recording enabled</T>
              {access.expiresAt && access.expiresAt > 0 ? (
                <T v="caption" color={p.faint}>Active until {new Date(access.expiresAt).toLocaleDateString()}</T>
              ) : null}
            </>
          ) : access?.remainingCalls != null ? (
            <>
              <T v="label">{access.remainingCalls > 0 ? `${access.remainingCalls} of ${access.trialLimit} trial calls remaining` : 'Trial limit reached'}</T>
              <T v="caption" color={p.faint}>
                {access.remainingCalls > 0 ? 'The trial limit applies to new phone call recordings.' : 'Share your Device ID with your admin, then tap Check activation.'}
              </T>
            </>
          ) : <T v="caption" color={p.faint}>Recording access status is unavailable on this build.</T>}
          <Button
            title={checkingAccess ? 'Checking...' : 'Check activation'}
            kind="ghost"
            disabled={checkingAccess}
            onPress={async () => {
              setCheckingAccess(true);
              setAccessMsg('');
              try {
                const res = await syncServerAccess();
                const updated = await CR.accessStatus();
                setAccess(updated);
                setAccessMsg(
                  res.unlocked
                    ? res.expiresAt
                      ? `Active until ${new Date(res.expiresAt).toLocaleDateString()}`
                      : 'Recording enabled'
                    : res.status === 'paused'
                    ? 'Paused by admin'
                    : res.status === 'expired'
                    ? 'Activation expired'
                    : res.status === 'revoked'
                    ? 'Device revoked by admin'
                    : 'Pending approval in Super Admin',
                );
              } catch (e) {
                setAccessMsg(e instanceof Error ? e.message : 'Check failed');
              } finally {
                setCheckingAccess(false);
              }
            }}
          />
          {accessMsg ? <T v="caption" color={p.faint}>{accessMsg}</T> : null}
        </View>
      </Section>

      <T v="caption" color={p.faint} style={{ textAlign: 'center', marginTop: space.md }}>Call Recorder · v1.0</T>

      {/* ---------- pickers ---------- */}
      <PickerSheet
        visible={picker === 'capture'}
        title="Which voices to record"
        value={cfg.captureMode}
        onClose={() => setPicker(null)}
        onPick={v => update({ captureMode: v })}
        options={[
          { value: 'stereo', label: 'Stereo · You + Caller', hint: 'Uplink + downlink on separate channels. Best clarity, best for transcription.' },
          { value: 'mixed', label: 'Mixed', hint: 'Single VOICE_CALL track as the phone mixes it. Most compatible.' },
          { value: 'micdown', label: 'Mic + Caller', hint: 'Your mic (with echo cancel) + the caller line. Use if uplink is silent.' },
        ]}
      />
      <PickerSheet
        visible={picker === 'codec'}
        title="Audio file type"
        value={cfg.codec}
        onClose={() => setPicker(null)}
        onPick={v => {
          const c = codecs.find(x => x.key === v)!;
          update({ codec: v, bitrate: c.defaultBitrate, ...(c.fixedRate ? { sampleRate: c.fixedRate } : {}) });
        }}
        options={codecs.map(c => ({
          value: c.key,
          label: c.label,
          disabled: !c.supported,
          hint: !c.supported
            ? 'Not supported on this phone'
            : {
                aac: 'Universal .m4a. Great quality, plays everywhere.',
                he_aac: 'Efficient .m4a for small files at good quality.',
                opus: 'Modern .ogg. Best quality per kbps.',
                amr_wb: 'HD-voice codec used by VoLTE (16 kHz). Very small.',
                amr_nb: 'Classic phone codec (8 kHz). Smallest files.',
                wav: 'Uncompressed PCM. Highest quality, large files.',
              }[c.key],
        }))}
      />
      <PickerSheet
        visible={picker === 'bitrate'}
        title="Sound detail (bitrate)"
        value={cfg.bitrate}
        onClose={() => setPicker(null)}
        onPick={v => update({ bitrate: v })}
        options={(codec?.bitrates ?? []).map(b => ({ value: b, label: kbps(b), hint: b === codec?.defaultBitrate ? 'Recommended' : undefined }))}
      />
      <PickerSheet
        visible={picker === 'rate'}
        title="Sound detail (sample rate)"
        value={cfg.sampleRate}
        onClose={() => setPicker(null)}
        onPick={v => update({ sampleRate: v })}
        options={[
          { value: 16000, label: '16 kHz', hint: 'Matches HD voice (AMR-WB) calls' },
          { value: 32000, label: '32 kHz', hint: 'Matches EVS super-wideband VoLTE calls' },
          { value: 48000, label: '48 kHz', hint: 'Never cuts any call bandwidth (recommended)' },
        ]}
      />
      {(['gainYou', 'gainCaller'] as const).map(k => (
        <PickerSheet
          key={k}
          visible={picker === k}
          title={k === 'gainYou' ? 'Adjust your voice volume' : 'Adjust caller volume'}
          value={k === 'gainYou' ? cfg.gainYouDb : cfg.gainCallerDb}
          onClose={() => setPicker(null)}
          onPick={v => update(k === 'gainYou' ? { gainYouDb: v } : { gainCallerDb: v })}
          options={[-6, -3, 0, 3, 6, 9, 12].map(v => ({ value: v, label: db(v), hint: v === 3 && k === 'gainCaller' ? 'Recommended' : undefined }))}
        />
      ))}
      <PickerSheet
        visible={picker === 'delay'}
        title="Wait before recording"
        value={cfg.startDelaySec}
        onClose={() => setPicker(null)}
        onPick={v => update({ startDelaySec: v })}
        options={[0, 2, 5, 10].map(v => ({ value: v, label: v ? `${v} seconds` : 'Start immediately' }))}
      />
      <PickerSheet
        visible={picker === 'min'}
        title="Skip saving very short calls"
        value={cfg.minDurationSec}
        onClose={() => setPicker(null)}
        onPick={v => update({ minDurationSec: v })}
        options={[0, 3, 5, 10, 30].map(v => ({ value: v, label: v ? `Shorter than ${v} s` : 'Keep all' }))}
      />
      <PickerSheet
        visible={picker === 'skipContacts'}
        title="Saved contacts"
        value={cfg.skipContacts}
        onClose={() => setPicker(null)}
        onPick={v => update({ skipContacts: v })}
        options={[
          { value: 'none', label: 'Record contacts' },
          { value: 'all', label: "Don't record contacts", hint: 'Only numbers not in your contacts are recorded' },
        ]}
      />
      <PickerSheet
        visible={picker === 'name'}
        title="File name"
        value={cfg.fileNameTemplate}
        onClose={() => setPicker(null)}
        onPick={v => update({ fileNameTemplate: v })}
        options={NAME_TEMPLATES}
      />
      <PickerSheet
        visible={picker === 'purge'}
        title="Delete old recordings automatically"
        value={cfg.autoDeleteDays}
        onClose={() => setPicker(null)}
        onPick={v => update({ autoDeleteDays: v })}
        options={[0, 7, 30, 90, 365].map(v => ({ value: v, label: v ? `After ${v} days` : 'Never' }))}
      />

      <Sheet visible={log !== null} onClose={() => setLog(null)} title="Past recording notices">
        <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
          {log?.length ? (
            log.map(e => (
              <T key={e.at} v="caption" color={p.sub}>
                {new Date(e.at).toLocaleString()} · {e.number ?? 'number unknown'} · {e.spokenOnPhone ? 'spoken on this phone' : 'could not speak'}
              </T>
            ))
          ) : (
            <T v="caption" color={p.sub}>No notices yet.</T>
          )}
        </View>
      </Sheet>

      <Sheet visible={numbersOpen} onClose={() => setNumbersOpen(false)} title="Never record">
        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Input
              style={{ flex: 1 }}
              placeholder="Phone number"
              keyboardType="phone-pad"
              value={newNumber}
              onChangeText={setNewNumber}
            />
            <Button
              title="Add"
              onPress={() => {
                const n = newNumber.trim();
                if (!n) return;
                update({ skippedNumbers: [...cfg.skippedNumbers, n] });
                setNewNumber('');
              }}
            />
          </View>
          {cfg.skippedNumbers.length === 0 ? (
            <T v="caption" color={p.sub}>No numbers added.</T>
          ) : (
            cfg.skippedNumbers.map(n => (
              <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Radio size={16} color={p.sub} />
                <T v="body" style={{ flex: 1 }}>{n}</T>
                <Pressable onPress={() => update({ skippedNumbers: cfg.skippedNumbers.filter(x => x !== n) })} hitSlop={8}>
                  <X size={18} color={p.rec} />
                </Pressable>
              </View>
            ))
          )}
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { padding: space.lg, gap: space.sm },
});
