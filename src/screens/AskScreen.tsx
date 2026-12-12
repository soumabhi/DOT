import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Keyboard, Linking, PermissionsAndroid, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { ArrowLeft, ArrowUp, AudioLines, Mic, Play, Square, Volume2 } from 'lucide-react-native';
import { answerQuestion } from '../services/rag';
import { CR, usePlayer, type Recording } from '../native/CallRecorder';
import { Reminders, type ReminderDraft } from '../native/Reminders';
import { parseReminderTime } from '../services/reminderFields';
import { dateBounds, matchContact, routeDotTool } from '../services/askTools';
import { speakAsDot, stopDotVoice } from '../services/dotVoice';
import { getCall, getSettings, listCalls } from '../services/storage';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { Device } from '../native/Device';
import { canUseSpeech, speechProvider, transcribeQuestion } from '../services/voiceInput';
import { answerFrom, answerGeneralQuestion, answerThisCall } from '../services/llm';
import { Header, Input, ScrollFade, T, useScrollFade } from '../ui/components';
import { duration } from '../ui/format';
import { answerProvider } from '../services/providerRoles';
import RecorderCharacter from '../ui/RecorderCharacter';
import { metrics, radius, space, useTheme } from '../ui/theme';

type Source = { callId: string; label: string; startedAt: number; text: string; offsetMs?: number };
type ChatMsg = { id: string; role: 'user' | 'assistant'; text: string; sources?: Source[] };

const SUGGESTIONS = [
  'Aaj kya kya hua?',
  'Who called yesterday?',
  'Remind me to follow up tomorrow at noon',
];

export default function AskScreen({ cloudEnabled, onBack, onOpenCall, onReminder, recording: selectedCall }: {
  cloudEnabled: boolean; onBack: () => void; onOpenCall: (id: string) => void;
  onReminder: (draft: ReminderDraft) => void; recording?: Recording;
}) {
  const p = useTheme();
  const scroll = useRef<ScrollView>(null);
  const fade = useScrollFade();
  const [micState, setMicState] = useState<'idle' | 'starting' | 'listening' | 'sending'>('idle');
  const [live, setLive] = useState(false);
  const recording = useRef<AbortController | null>(null);
  const permissionPrompt = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const clearTimer = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);
  const cancelMic = useCallback(() => {
    recording.current?.abort();
    recording.current = null;
    clearTimer();
    CR.cancelVoiceQuestion().catch(() => {});
    Device.stopSpeaking().catch(() => {});
    stopDotVoice().catch(() => {});
  }, [clearTimer]);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState('');
  const player = usePlayer();
  const scopedRequest = useRef<AbortController | null>(null);
  const scopedQuestions = useRef<string[]>([]);
  const generalHistory = useRef<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const voice = useRef<AbortController | null>(null);
  const [speaking, setSpeaking] = useState<string | null>(null);
  useEffect(() => () => {
    scopedRequest.current?.abort();
    if (selectedCall) CR.playerStop().catch(() => {});
  }, [selectedCall]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background' && recording.current && !permissionPrompt.current) {
        cancelMic();
        setLive(false);
        setMicState('idle');
      }
    });
    return () => {
      sub.remove();
      voice.current?.abort();
      cancelMic();
    };
  }, [cancelMic]);

  const speak = (id: string, answer: string) => {
    if (speaking === id) {
      voice.current?.abort();
      Device.stopSpeaking().catch(() => {});
      stopDotVoice().catch(() => {});
      setSpeaking(null);
      return;
    }
    Alert.alert('Read this answer aloud?', 'With Sarvam connected, DOT sends up to 950 characters of the answer to generate speech. Otherwise your phone reads it aloud.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Speak', onPress: () => {
        voice.current?.abort();
        const controller = new AbortController();
        voice.current = controller;
        setSpeaking(id);
        getSettings().then(settings => speakAsDot(answer, settings, controller.signal)).then(duration => {
          if (duration > 0) setTimeout(() => {
            if (voice.current === controller && !controller.signal.aborted) {
              setSpeaking(null);
              stopDotVoice().catch(() => {});
            }
          }, duration + 250);
          else setSpeaking(null);
        }).catch(error => {
          if (!controller.signal.aborted) {
            setSpeaking(null);
            Alert.alert('Dot voice unavailable', error.message);
          }
        });
      } },
    ]);
  };

  const ask = async (utterance: string, signal?: AbortSignal): Promise<string | undefined> => {
    const q = utterance.trim();
    if (!q || busy || scopedRequest.current || signal?.aborted) return;
    const replyTo = (text: string, sources?: Source[]) => {
      if (!signal?.aborted) setMessages(prev => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text, sources }]);
      return text;
    };
    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', text: q };
    setMessages(prev => [...prev, userMsg]);
    setBusy(true);
    setStatusText('Searching calls…');
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80);

    try {
      const [settings, recordings] = await Promise.all([getSettings(), CR.list()]);
      const hasCloud = cloudEnabled && settings.sttMode !== 'device' && !!speechProvider(settings);
      const tool = await routeDotTool(q, selectedCall ? [selectedCall] : recordings, settings, hasCloud, signal);
      if (signal?.aborted) return;
      if (tool.name === 'daily_recap') {
        const { start, end } = dateBounds(tool.date, tool.date);
        const [calls, reminders] = await Promise.all([listCalls({ start, end }), Reminders.list()]);
        if (signal?.aborted) return;
        const today = recordings.filter(r => r.startedAt >= start && r.startedAt < end);
        const callsById = new Map(calls.map(call => [call.id, call]));
        const due = reminders.filter(r => r.dueAt >= start && r.dueAt < end);
        const sources = today.slice(0, 8).map(recording => {
          const call = callsById.get(recording.id);
          const excerpt = call?.summaryText || call?.summary?.highlights[0] || call?.transcript;
          return {
            callId: recording.id,
            startedAt: recording.startedAt,
            label: recording.displayName,
            text: excerpt?.slice(0, 260) || 'No transcript yet.',
          };
        });
        const notes = today.filter(r => r.direction === 'manual').length;
        const lines = [
          `Today you saved ${today.length - notes} call recordings and ${notes} voice notes. ${due.length} reminders are due today.`,
          ...sources.map(source => {
            const time = new Date(source.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            return `${time} — ${source.label}: ${source.text}`;
          }),
          ...due.slice(0, 5).map(r => `${new Date(r.dueAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} — ${r.title} (${r.state})`),
        ];
        return replyTo(lines.join('\n'), sources);
      }
      if (tool.name === 'schedule_alert') {
        const { kind, title, date, time } = tool.args;
        if (!date || !time) return replyTo(`Please repeat the ${kind} with ${!date && !time ? 'the date and time' : !date ? 'the date' : 'an unambiguous time such as 5 PM'}.`);
        const dueAt = parseReminderTime(date, time);
        if (dueAt === null || dueAt <= Date.now()) return replyTo('Please choose a valid future date and time.');
        const recordingId = selectedCall?.id ?? null;
        const existing = (await Reminders.list()).find(item => item.state === 'pending' &&
          item.recordingId === recordingId && item.dueAt === dueAt && item.title === title);
        if (signal?.aborted) return;
        const when = new Date(dueAt).toLocaleString([], {
          weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
        });
        if (existing) return replyTo(`That ${kind} is already saved for ${when}.`);
        const result = await Reminders.save(null, title, dueAt, recordingId, kind === 'alarm');
        const notice = !result.notifications ? ' DOT notifications are off.' :
          kind === 'alarm' && !result.exact ? ' Android exact-alarm access is off, so this alert may arrive late.' : '';
        return replyTo(`Saved ${kind} for ${when}: ${title}.${notice}`);
      }
      if (tool.name === 'draft_reminder') {
        const { title, date, time } = tool.args;
        onReminder({ recordingId: selectedCall?.id ?? null, title, date, time });
        return;
      }
      if (tool.name === 'list_reminders') {
        const { start, end } = dateBounds(tool.args.from, tool.args.through);
        const reminders = (await Reminders.list()).filter(item => item.dueAt >= start && item.dueAt < end);
        if (!reminders.length) return replyTo('There are no saved reminders for that period.');
        return replyTo(reminders.slice(0, 15).map(item =>
          `${new Date(item.dueAt).toLocaleString()} - ${item.title} (${item.state})`).join('\n'));
      }
      if (selectedCall) {
        const controller = signal ? null : new AbortController();
        scopedRequest.current = controller;
        const requestSignal = signal ?? controller?.signal;
        const call = await getCall(selectedCall.id);
        if (requestSignal?.aborted) return;
        if (!call?.transcript?.trim() && !call?.segments?.length) return replyTo('Open this call’s transcript and transcribe it first.');
        if (!hasCloud) {
          const offline = answerQuestion(q, [call]);
          return replyTo(offline.sources.length
            ? 'I found matching passages in the original transcript.' : offline.text, offline.sources.map(source => ({
            ...source, label: selectedCall.displayName,
          })));
        }
        setStatusText('Checking this transcript…');
        const result = await answerThisCall(call, q, scopedQuestions.current, settings, requestSignal);
        if (requestSignal?.aborted) return;
        scopedQuestions.current = [...scopedQuestions.current.slice(-2), q];
        return replyTo(result.text, result.sources.map(source => ({
          callId: selectedCall.id,
          startedAt: selectedCall.startedAt,
          offsetMs: source.startMs,
          label: [`[${source.id}] ${source.startMs === undefined ? 'Transcript' : duration(source.startMs)}`, source.speaker].filter(Boolean).join(' · '),
          text: source.text,
        })));
      }
      const previous = messages[messages.length - 1];
      const followUp = /^(?:and\b|also\b|what about\b|\u0914\u0930|\u092b\u093f\u0930|\u0b24\u0b3e\u0b2a\u0b30\u0b47)/i.test(q);
      const priorIds = new Set(tool.name === 'chat' && followUp ? previous?.sources?.map(source => source.callId) : []);
      if (tool.name === 'chat' && !priorIds.size) {
        if (!hasCloud) return replyTo('General questions need a cloud provider. Enable cloud access in Call Config.');
        setStatusText('Preparing an answer...');
        const answer = await answerGeneralQuestion(q, generalHistory.current, settings);
        if (!signal?.aborted) {
          generalHistory.current = [...generalHistory.current.slice(-4), { role: 'user', text: q }, { role: 'assistant', text: answer }];
        }
        return replyTo(answer);
      }
      const query = tool.name === 'query_calls' ? tool.args : { operation: 'answer' as const };
      const contact = query.contact ? matchContact(query.contact, recordings) : undefined;
      if (query.contact && !contact) return replyTo(`I could not match "${query.contact}" to a saved call contact.`);
      const { start, end } = dateBounds(query.from, query.through);
      const scope = recordings.filter(recording => recording.direction !== 'manual'
        && recording.startedAt >= start && recording.startedAt < end
        && (!contact || contact === recording.contactName)
        && (!query.direction || query.direction === recording.direction)
        && (!priorIds.size || priorIds.has(recording.id)));
      if (!scope.length) return replyTo('No saved calls match that contact and date range.');
      const recordingsById = new Map(scope.map(recording => [recording.id, recording]));
      const metadata = scope.slice(0, 15).map(recording => ({
        callId: recording.id,
        startedAt: recording.startedAt,
        label: recording.displayName,
        text: `${recording.displayName} - ${new Date(recording.startedAt).toLocaleString()} (${recording.direction === 'in' ? 'incoming' : 'outgoing'})`,
      }));
      if (query.operation === 'count') return replyTo(`Found ${scope.length} saved calls.`, metadata);
      if (query.operation === 'list') return replyTo(metadata.map(item => item.text).join('\n'), metadata);
      const calls = await listCalls(query.from || query.through ? {
        start: Number.isFinite(start) ? start : Number.MIN_SAFE_INTEGER,
        end: Number.isFinite(end) ? end : Number.MAX_SAFE_INTEGER,
      } : undefined);
      const transcribed = calls.filter(call => recordingsById.has(call.id) && (call.transcript || call.summaryText));
      if (!transcribed.length) return replyTo('I found matching calls. Open one to transcribe it before asking what was said.', metadata);
      const recap = /\b(recap|summary|summarize)\b/i.test(q);
      const recapOverview = recap ? [
        `Matched ${scope.length} saved recordings, including ${scope.filter(r => r.direction === 'in').length} incoming calls.`,
        ...scope.slice(0, 8).map(recording => {
          const hasText = transcribed.some(call => call.id === recording.id);
          const name = recording.contactName || (recording.direction === 'manual' ? 'Voice note' : 'Unknown contact');
          return `${new Date(recording.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ? ${name}${hasText ? '' : ' (no transcript)'}`;
        }),
        ...(scope.length > 8 ? [`Showing the first 8 of ${scope.length} recordings.`] : []),
      ].join('\n') : '';

      if (!transcribed.length) {
        return replyTo(recapOverview || 'No processed recordings match this request. Open a saved recording to turn it into text.');
      }

      const retrieved = answerQuestion(q, transcribed, 8).sources;
      const rawHits = !recap && retrieved.length ? retrieved : transcribed.slice(0, 8).map(c => ({
        callId: c.id,
        startedAt: c.startedAt,
        text: [c.summaryText, ...(c.ai?.keyPoints ?? []), c.transcript?.slice(0, 1000)].filter(Boolean).join('\n'),
      }));
      if (!rawHits.length) {
        return replyTo('No matching excerpts were found. Try a contact name, a keyword, or an exact date.');
      }
      const hits: Source[] = rawHits.map(h => {
        const c = calls.find(x => x.id === h.callId);
        return {
          callId: h.callId,
          startedAt: h.startedAt,
          label: `${recordingsById.get(h.callId)?.contactName ?? c?.title ?? 'Call'} · ${new Date(h.startedAt).toLocaleDateString()}`,
          text: h.text.slice(0, 1800),
        };
      });

      if (signal?.aborted) return;

      let fallbackNote = 'Enable AI tools and connect Gemini or Sarvam in Settings to get generated answers.';
      if (hasCloud) {
        setStatusText(answerProvider(settings) === 'google' ? 'Asking Google AI…' : 'Asking Sarvam…');
        try {
          const reply = await answerFrom(
            q,
            hits.map(h => ({ label: h.label, text: h.text })),
            settings,
          );
          return replyTo(recap ? `${recapOverview}\n\nSummary of ${hits.length} processed calls:\n${reply}` : reply, hits);
        } catch {
          fallbackNote = 'The selected AI service did not answer. Showing excerpts saved on this phone.';
        }
      }
      const fallback = hits.slice(0, 3).map((h, i) => `[${i + 1}] ${h.label}\n${h.text.slice(0, 260)}`).join('\n\n');
      return replyTo(`${recapOverview ? recapOverview + '\n\n' : ''}${fallback}\n\n${fallbackNote}`, hits.slice(0, 3));
    } catch (e: any) {
      if (!signal?.aborted && !scopedRequest.current?.signal.aborted) replyTo(`Error: ${e.message}`);
    } finally {
      scopedRequest.current = null;
      setBusy(false);
      setStatusText('');
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  const finishTurn = async (controller: AbortController, conversation: boolean) => {
    if (recording.current !== controller || !timer.current) return;
    clearTimer();
    setMicState('sending');
    let path: string | undefined;
    try {
      path = await CR.finishVoiceQuestion();
      const settings = await getSettings();
      const text = (await transcribeQuestion(path, settings, controller.signal)).trim();
      if (controller.signal.aborted) return;
      if (!text) throw new Error('DOT did not hear a question. Try speaking closer to the microphone.');
      const reply = await ask(text, controller.signal);
      if (reply && !controller.signal.aborted) {
        const duration = await speakAsDot(reply, settings, controller.signal);
        if (duration > 0) await new Promise<void>(resolve => setTimeout(resolve, duration + 250));
      }
    } catch (error) {
      if (!controller.signal.aborted) Alert.alert('Voice question unavailable', (error as Error).message);
    } finally {
      if (path) await RNFS.unlink(path).catch(() => {});
      if (recording.current === controller) {
        recording.current = null;
        await stopDotVoice();
        setMicState('idle');
      }
    }
  };

  const startMic = async (conversation: boolean) => {
    if (recording.current || busy) return;
    const controller = new AbortController();
    recording.current = controller;
    setMicState('starting');
    try {
      const settings = await getSettings();
      if (!cloudEnabled || !canUseSpeech(settings)) throw new Error('Enable AI tools and check Call Config in Settings.');
      const permission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
      permissionPrompt.current = true;
      const result = await PermissionsAndroid.request(permission).finally(() => { permissionPrompt.current = false; });
      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        Alert.alert('Microphone access needed', 'Allow microphone access to ask DOT a question.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]);
        return;
      }
      if (controller.signal.aborted) return;
      voice.current?.abort();
      await stopDotVoice();
      if (controller.signal.aborted) return;
      await CR.startVoiceQuestion();
      if (controller.signal.aborted) return;
      setLive(conversation);
      setMicState('listening');
      const started = Date.now();
      let lastSpeech = 0;
      timer.current = setInterval(async () => {
        const level = await CR.voiceQuestionLevel().catch(() => null);
        if (recording.current !== controller || !timer.current) return;
        if (level === null) {
          cancelMic();
          setLive(false);
          setMicState('idle');
          return;
        }
        const now = Date.now();
        if (level > 0.015) lastSpeech = now;
        if (conversation && lastSpeech && (now - lastSpeech > 2000 || now - started > 27_000)) {
          void finishTurn(controller, conversation);
        } else if (now - started > 28_000) {
          cancelMic();
          setLive(false);
          setMicState('idle');
          Alert.alert('Microphone stopped', 'Try a shorter question, then tap Send.');
        }
      }, 200);
    } catch (error) {
      if (!controller.signal.aborted) Alert.alert('Voice question unavailable', (error as Error).message);
    } finally {
      if (!timer.current && recording.current === controller) {
        recording.current = null;
        setMicState('idle');
      }
    }
  };

  const begin = (conversation: boolean) => {
    if (live && conversation) {
      cancelMic();
      setLive(false);
      setMicState('idle');
      return;
    }
    if (!conversation) {
      Alert.alert('Record a voice question?', 'Your speech provider transcribes the audio. You can review or edit the words before asking DOT.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Use microphone', onPress: () => { void startMic(false); } },
      ]);
      return;
    }
    Alert.alert('Start Live talk?', 'DOT sends each spoken question to your selected provider when you pause. With Sarvam connected, Sarvam generates the spoken reply.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Start', onPress: () => { void startMic(true); } },
    ]);
  };

  const canSend = !!draft.trim() && !busy && micState === 'idle';
  const sendQuestion = () => {
    if (!canSend) return;
    Keyboard.dismiss();
    setDraft('');
    void ask(draft);
  };

  return (
    <View style={[st.fill, { backgroundColor: p.bg }]}>
      <View style={st.headerWrap}>
        <Header title={selectedCall ? 'Ask this call' : 'Ask DOT'} subtitle={selectedCall?.displayName} onBack={onBack} BackIcon={ArrowLeft} />
      </View>

      <View style={st.fill}>
        <ScrollView
          ref={scroll}
          onScroll={fade.onScroll}
          scrollEventThrottle={16}
          style={st.fill}
          contentContainerStyle={[st.list, messages.length === 0 && st.emptyList]}
          keyboardShouldPersistTaps="handled"
        >
          {messages.length === 0 ? (
            <View style={st.empty}>
              <RecorderCharacter size={112} variant="ask" />
              <T v="title" style={st.centerText}>{selectedCall ? 'What happened on this call?' : 'Ask DOT'}</T>
              <T v="body" color={p.sub} style={st.intro}>
                {selectedCall ? 'Ask about an amount, a decision, or what someone said.' : 'Ask a question, search saved calls, or set a reminder.'}
              </T>
              <View style={st.prompts}>
                {(selectedCall ? ['What was agreed?', 'What are the next steps?', 'What amounts or dates were mentioned?'] : SUGGESTIONS).map(label => (
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    onPress={() => { if (!recording.current) void ask(label); }}
                    style={({ pressed }) => [st.badge, {
                      backgroundColor: pressed ? p.surfaceAlt : p.surface,
                      borderColor: p.line,
                    }]}
                  >
                    <T v="caption" color={p.text} style={st.centerText}>{label}</T>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            messages.map(m => {
              const isUser = m.role === 'user';
              return (
                <View key={m.id} style={[st.bubbleWrap, isUser ? st.right : st.left]}>
                  {!isUser ? <T v="label" color={p.primary} style={st.speaker}>DOT</T> : null}
                  <View
                    style={[
                      st.bubble,
                      isUser
                        ? { backgroundColor: p.primarySoft, borderTopRightRadius: radius.sm }
                        : { backgroundColor: p.surface, borderColor: p.line, borderWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.sm },
                    ]}
                  >
                    <T v="body" selectable>
                      {m.text}
                    </T>
                  </View>
                  {!isUser ? (
                    <Pressable accessibilityRole="button" disabled={micState !== 'idle'} onPress={() => speak(m.id, m.text)}
                      style={({ pressed }) => [st.voiceAction, { backgroundColor: pressed ? p.surfaceAlt : p.bg }]}>
                      {speaking === m.id ? <Square size={15} color={p.text} /> : <Volume2 size={16} color={p.text} />}
                      <T v="label">{speaking === m.id ? 'Stop playback' : 'Read aloud'}</T>
                    </Pressable>
                  ) : null}
                  {m.sources && m.sources.length > 0 ? (
                    <View style={st.sourceRow}>
                      <T v="caption" color={p.sub} style={st.sourceTitle}>{selectedCall ? 'FROM THIS CALL' : 'SAVED CALLS'}</T>
                      {m.sources.map((s, idx) => (
                        <Pressable
                          key={`${s.callId}-${idx}`}
                          accessibilityRole="button"
                          accessibilityLabel={s.offsetMs === undefined ? 'Open transcript' : `Play source at ${duration(s.offsetMs)}`}
                          onPress={() => {
                            if (selectedCall && s.offsetMs !== undefined) {
                              CR.play(s.callId, Math.min(s.offsetMs, selectedCall.durationMs), 1).catch(() => Alert.alert('Playback unavailable'));
                            } else onOpenCall(s.callId);
                          }}
                          style={[st.sourcePill, { backgroundColor: p.surfaceAlt, borderColor: p.line }]}
                        >
                          {selectedCall && s.offsetMs !== undefined ? <Play size={12} color={p.primary} /> : <AudioLines size={12} color={p.primary} />}
                          <View style={st.fill}>
                            <T v="label" color={p.primary} numberOfLines={1}>{s.label}</T>
                            {selectedCall ? <T v="caption" color={p.sub} numberOfLines={2}>{s.text}</T> : null}
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}

          {busy ? (
            <View style={[st.bubbleWrap, st.left]}>
              <View style={[st.bubble, { backgroundColor: p.surface, borderColor: p.line, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm }]}>
                <ActivityIndicator size="small" color={p.primary} />
                <T v="caption" color={p.sub}>{statusText}</T>
              </View>
            </View>
          ) : null}
        </ScrollView>
        <ScrollFade opacity={fade.opacity} />
      </View>

      <View style={[st.composerWrap, { backgroundColor: p.bg, paddingBottom: selectedCall ? space.xxl + space.md : metrics.dockInset }]}>
        {selectedCall && player.id === selectedCall.id && player.state === 'playing' ? (
          <Pressable accessibilityRole="button" onPress={() => CR.playerStop().catch(() => {})} style={st.voiceAction}>
            <Square size={15} color={p.text} /><T v="label">Stop playback</T>
          </Pressable>
        ) : null}
        <View style={[st.composer, { backgroundColor: p.surface, borderColor: p.line }]}>
          <Input value={draft} onChangeText={setDraft}
            placeholder={micState === 'listening' ? 'Listening…' : micState === 'sending' ? 'Transcribing…' : selectedCall ? 'Ask about this call' : 'Type a question'}
            accessibilityLabel="Question" editable={micState === 'idle' && !busy} maxLength={1000}
            returnKeyType="send" onSubmitEditing={sendQuestion} style={st.questionInput} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={micState === 'listening' ? 'Finish speaking' : live ? 'Next question' : 'Voice question'}
            style={({ pressed }) => [st.composerButton, (pressed || micState === 'listening') && { backgroundColor: micState === 'listening' ? p.recSoft : p.surfaceAlt }]}
            disabled={busy || micState === 'starting' || micState === 'sending'}
            onPress={() => {
              Keyboard.dismiss();
              if (micState === 'listening' && recording.current) void finishTurn(recording.current, live);
              else if (live) void startMic(true);
              else begin(false);
            }}
          >
            <Mic size={20} color={micState === 'listening' ? p.rec : busy || micState === 'sending' ? p.faint : p.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={live ? 'End talk' : micState !== 'idle' ? 'Cancel voice question' : 'Live talk'}
            style={({ pressed }) => [st.composerButton, (pressed || live) && { backgroundColor: p.primarySoft }]}
            disabled={busy && micState === 'idle' && !live}
            onPress={() => {
              Keyboard.dismiss();
              if (micState !== 'idle' && !live) {
                cancelMic();
                setMicState('idle');
              } else begin(true);
            }}
          >
            {live || micState !== 'idle' ? <Square size={17} color={p.primary} /> : <AudioLines size={21} color={busy ? p.faint : p.text} />}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Send question"
            disabled={!canSend}
            style={({ pressed }) => [st.composerButton, { backgroundColor: canSend ? p.action : p.surfaceAlt, opacity: pressed ? 0.8 : 1 }]}
            onPress={sendQuestion}>
            <ArrowUp size={19} color={canSend ? p.onPrimary : p.faint} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1 },
  headerWrap: { paddingHorizontal: space.lg },
  list: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.lg, paddingBottom: space.xl },
  emptyList: { flexGrow: 1 },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingBottom: space.xl },
  centerText: { textAlign: 'center' },
  intro: { textAlign: 'center', maxWidth: 290 },
  prompts: { alignItems: 'center', gap: space.sm, width: '100%', paddingTop: space.sm },
  badge: {
    minHeight: 44, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm,
    borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth,
  },
  bubbleWrap: { gap: space.sm, maxWidth: '90%' },
  right: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  left: { alignSelf: 'stretch', alignItems: 'flex-start', maxWidth: '100%' },
  speaker: { marginStart: space.xs },
  bubble: { paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.lg },
  voiceAction: { minHeight: 44, paddingHorizontal: space.sm, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md },
  sourceRow: { alignSelf: 'stretch', gap: space.xs },
  sourceTitle: { marginStart: space.xs, marginBottom: space.xs },
  sourcePill: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  composerWrap: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.md, gap: space.sm },
  questionInput: { flex: 1, minWidth: 0, minHeight: 48, borderWidth: 0, backgroundColor: 'transparent', paddingHorizontal: space.sm },
  composerButton: { width: 48, height: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  composer: {
    flexDirection: 'row', alignItems: 'center', minHeight: 56, borderRadius: radius.xl,
    borderWidth: 1, padding: space.xs,
  },
});
