import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Image, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Ellipse, Path } from 'react-native-svg';

const body = require('./assets/solo-recorder.png');

type CharacterMotion = 'welcome' | 'recordings' | 'ask' | 'dock';

function move(value: Animated.Value, toValue: number, duration: number) {
  return Animated.timing(value, {
    toValue, duration, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false,
  });
}

export default function RecorderCharacter({ size = 44, variant, decorative = false }: { size?: number; variant: CharacterMotion; decorative?: boolean }) {
  const lift = useRef(new Animated.Value(0)).current;
  const lids = useRef(new Animated.Value(0)).current;
  const drift = useRef(new Animated.Value(0)).current;
  const [motion, setMotion] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const bounce = useRef<Animated.CompositeAnimation | null>(null);
  const hasGreeted = useRef(false);

  useEffect(() => {
    let live = true;
    const applyPreference = (reduce: boolean) => {
      if (live) setMotion(!reduce);
    };
    AccessibilityInfo.isReduceMotionEnabled().then(applyPreference).catch(() => {});
    const preference = AccessibilityInfo.addEventListener('reduceMotionChanged', applyPreference);
    const appState = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => {
      live = false;
      preference.remove();
      appState.remove();
    };
  }, []);

  useEffect(() => {
    lift.setValue(0);
    lids.setValue(0);
    drift.setValue(0);
    if (!motion || !foreground) return;

    const blink = () => Animated.sequence([
      move(lids, 1, 85),
      Animated.delay(55),
      move(lids, 0, 135),
    ]);
    const idle = variant === 'recordings' ? Animated.loop(Animated.sequence([
      Animated.delay(1900),
      move(drift, 1, 1400),
      move(drift, 0, 1600),
      Animated.delay(3300),
    ])) : variant === 'dock' ? Animated.loop(Animated.sequence([
      Animated.delay(1750),
      blink(),
      Animated.delay(4800),
    ])) : variant === 'ask' ? Animated.loop(Animated.sequence([
      Animated.delay(3300),
      blink(),
      Animated.delay(5000),
    ])) : null;
    idle?.start();
    return () => {
      idle?.stop();
      bounce.current?.stop();
      bounce.current = null;
    };
  }, [drift, foreground, lift, lids, motion, variant]);

  const greet = useCallback(() => {
    if (!motion || !foreground) return;
    bounce.current?.stop();
    const animation = Animated.sequence([
      move(lift, -0.18, 80),
      move(lift, 1, 155),
      move(lift, -0.13, 195),
      move(lift, 0, 125),
    ]);
    bounce.current = animation;
    animation.start(() => {
      if (bounce.current === animation) bounce.current = null;
    });
  }, [foreground, lift, motion]);

  useEffect(() => {
    if (variant !== 'welcome' || !motion || !foreground || hasGreeted.current) return;
    const delay = setTimeout(() => {
      hasGreeted.current = true;
      greet();
    }, 220);
    return () => clearTimeout(delay);
  }, [foreground, greet, motion, variant]);

  const art = (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          transform: [
            { translateY: Animated.add(
              lift.interpolate({ inputRange: [-0.18, 0, 1], outputRange: [size * 0.012, 0, -size * 0.075] }),
              Animated.multiply(drift, -size * 0.045),
            ) },
            { scale: lift.interpolate({ inputRange: [-0.18, 0, 1], outputRange: [0.985, 1, 1.012] }) },
          ],
        },
      ]}
    >
      <Image accessible={false} source={body} resizeMode="contain" style={styles.art} />
      <Animated.View style={[styles.art, { opacity: lids }]}>
        <Svg width="100%" height="100%" viewBox="0 0 288 263">
          {variant !== 'ask' ? (
            <>
              <Ellipse cx={119} cy={129} rx={16} ry={24} fill="#D2D1D2" />
              <Path d="M108 129Q119 140 130 128" stroke="#393939" strokeWidth={3.5} strokeLinecap="round" fill="none" />
            </>
          ) : null}
          <Ellipse cx={207} cy={122} rx={15} ry={24} fill="#D8D8D9" />
          <Path d="M197 122Q207 132 217 121" stroke="#393939" strokeWidth={3.5} strokeLinecap="round" fill="none" />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
  const bounds = { width: size, height: size };
  if (decorative) {
    return <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={bounds}>{art}</View>;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Wave to Dot"
      accessibilityState={{ disabled: !motion }}
      disabled={!motion}
      onPress={greet}
      style={bounds}
    >
      {art}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  art: { position: 'absolute', width: '100%', height: '100%' },
});
