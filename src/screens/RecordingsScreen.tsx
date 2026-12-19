import { listCalls } from '../services/storage';
import { onCallUpdated, onQueueUpdated, type QueueSnapshot } from '../services/pipeline';
import { removeRecordings } from '../services/removeRecordings';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, SectionList, StyleSheet, View } from 'react-native';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Check,
  Mic,
  Pause,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Star,
  Trash2,
  Upload,
  X,
  AudioLines,
} from 'lucide-react-native';
import { CR, useLive, useRecordings, type Live, type RecorderConfig, type Recording, type Status } from '../native/CallRecorder';
import { Avatar, Badge, Button, Chip, Empty, Header, IconButton, Input, Meter, PulseDot, ScrollFade, T, Card, useScrollFade } from '../ui/components';
import RecorderCharacter from '../ui/RecorderCharacter';
import { dayLabel, duration, MODE_LABEL, time } from '../ui/format';
import { metrics, radius, space, useTheme } from '../ui/theme';

type Filter = 'all' | 'in' | 'out' | 'starred';

function LiveCard({ live }: { live: NonNullable<Live> }) {
  const p = useTheme();
  const who = live.name ?? live.number ?? (live.direction === 'manual' ? 'Voice note' : 'Current call');
  if (!live.recording) {
    return (
      <View style={[st.live, { backgroundColor: p.surface, borderColor: p.line }]}>
        <View style={st.liveTop}>
          <View style={{ flex: 1 }}>
            <T v="label" color={p.sub}>{live.waitingForAnswer ? 'WAITING FOR ANSWER' : 'CALL IN PROGRESS'}</T>
            <T v="title" numberOfLines={1}>{who}</T>
          </View>
          <Button title="Record call" Icon={Mic} kind="danger" onPress={() => CR.recordNow()} />
        </View>
      </View>
    );
  }
  return (
    <View style={[st.live, { backgroundColor: p.recSoft, borderColor: p.rec + '55' }]}>
      <View style={st.liveTop}>
        {live.paused ? <Pause size={18} color={p.rec} /> : <PulseDot color={p.rec} />}
        <View style={{ flex: 1 }}>
          <T v="label" color={p.rec}>{live.paused ? 'PAUSED' : 'RECORDING'}</T>
          <T v="title" numberOfLines={1}>{who}</T>
        </View>
        <T v="display" style={{ fontVariant: ['tabular-nums'], fontSize: 26 }}>{duration(live.elapsedMs)}</T>
      </View>
      <View style={{ gap: space.sm }}>
        {live.inCall && live.captureMode !== 'mixed' ? (
          <>
            <Meter level={live.paused ? 0 : live.levelYou} color={p.outgoing} label="You" />
            <Meter level={live.paused ? 0 : live.levelCaller} color={p.incoming} label="Caller" />
          </>
        ) : (
          <Meter level={live.paused ? 0 : live.levelYou} color={p.rec} label={live.inCall ? 'Call audio' : 'Microphone'} />
        )}
      </View>
      <View style={[st.row, { justifyContent: 'space-between' }]}>
        <T v="caption" color={p.sub}>
          {MODE_LABEL[live.captureMode ?? ''] ?? live.captureMode} · {live.codec} · {Math.round(live.sampleRate / 1000)} kHz
        </T>
      </View>
      <View style={st.row}>
        <Button
          title={live.paused ? 'Resume' : 'Pause'}
          Icon={live.paused ? Play : Pause}
          kind="secondary"
          onPress={() => (live.paused ? CR.resume() : CR.pause())}
          style={{ flex: 1 }}
        />
        <Button title="Stop & save" Icon={Square} kind="danger" onPress={() => CR.stopNow()} style={{ flex: 1.3 }} />
        <IconButton
          Icon={Trash2}
          label="Discard"
          color={p.rec}
          onPress={() =>
            Alert.alert('Discard recording?', 'This recording will not be saved.', [
              { text: 'Keep', style: 'cancel' },
              { text: 'Discard', style: 'destructive', onPress: () => CR.discard() },
            ])
          }
        />
      </View>
    </View>
  );
}

function RecordingRow({
  r,
  selected,
  selecting,
  onPress,
  onLongPress,
}: {
  r: Recording;
  selected: boolean;
  selecting: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const p = useTheme();
  const DirIcon = r.direction === 'in' ? ArrowDownLeft : r.direction === 'out' ? ArrowUpRight : Mic;
  const dirColor = r.direction === 'in' ? p.incoming : r.direction === 'out' ? p.outgoing : p.sub;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      android_ripple={{ color: p.surfaceAlt }}
      style={[st.item, selected && { backgroundColor: p.primarySoft }]}
    >
      {selecting ? (
        <View style={[st.check, { borderColor: selected ? p.primary : p.faint, backgroundColor: selected ? p.action : 'transparent' }]}>
          {selected ? <Check size={16} color={p.onPrimary} strokeWidth={3} /> : null}
        </View>
      ) : (
        <Avatar name={r.displayName} />
      )}
      <View style={{ flex: 1, gap: 3 }}>
        <View style={st.row}>
          <T v="heading" numberOfLines={1} style={{ flexShrink: 1 }}>{r.displayName}</T>
          {r.starred ? <Star size={14} color={p.star} fill={p.star} /> : null}
        </View>
        <View style={st.row}>
          <DirIcon size={14} color={dirColor} strokeWidth={2.4} />
          <T v="caption" color={p.sub}>
            {time(r.startedAt)}
            {r.contactName && r.number ? `  ·  ${r.number}` : ''}
          </T>
          {r.oneSided ? <Badge label="1 side" tone={p.warn} /> : null}
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        <T v="label" style={{ fontVariant: ['tabular-nums'] }}>{duration(r.durationMs)}</T>
        <T v="caption" color={p.faint}>{r.codec.replace('_', '-').toUpperCase()}</T>
      </View>
    </Pressable>
  );
}

export default function RecordingsScreen({
  status,
  onOpen,
  onSetup,
  onSettings,
  onReminders,
}: {
  status: Status | null;
  onOpen: (id: string) => void;
  onSetup: () => void;
  onSettings: () => void;
  onReminders: () => void;
}) {
  const p = useTheme();
  const live = useLive();
  const [items, , loading] = useRecordings();
  const [config, setConfig] = useState<RecorderConfig | null>(null);
  useEffect(() => {
    let active = true;
    CR.getConfig().then(value => {
      if (active) setConfig(value);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selecting = selected.size > 0;
  const [callText, setCallText] = useState<Map<string, string[]>>(new Map());
  const [queueSnap, setQueueSnap] = useState<QueueSnapshot>({ activeId: null, queuedIds: [] });
  useEffect(() => onQueueUpdated(setQueueSnap), []);

  useEffect(() => {
    if (!searching) return;
    let current = true;
    let revision = 0;
    const load = async () => {
      const request = ++revision;
      const calls = await listCalls().catch(() => null);
      if (!calls || !current || request !== revision) return;
      setCallText(new Map(calls.map(call => [
        call.id,
        [call.transcript, call.summaryText, call.ai?.cleanedTranscript, ...(call.ai?.keyPoints ?? [])]
          .flatMap(text => text ? [text.toLowerCase()] : []),
      ])));
    };
    void load();
    const unsubscribe = onCallUpdated(() => void load());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [searching]);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = items.filter(r => {
      if (filter === 'in' && r.direction !== 'in') return false;
      if (filter === 'out' && r.direction !== 'out') return false;
      if (filter === 'starred' && !r.starred) return false;
      if (!q) return true;
      return [r.displayName, r.number, r.note, ...(r.tags ?? [])].some(x => x?.toLowerCase().includes(q)) ||
        !!callText.get(r.id)?.some(text => text.includes(q));
    });
    const groups = new Map<string, Recording[]>();
    for (const r of filtered) {
      const k = dayLabel(r.startedAt);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    return [...groups.entries()].map(([title, data]) => ({ title, data }));
  }, [items, query, filter, callText]);

  const phoneAllowed = status?.permissions.READ_PHONE_STATE && status?.permissions.READ_CALL_LOG;
  const ready = status?.ready && phoneAllowed;
  const canRecordNote = ready && status?.permissions.RECORD_AUDIO;
  const starting = status?.step === 'WORKING';
  const automatic = config?.recordMode === 'auto' && (config.autoIncoming || config.autoOutgoing);
  const callMode = !config ? 'View call recording settings' : automatic
    ? config.autoIncoming && config.autoOutgoing
      ? 'Incoming and outgoing calls record automatically.'
      : config.autoIncoming ? 'Incoming calls record automatically.' : 'Outgoing calls record automatically.'
    : 'Use Record call when a call is in progress.';

  const toggle = (id: string) =>
    setSelected(prev => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const deleteSelected = () =>
    Alert.alert(`Delete ${selected.size} recording${selected.size > 1 ? 's' : ''}?`, 'They will be removed from this phone. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await removeRecordings([...selected]);
          setSelected(new Set());
        },
      },
    ]);

  const exportSelected = async () => {
    let n = 0;
    for (const id of selected) {
      try {
        await CR.exportToMusic(id);
        n++;
      } catch {}
    }
    setSelected(new Set());
    Alert.alert('Saved', `${n} recording${n === 1 ? '' : 's'} saved to Music/CallRecorder.`);
  };

  const fade = useScrollFade();
  const toolbar = (
    <View style={st.gutter}>
      {selecting ? (
        <View style={[st.row, { paddingTop: space.lg, paddingBottom: space.xs }]}>
          <IconButton Icon={X} label="Cancel" onPress={() => setSelected(new Set())} />
          <T v="title" style={{ flex: 1 }}>{selected.size} selected</T>
          <IconButton Icon={Upload} label="Save to Music" onPress={exportSelected} />
          <IconButton Icon={Trash2} label="Delete" color={p.rec} onPress={deleteSelected} />
        </View>
      ) : (
        <Header
          title="Recordings"
          right={
            <View style={st.row}>
              <IconButton Icon={Bell} label="Open reminders" onPress={onReminders} />
              <IconButton Icon={searching ? X : Search} label={searching ? 'Close search' : 'Search'} onPress={() => { setSearching(!searching); setQuery(''); }} />
            </View>
          }
        />
      )}

    </View>
  );

  const libraryHeader = (
    <View style={st.libraryHeader}>
      {!selecting && !searching && !live ? (
        <Card style={[st.console, { backgroundColor: p.console, borderColor: p.line }]}>
          <View style={st.consoleTop}>
            <View style={st.consoleText}>
              <View style={st.row}>
                {ready ? <ShieldCheck size={16} color={p.ok} /> : <ShieldAlert size={16} color={p.warn} />}
                <T v="label" color={ready ? p.ok : p.sub}>{ready ? 'Recorder ready' : starting ? 'Starting recorder' : status ? 'Recorder offline' : 'Checking recorder'}</T>
              </View>
              <T v="title">{ready ? 'Call recording' : 'Get ready to record'}</T>
              <T v="caption" color={p.sub}>{ready ? callMode : status?.ready ? 'Review phone permissions in setup to record calls.' : 'Open setup to start or restart the call recorder.'}</T>
            </View>
            <View style={[st.mascotStage, { backgroundColor: p.surface }]}>
              <RecorderCharacter size={84} variant="recordings" />
            </View>
          </View>
          <Button
            title={canRecordNote ? 'Record voice note' : 'Open recorder setup'}
            Icon={canRecordNote ? Mic : ShieldAlert}
            disabled={!status}
            onPress={canRecordNote ? () => CR.recordVoiceNote() : onSetup}
            style={st.primaryAction}
          />
          {ready ? (
            <View style={st.quickLinks}>
              <Button title="Call settings" kind="ghost" onPress={onSettings} style={st.quickLink} />
            </View>
          ) : (
            <Button title="Record voice note" Icon={Mic} kind="secondary" onPress={status?.permissions.RECORD_AUDIO ? () => CR.recordVoiceNote() : onSetup} />
          )}
        </Card>
      ) : null}

      {searching ? (
        <Input autoFocus accessibilityLabel="Search recordings and transcripts" placeholder="Search calls or transcript text" value={query} onChangeText={setQuery} />
      ) : null}

      {queueSnap.activeId ? (
        <Card style={{ paddingVertical: space.sm, paddingHorizontal: space.md }}>
          <T v="caption" color={p.primary}>
            {`Transcribing on phone${queueSnap.queuedIds.length ? ` · ${queueSnap.queuedIds.length} queued` : ''}…`}
          </T>
        </Card>
      ) : null}

      <View style={st.libraryLabel}>
        <T v="heading">Saved recordings</T>
        {items.length ? <T v="caption" color={p.sub}>{items.length}</T> : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.filters} style={st.filterWindow}>
        <Chip label="All" active={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip label="Incoming" Icon={ArrowDownLeft} tone={p.incoming} active={filter === 'in'} onPress={() => setFilter('in')} />
        <Chip label="Outgoing" Icon={ArrowUpRight} tone={p.outgoing} active={filter === 'out'} onPress={() => setFilter('out')} />
        <Chip label="Starred" Icon={Star} tone={p.star} active={filter === 'starred'} onPress={() => setFilter('starred')} />
      </ScrollView>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      {toolbar}
      {live ? <View style={st.liveDock}><LiveCard live={live} /></View> : null}
      <View style={st.list}>
        <SectionList
          sections={sections}
          keyExtractor={r => r.id}
          ListHeaderComponent={libraryHeader}
          stickySectionHeadersEnabled={false}
          onScroll={fade.onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={st.listContent}
          renderSectionHeader={({ section }) => (
            <T v="label" color={p.sub} style={{ paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm }}>
              {section.title.toUpperCase()}
            </T>
          )}
          renderItem={({ item }) => (
            <RecordingRow
              r={item}
              selecting={selecting}
              selected={selected.has(item.id)}
              onPress={() => (selecting ? toggle(item.id) : onOpen(item.id))}
              onLongPress={() => toggle(item.id)}
            />
          )}
          ListEmptyComponent={
            loading ? null : (
              <Empty
                Icon={AudioLines}
                title={query || filter !== 'all' ? 'Nothing found' : 'No recordings yet'}
                text={
                  query || filter !== 'all'
                    ? 'Try a different search or filter.'
                    : 'Saved calls and voice notes will appear here.'
                }
              />
            )
          }
        />
        <ScrollFade opacity={fade.opacity} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  gutter: { paddingHorizontal: space.lg },
  list: { flex: 1 },
  listContent: { paddingBottom: metrics.dockInset },
  libraryHeader: { gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm },
  console: { gap: space.md },
  consoleTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  consoleText: { flex: 1, gap: space.xs },
  mascotStage: { width: 92, height: 92, borderRadius: radius.xl, alignItems: 'center', justifyContent: 'center' },
  primaryAction: { minHeight: metrics.primaryTap },
  quickLinks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  quickLink: { paddingHorizontal: space.sm },
  libraryLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm },
  filters: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg },
  filterWindow: { marginHorizontal: -space.lg },
  liveDock: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.md, marginHorizontal: space.lg, marginBottom: space.sm, borderRadius: radius.lg },
  check: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  live: { borderRadius: radius.lg, borderWidth: 1, padding: space.lg, gap: space.md },
  liveTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
