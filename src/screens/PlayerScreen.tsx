import { removeRecordings } from '../services/removeRecordings';
import type { ReminderDraft } from '../native/Reminders';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Download,
  FileText,
  Mic,
  Pause,
  Phone,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react-native';
import { CR, onEvent, usePlayer, type Recording } from '../native/CallRecorder';
import { Avatar, Badge, Button, Card, Header, IconButton, Input, Screen, T } from '../ui/components';
import Waveform from '../ui/Waveform';
import { bytes, duration, fullDate, MODE_LABEL } from '../ui/format';
import { space, useTheme } from '../ui/theme';
import { useUi } from '../ui/prefs';
import { getCall, getSettings, type CallRecord } from '../services/storage';
import { canUseSpeech, speechProvider } from '../services/voiceInput';
import { identifyCallSpeakers, nameCallSpeakers, onCallUpdated, processCall } from '../services/pipeline';

const SPEEDS = [1, 1.25, 1.5, 2];

function Action({ Icon, label, onPress, color }: { Icon: any; label: string; onPress: () => void; color?: string }) {
  const p = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      android_ripple={{ color: p.surfaceAlt, borderless: true }} style={st.action}>
      <View style={[st.actionIcon, { backgroundColor: (color ?? p.primary) + '18' }]}>
        <Icon size={20} color={color ?? p.primary} strokeWidth={2.2} />
      </View>
      <T v="caption" color={p.sub}>{label}</T>
    </Pressable>
  );
}

export default function PlayerScreen({ id, onBack, onReminder, transcriptOpen, onTranscriptChange, onAskCall }: {
  id: string;
  onBack: () => void;
  onReminder: (draft: ReminderDraft) => void;
  transcriptOpen: boolean;
  onTranscriptChange: (open: boolean) => void;
  onAskCall: (recording: Recording) => void;
}) {
  const p = useTheme();
  const { prefs } = useUi();
  const [rec, setRec] = useState<Recording | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [speed, setSpeed] = useState(1);
  const [note, setNote] = useState('');
  const [ai, setAi] = useState<CallRecord | undefined>();
  const [canTranscribe, setCanTranscribe] = useState(false);
  const [canIdentify, setCanIdentify] = useState(false);
  const [speakerProviderName, setSpeakerProviderName] = useState('Sarvam Batch');
  const [speakerProgress, setSpeakerProgress] = useState('');
  const [startingTranscript, setStartingTranscript] = useState(false);
  const player = usePlayer();
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mine = player.id === id;
  const playing = mine && player.state === 'playing';
  const durationMs = mine && player.durationMs > 0 ? player.durationMs : rec?.durationMs ?? 0;
  const positionMs = mine ? (player.state === 'ended' ? durationMs : player.positionMs) : 0;

  useEffect(() => {
    const load = () =>
      CR.list().then(list => {
        const r = list.find(x => x.id === id) ?? null;
        setRec(r);
        if (r) setNote(n => (n ? n : r.note ?? ''));
      });
    load();
    CR.waveform(id, 90).then(setPeaks).catch(() => {});
    getCall(id).then(setAi).catch(() => {});
    getSettings().then(settings => {
      setCanTranscribe(canUseSpeech(settings));
      const google = speechProvider(settings) === 'google';
      setCanIdentify(google || !!settings.sarvamKey.trim());
      setSpeakerProviderName(google ? 'Gemini 3.5 Transcribe' : 'Sarvam Batch');
    }).catch(() => {});
    const off1 = onEvent('recordingsChanged', load);
    const off2 = onCallUpdated(c => c.id === id && setAi(c));
    return () => {
      off1();
      off2();
      CR.playerStop();
    };
  }, [id]);

  if (!rec) {
    return (
      <Screen scrollTitle="Player">
        <Header title="" onBack={onBack} BackIcon={ArrowLeft} />
      </Screen>
    );
  }

  const togglePlay = async () => {
    if (playing) return CR.playerPause();
    if (mine && player.state === 'paused') return CR.playerResume();
    try {
      await CR.play(id, mine && player.state !== 'ended' ? positionMs : 0, speed);
    } catch (e: any) {
      Alert.alert('Cannot play', e.message);
    }
  };

  const seek = (ms: number) => {
    const t = Math.max(0, Math.min(durationMs, ms));
    if (mine && player.state !== 'stopped') CR.playerSeek(t);
    else CR.play(id, t, speed).then(() => CR.playerPause());
  };

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    CR.playerSpeed(next);
  };

  const onNote = (t: string) => {
    setNote(t);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => CR.update(id, { note: t }), 600);
  };

  const del = () =>
    Alert.alert('Delete recording?', 'It will be removed from this phone. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await CR.playerStop();
          await removeRecordings([id]);
          onBack();
        },
      },
    ]);

  const analyze = async () => {
    if (!prefs.aiEnabled || startingTranscript) return;
    setStartingTranscript(true);
    try {
      const settings = await getSettings();
      if (!canUseSpeech(settings)) {
        Alert.alert('Transcription unavailable', 'Check Call Config in Settings.');
        return;
      }
      await processCall(id, rec);
      setAi(await getCall(id));
    } catch (e: any) {
      Alert.alert('AI', e.message);
    } finally {
      setStartingTranscript(false);
    }
  };

  const hasTranscript = !!(ai?.transcript?.trim() || ai?.segments?.length);
  const processing = startingTranscript || ai?.status === 'processing';
  const canStart = prefs.aiEnabled && canTranscribe;
  const speakers = [...new Set(ai?.segments?.flatMap(turn => turn.speaker ? [turn.speaker] : []) ?? [])];
  const identify = () => Alert.alert('Identify speakers?', `DOT will send this recording to ${speakerProviderName} for speaker analysis. Review the labels before assigning names.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Identify', onPress: async () => {
      setSpeakerProgress('Preparing audio…');
      try { await identifyCallSpeakers(id, setSpeakerProgress); }
      catch (error) { Alert.alert('Speaker analysis', (error as Error).message); }
      finally { setSpeakerProgress(''); }
    } },
  ]);
  const verifyNames = () => {
    const other = rec.contactName ?? 'Other caller';
    Alert.alert('Which speaker is you?', 'Play a line from each speaker first. Your selection applies to this recording.', [
      { text: speakers[0], onPress: () => void nameCallSpeakers(id, { [speakers[0]]: 'You', [speakers[1]]: other }).catch(() => Alert.alert('Could not save speaker names')) },
      { text: speakers[1], onPress: () => void nameCallSpeakers(id, { [speakers[1]]: 'You', [speakers[0]]: other }).catch(() => Alert.alert('Could not save speaker names')) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const openTranscript = () => {
    onTranscriptChange(true);
    if (!hasTranscript && !processing && canStart && !ai) void analyze();
  };
  const DirIcon = rec.direction === 'in' ? ArrowDownLeft : rec.direction === 'out' ? ArrowUpRight : Mic;
  const dirLabel = rec.direction === 'in' ? 'Incoming' : rec.direction === 'out' ? 'Outgoing' : 'Voice note';
  const dirColor = rec.direction === 'in' ? p.incoming : rec.direction === 'out' ? p.outgoing : p.sub;

  if (transcriptOpen) {
    return (
      <Screen scrollTitle="Transcript">
        <Header title="Transcript" subtitle={rec.displayName} onBack={() => onTranscriptChange(false)} BackIcon={ArrowLeft} />
        <T v="caption" color={p.sub}>{fullDate(rec.startedAt)} · {duration(rec.durationMs)}</T>
        <View style={st.transcriptBody}>
          {processing ? (
            <View style={st.row}>
              <ActivityIndicator color={p.primary} />
              <T v="body" color={p.sub}>{ai?.progress ?? 'Preparing recording…'}</T>
            </View>
          ) : null}
          {!hasTranscript && !processing ? (
            <>
              <T v="body" color={ai?.error ? p.rec : p.sub}>
                {ai?.error ?? (!prefs.aiEnabled ? 'Turn on AI answers and transcription in Settings to create a transcript.'
                  : !canTranscribe ? 'Enable speech in Settings to turn this recording into text.'
                    : 'No transcript yet. DOT uses the speech mode you selected in Call Config.')}
              </T>
              {canStart && ai?.status !== 'done' ? (
                <Button title={ai?.status === 'error' ? 'Retry' : 'Transcribe'} Icon={Sparkles} kind="secondary" onPress={analyze} />
              ) : null}
            </>
          ) : null}
          {ai && hasTranscript ? (
            <>
              {ai.transcriptEngine ? <T v="caption" color={p.sub}>{ai.transcriptEngine}</T> : null}
              <Button title="Ask this call" Icon={Sparkles} onPress={() => onAskCall(rec)} />
              <Button title={playing ? 'Pause recording' : 'Play recording'} Icon={playing ? Pause : Play} kind="secondary" onPress={togglePlay} />
              {ai.summaryEngine === 'On-phone AI' ? (
                <T v="caption" color={p.warn}>The on-phone summary can be wrong or made up. Check it against the recording.</T>
              ) : null}
              {ai.summaryText && ai.summaryText !== 'unknown' ? (
                <Card>
                  <T v="label" color={p.sub}>CALL RECAP</T>
                  <T v="body">{ai.summaryText}</T>
                </Card>
              ) : null}
              {!!ai.ai?.keyPoints?.length && (
                <Card>
                  <T v="label" color={p.sub}>KEY POINTS</T>
                  {ai.ai.keyPoints.map((point, index) => <T key={index} v="body">• {point}</T>)}
                </Card>
              )}
              {ai.ai?.budget && ai.ai.budget !== 'unknown' ? <T v="body">Budget: {ai.ai.budget}</T> : null}
              {ai.ai?.followUp && ai.ai.followUp !== 'unknown' ? (
                <>
                  <T v="label" color={p.sub}>FOLLOW-UP</T>
                  <T v="body">{ai.ai.followUp}</T>
                  <Button title="Review reminder" kind="secondary"
                    onPress={() => onReminder({ recordingId: id, title: ai.ai?.followUp.slice(0, 200) ?? '', phrase: ai.ai?.followUp, referenceTime: rec.startedAt })} />
                </>
              ) : null}
              {ai.ai?.cleanedTranscript ? (
                <Card>
                  <T v="label" color={p.sub}>AI-EDITED TRANSCRIPT</T>
                  <T v="body" selectable>{ai.ai.cleanedTranscript}</T>
                </Card>
              ) : null}
              <T v="label" color={p.sub}>{speakers.length ? 'SPEAKER TRANSCRIPT' : 'FULL TRANSCRIPT'}</T>
              {speakerProgress ? <View style={st.row}><ActivityIndicator color={p.primary} /><T v="caption" color={p.sub}>{speakerProgress}</T></View> : null}
              {prefs.aiEnabled && canIdentify && rec.direction !== 'manual' && !speakers.length && !speakerProgress && !processing
                ? <Button title={ai.speakerJobId ? 'Resume speaker analysis' : 'Identify speakers'} kind="secondary" onPress={identify} /> : null}
              {speakers.length === 2 ? <Button title={ai.speakerNames ? 'Change speaker names' : 'Confirm speaker names'} kind="secondary" onPress={verifyNames} /> : null}
              {ai.transcript && !speakers.length ? <Card><T v="body" selectable>{ai.transcript}</T></Card> : null}
              {ai.segments?.length && !speakers.length ? <T v="label" color={p.sub}>PLAY FROM A TIMESTAMP</T> : null}
              {ai.segments?.map((segment, index) => (
                <Pressable key={index} accessibilityRole="button"
                  style={[st.transcriptSegment, { borderColor: p.line, backgroundColor: segment.speaker === speakers[0] && speakers.length ? p.primarySoft : p.surface }]}
                  accessibilityLabel={`Play transcript at ${duration(segment.startMs)}`}
                  onPress={() => CR.play(id, Math.min(segment.startMs, rec.durationMs), speed).catch(() => {})}>
                  <View style={st.row}>
                    <Play size={14} color={p.primary} />
                    <T v="label" color={p.primary}>{duration(segment.startMs)}{segment.speaker ? ` · ${ai.speakerNames?.[segment.speaker] ?? segment.speaker}` : ''}</T>
                  </View>
                  <T v={speakers.length ? 'body' : 'caption'} color={speakers.length ? p.text : p.sub}>{segment.text}</T>
                </Pressable>
              ))}
            </>
          ) : null}
        </View>
      </Screen>
    );
  }

  return (
    <Screen scrollTitle="Player">
      <Header
        title=""
        onBack={onBack}
        BackIcon={ArrowLeft}
        right={
          <IconButton
            Icon={Star}
            label="Star"
            color={rec.starred ? p.star : p.sub}
            filled={rec.starred}
            onPress={() => CR.update(id, { starred: !rec.starred })}
          />
        }
      />

      <View style={{ alignItems: 'center', gap: space.sm }}>
        <Avatar name={rec.displayName} size={84} />
        <T v="title" style={{ fontSize: 24, textAlign: 'center' }} numberOfLines={2}>{rec.displayName}</T>
        {rec.contactName && rec.number ? <T v="body" color={p.sub}>{rec.number}</T> : null}
        <View style={st.row}>
          <DirIcon size={14} color={dirColor} strokeWidth={2.4} />
          <T v="caption" color={p.sub}>{dirLabel} · {fullDate(rec.startedAt)}</T>
        </View>
      </View>

      <Card style={{ gap: space.md, paddingVertical: space.xl, backgroundColor: p.primarySoft }}>
        <Waveform peaks={peaks} progress={durationMs ? positionMs / durationMs : 0} onSeek={f => seek(f * durationMs)} />
        <View style={[st.row, { justifyContent: 'space-between' }]}>
          <T v="caption" color={p.sub} style={{ fontVariant: ['tabular-nums'] }}>{duration(positionMs)}</T>
          <T v="caption" color={p.sub} style={{ fontVariant: ['tabular-nums'] }}>{duration(durationMs)}</T>
        </View>
        <View style={[st.row, { justifyContent: 'space-between' }]}>
          <Pressable onPress={cycleSpeed} style={[st.speed, { borderColor: p.line }]}>
            <T v="label">{speed}×</T>
          </Pressable>
          <IconButton Icon={RotateCcw} label="Back 10 seconds" onPress={() => seek(positionMs - 10_000)} size={26} />
          <Pressable accessibilityRole="button" accessibilityLabel={playing ? "Pause" : "Play"} onPress={togglePlay} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
            <View style={[st.play, { backgroundColor: p.action }]}>
              {playing ? <Pause size={30} color={p.onPrimary} fill={p.onPrimary} /> : <Play size={30} color={p.onPrimary} fill={p.onPrimary} style={{ marginLeft: 4 }} />}
            </View>
          </Pressable>
          <IconButton Icon={RotateCw} label="Forward 10 seconds" onPress={() => seek(positionMs + 10_000)} size={26} />
          <View style={{ width: 48 }} />
        </View>
      </Card>

      <View style={[st.row, { justifyContent: 'space-around' }]}>
        <Action Icon={Share2} label="Share" onPress={() => CR.share(id)} />
        <Action
          Icon={Download}
          label={rec.exportedUri ? 'Saved' : 'Save'}
          onPress={async () => {
            try {
              await CR.exportToMusic(id);
              Alert.alert('Saved', 'Copied to Music/CallRecorder. It now shows in your file manager and music apps.');
            } catch (e: any) {
              Alert.alert('Could not save', e.message);
            }
          }}
        />
        <Action Icon={FileText} label={!ai && canStart && !processing ? 'Transcribe' : 'Transcript'} onPress={openTranscript} />
        {rec.number ? (
          <Action Icon={Phone} label="Call" color={p.incoming} onPress={() => Linking.openURL(`tel:${rec.number}`)} />
        ) : null}
        <Action Icon={Trash2} label="Delete" color={p.rec} onPress={del} />
      </View>

      <Button title="Add reminder for this call" kind="secondary" onPress={() => onReminder({ recordingId: id, title: rec.number ? `Follow up with ${rec.displayName}` : "" })} />

      <Card>
        <T v="label" color={p.sub}>NOTE</T>
        <Input
          placeholder="Add a note (budget, follow-up…)"
          value={note}
          onChangeText={onNote}
          multiline
          style={{ minHeight: 64, textAlignVertical: 'top' }}
        />
      </Card>

      <Card>
        <T v="label" color={p.sub}>DETAILS</T>
        <View style={[st.row, { flexWrap: 'wrap' }]}>
          <Badge label={MODE_LABEL[rec.captureMode] ?? rec.captureMode} tone={rec.oneSided ? p.warn : p.ok} />
          {rec.oneSided ? <Badge label="One side captured" tone={p.warn} /> : null}
          <Badge label={rec.codecLabel} tone={p.primary} />
          <Badge label={`${rec.sampleRate / 1000} kHz`} />
          <Badge label={rec.channels === 2 ? 'Stereo' : 'Mono'} />
          <Badge label={bytes(rec.sizeBytes)} />
        </View>
        {rec.silentYou || rec.silentCaller ? (
          <T v="caption" color={p.warn}>
            {rec.silentCaller ? "The caller's channel was silent. " : ''}
            {rec.silentYou ? 'Your channel was silent. ' : ''}
            Try "Mixed" capture in Settings → Audio if this repeats.
          </T>
        ) : null}
        <T v="mono" color={p.faint} selectable>{rec.fileName}</T>
      </Card>

    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  play: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  speed: { width: 48, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  action: { alignItems: 'center', gap: 6, minWidth: 60, paddingVertical: 4 },
  actionIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  transcriptBody: { gap: space.md, paddingBottom: space.lg },
  transcriptSegment: { gap: space.xs, padding: space.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16 },
});
