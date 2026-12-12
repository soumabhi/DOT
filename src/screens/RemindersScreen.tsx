import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, PermissionsAndroid, Platform, StyleSheet, View } from 'react-native';
import { ArrowLeft, Bell, CalendarPlus } from 'lucide-react-native';
import { Reminders, type Reminder, type ReminderDraft } from '../native/Reminders';
import { Button, Card, Header, Input, Screen, Section, Segmented, T, ToggleRow } from '../ui/components';
import { meetingAlertTime, parseReminderTime, reminderFields } from '../services/reminderFields';
import { space, useTheme } from '../ui/theme';

const pad = (value: number) => String(value).padStart(2, '0');
const dateInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const timeInput = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

export default function RemindersScreen({ draft, onBack, onRecording }: {
  draft?: ReminderDraft;
  onBack: () => void;
  onRecording: (id: string) => void;
}) {
  const p = useTheme();
  const [items, setItems] = useState<Reminder[]>([]);
  const [capabilities, setCapabilities] = useState<{ exact: boolean; notifications: boolean }>();
  const [editing, setEditing] = useState(!!draft);
  const [id, setId] = useState<string | null>(null);
  const [recording, setRecording] = useState<string | null>(draft?.recordingId ?? null);
  const [title, setTitle] = useState(draft?.title ?? '');
  const [suggestion] = useState(() => reminderFields(draft?.phrase ?? '', new Date(draft?.referenceTime ?? Date.now())));
  const [day, setDay] = useState(draft?.date ?? suggestion.date);
  const [time, setTime] = useState(draft?.time ?? suggestion.time);
  const [meeting, setMeeting] = useState(!!draft?.meeting);
  const [lead, setLead] = useState<0 | 2 | 5>(draft?.meeting ? 5 : 0);
  const [exact, setExact] = useState(!!draft?.meeting);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [saved, flags] = await Promise.all([Reminders.list(), Reminders.capabilities()]);
    setItems(saved);
    setCapabilities(flags);
  }, []);
  useEffect(() => {
    const load = () => refresh().catch(() => Alert.alert('Reminders unavailable', 'Try reopening DOT.'));
    load();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') load(); });
    const timer = setInterval(() => refresh().catch(() => {}), 5000);
    return () => { sub.remove(); clearInterval(timer); };
  }, [refresh]);

  const edit = (item?: Reminder) => {
    const date = item ? new Date(item.meetingAt ?? item.dueAt) : null;
    setId(item?.id ?? null);
    setRecording(item?.recordingId ?? null);
    setTitle(item?.title ?? '');
    setDay(date ? dateInput(date) : '');
    setTime(date ? timeInput(date) : '');
    setExact(item?.exact ?? false);
    setMeeting(item?.meetingAt != null);
    const savedLead = item?.meetingAt == null ? 0 : (item.meetingAt - item.dueAt) / 60000;
    setLead(savedLead === 2 || savedLead === 5 ? savedLead : 0);
    setEditing(true);
  };

  const meetingTime = meeting ? parseReminderTime(day.trim(), time.trim()) : null;
  const alertTime = meeting ? meetingAlertTime(day.trim(), time.trim(), lead) : null;

  const store = async () => {
    if (busy) return;
    const dueAt = meeting ? alertTime : parseReminderTime(day.trim(), time.trim());
    if (!title.trim() || dueAt === null || dueAt <= Date.now()) {
      Alert.alert('Check your reminder', 'Enter a title, a future date (YYYY-MM-DD), and a time in 24-hour format (HH:MM).');
      return;
    }
    setBusy(true);
    try {
      const result = await Reminders.save(id, title, dueAt, recording, exact, meetingTime);
      setEditing(false);
      await refresh();
      if (!result.notifications) Alert.alert('Saved, notifications are off', 'Enable DOT notifications to receive future reminders.');
      else if (exact && !result.exact) Alert.alert('Saved with approximate timing', 'Enable exact alarms in Android settings for precise alerts.');
    } catch (e) {
      Alert.alert('Could not complete reminder', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const enableNotifications = async () => {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (result === PermissionsAndroid.RESULTS.GRANTED) { await refresh(); return; }
    }
    await Reminders.openNotificationSettings();
  };

  return (
    <Screen scrollTitle="Reminders">
      <Header title="Reminders" onBack={onBack} BackIcon={ArrowLeft} />
      {capabilities?.notifications === false ? (
        <Card>
          <T v="body">Enable notifications to get reminded when DOT is closed.</T>
          <Button title="Enable notifications" kind="secondary" Icon={Bell} onPress={() => enableNotifications().catch(() => {})} />
        </Card>
      ) : null}
      {editing ? (
        <Card style={s.form}>
          <T v="title">{id ? 'Edit reminder' : 'New reminder'}</T>
          {recording ? <T v="caption" color={p.sub}>Linked to a saved recording. Check the date and time before saving.</T> : null}
          <Input accessibilityLabel="Reminder title" placeholder="What should DOT remind you about?" value={title} onChangeText={setTitle} maxLength={200} />
          <View style={s.actions}>
            <Button title="Today" kind="secondary" onPress={() => setDay(dateInput(new Date()))} />
            <Button title="Tomorrow" kind="secondary" onPress={() => {
              const tomorrow = new Date();
              tomorrow.setDate(tomorrow.getDate() + 1);
              setDay(dateInput(tomorrow));
            }} />
          </View>
          <View style={s.fields}>
            <Input accessibilityLabel="Date" placeholder="YYYY-MM-DD" value={day} onChangeText={setDay} style={s.field} />
            <Input accessibilityLabel="Local time" placeholder="HH:MM (24-hour)" value={time} onChangeText={setTime} style={s.field} />
          </View>
          <ToggleRow title="Meeting reminder" subtitle="Get an alert at the start or a few minutes early"
            value={meeting} onChange={enabled => {
              setMeeting(enabled);
              setLead(enabled ? 5 : 0);
              if (enabled) setExact(true);
            }} />
          {meeting ? (
            <>
              <T v="label">Notify me</T>
              <Segmented value={lead} options={[
                { value: 0, label: 'At start' }, { value: 2, label: '2 min before' }, { value: 5, label: '5 min before' },
              ]} onChange={setLead} />
              {meetingTime !== null && alertTime !== null ? (
                <T v="caption" color={p.sub}>Meeting {new Date(meetingTime).toLocaleString()} ? Alert {new Date(alertTime).toLocaleString()}</T>
              ) : null}
            </>
          ) : null}
          <Section>
            <ToggleRow title="Precise alert" subtitle="Uses Android exact alarms when allowed" value={exact} onChange={setExact} />
          </Section>
          {exact && capabilities?.exact === false ? (
            <Button title="Allow precise alerts" kind="secondary" onPress={() => Reminders.openExactSettings().catch(() => {})} />
          ) : null}
          <Button title="Save reminder" disabled={busy} onPress={store} />
          <Button title="Cancel" disabled={busy} kind="ghost" onPress={() => setEditing(false)} />
        </Card>
      ) : <Button title="Add reminder" Icon={CalendarPlus} onPress={() => edit()} />}
      <T v="heading">Your reminders</T>
      {!items.length ? <T v="body" color={p.sub}>No reminders yet.</T> : null}
      {items.map(item => (
        <Card key={item.id}>
          <T v="heading">{item.title}</T>
          {item.meetingAt != null ? <T v="caption" color={p.sub}>Meeting {new Date(item.meetingAt).toLocaleString()}</T> : null}
          <T v="caption" color={p.sub}>{new Date(item.dueAt).toLocaleString()} · {
            item.state === 'missed' ? 'Notification unavailable' : item.state === 'fired' ? 'Due' :
              item.dueAt <= Date.now() ? 'Overdue' : 'Scheduled'
          }</T>
          <View style={s.actions}>
            <Button title="Edit" kind="secondary" onPress={() => edit(item)} />
            <Button title="Done" kind="ghost" onPress={() => Reminders.done(item.id).then(refresh).catch(() => Alert.alert('Could not finish reminder'))} />
            {item.recordingId ? <Button title="Open call" kind="ghost" onPress={() => onRecording(item.recordingId!)} /> : null}
          </View>
        </Card>
      ))}
    </Screen>
  );
}

const s = StyleSheet.create({
  form: { gap: space.md },
  fields: { flexDirection: 'row', gap: space.sm },
  field: { flex: 1, minWidth: 0 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
});
