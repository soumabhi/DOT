export function reminderFields(phrase: string, anchor = new Date()): { date: string; time: string } {
  phrase = phrase.replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x966))
    .replace(/[୦-୯]/g, digit => String(digit.charCodeAt(0) - 0xb66))
    .replace(/(?:सुबह|subah)\s*(\d{1,2})(?:\s*(?:बजे|baje))?/gi, '$1 am')
    .replace(/(?:दोपहर|शाम|रात|dopahar|shaam|raat)\s*(\d{1,2})(?:\s*(?:बजे|baje))?/gi, '$1 pm');
  const exactDates = Array.from(phrase.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g), match => match[0]);
  const today = /\b(today|aaj)\b|आज|ଆଜି/i.test(phrase);
  const tomorrow = /\b(tomorrow|kal)\b|कल|ଆସନ୍ତାକାଲି/i.test(phrase);
  const relative = new Date(anchor);
  if (tomorrow) relative.setDate(relative.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = exactDates.length === 1 ? exactDates[0] :
    !exactDates.length && today !== tomorrow
      ? `${relative.getFullYear()}-${pad(relative.getMonth() + 1)}-${pad(relative.getDate())}`
      : '';
  const times = Array.from(phrase.matchAll(/\b(\d{1,2}):(\d{2})(?:\s*([ap]m))?\b|\b(\d{1,2})\s*([ap]m)\b|\b(noon|midnight)\b/gi));
  if (times.length !== 1) return { date, time: '' };
  const [, hours, minutes, marker, bareHour, bareMarker, named] = times[0];
  if (named) return { date, time: named.toLowerCase() === 'noon' ? '12:00' : '00:00' };
  const hour = Number(hours ?? bareHour);
  const minute = Number(minutes ?? 0);
  const meridiem = (marker ?? bareMarker)?.toLowerCase();
  if (minute > 59 || (meridiem ? hour < 1 || hour > 12 : hour > 23)) return { date, time: '' };
  // An unqualified 1-12 can refer to either half of the day.
  if (!meridiem && hour >= 1 && hour <= 12) return { date, time: '' };
  const resolved = meridiem ? hour % 12 + (meridiem === 'pm' ? 12 : 0) : hour;
  return { date, time: `${pad(resolved)}:${pad(minute)}` };
}
