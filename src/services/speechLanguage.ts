export type SpeechLanguage = 'hi' | 'or' | 'en';
type Evidence = 'detected' | 'mixed' | 'uncertain' | 'manual';

export type SpeechRoute = { language: SpeechLanguage; evidence: Evidence };

const languages = { hindi: 'hi', odia: 'or', english: 'en' } as const;

export function chooseSpeechRoute(windows: ReadonlyArray<Record<string, number>>): SpeechRoute {
  const votes = { hi: 0, or: 0, en: 0 };
  for (const scores of windows) {
    // Compare with all supported labels, so unrelated languages cannot look certain.
    const ranked = Object.entries(scores).filter(([, score]) => Number.isFinite(score))
      .sort(([, left], [, right]) => right - left);
    const [first, next] = ranked;
    if (!first || first[1] < 0.8 || first[1] - (next?.[1] ?? 0) < 0.2) continue;
    const language = languages[first[0] as keyof typeof languages];
    if (language) votes[language]++;
  }
  if (votes.hi && votes.or) {
    return { language: votes.or > votes.hi ? 'or' : 'hi', evidence: 'mixed' };
  }
  // Keep the Indic model when English is also present. Both models recognize their
  // main language mixed with English, while an English hint can suppress the Indic speech.
  if (votes.or) return { language: 'or', evidence: 'detected' };
  if (votes.hi) return { language: 'hi', evidence: 'detected' };
  if (votes.en && votes.en * 2 > windows.length) return { language: 'en', evidence: 'detected' };
  return { language: 'hi', evidence: 'uncertain' };
}

export function speechRouteLabel(route: SpeechRoute) {
  const model = route.language === 'or' ? 'Shruti Odia' : 'Shruti Hindi';
  if (route.evidence === 'uncertain') return `${model} · Language uncertain`;
  if (route.evidence === 'mixed') return `${model} · Hindi and Odia detected`;
  if (route.language === 'en') return `${model} · English`;
  return model;
}
