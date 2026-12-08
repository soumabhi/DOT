import React, { useState } from 'react';
import { Alert, Linking, View } from 'react-native';
import { Lock, Mail, MessageCircle, Phone } from 'lucide-react-native';
import { activate, checkLicense, type LicenseState } from '../services/license';
import { saveSettings } from '../services/storage';
import { Button, Card, Input, Screen, T } from '../ui/components';
import { space, useTheme } from '../ui/theme';

/** Shown instead of the app when the licence is missing, revoked or the app was tampered with. */
export default function LockScreen({ state, onUnlocked }: { state: LicenseState; onUnlocked: (s: LicenseState) => void }) {
  const p = useTheme();
  const [key, setKey] = useState(state.licenseKey ?? '');
  const [busy, setBusy] = useState(false);
  const activation = state.status === 'UNACTIVATED';

  const run = async (fn: () => Promise<LicenseState>) => {
    setBusy(true);
    try {
      const s = await fn();
      if (s.status === 'ACTIVE' || s.status === 'WARNING') onUnlocked(s);
      else Alert.alert('Still locked', s.message ?? 'The licence is not active.');
    } catch (e: any) {
      Alert.alert('Licence', e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen center>
      <Card style={{ padding: space.xl, gap: space.lg }}>
        <View style={{ alignSelf: 'center', width: 76, height: 76, borderRadius: 38, backgroundColor: p.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
          <Lock size={34} color={p.primary} />
        </View>
        <T v="title" style={{ textAlign: 'center', fontSize: 24 }}>{activation ? 'Activate Call Recorder' : 'Access suspended'}</T>
        <T v="body" color={p.sub} style={{ textAlign: 'center' }}>
          {state.message ?? (activation ? 'Enter the licence key you received. The app will be bound to this phone.' : 'This app has been locked by the provider.')}
        </T>
        {activation ? (
          <>
            <Input value={key} onChangeText={setKey} placeholder="RECA-XXXXXXXXXXXX" autoCapitalize="characters" autoCorrect={false} />
            <Button
              title={busy ? 'Activating…' : 'Activate'}
              disabled={busy || !key.trim()}
              onPress={() => run(async () => { await saveSettings({ licenseKey: key.trim() }); return activate(key); })}
            />
          </>
        ) : (
          <Button title={busy ? 'Checking…' : 'Check again'} disabled={busy} onPress={() => run(() => checkLicense(true))} />
        )}
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.sm }}>
          {state.supportPhone ? <Button title="Call" Icon={Phone} kind="secondary" onPress={() => Linking.openURL(`tel:${state.supportPhone}`)} /> : null}
          {state.supportPhone ? (
            <Button title="WhatsApp" Icon={MessageCircle} kind="secondary" onPress={() => Linking.openURL(`https://wa.me/${state.supportPhone!.replace(/\D/g, '')}`)} />
          ) : null}
          {state.supportEmail ? <Button title="Email" Icon={Mail} kind="secondary" onPress={() => Linking.openURL(`mailto:${state.supportEmail}`)} /> : null}
        </View>
      </Card>
    </Screen>
  );
}
