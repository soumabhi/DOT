import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { Button, T } from './components';
import { radius, space, useTheme } from './theme';

export function TermsModal({ visible, onAccept }: { visible: boolean; onAccept: () => void }) {
  const p = useTheme();
  const [checked, setChecked] = useState(false);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.line }]}>
          <T v="heading">Terms &amp; Services</T>
          <T v="caption" color={p.faint}>Please review and accept once before using DOT.</T>
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            <T v="body" color={p.sub}>
              1. <T v="label">Recording &amp; Notice Responsibility:</T> Recording phone calls and informing participants is solely your responsibility (or your organization&apos;s) under applicable local, telecom, and privacy laws.
            </T>
            <T v="body" color={p.sub}>
              2. <T v="label">Default Recording Notice:</T> DOT enables the start-of-call Recording Notice by default. You may adjust or turn off this toggle anytime in Settings → Recording notice at your own discretion.
            </T>
            <T v="body" color={p.sub}>
              3. <T v="label">No Liability:</T> DOT and its developers provide this software as a productivity tool only and carry zero liability for unauthorized recordings, regulatory/DBT/DRX claims, or user-configured settings.
            </T>
            <T v="body" color={p.sub}>
              4. <T v="label">Privacy &amp; Encryption:</T> Individual mode keeps all audio and transcripts on your phone. Team mode encrypts synced call data end-to-end with your workspace key so only your workspace can read it.
            </T>
          </ScrollView>

          <Pressable
            onPress={() => setChecked(v => !v)}
            style={[styles.checkRow, { borderColor: p.line, backgroundColor: p.bg }]}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
          >
            <View
              style={[
                styles.box,
                {
                  borderColor: checked ? p.primary : p.faint,
                  backgroundColor: checked ? p.primary : 'transparent',
                },
              ]}
            >
              {checked ? <Check size={14} color={p.onPrimary} strokeWidth={3} /> : null}
            </View>
            <T v="caption" style={styles.checkText}>
              I accept the Terms &amp; Services and take full responsibility for call recording &amp; participant notices.
            </T>
          </Pressable>

          <Button title="Accept & Continue" kind="primary" disabled={!checked} onPress={onAccept} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: space.lg,
  },
  card: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
    maxHeight: '85%',
  },
  body: { maxHeight: 280 },
  bodyContent: { gap: space.sm, paddingVertical: space.xs },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  box: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkText: { flex: 1 },
});
