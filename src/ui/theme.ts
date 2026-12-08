import { createContext, useContext } from 'react';

export type Palette = {
  dark: boolean;
  bg: string;
  glass: string;
  glassEdge: string;
  controlRim: string;
  controlGlint: string;
  dockTint: string;
  surface: string;
  console: string;
  surfaceAlt: string;
  elevated: string;
  line: string;
  waveform: string;
  text: string;
  sub: string;
  faint: string;
  primary: string;
  action: string;
  ripple: string;
  primarySoft: string;
  accent: string;
  accentSoft: string;
  onPrimary: string;
  rec: string;
  recSoft: string;
  incoming: string;
  outgoing: string;
  warn: string;
  warnSoft: string;
  ok: string;
  okSoft: string;
  star: string;
  overlay: string;
};

export const light: Palette = {
  dark: false,
  bg: '#F8F8F8',
  glass: 'rgba(255,255,255,0.92)',
  glassEdge: '#FFFFFF',
  controlRim: '#D6D7E0',
  controlGlint: '#FFFFFF',
  dockTint: '#FFFFFF',
  surface: '#FFFFFF',
  console: '#F0EFF5',
  surfaceAlt: '#EFEFF0',
  elevated: '#FFFFFF',
  line: '#E3E3E5',
  waveform: '#B5B5B9',
  text: '#161618',
  sub: '#525257',
  faint: '#66666B',
  primary: '#212123',
  action: '#19191B',
  ripple: 'rgba(32,32,34,0.10)',
  primarySoft: '#EDEDEF',
  accent: '#28282C',
  accentSoft: '#EEEEF0',
  onPrimary: '#FFFFFF',
  rec: '#AD253F',
  recSoft: '#F5E9EB',
  incoming: '#46464B',
  outgoing: '#46464B',
  warn: '#615247',
  warnSoft: '#F1ECE8',
  ok: '#3B4942',
  okSoft: '#EBEEEC',
  star: '#525252',
  overlay: 'rgba(20,20,22,0.38)',
};

export const dark: Palette = {
  dark: true,
  bg: '#151516',
  glass: 'rgba(36,36,38,0.92)',
  glassEdge: '#454549',
  controlRim: '#515462',
  controlGlint: '#9396AA',
  dockTint: '#303034',
  surface: '#202022',
  console: '#282631',
  surfaceAlt: '#2D2D30',
  elevated: '#242426',
  line: '#37373A',
  waveform: '#626266',
  text: '#F4F4F5',
  sub: '#C2C2C6',
  faint: '#A3A3AA',
  primary: '#EFEFF0',
  action: '#EEEEEF',
  ripple: 'rgba(255,255,255,0.13)',
  primarySoft: '#303032',
  accent: '#EFEFF0',
  accentSoft: '#343438',
  onPrimary: '#171719',
  rec: '#FF8096',
  recSoft: '#38242A',
  incoming: '#CECED2',
  outgoing: '#CECED2',
  warn: '#E0C8B0',
  warnSoft: '#392F28',
  ok: '#CED9D3',
  okSoft: '#303834',
  star: '#DDDDDF',
  overlay: 'rgba(0,0,0,0.64)',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 10, md: 16, lg: 22, xl: 30, pill: 999 };
export const metrics = { tap: 48, primaryTap: 54, fadeHeight: 32, dockSlot: 60, dockFade: 108, dockInset: 92, glyph: 18 };
export const type = {
  display: { fontSize: 34, fontWeight: '700' as const, letterSpacing: -1.2 },
  title: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.45 },
  heading: { fontSize: 16, fontWeight: '600' as const },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' as const },
  label: { fontSize: 13, fontWeight: '600' as const, letterSpacing: 0.2 },
  caption: { fontSize: 12, fontWeight: '500' as const },
  mono: { fontSize: 12, fontFamily: 'monospace' },
};

export const ThemeContext = createContext<Palette>(light);
export const useTheme = () => useContext(ThemeContext);

/** Stable pastel avatar colour from a string. */
export function avatarColor(seed: string, p: Palette): { bg: string; fg: string } {
  const tint = Array.from(seed).reduce((value, char) => (value + char.charCodeAt(0)) % 4, 0);
  const lightTints = ['#E9E9EB', '#EEEEF0', '#E2E2E5', '#F2F2F3'];
  const darkTints = ['#38383B', '#323235', '#414145', '#2D2D30'];
  return { bg: (p.dark ? darkTints : lightTints)[tint], fg: p.text };
}
