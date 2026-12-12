import { NativeModules } from 'react-native';

export type Reminder = {
  id: string;
  title: string;
  dueAt: number;
  meetingAt: number | null;
  recordingId: string | null;
  exact: boolean;
  state: 'pending' | 'fired' | 'missed';
};

export type ReminderDraft = Pick<Reminder, 'recordingId'> & { title: string; phrase?: string; referenceTime?: number; date?: string; time?: string; meeting?: boolean };

type Capabilities = { exact: boolean; notifications: boolean };
const bridge = NativeModules.DotReminders as {
  list(): Promise<string>;
  capabilities(): Promise<string>;
  save(id: string | null, title: string, dueAt: number, recordingId: string | null, exact: boolean, meetingAt: number): Promise<string>;
  done(id: string): Promise<boolean>;
  openExactSettings(): Promise<boolean>;
  openNotificationSettings(): Promise<boolean>;
  consumeLaunch(): Promise<boolean>;
};

export const Reminders = {
  list: async (): Promise<Reminder[]> => JSON.parse(await bridge.list()),
  capabilities: async (): Promise<Capabilities> => JSON.parse(await bridge.capabilities()),
  save: async (id: string | null, title: string, dueAt: number, recordingId: string | null, exact: boolean, meetingAt: number | null = null): Promise<Capabilities> =>
    JSON.parse(await bridge.save(id, title, dueAt, recordingId, exact, meetingAt ?? 0)),
  done: (id: string) => bridge.done(id),
  openExactSettings: () => bridge.openExactSettings(),
  openNotificationSettings: () => bridge.openNotificationSettings(),
  consumeLaunch: () => bridge.consumeLaunch(),
};
