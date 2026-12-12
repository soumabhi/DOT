import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext } from 'react';

export type UiPrefs = {
  theme: 'system' | 'light' | 'dark';
  aiEnabled: boolean;
  appLock: boolean;
  onboarded: boolean;
  promptedForRecorderPermissions: boolean;
};

export const DEFAULT_UI: UiPrefs = { theme: 'light', aiEnabled: true, appLock: false, onboarded: false, promptedForRecorderPermissions: false };
const KEY = 'ui.v1';

export async function loadUi(): Promise<UiPrefs> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? { ...DEFAULT_UI, ...JSON.parse(raw) } : DEFAULT_UI;
}

export async function saveUi(p: UiPrefs): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(p));
}

export const UiContext = createContext<{ prefs: UiPrefs; set: (patch: Partial<UiPrefs>) => void }>({
  prefs: DEFAULT_UI,
  set: () => {},
});
export const useUi = () => useContext(UiContext);
