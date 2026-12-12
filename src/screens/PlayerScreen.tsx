import { removeRecordings } from '../services/removeRecordings';
import type { ReminderDraft } from '../native/Reminders';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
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
  Users,
} from 'lucide-react-native';
import { CR, onEvent, usePlayer, type Recording } from '../native/CallRecorder';
import { Avatar, Badge, Button, Card, Header, IconButton, Input, Screen, Segmented, Sheet, T } from '../ui/components';
import Waveform from '../ui/Waveform';
import { bytes, duration, fullDate, MODE_LABEL } from '../ui/format';
import { space, useTheme } from '../ui/theme';
import { useUi } from '../ui/prefs';
import { getCall, getSettings, type CallRecord } from '../services/storage';
import { speakerLabel, speakerOrder, speakerStats, suggestSpeakerNames, unnamedVoices } from '../services/speakerNames';
import { downloadModel } from '../services/models';
import { isLlmReady } from '../services/llm';
import { parseReminderTime, reminderFields } from '../services/reminderFields';
import { dealEvidence } from '../services/summarize';
import { canUseSpeech, romanizeVoiceHindi } from '../services/voiceInput';
import { identifyCallSpeakers, nameCallSpeakers, onCallUpdated, processCall, rebuildCallTranscript, refreshCallNotes, type RecordingModel } from '../services/pipeline';

import { exportTranscript, type TranscriptFormat } from '../services/transcriptExport';

const SPEEDS = [1, 1.25, 1.5, 2];
const SPEAKER_COLORS = ['#0E64FA', '#E11D48', '#16A34A', '#F59E0B', '#8B5CF6', '#06B6D4'];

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
  const [notesBusy, setNotesBusy] = useState(false);
  const [cloudNotes, setCloudNotes] = useState(false);
  const [speakerProgress, setSpeakerProgress] = useState('');
  const [startingTranscript, setStartingTranscript] = useState(false);
  const [transcriptView, setTranscriptView] = useState<'Transcript' | 'Summary'>('Summary');
  const [transcriptDisplay, setTranscriptDisplay] = useState<'original' | 'hinglish' | 'cleaned'>('original');
  const [notesLanguage, setNotesLanguage] = useState<'en' | 'hi' | 'hinglish' | 'od'>('hinglish');
  const [modelOpen, setModelOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildProgress, setRebuildProgress] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [tag, setTag] = useState('');
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [nameOpen, setNameOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<Record<string, string>>({});
  const [notesReady, setNotesReady] = useState(true);
  const [modelStatus, setModelStatus] = useState('');
  const player = usePlayer();
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mine = player.id === id;
  const playing = mine && player.state === 'playing';
  const durationMs = mine && player.durationMs > 0 ? player.durationMs : rec?.durationMs ?? 0;
  const positionMs = mine ? (player.state === 'ended' ? durationMs : player.positionMs) : 0;

  useEffect(() => {
    setTranscriptView('Summary');
    setTranscriptDisplay('original');
    setTranscriptQuery('');
    setModelOpen(false);
    setTag('');
    setExportOpen(false);
    setNameOpen(false);
    isLlmReady().then(setNotesReady).catch(() => { });
    const load = () =>
      CR.list().then(list => {
        const r = list.find(x => x.id === id) ?? null;
        setRec(r);
        if (r) setNote(n => (n ? n : r.note ?? ''));
      });
    load();
    CR.waveform(id, 90).then(setPeaks).catch(() => { });
    getCall(id).then(setAi).catch(() => { });
    getSettings().then(settings => {
      setCanTranscribe(canUseSpeech(settings));
      setNotesLanguage(settings.answerLanguage);
      setCloudNotes(settings.cloudSummary && !!settings.sarvamKey.trim());
      setCanIdentify(!!settings.sarvamKey.trim());
    }).catch(() => { });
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
  const identify = () => Alert.alert('Identify speakers?', `DOT will send this recording to Sarvam Saaras v4 for speaker analysis. Review the labels before assigning names.`, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Identify', onPress: async () => {
        setSpeakerProgress('Preparing audio…');
        try { await identifyCallSpeakers(id, setSpeakerProgress); }
        catch (error) { Alert.alert('Speaker analysis', (error as Error).message); }
        finally { setSpeakerProgress(''); }
      }
    },
  ]);
  const generateNotes = () => {
    const generate = () => {
      setNotesBusy(true);
      void refreshCallNotes(id).catch(error => Alert.alert('Could not generate notes', error.message))
        .finally(() => setNotesBusy(false));
    };
    if (cloudNotes) Alert.alert('Generate notes with Sarvam?', 'DOT will send the transcript text for this recap.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Generate', onPress: generate },
    ]);
    else generate();
  };
  const installNotesModel = async () => {
    setModelStatus('Preparing download…');
    try {
      await downloadModel('llm', (percent, phase) => setModelStatus(`Offline notes model: ${phase} ${percent}%`));
      setNotesReady(true);
      setModelStatus('');
      generateNotes();
    } catch (error) {
      setModelStatus('');
      Alert.alert('Download failed', error instanceof Error ? error.message : 'Try again on Wi-Fi.');
    }
  };
  const openNaming = () => {
    const voices = speakerOrder(ai?.segments ?? []);
    const suggested = ai?.speakerNames ? null : suggestSpeakerNames(ai?.segments ?? [], rec.contactName ?? undefined);
    setNameDraft(Object.fromEntries(voices.map(voice => [voice, ai?.speakerNames?.[voice] ?? suggested?.[voice] ?? ''])));
    setNameOpen(true);
  };
  const saveNames = async () => {
    const cleaned = Object.fromEntries(Object.entries(nameDraft).map(([voice, name]) => [voice, name.trim()]).filter(([, name]) => name));
    const named = Object.keys(cleaned).length > 0;
    setNameOpen(false);
    try {
      await nameCallSpeakers(id, named ? cleaned : undefined);
      if (named && ai?.ai) {
        Alert.alert('Update meeting notes?', 'Rewrite the notes so they use these names.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Update notes', onPress: generateNotes },
        ]);
      }
    } catch {
      Alert.alert('Could not save speaker names');
    }
  };
  const openTranscript = () => {
    onTranscriptChange(true);
    if (!hasTranscript && !processing && canStart && !ai) void analyze();
  };
  const DirIcon = rec.direction === 'in' ? ArrowDownLeft : rec.direction === 'out' ? ArrowUpRight : Mic;
  const dirLabel = rec.direction === 'in' ? 'Incoming' : rec.direction === 'out' ? 'Outgoing' : 'Voice note';
  const dirColor = rec.direction === 'in' ? p.incoming : rec.direction === 'out' ? p.outgoing : p.sub;

  if (transcriptOpen) {
    const segments = ai?.segments ?? [];
    const order = speakerOrder(segments);
    const suggestedNames = ai?.speakerNames ? null : suggestSpeakerNames(segments, rec.contactName ?? undefined);
    const presentText = (text: string) => transcriptDisplay === 'hinglish' ? romanizeVoiceHindi(text) : text;
    const presentNote = (text: string) => notesLanguage === 'hinglish' ? romanizeVoiceHindi(text) : text;
    const speakerName = (speaker?: string) => {
      if (!speaker) return '';
      const saved = ai?.speakerNames?.[speaker]?.trim();
      return saved || (order.length > 1 ? speakerLabel(speaker, order) : '');
    };
    const speakerColor = (speaker?: string) => SPEAKER_COLORS[Math.max(0, order.indexOf(speaker ?? '')) % SPEAKER_COLORS.length];
    const stats = speakerStats(segments, durationMs);
    const unnamed = unnamedVoices(segments, ai?.speakerNames);
    const query = transcriptQuery.trim().toLowerCase();
    const matches = (text: string) => text.toLowerCase().includes(query);
    const lines = segments.map((segment, index) => ({ segment, index }))
      .filter(({ segment }) => matches(segment.text) || matches(presentText(segment.text)) || matches(speakerName(segment.speaker)));
    const activeIndex = mine && (player.state === 'playing' || player.state === 'paused')
      ? segments.findIndex((segment, index) => positionMs >= segment.startMs &&
        positionMs < (segment.endMs ?? segments[index + 1]?.startMs ?? durationMs))
      : -1;
    const rawText = ai?.transcript ?? '';
    const evidence = segments.length
      ? segments.flatMap(segment => dealEvidence(segment.text).map(text => ({ text, start: segment.startMs })))
      : dealEvidence(rawText).map(text => ({ text, start: undefined }));
    const legacyTranscript = /gemini/i.test(ai?.transcriptEngine ?? '');
    const changeModel = (model: RecordingModel, label: string) => {
      setModelOpen(false);
      Alert.alert(`Transcribe with ${label}?`,
        model === 'sarvam'
          ? 'Send this recording to Sarvam to transcribe and separate speakers. This may use API credits.'
          : 'DOT will process the full recording. A successful result replaces the saved transcript and refreshes its notes.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Transcribe', onPress: () => {
            setRebuilding(true);
            setRebuildProgress('Preparing the complete recording');
            void rebuildCallTranscript(id, model, setRebuildProgress)
              .catch(error => Alert.alert('Could not finish', error instanceof Error ? error.message : 'Try again.'))
              .finally(() => { setRebuilding(false); setRebuildProgress(''); });
          }
        },
      ]);
    };
    const paragraphs = rawText.split(/\n+/).filter(line => line.trim() && (matches(line) || matches(presentText(line))));
    const shareTranscript = async () => {
      const text = segments.length ? segments.map(segment => {
        const name = speakerName(segment.speaker);
        return `[${duration(segment.startMs)}]${name ? ` ${name}:` : ''} ${segment.text}`;
      }).join('\n\n') : rawText;
      try {
        await Share.share({ title: 'DOT transcript', message: text });
      } catch {
        Alert.alert('Could not share transcript');
      }
    };
    const formats: TranscriptFormat[] = ['txt', 'md', 'json'];
    if (segments.some(segment => segment.text.trim() && Number.isFinite(segment.startMs))) formats.push('srt', 'vtt');
    const shareFile = async (format: TranscriptFormat) => {
      setExportOpen(false);
      try {
        await CR.shareTranscript(format, exportTranscript(format, rawText, segments, ai?.speakerNames, durationMs));
      } catch {
        Alert.alert('Could not export transcript');
      }
    };
    const views = ['Summary', 'Transcript'] as const;
    const meetingDrafts = evidence.flatMap(({ text }) => {
      if (!/\b(?:meeting|site visit|meet|appointment|mulakat)\b|\u092e\u0940\u091f\u093f\u0902\u0917|\u0b2e\u0b3f\u0b1f\u0b3f\u0b02/iu.test(text)) return [];
      if (/\b(?:cancelled|canceled|no meeting|maybe|tentative|was|had)\b|\u0928\u0939\u0940\u0902|\u0939\u0941\u0908 \u0925\u0940/iu.test(text)) return [];
      const fields = reminderFields(text, new Date(rec.startedAt));
      const dueAt = parseReminderTime(fields.date, fields.time);
      return dueAt !== null && dueAt > Date.now() ? [{ ...fields, text, dueAt }] : [];
    }).filter((item, index, all) => index === all.findIndex(other => other.dueAt === item.dueAt));
    return (
      <View style={st.reviewScreen}>
        <Screen key={transcriptView} scrollTitle={transcriptView} bottomInset={space.md}>
          <Header title="Call review" subtitle={rec.displayName} onBack={() => onTranscriptChange(false)} BackIcon={ArrowLeft} />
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
                <View style={st.reviewTabs}>
                  {views.map(view => (
                    <Pressable key={view} accessibilityRole="tab"
                      accessibilityState={{ selected: transcriptView === view }}
                      onPress={() => setTranscriptView(view)}
                      style={[st.reviewTab, { backgroundColor: transcriptView === view ? p.primarySoft : p.surface }]}>
                      <T v="label" color={transcriptView === view ? p.primary : p.sub}>{view}</T>
                    </Pressable>
                  ))}
                </View>
                {legacyTranscript ? <Card>
                <T v="body">This recording still has an older transcript.</T>
                <Button title="Re-transcribe full recording" kind="secondary" disabled={rebuilding || processing || notesBusy}
                  onPress={() => setModelOpen(true)} />
              </Card> : null}
              {rebuilding ? <T v="body" color={p.primary}>{rebuildProgress}</T> : null}
              <Button title="Ask this call" Icon={Sparkles} kind="secondary" onPress={() => onAskCall(rec)} />
              {transcriptView === 'Summary' ? (
                <>
                  {!legacyTranscript ? (
                    <Button title={notesBusy ? 'Writing meeting notes...' : 'Generate meeting notes'}
                      Icon={Sparkles} kind="secondary" disabled={notesBusy || processing || rebuilding}
                      onPress={generateNotes} />
                  ) : null}
                  {!notesReady && !cloudNotes && !legacyTranscript ? (
                    <Card>
                      <T v="label" color={p.sub}>OFFLINE NOTES MODEL</T>
                      <T v="body">Meeting notes need a one-time 484 MB download. After that they are written without internet.</T>
                      <Button title="Download and write notes" Icon={Download} disabled={!!modelStatus} onPress={installNotesModel} />
                      {modelStatus ? <T v="caption" color={p.primary}>{modelStatus}</T> : null}
                    </Card>
                  ) : null}
                  {(ai.ai || ai.summaryText) && order.length > 1 && unnamed.length ? (
                    <Card>
                      <T v="caption" color={p.sub}>The voices are unnamed, so notes say Speaker 1 and Speaker 2. Name them in the Transcript tab and the notes will use real names.</T>
                    </Card>
                  ) : null}
                  {ai.summaryText && ai.summaryText !== 'unknown' ? (
                    <Card>
                      <T v="label" color={p.sub}>CALL RECAP</T>
                      <T v="body">{presentNote(ai.summaryText)}</T>
                    </Card>
                  ) : null}
                  {!!ai.ai?.keyPoints?.length && (
                    <Card>
                      <T v="label" color={p.sub}>KEY POINTS</T>
                      {ai.ai.keyPoints.map((point, index) => <T key={index} v="body">• {presentNote(point)}</T>)}
                    </Card>
                  )}

                    {ai.ai?.followUp && ai.ai.followUp !== 'unknown' ? (
                      <>
                        <T v="label" color={p.sub}>FOLLOW-UP</T>
                        <T v="body">{presentNote(ai.ai.followUp)}</T>
                        <Button title="Review reminder" kind="secondary"
                          onPress={() => onReminder({ recordingId: id, title: ai.ai?.followUp.slice(0, 200) ?? '', phrase: ai.ai?.followUp, referenceTime: rec.startedAt, meeting: /meeting|meet|visit/i.test(ai.ai?.followUp ?? '') })} />
                      </>
                    ) : null}
                    {([
                      ['Decisions', ai.ai?.decisions],
                      ['Action items', ai.ai?.actionItems],
                      ['Open questions', ai.ai?.openQuestions],
                    ] as const).map(([heading, items]) => items?.length ? (
                      <Card key={heading}>
                        <T v="label" color={p.sub}>{heading}</T>
                        {items.map((item, index) => <T key={index} v="body">{index + 1}. {presentNote(item)}</T>)}
                      </Card>
                    ) : null)}
                    {meetingDrafts.map(meeting => (
                      <Card key={meeting.dueAt}>
                        <T v="label" color={p.sub}>Meeting mentioned</T>
                        <T v="body">{new Date(meeting.dueAt).toLocaleString()}</T>
                        <T v="caption" color={p.sub}>{meeting.text}</T>
                        <Button title="Review meeting reminder" kind="secondary"
                          onPress={() => onReminder({ recordingId: id, title: meeting.text.slice(0, 200), date: meeting.date, time: meeting.time, meeting: true })} />
                      </Card>
                    ))}
                    {!!evidence.length && (
                      <Card>
                        <T v="label" color={p.sub}>Amounts, deal terms and meetings in the transcript</T>
                        {evidence.map(({ text, start }, index) => (
                          <View key={index} style={st.row}>
                            {start !== undefined ? <Pressable accessibilityRole="button" accessibilityLabel={`Play evidence at ${duration(start)}`}
                              style={st.timeButton} onPress={() => CR.play(id, start, speed).catch(() => Alert.alert('Cannot play recording'))}>
                              <T v="caption" color={p.primary}>{duration(start)}</T>
                            </Pressable> : null}
                            <T v="body" selectable style={st.reviewWaveform}>{text}</T>
                          </View>
                        ))}
                      </Card>
                    )}
                    {!ai.ai?.keyPoints?.length && !!ai.summary?.highlights.length ? (
                      <Card>
                        <T v="label" color={p.sub}>Highlights from the transcript</T>
                        {ai.summary.highlights.map((line, index) => <T v="body" key={index} selectable>{line}</T>)}
                      </Card>
                    ) : null}
                    {!ai.summaryText && !ai.ai && !evidence.length && !ai.summary?.highlights.length
                      ? <T v="body" color={p.sub}>No meeting notes yet.</T> : null}
                  </>
                ) : (
                  <>
                    <Segmented value={transcriptDisplay} options={[
                      { value: 'original', label: 'Original' },
                      { value: 'hinglish', label: 'Roman Hinglish' },
                      ...(ai.ai?.cleanedTranscript ? [{ value: 'cleaned' as const, label: 'Cleaned' }] : []),
                    ]} onChange={setTranscriptDisplay} />
                    {transcriptDisplay === 'hinglish' ? <T v="caption" color={p.sub}>Hindi is shown in Latin letters. The saved transcript and audio stay as recorded.</T> : null}
                    {stats.length ? (
                      <Card>
                        <View style={st.row}><Users size={16} color={p.primary} /><T v="label" color={p.sub}>WHO SPOKE</T></View>
                        {stats.map(stat => (
                          <Pressable key={stat.speaker} accessibilityRole="button"
                            accessibilityLabel={`Rename ${speakerLabel(stat.speaker, order, ai?.speakerNames)}`}
                            onPress={openNaming} style={{ gap: 4 }}>
                            <View style={st.row}>
                              <View style={[st.dot, { backgroundColor: speakerColor(stat.speaker) }]} />
                              <T v="label" style={st.reviewWaveform}>{speakerLabel(stat.speaker, order, ai?.speakerNames)}</T>
                              <T v="caption" color={p.sub}>{duration(stat.ms)} · {stat.percent}% · {stat.turns} turns</T>
                            </View>
                            <View style={{ height: 6, borderRadius: 3, backgroundColor: p.surfaceAlt, overflow: 'hidden' }}>
                              <View style={{ height: 6, width: `${Math.max(2, stat.percent)}%`, backgroundColor: speakerColor(stat.speaker) }} />
                            </View>
                          </Pressable>
                        ))}
                        {unnamed.length ? <T v="caption" color={p.sub}>Tap to name the voices. The meeting notes use these names.</T> : null}
                      </Card>
                    ) : null}
                    {suggestedNames ? (
                      <Card>
                        <T v="label" color={p.sub}>Names suggested from greetings</T>
                        <T v="body">{Object.values(suggestedNames).join(' and ')}</T>
                        <Button title="Review suggested names" kind="secondary" onPress={() => Alert.alert(
                          'Use suggested names?', Object.entries(suggestedNames).map(([voice, name]) => `${speakerName(voice)}: ${name}`).join('\n'), [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Use names', onPress: () => void nameCallSpeakers(id, suggestedNames).catch(() => Alert.alert('Could not save speaker names')) },
                        ],
                        )} />
                      </Card>
                    ) : null}
                    {transcriptDisplay === 'cleaned' && ai.ai?.cleanedTranscript ? (
                      <Card><T v="body" selectable style={st.transcriptText}>{ai.ai.cleanedTranscript}</T></Card>
                    ) : (
                      <>
                        <View style={st.transcriptToolbar}>
                          <View style={st.reviewWaveform}>
                            <Input accessibilityLabel="Search this transcript" placeholder="Search transcript"
                              value={transcriptQuery} onChangeText={setTranscriptQuery} />
                          </View>
                          <IconButton Icon={Share2} label="Share or export transcript" onPress={() => setExportOpen(true)} size={22} />
                        </View>
                        {ai.transcriptEngine && !legacyTranscript ? <T v="caption" color={p.sub}>{ai.transcriptEngine}</T> : null}
                        {ai.transcriptEngine?.startsWith('Shruti') ? <T v="caption" color={p.sub}>Timestamps mark the start of each audio section.</T> : null}
                        {speakerProgress ? <View style={st.row}><ActivityIndicator color={p.primary} /><T v="caption" color={p.sub}>{speakerProgress}</T></View> : null}
                        {prefs.aiEnabled && canIdentify && rec.direction !== 'manual' && !speakers.length && !speakerProgress && !processing
                          ? <Button title={ai.speakerJobId ? 'Resume speaker analysis' : 'Identify speakers'} kind="secondary" onPress={identify} /> : null}
                        {segments.length ? lines.map(({ segment, index }) => {
                          const active = index === activeIndex;
                          const name = speakerName(segment.speaker);
                          return (
                            <View key={index} style={[st.transcriptSegment, {
                              borderColor: active ? p.primary : p.line,
                              backgroundColor: active ? p.primarySoft : p.surface,
                            }]}>
                              <Pressable accessibilityRole="button" accessibilityLabel={`Play from ${duration(segment.startMs)}`}
                                style={st.timeButton}
                                onPress={() => CR.play(id, Math.min(segment.startMs, rec.durationMs), speed)
                                  .catch(() => Alert.alert('Cannot play recording'))}>
                                <T v="caption" color={p.primary}>{duration(segment.startMs)}</T>
                              </Pressable>
                              <View style={st.reviewWaveform}>
                                {name ? (
                                  <View style={st.row}>
                                    <View style={[st.dot, { backgroundColor: speakerColor(segment.speaker) }]} />
                                    <T v="label" color={speakerColor(segment.speaker)}>{name}</T>
                                  </View>
                                ) : null}
                                <T v="body" selectable style={st.transcriptText}>{presentText(segment.text)}</T>
                              </View>
                            </View>
                          );
                        }) : paragraphs.length ? (
                          <Card><T v="body" selectable style={st.transcriptText}>{paragraphs.map(presentText).join('\n\n')}</T></Card>
                        ) : null}
                        {query && (segments.length ? !lines.length : !paragraphs.length)
                          ? <T v="body" color={p.sub}>No matching transcript text.</T> : null}
                      </>
                    )}
                  </>
                )}
              </>
            ) : null}
          </View>
          <Sheet visible={modelOpen} onClose={() => setModelOpen(false)} title="Transcription model">
            <View style={st.transcriptBody}>
              <Button title="Auto language · Shruti" kind="secondary" onPress={() => changeModel('auto', 'automatic language detection')} />
              <Button title="Shruti Hindi / English" kind="secondary" onPress={() => changeModel('hi', 'Shruti Hindi')} />
              <Button title="Shruti Odia / English" kind="secondary" onPress={() => changeModel('or', 'Shruti Odia')} />
              {canIdentify ? <Button title="Sarvam · speaker separation" kind="secondary" onPress={() => changeModel('sarvam', 'Sarvam')} /> : null}
            </View>
          </Sheet>
          <Sheet visible={nameOpen} onClose={() => setNameOpen(false)} title="Name the speakers">
            <View style={st.transcriptBody}>
              <T v="caption" color={p.sub}>Play each voice, then type who it is. Names show in the transcript and the meeting notes.</T>
              {order.map(voice => {
                const first = segments.find(turn => turn.speaker === voice);
                const label = speakerLabel(voice, order);
                const contact = rec.contactName?.split(/[\s,]+/)[0];
                return (
                  <View key={voice} style={{ gap: space.xs }}>
                    <View style={st.row}>
                      <View style={[st.dot, { backgroundColor: speakerColor(voice) }]} />
                      <T v="label" style={st.reviewWaveform}>{label}</T>
                      {first ? <Button title={`Play ${duration(first.startMs)}`} Icon={Play} kind="secondary"
                        onPress={() => CR.play(id, Math.min(first.startMs, rec.durationMs), speed).catch(() => Alert.alert('Cannot play recording'))} /> : null}
                    </View>
                    <Input accessibilityLabel={`Name for ${label}`} placeholder="Name" value={nameDraft[voice] ?? ''}
                      onChangeText={value => setNameDraft(draft => ({ ...draft, [voice]: value }))} />
                    <View style={st.reviewTabs}>
                      <Button title="You" kind="secondary" onPress={() => setNameDraft(draft => ({ ...draft, [voice]: 'You' }))} />
                      {contact ? <Button title={contact} kind="secondary" onPress={() => setNameDraft(draft => ({ ...draft, [voice]: contact }))} /> : null}
                    </View>
                  </View>
                );
              })}
              <Button title="Save names" onPress={saveNames} />
            </View>
          </Sheet>
          <Sheet visible={exportOpen} onClose={() => setExportOpen(false)} title="Export transcript">
            <View style={st.transcriptBody}>
              <Button title="Share as message" kind="secondary" onPress={() => {
                setExportOpen(false);
                void shareTranscript();
              }} />
              <View style={st.reviewTabs}>
                {formats.map(format => (
                  <Button key={format} title={format.toUpperCase()} kind="secondary" onPress={() => shareFile(format)} />
                ))}
              </View>
            </View>
          </Sheet>
        </Screen >
    {
      hasTranscript?(
          <View style = { [st.reviewFooter, { backgroundColor: p.surface, borderColor: p.line }]} >
          { transcriptView === 'Transcript' ? (
          <View style={st.reviewTabs}>
            <Button title="Change model" kind="secondary" disabled={processing || rebuilding || notesBusy} onPress={() => setModelOpen(true)} />
            {speakers.length >= 1 ? <Button title="Name speakers" kind="secondary" onPress={openNaming} /> : null}
          </View>
        ) : null}
      < View style = { st.reviewPlayer } >
              <IconButton Icon={RotateCcw} label="Back 10 seconds" onPress={() => seek(positionMs - 10000)} size={20} />
              <IconButton Icon={playing ? Pause : Play} label={playing ? 'Pause recording' : 'Play recording'}
                onPress={togglePlay} size={25} />
              <IconButton Icon={RotateCw} label="Forward 10 seconds" onPress={() => seek(positionMs + 10000)} size={20} />
              <View style={st.reviewWaveform}>
                <Waveform peaks={peaks} progress={durationMs ? positionMs / durationMs : 0}
                  onSeek={fraction => seek(fraction * durationMs)} />
                <T v="caption" color={p.sub}>{duration(positionMs)} / {duration(durationMs)}</T>
              </View>
            </View >
          </View >
        ) : null
  }
      </View >
    );
}

const saveMarkers = async (patch: { tags?: string[]; bookmarks?: number[] }) => {
  try {
    const updated = await CR.update(id, patch);
    if (!updated) throw new Error('Recording missing');
    setRec(updated);
    return true;
  } catch {
    Alert.alert('Could not update recording');
    return false;
  }
};
const addTag = async () => {
  const next = tag.trim();
  if (!next || rec.tags?.some(item => item.toLowerCase() === next.toLowerCase())) return;
  if (await saveMarkers({ tags: [...(rec.tags ?? []), next] })) setTag('');
};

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
      <T v="label" color={p.sub}>Bookmarks</T>
      <Button title={`Bookmark ${duration(positionMs)}`} Icon={Bookmark} kind="secondary" disabled={!durationMs}
        onPress={() => {
          const mark = Math.min(Math.floor(positionMs / 1000) * 1000, Math.max(0, durationMs - 1));
          if (!rec.bookmarks?.includes(mark)) {
            void saveMarkers({ bookmarks: [...(rec.bookmarks ?? []), mark].sort((a, b) => a - b) });
          }
        }} />
      {rec.bookmarks?.map(mark => (
        <View key={mark} style={st.transcriptToolbar}>
          <Button title={duration(mark)} Icon={Play} kind="secondary"
            onPress={() => CR.play(id, mark, speed).catch(() => Alert.alert('Cannot play recording'))} />
          <IconButton Icon={Trash2} label={`Remove bookmark at ${duration(mark)}`} size={20}
            onPress={() => saveMarkers({ bookmarks: rec.bookmarks?.filter(item => item !== mark) })} />
        </View>
      ))}
    </Card>
    <Card>
      <T v="label" color={p.sub}>Tags</T>
      <View style={st.transcriptToolbar}>
        <View style={st.reviewWaveform}>
          <Input accessibilityLabel="New tag" placeholder="Add a tag" maxLength={36} value={tag}
            onChangeText={setTag} onSubmitEditing={addTag} />
        </View>
        <Button title="Add" kind="secondary" disabled={!tag.trim()} onPress={addTag} />
      </View>
      <View style={st.reviewTabs}>
        {rec.tags?.map(item => (
          <Button key={item} title={item} kind="secondary" onPress={() => Alert.alert('Remove tag?', item, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => saveMarkers({ tags: rec.tags?.filter(value => value !== item) }) },
          ])} />
        ))}
      </View>
    </Card>

    <Card>
      <T v="label" color={p.sub}>DETAILS</T>
      <View style={[st.row, { flexWrap: 'wrap' }]}>
        <Badge label={MODE_LABEL[rec.captureMode] ?? rec.captureMode} tone={rec.oneSided || rec.silentYou || rec.silentCaller ? p.warn : p.sub} />
        {rec.silentYou && rec.silentCaller ? <Badge label="Both channels silent" tone={p.warn} />
          : rec.oneSided ? <Badge label="One side captured" tone={p.warn} />
            : rec.direction !== 'manual' && rec.captureMode === 'stereo' && rec.silentYou === false && rec.silentCaller === false
              ? <Badge label="Signal on both channels" tone={p.ok} /> : null}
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
  reviewScreen: { flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  reviewFooter: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, paddingVertical: space.xs },
  reviewPlayer: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  reviewWaveform: { flex: 1, minWidth: 0 },
  reviewTabs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  reviewTab: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: space.sm, borderRadius: 12 },
  transcriptToolbar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  transcriptText: { fontSize: 17, lineHeight: 26 },
  timeButton: { width: 56, padding: space.xs, minHeight: 44 },
  transcriptBody: { gap: space.md, paddingBottom: space.lg },
  transcriptSegment: { flexDirection: 'row', gap: space.sm, padding: space.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
});
