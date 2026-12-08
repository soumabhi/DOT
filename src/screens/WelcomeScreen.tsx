import React from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { ArrowRight } from 'lucide-react-native';
import { Button, T } from '../ui/components';
import RecorderCharacter from '../ui/RecorderCharacter';
import { metrics, space, useTheme } from '../ui/theme';

export default function WelcomeScreen({ onContinue }: { onContinue: () => void }) {
  const p = useTheme();
  const { height, width } = useWindowDimensions();
  const mascotSize = Math.min(164, width * 0.46, height * 0.25);

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <View style={s.main}>
        <RecorderCharacter size={mascotSize} variant="welcome" />
        <View style={s.copy}>
          <T v="display" style={s.centerText}>Meet Dot</T>
          <T v="body" color={p.sub} style={s.centerText}>
            Save calls and voice notes in one place.
          </T>
        </View>
      </View>
      <View style={s.footer}>
        <Button title="Open recordings" Icon={ArrowRight} onPress={onContinue} style={s.action} />
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: space.xl, paddingVertical: space.xl, gap: space.xl },
  main: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: space.xxl },
  copy: { alignItems: 'center', gap: space.sm },
  centerText: { textAlign: 'center' },
  footer: { width: '100%', maxWidth: 360, alignSelf: 'center' },
  action: { minHeight: metrics.primaryTap },
});
