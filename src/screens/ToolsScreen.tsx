import { removeRecordings } from '../services/removeRecordings';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, View } from 'react-native';
import {
  ArrowLeft,
  BatteryCharging,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  FolderDown,
  HardDrive,
  Activity,
  Settings2,
  ShieldCheck,
  Terminal,
  Trash2,
  Wand2,
  Smartphone,
} from 'lucide-react-native';
import { CR, type Status } from '../native/CallRecorder';
import { requestRecorderPermissions } from '../native/recorderPermissions';
import { Button, Card, Header, Input, Row, Screen, Section, T, ToggleRow } from '../ui/components';
import { bytes } from '../ui/format';
import { space, useTheme } from '../ui/theme';

function StatusLine({ ok, label, hint }: { ok: boolean | null; label: string; hint?: string }) {
  const p = useTheme();
  const Icon = ok === null ? CircleDashed : ok ? CheckCircle2 : CircleAlert;
  return (
    <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
      <Icon size={20} color={ok === null ? p.faint : ok ? p.ok : p.warn} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <T v="heading" style={{ fontWeight: '500' }}>{label}</T>
        {hint ? <T v="caption" color={p.sub}>{hint}</T> : null}
      </View>
    </View>
  );
}

export default function ToolsScreen({
  status,
  refreshStatus,
  welcome,
  onDoneWelcome,
  onBack,
}: {
  status: Status | null;
  refreshStatus: () => void;
  welcome: boolean;
  onDoneWelcome: () => void;
  onBack: () => void;
}) {
  const p = useTheme();
  const [busy, setBusy] = useState<string | null>(null);
  const [probe, setProbe] = useState<Awaited<ReturnType<typeof CR.probe>> | null>(null);
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof CR.storage>> | null>(null);
  const [cmd, setCmd] = useState('');
  const [out, setOut] = useState('');
  const [showMore, setShowMore] = useState(false);

  const loadStorage = useCallback(() => CR.storage().then(setStorage).catch(() => {}), []);

  useEffect(() => {
    loadStorage();
    const sub = AppState.addEventListener('change', s => s === 'active' && refreshStatus());
    return () => sub.remove();
  }, [loadStorage, refreshStatus]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setBusy(null);
      refreshStatus();
    }
  };

  const s = status;
  const perms = s ? Object.values(s.permissions).every(Boolean) : false;
  const allGood = !!(s?.ready && perms && s.batteryUnrestricted);
  const working = s?.step === 'WORKING' && !s.ready;

  return (
    <Screen scrollTitle="Setup">
      <Header title="Recorder setup" onBack={onBack} BackIcon={ArrowLeft} />

      {welcome ? (
        <Card style={{ backgroundColor: p.primarySoft, borderColor: p.primary + '40' }}>
          <T v="title">Welcome</T>
          <T v="body" color={p.sub}>
            Tap Start recorder and follow the Android prompts. Closing and reopening the app does not require another setup while the recorder is running.
          </T>
          <Button title="Got it" kind="ghost" onPress={onDoneWelcome} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} />
        </Card>
      ) : null}

      <Card style={{ backgroundColor: allGood ? p.primarySoft : p.surface }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          {working ? <ActivityIndicator color={p.primary} /> : <ShieldCheck size={18} color={allGood ? p.ok : p.warn} />}
          <T v="title">{s?.ready ? 'Ready to record' : working ? 'Starting…' : 'Recorder is off'}</T>
        </View>
        {s && !s.ready && s.message ? (
          <T v="body" color={p.sub}>
            {s.step === 'NEED_WIFI' ? 'Connect to Wi-Fi to start the recorder on this phone. You can disconnect once it is ready.' : s.message}
          </T>
        ) : null}
        {s?.ready ? <T v="body" color={p.sub}>Return to Recordings to see the current status. If the recorder is off after a phone restart, open this page and tap Start recorder.</T> : null}
        {!s?.ready ? (
          <Button title="Start recorder" Icon={Wand2} disabled={working || !s} onPress={() => run('start', async () => { await CR.startHelper(); })} />
        ) : null}
        {s && !s.ready && !s.wifi ? <Button title="Open Wi-Fi" kind="secondary" onPress={() => CR.openScreen('wifi')} /> : null}
        {s?.step === 'NEED_ACCESS' ? (
          <View style={{ gap: space.sm }}>
            <T v="caption" color={p.sub}>
              Open Downloaded apps and turn on "Call Recorder setup". Return here and tap Start recorder. If Android says
              "Restricted setting", open App info, tap the three dots and choose "Allow restricted settings".
            </T>
            <Button title="Open accessibility settings" Icon={Smartphone} kind="secondary" onPress={() => CR.openScreen('accessibility')} />
            <Button title="App info" kind="ghost" onPress={() => Linking.openSettings()} />
          </View>
        ) : null}
        <StatusLine
          ok={s ? (s.developer || (s.ready && !!s.hideDeveloper)) : null}
          label="Developer options"
          hint={s?.ready && !s.developer && s.hideDeveloper ? 'Hidden for banking apps (recording stays active)' : undefined}
        />
        <StatusLine ok={s ? s.ready : null} label="Recorder is running" />
        <StatusLine ok={s ? perms : null} label="Required phone permissions" />
        {s && !perms ? (
          <Button title="Review permissions" kind="secondary" onPress={() => run('permissions', async () => {
            if (!await requestRecorderPermissions()) await Linking.openSettings();
          })} />
        ) : null}
        <StatusLine ok={s ? s.batteryUnrestricted : null} label="Can record with the app closed" />
        <StatusLine ok={s ? s.canRestart : null} label="Restart support" hint="Starting again on the phone uses Android Wireless Debugging and needs Wi-Fi." />
        {s?.enabled ? (
          <Button title="Stop recorder" kind="ghost" onPress={() => run('stop', async () => { await CR.stopHelper(); })} />
        ) : null}
      </Card>

      <Button
        title={showMore ? 'Hide extra options' : 'More setup options'}
        Icon={showMore ? ChevronUp : ChevronDown}
        kind="secondary"
        onPress={() => setShowMore(value => !value)}
      />
      {showMore ? (
        <View style={{ gap: space.lg }}>
          {s?.canRestart ? (
            <Section title="Developer options" footer="Hiding Developer options keeps banking apps working without stopping call recording.">
              <ToggleRow
                Icon={Settings2}
                title="Hide Developer options (banking apps)"
                subtitle="Automatically turns off Developer options & USB debugging after starting"
                value={!!s.hideDeveloper}
                onChange={on => run('hideDev', async () => { await CR.setHideDeveloper(on); })}
              />
              <ToggleRow
                Icon={Settings2}
                title="Developer options"
                value={s.developer}
                onChange={on =>
                  on
                    ? run('dev', async () => { await CR.setDeveloper(true); })
                    : Alert.alert('Turn off Developer options?', 'Call recording will stop until you turn this on and press Start.', [
                        { text: 'Keep on', style: 'cancel' },
                        { text: 'Turn off', style: 'destructive', onPress: () => run('dev', async () => { await CR.setDeveloper(false); }) },
                      ])
                }
              />
            </Section>
          ) : null}

          <Section title="Realme / ColorOS" footer="Start tries the first one for you. Check both once.">
            <Row
              Icon={Settings2}
              title="Disable permission monitoring"
              subtitle="Developer options → turn ON (Realme, Oppo, OnePlus)."
              onPress={() => Linking.sendIntent('android.settings.APPLICATION_DEVELOPMENT_SETTINGS').catch(() => Linking.openSettings())}
            />
            <Row
              Icon={BatteryCharging}
              title="Auto-launch & background"
              subtitle="App info → Battery → Allow background activity + Auto launch"
              onPress={() => Linking.openSettings()}
            />
          </Section>

          <Card style={{ backgroundColor: allGood ? p.primarySoft : p.surface }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Activity size={18} color={p.primary} />
              <T v="label" color={p.sub}>Check whether both voices can be heard</T>
            </View>
            <T v="caption" color={p.sub}>
    Run this during a test call to check which audio sources your phone can hear.
            </T>
            <Button
              title={busy === 'probe' ? 'Testing…' : 'Run test'}
              kind="secondary"
              disabled={busy === 'probe' || !s?.ready}
              onPress={() => run('probe', async () => setProbe(await CR.probe()))}
            />
            {busy === 'probe' ? <ActivityIndicator color={p.primary} /> : null}
            {probe ? (
              <View style={{ gap: 6 }}>
                <T v="caption" color={p.faint}>Helper uid {probe.uid} {probe.uid === 2000 ? '(shell ✓)' : ''}</T>
                {probe.sources.map(x => (
                  <StatusLine
                    key={x.source}
                    ok={x.open}
                    label={x.source}
                    hint={x.open ? `${x.nonZero.toLocaleString()} non-zero samples / s` : x.error ?? 'Cannot open'}
                  />
                ))}
              </View>
            ) : null}
          </Card>

          <Section title="Storage">
            <Row
              Icon={HardDrive}
              title="Recordings"
              value={storage ? `${storage.count} · ${bytes(storage.usedBytes)}` : '…'}
              subtitle={storage ? `${bytes(storage.freeBytes)} free on phone` : undefined}
            />
            <Row
              Icon={FolderDown}
              title="Save all to Music/CallRecorder"
              onPress={() =>
                run('export', async () => {
                  const n = await CR.exportAll();
                  Alert.alert('Saved', `${n} recordings copied to Music/CallRecorder.`);
                })
              }
            />
            <Row
              Icon={Trash2}
              title="Delete all recordings"
              danger
              onPress={() =>
                Alert.alert('Delete all recordings?', 'Every recording in the app will be removed. Copies saved to Music stay. This cannot be undone.', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete all',
                    style: 'destructive',
                    onPress: () =>
                      run('wipe', async () => {
                        const list = await CR.list();
                        await removeRecordings(list.map(r => r.id));
                        loadStorage();
                      }),
                  },
                ])
              }
            />
          </Section>

          <Card style={{ backgroundColor: allGood ? p.primarySoft : p.surface }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Terminal size={18} color={p.sub} />
              <T v="label" color={p.sub}>Phone commands (advanced)</T>
            </View>
            <T v="caption" color={p.sub}>For troubleshooting. Commands use Android debugging permissions.</T>
            <Input
              placeholder="e.g. dumpsys audio | head -40"
              value={cmd}
              onChangeText={setCmd}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ fontFamily: 'monospace' }}
            />
            <Button
              title={busy === 'shell' ? 'Running…' : 'Run'}
              kind="secondary"
              disabled={!cmd.trim() || busy === 'shell' || !s?.ready}
              onPress={() => run('shell', async () => setOut(await CR.shellExec(cmd)))}
            />
            {out ? (
              <T v="mono" color={p.text} selectable style={{ backgroundColor: p.surfaceAlt, padding: space.md, borderRadius: 10 }}>
                {out.slice(0, 6000)}
              </T>
            ) : null}
          </Card>
        </View>
      ) : null}
    </Screen>
  );
}
