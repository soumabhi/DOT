import React, { useState } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import { useTheme } from './theme';

/** Bar waveform with played/unplayed colouring; tap or drag to seek. */
export default function Waveform({
  peaks,
  progress,
  onSeek,
  height = 72,
}: {
  peaks: number[];
  progress: number;
  onSeek: (fraction: number) => void;
  height?: number;
}) {
  const p = useTheme();
  const [width, setWidth] = useState(1);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? progress;
  const bars = peaks.length ? peaks : new Array(80).fill(0.05);

  const frac = (e: GestureResponderEvent) => Math.min(1, Math.max(0, e.nativeEvent.locationX / width));

  return (
    <View
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={e => setDrag(frac(e))}
      onResponderMove={e => setDrag(frac(e))}
      onResponderRelease={e => {
        onSeek(frac(e));
        setDrag(null);
      }}
      style={{ height, flexDirection: 'row', alignItems: 'center', gap: 2 }}
    >
      {bars.map((v, i) => {
        const played = i / bars.length <= shown;
        const h = Math.max(3, Math.min(1, v) * height);
        return (
          <View
            key={i}
            style={{
              flex: 1,
              height: h,
              borderRadius: 2,
              backgroundColor: played ? p.primary : p.waveform,
            }}
          />
        );
      })}
    </View>
  );
}
