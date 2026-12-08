import React, { useEffect, useRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Check, ChevronRight, type LucideIcon } from 'lucide-react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { avatarColor, metrics, radius, space, type, useTheme } from './theme';

export function T({
  v = 'body',
  color,
  style,
  children,
  numberOfLines,
  selectable,
}: {
  v?: keyof typeof type;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: React.ReactNode;
  numberOfLines?: number;
  selectable?: boolean;
}) {
  const p = useTheme();
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      style={[type[v], { color: color ?? p.text }, style]}
    >
      {children}
    </Text>
  );
}

export function useScrollFade() {
  const offset = useRef(new Animated.Value(0)).current;
  return {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.setValue(event.nativeEvent.contentOffset.y);
    },
    opacity: offset.interpolate({ inputRange: [0, metrics.fadeHeight], outputRange: [0, 1], extrapolate: 'clamp' }),
    toolbar: offset.interpolate({ inputRange: [38, 82], outputRange: [0, 1], extrapolate: 'clamp' }),
  };
}

export function ScrollFade({ opacity, color }: { opacity: Animated.AnimatedInterpolation<number>; color?: string }) {
  const p = useTheme();
  return (
    <Animated.View pointerEvents="none" accessible={false} style={[s.scrollFade, { opacity }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="scrollFade" x1="0" y1="0" x2="0%" y2="100%">
            <Stop offset="0" stopColor={color ?? p.bg} stopOpacity={1} />
            <Stop offset="0.45" stopColor={color ?? p.bg} stopOpacity={0.55} />
            <Stop offset="1" stopColor={color ?? p.bg} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#scrollFade)" />
      </Svg>
    </Animated.View>
  );
}

export function DockBackdrop() {
  const p = useTheme();
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={s.dockBackdrop}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="dockEdge" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={p.bg} stopOpacity={0} />
            <Stop offset="35%" stopColor={p.bg} stopOpacity={0.22} />
            <Stop offset="73%" stopColor={p.bg} stopOpacity={0.79} />
            <Stop offset="100%" stopColor={p.bg} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#dockEdge)" />
      </Svg>
    </View>
  );
}

export function GlassSurface({ corner = radius.xl }: { corner?: number }) {
  const p = useTheme();
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[s.glassSurface, { borderRadius: corner }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="glassMaterial" x1="0%" y1="0%" x2="75%" y2="100%">
            <Stop offset="0%" stopColor={p.dockTint} stopOpacity={0.92} />
            <Stop offset="52%" stopColor={p.dockTint} stopOpacity={0.62} />
            <Stop offset="100%" stopColor={p.dockTint} stopOpacity={0.84} />
          </LinearGradient>
          <LinearGradient id="glassHighlight" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={p.controlGlint} stopOpacity={p.dark ? 0.38 : 0.96} />
            <Stop offset="45%" stopColor={p.controlGlint} stopOpacity={0} />
            <Stop offset="100%" stopColor={p.controlRim} stopOpacity={p.dark ? 0.35 : 0.55} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" rx={corner} fill="url(#glassMaterial)" />
        <Rect width="100%" height="100%" rx={corner} fill="none" stroke="url(#glassHighlight)" strokeWidth={1.3} />
      </Svg>
    </View>
  );
}

export function Squircle({ color }: { color: string }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 48 48">
        <Path fill={color} d="M24 0C45 0 48 3 48 24S45 48 24 48 0 45 0 24 3 0 24 0Z" />
      </Svg>
    </View>
  );
}

export function ScrollToolbar({ title, opacity }: { title: string; opacity: Animated.AnimatedInterpolation<number> }) {
  const p = useTheme();
  return (
    <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={[
      s.scrollToolbar,
      {
        opacity,
        transform: [
          { translateY: opacity.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) },
          { scale: opacity.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) },
        ],
      },
    ]}>
      <View style={[s.toolbarGlass, { backgroundColor: p.glass, borderColor: p.glassEdge }]}>
        <T v="label">{title}</T>
      </View>
    </Animated.View>
  );
}

export function Screen({
  children,
  scroll = true,
  padded = true,
  center = false,
  scrollTitle,
  bottomInset = space.xxl,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
  center?: boolean;
  scrollTitle?: string;
  bottomInset?: number;
}) {
  const p = useTheme();
  const fade = useScrollFade();
  const style = { paddingHorizontal: padded ? space.lg : 0, paddingBottom: bottomInset };
  if (!scroll) return <View style={[s.fill, { backgroundColor: p.bg }, style]}>{children}</View>;
  return (
    <View style={[s.fill, { backgroundColor: p.bg }]}>
      <ScrollView
        contentContainerStyle={[style, s.screenContent, center && s.centerContent]}
        keyboardShouldPersistTaps="handled"
        onScroll={fade.onScroll}
        scrollEventThrottle={16}
      >
        {children}
      </ScrollView>
      <ScrollFade opacity={fade.opacity} />
      {scrollTitle ? <ScrollToolbar title={scrollTitle} opacity={fade.toolbar} /> : null}
    </View>
  );
}

export function Header({
  title,
  subtitle,
  right,
  onBack,
  BackIcon,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  onBack?: () => void;
  BackIcon?: LucideIcon;
}) {
  const p = useTheme();
  return (
    <View style={s.header}>
      {onBack && BackIcon ? (
        <IconButton Icon={BackIcon} onPress={onBack} label="Back" size={23} outlined />
      ) : null}
      <View style={{ flex: 1 }}>
        <T v="display" numberOfLines={1}>
          {title}
        </T>
        {subtitle ? (
          <T v="caption" color={p.sub} style={{ marginTop: 2 }}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function Card({
  children,
  style,
  onPress,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
}) {
  const p = useTheme();
  const base = [s.card, { backgroundColor: p.surface, borderColor: p.line }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: p.surfaceAlt }}
      style={({ pressed }) => [base, pressed && { opacity: 0.92 }]}
    >
      {children}
    </Pressable>
  );
}

export function Section({ title, children, footer, fieldGroup }: {
  title?: string;
  children: React.ReactNode;
  footer?: string;
  fieldGroup?: boolean;
}) {
  const p = useTheme();
  return (
    <View style={s.section}>
      {title ? (
        <T v="heading" color={p.text} style={s.sectionTitle}>
          {title}
        </T>
      ) : null}
      <View style={[s.group, { backgroundColor: p.surface, borderColor: p.line }]}>
        {React.Children.toArray(children).filter(Boolean).map((c, i, arr) => (
          <View key={i}>
            {c}
            {i < arr.length - 1 ? <View style={[s.sep, fieldGroup && s.fieldSeparator, { backgroundColor: p.line }]} /> : null}
          </View>
        ))}
      </View>
      {footer ? (
        <T v="caption" color={p.faint} style={{ marginHorizontal: space.xs }}>
          {footer}
        </T>
      ) : null}
    </View>
  );
}

export function Row({
  Icon,
  iconColor,
  title,
  subtitle,
  value,
  onPress,
  right,
  danger,
  checked,
}: {
  Icon?: LucideIcon;
  iconColor?: string;
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  right?: React.ReactNode;
  danger?: boolean;
  checked?: boolean;
}) {
  const p = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessible={checked !== undefined ? true : undefined}
      accessibilityRole={checked !== undefined ? 'switch' : onPress ? 'button' : undefined}
      accessibilityLabel={checked !== undefined ? title : undefined}
      accessibilityHint={checked !== undefined ? subtitle : undefined}
      accessibilityState={checked !== undefined ? { checked, disabled: !onPress } : undefined}
      android_ripple={onPress ? { color: p.surfaceAlt } : undefined}
      style={s.row}
    >
      {Icon ? (
        <View style={[s.rowIcon, { backgroundColor: (iconColor ?? p.primary) + '1F' }]}>
          <Icon size={18} color={iconColor ?? p.primary} strokeWidth={2.2} />
        </View>
      ) : null}
      <View style={s.rowText}>
        <T v="heading" color={danger ? p.rec : p.text} style={{ fontWeight: '500' }}>
          {title}
        </T>
        {subtitle ? (
          <T v="caption" color={p.sub}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {value ? (
        <T v="body" color={p.sub} style={s.rowValue} numberOfLines={1}>
          {value}
        </T>
      ) : null}
      {right}
      {onPress && !right ? <ChevronRight size={18} color={p.faint} /> : null}
    </Pressable>
  );
}

export function ToggleRow(props: {
  Icon?: LucideIcon;
  iconColor?: string;
  title: string;
  subtitle?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const p = useTheme();
  return (
    <Row
      Icon={props.Icon}
      iconColor={props.iconColor}
      title={props.title}
      subtitle={props.subtitle}
      checked={props.value}
      onPress={props.disabled ? undefined : () => props.onChange(!props.value)}
      right={
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
          <Switch value={props.value} disabled={props.disabled}
            trackColor={{ false: p.line, true: p.dark ? p.waveform : p.primary }}
            thumbColor={p.dark ? p.text : p.surface} />
        </View>
      }
    />
  );
}

export function Segmented<V extends string | number>({
  value,
  options,
  onChange,
}: {
  value: V;
  options: { value: V; label: string; disabled?: boolean }[];
  onChange: (v: V) => void;
}) {
  const p = useTheme();
  return (
    <View style={[s.segment, { backgroundColor: p.surfaceAlt }]}>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Pressable key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: active, disabled: !!option.disabled }}
            disabled={option.disabled}
            onPress={() => { if (!active) onChange(option.value); }}
            style={({ pressed }) => [
              s.segmentItem,
              { borderColor: active ? p.line : 'transparent' },
              active && { backgroundColor: p.elevated },
              (pressed || option.disabled) && s.mutedControl,
            ]}>
            <T v="label" color={active ? p.text : p.sub} style={s.segmentLabel}>{option.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
  Icon,
  tone,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  Icon?: LucideIcon;
  tone?: string;
}) {
  const p = useTheme();
  const color = active ? tone ?? p.primary : p.sub;
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={onPress ? { selected: !!active } : undefined}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        s.chip,
        { backgroundColor: active ? p.primarySoft : p.surface, borderColor: active ? color : p.line },
        pressed && s.mutedControl,
      ]}
    >
      {Icon ? <Icon size={14} color={color} strokeWidth={2.2} /> : null}
      <T v="label" color={color}>{label}</T>
    </Pressable>
  );
}

export function Badge({ label, tone }: { label: string; tone?: string }) {
  const p = useTheme();
  const c = tone ?? p.sub;
  return (
    <View style={[s.badge, { backgroundColor: c + '1A' }]}>
      <T v="caption" color={c} style={{ fontWeight: '600' }}>
        {label}
      </T>
    </View>
  );
}

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const p = useTheme();
  const { bg, fg } = avatarColor(name, p);
  const initials =
    name
      .replace(/[^A-Za-zऀ-ൿ ]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0])
      .join('')
      .toUpperCase() || '#';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: fg, fontWeight: '700', fontSize: size * 0.38 }}>{initials}</Text>
    </View>
  );
}

export function IconButton({
  Icon,
  onPress,
  label,
  color,
  size = metrics.glyph,
  filled,
  bg,
  outlined,
}: {
  Icon: LucideIcon;
  onPress: () => void;
  label: string;
  color?: string;
  size?: number;
  filled?: boolean;
  bg?: string;
  outlined?: boolean;
}) {
  const p = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      android_ripple={{ color: p.surfaceAlt, borderless: true, radius: 24 }}
      style={[s.iconBtn, outlined && { backgroundColor: p.surface, borderColor: p.line, borderWidth: 1, overflow: 'hidden' }]}
    >
      {outlined ? null : <Squircle color={bg ?? p.surfaceAlt} />}
      <Icon size={size} color={color ?? p.text} fill={filled ? color ?? p.text : 'transparent'} strokeWidth={2} />
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  Icon,
  kind = 'primary',
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  Icon?: LucideIcon;
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const p = useTheme();
  const bg = { primary: p.action, secondary: p.primarySoft, danger: p.rec, ghost: 'transparent' }[kind];
  const fg = kind === 'primary' ? p.onPrimary : kind === 'danger' ? (p.dark ? p.bg : p.onPrimary) : p.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: p.ripple }}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.9 : 1 }, style]}
    >
      {Icon ? <Icon size={18} color={fg} strokeWidth={2.2} /> : null}
      <T v="heading" color={fg}>
        {title}
      </T>
    </Pressable>
  );
}

export function Input(props: React.ComponentProps<typeof TextInput>) {
  const p = useTheme();
  return (
    <TextInput
      placeholderTextColor={p.faint}
      {...props}
      selectionColor={p.primary}
      style={[s.input, { backgroundColor: p.surface, borderColor: p.line, color: p.text }, props.style]}
    />
  );
}

/** Bottom sheet for picking one option. */
export function PickerSheet<V extends string | number>({
  visible,
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: { value: V; label: string; hint?: string; disabled?: boolean }[];
  value: V;
  onPick: (v: V) => void;
  onClose: () => void;
}) {
  const p = useTheme();
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      {options.map(o => (
        <Pressable
          key={String(o.value)}
          accessibilityRole="radio"
          accessibilityState={{ checked: o.value === value, disabled: !!o.disabled }}
          disabled={o.disabled}
          onPress={() => {
            onPick(o.value);
            onClose();
          }}
          android_ripple={{ color: p.surfaceAlt }}
          style={[s.row, { opacity: o.disabled ? 0.4 : 1 }]}
        >
          <View style={{ flex: 1 }}>
            <T v="heading" style={{ fontWeight: '500' }}>
              {o.label}
            </T>
            {o.hint ? (
              <T v="caption" color={p.sub}>
                {o.hint}
              </T>
            ) : null}
          </View>
          {o.value === value ? <Check size={20} color={p.primary} strokeWidth={2.6} /> : null}
        </Pressable>
      ))}
    </Sheet>
  );
}

export function Sheet({
  visible,
  onClose,
  title,
  horizontalInset,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  horizontalInset?: number;
  children: React.ReactNode;
}) {
  const p = useTheme();
  const insets = useSafeAreaInsets();
  const fade = useScrollFade();
  const progress = useRef(new Animated.Value(0)).current;
  const reduceMotion = useRef(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (mounted) reduceMotion.current = enabled;
    }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      reduceMotion.current = enabled;
      if (enabled) {
        progress.stopAnimation();
        progress.setValue(1);
      }
    });
    return () => {
      mounted = false;
      subscription.remove();
      progress.stopAnimation();
    };
  }, [progress]);
  useEffect(() => {
    if (!visible) {
      progress.stopAnimation();
      progress.setValue(0);
    }
  }, [visible, progress]);
  const reveal = () => {
    if (reduceMotion.current) {
      progress.setValue(1);
      return;
    }
    Animated.timing(progress, {
      toValue: 1,
      duration: 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  };
  return (
    <Modal visible={visible} transparent animationType="none" onShow={reveal} onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: p.overlay, opacity: progress }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss sheet" />
      </Animated.View>
      <Animated.View style={[s.sheet, {
        backgroundColor: p.elevated,
        borderColor: p.glassEdge,
        paddingBottom: Math.max(space.lg, insets.bottom),
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }],
      }]}>
        <View style={[s.grabber, { backgroundColor: p.line }]} />
        {title ? (
          <T v="title" style={{ paddingStart: (horizontalInset ?? space.lg) + insets.left,
            paddingEnd: (horizontalInset ?? space.lg) + insets.right, paddingBottom: space.sm }}>
            {title}
          </T>
        ) : null}
        <View style={s.sheetBody}>
          <ScrollView keyboardShouldPersistTaps="handled" onScroll={fade.onScroll} scrollEventThrottle={16}
            contentContainerStyle={horizontalInset === undefined ? undefined : {
              paddingLeft: horizontalInset + insets.left, paddingRight: horizontalInset + insets.right,
            }}>
            {children}
          </ScrollView>
          <ScrollFade opacity={fade.opacity} color={p.elevated} />
        </View>
      </Animated.View>
    </Modal>
  );
}

export function Empty({ Icon, title, text, action }: { Icon: LucideIcon; title: string; text: string; action?: React.ReactNode }) {
  const p = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: 56, paddingHorizontal: space.xl, gap: space.md }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: p.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={32} color={p.primary} strokeWidth={1.8} />
      </View>
      <T v="title">{title}</T>
      <T v="body" color={p.sub} style={{ textAlign: 'center' }}>
        {text}
      </T>
      {action}
    </View>
  );
}

/** Pulsing dot used for live recording. */
export function PulseDot({ color, size = 10 }: { color: string; size?: number }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(a, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(a, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [a]);
  return (
    <View style={{ width: size * 2.4, height: size * 2.4, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={{
          position: 'absolute',
          width: size * 2.4,
          height: size * 2.4,
          borderRadius: size * 1.2,
          backgroundColor: color,
          opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
          transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }],
        }}
      />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/** Horizontal level bar 0..1. */
export function Meter({ level, color, label }: { level: number; color: string; label: string }) {
  const p = useTheme();
  const w = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    // Perceptual scaling: speech RMS sits around 0.02–0.3.
    const v = Math.min(1, Math.sqrt(level) * 1.6);
    Animated.timing(w, { toValue: v, duration: 110, useNativeDriver: false }).start();
  }, [level, w]);
  return (
    <View style={{ gap: 6 }}>
      <T v="caption" color={p.sub}>
        {label}
      </T>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: p.surfaceAlt, overflow: 'hidden' }}>
        <Animated.View
          style={{
            height: 8,
            borderRadius: 4,
            backgroundColor: color,
            width: w.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
          }}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  centerContent: { flexGrow: 1, justifyContent: 'center', paddingTop: space.xxl },
  screenContent: { gap: space.lg },
  scrollToolbar: { position: 'absolute', top: 0, left: 0, right: 0 },
  toolbarGlass: { alignSelf: 'center', marginTop: space.sm, minHeight: 36, justifyContent: 'center', paddingHorizontal: space.xl, paddingVertical: space.sm, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, elevation: 2 },
  dockBackdrop: { position: 'absolute', bottom: 0, left: 0, right: 0, height: metrics.dockFade },
  glassSurface: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: radius.xl, overflow: 'hidden' },
  scrollFade: { position: 'absolute', top: 0, left: 0, right: 0, height: metrics.fadeHeight },
  sheetBody: { maxHeight: 520, flexShrink: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.xl, paddingBottom: space.sm },
  card: { borderRadius: radius.lg, padding: space.lg, borderWidth: StyleSheet.hairlineWidth, gap: space.sm },
  group: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  section: { gap: space.sm },
  sectionTitle: { marginHorizontal: space.xs },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: space.lg + 38 + space.md, marginRight: space.lg },
  fieldSeparator: { marginLeft: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 62 },
  rowIcon: { width: 38, height: 38, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, minWidth: 0, gap: space.xs },
  rowValue: { maxWidth: '39%', flexShrink: 1, textAlign: 'right' },
  segment: { flexDirection: 'row', borderRadius: radius.md, padding: space.xs, gap: space.xs },
  segmentItem: {
    flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center',
    paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.md - space.xs,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segmentLabel: { textAlign: 'center', letterSpacing: 0 },
  mutedControl: { opacity: 0.68 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 8,
    minHeight: 36, borderRadius: radius.pill, borderWidth: 1,
  },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  iconBtn: { width: metrics.tap, height: metrics.tap, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm,
    paddingHorizontal: space.lg, paddingVertical: 12, minHeight: metrics.tap, borderRadius: radius.md, overflow: 'hidden',
  },
  input: { minHeight: metrics.tap, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 15 },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '86%', borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, paddingBottom: space.xl,
  },
  grabber: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginVertical: space.md },
});
