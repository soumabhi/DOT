export function reminderFields(phrase: string, anchor = new Date()): { date: string; time: string } {
  const spokenHours: Record<string, number> = {
    ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6,
    saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12,
    'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पाँच': 5, 'पांच': 5, 'छह': 6,
    'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'ग्यारह': 11, 'बारह': 12,
    'ଏକ': 1, 'ଦୁଇ': 2, 'ତିନି': 3, 'ଚାରି': 4, 'ପାଞ୍ଚ': 5, 'ଛଅ': 6,
    'ସାତ': 7, 'ଆଠ': 8, 'ନଅ': 9, 'ଦଶ': 10, 'ଏଗାର': 11, 'ବାର': 12,
  };
  phrase = phrase.replace(/(सुबह|दोपहर|शाम|रात|ସକାଳ|ଅପରାହ୍ନ|ସନ୍ଧ୍ୟା|ରାତି|subah|dopahar|shaam|sham|raat)\s+([^\s,।]+)/gi,
    (match, part: string, hour: string) => spokenHours[hour.toLowerCase()] ? `${part} ${spokenHours[hour.toLowerCase()]}` : match)
    .replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x966))
    .replace(/[୦-୯]/g, digit => String(digit.charCodeAt(0) - 0xb66))
    .replace(/(?:सुबह|ସକାଳ|subah)\s*(\d{1,2}(?::\d{2})?)(?![\d:])(?:\s*(?:बजे|ଟା|baje))?/gi, '$1 am')
    .replace(/(?:दोपहर|शाम|रात|ଅପରାହ୍ନ|ସନ୍ଧ୍ୟା|ରାତି|dopahar|shaam|sham|raat)\s*(\d{1,2}(?::\d{2})?)(?![\d:])(?:\s*(?:बजे|ଟା|baje))?/gi, '$1 pm');
  const exactDates = Array.from(phrase.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g), match => match[0]);
  const today = /\b(today|aaj)\b|आज|ଆଜି/i.test(phrase);
  const tomorrow = /\b(tomorrow|to morrow|kal)\b|कल|ଆସନ୍ତାକାଲି/i.test(phrase);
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

export function parseReminderTime(day: string, time: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const value = new Date(`${day}T${time}:00`);
  if (!Number.isFinite(value.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const actualDay = `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  const actualTime = `${pad(value.getHours())}:${pad(value.getMinutes())}`;
  return day === actualDay && time === actualTime ? value.getTime() : null;
}
