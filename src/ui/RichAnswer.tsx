import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { radius, space, useTheme } from './theme';

const THINKING_STEPS = [
  'Searching calls…',
  'Reading summaries…',
  'Asking DOT…',
  'Preparing answer…',
];

function cleanCitations(raw: string): string {
  return raw
    .replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/^(?:Answers?|Summary|Title)\s*:\s*/gim, '')
    .trim();
}

function renderInline(line: string, textColor: string, subColor: string) {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > last) {
      parts.push(<Text key={key++}>{line.slice(last, match.index)}</Text>);
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <Text key={key++} style={[st.bold, { color: textColor }]}>
          {token.slice(2, -2)}
        </Text>,
      );
    } else {
      parts.push(
        <Text key={key++} style={[st.italic, { color: subColor }]}>
          {token.slice(1, -1)}
        </Text>,
      );
    }
    last = match.index + token.length;
  }
  if (last < line.length) {
    parts.push(<Text key={key++}>{line.slice(last)}</Text>);
  }
  return parts;
}

export function RichAnswer({ text }: { text: string }) {
  const p = useTheme();
  const lines = cleanCitations(text)
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  return (
    <View style={st.wrap}>
      {lines.map((line, i) => {
        const bulletMatch = line.match(/^(?:•|-|\*|\d+\.)\s+(.+)$/);
        if (bulletMatch) {
          return (
            <View key={i} style={st.bulletRow}>
              <View style={[st.dot, { backgroundColor: p.text }]} />
              <Text selectable style={[st.body, st.bulletText, { color: p.text }]}>
                {renderInline(bulletMatch[1], p.text, p.sub)}
              </Text>
            </View>
          );
        }
        const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
        if (headingMatch) {
          return (
            <Text key={i} selectable style={[st.heading, { color: p.text }]}>
              {headingMatch[1].replace(/\*\*/g, '')}
            </Text>
          );
        }
        return (
          <Text key={i} selectable style={[st.body, { color: p.text }]}>
            {renderInline(line, p.text, p.sub)}
          </Text>
        );
      })}
    </View>
  );
}

export function ThinkingTicker({ statusText }: { statusText?: string }) {
  const p = useTheme();
  const [idx, setIdx] = useState(0);
  const slide = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const pulse = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.35, duration: 750, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  useEffect(() => {
    const interval = setInterval(() => {
      Animated.parallel([
        Animated.timing(fade, { toValue: 0, duration: 150, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
        Animated.timing(slide, { toValue: -7, duration: 150, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
      ]).start(() => {
        setIdx(prev => (prev + 1) % THINKING_STEPS.length);
        slide.setValue(8);
        Animated.parallel([
          Animated.timing(fade, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          Animated.timing(slide, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        ]).start();
      });
    }, 1650);
    return () => clearInterval(interval);
  }, [fade, slide]);

  const label = idx === 0 && statusText?.trim() ? statusText : THINKING_STEPS[idx];

  return (
    <View style={[st.tickerPill, { backgroundColor: p.surface, borderColor: p.line }]}>
      <Animated.View style={[st.pulseDot, { backgroundColor: p.text, opacity: pulse }]} />
      <View style={st.tickerClip}>
        <Animated.Text
          numberOfLines={1}
          style={[
            st.tickerText,
            { color: p.sub, opacity: fade, transform: [{ translateY: slide }] },
          ]}
        >
          {label}
        </Animated.Text>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { gap: 8 },
  body: { fontSize: 15.5, lineHeight: 23, fontWeight: '400' },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  heading: { fontSize: 13.5, lineHeight: 20, fontWeight: '700', letterSpacing: 0.3, marginTop: 4 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingRight: 4 },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 9, opacity: 0.72 },
  bulletText: { flex: 1 },
  tickerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pulseDot: { width: 7, height: 7, borderRadius: 4 },
  tickerClip: { overflow: 'hidden', height: 22, justifyContent: 'center' },
  tickerText: { fontSize: 14, lineHeight: 20, fontWeight: '500', letterSpacing: 0.1 },
});
