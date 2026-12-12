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
  phrase = phrase.replace(/(\d{1,2}(?::\d{2})?)\s*(?:baje|\u092c\u091c\u0947|\u0b1f\u0b3e)?\s*(?:shaam|sham|dopahar|\u0936\u093e\u092e|\u0926\u094b\u092a\u0939\u0930|\u0b38\u0b28\u0b4d\u0b27\u0b4d\u0b5f\u0b3e)(?![\p{L}\p{M}])/giu, '$1 pm')
    .replace(/(\d{1,2}(?::\d{2})?)\s*(?:baje|\u092c\u091c\u0947|\u0b1f\u0b3e)?\s*(?:subah|\u0938\u0941\u092c\u0939|\u0b38\u0b15\u0b3e\u0b33)(?![\p{L}\p{M}])/giu, '$1 am');
  const exactDates = Array.from(phrase.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g), match => match[0]);
  const today = /\b(today|aaj)\b|आज|ଆଜି/i.test(phrase);
  const tomorrow = /\b(tomorrow|to morrow|kal)\b|कल|ଆସନ୍ତାକାଲି/i.test(phrase);
  const weekdays = [
    /(?<![\p{L}\p{M}])(?:sunday|ravivar|ravivaar|\u0930\u0935\u093f\u0935\u093e\u0930|\u0b30\u0b2c\u0b3f\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
    /(?<![\p{L}\p{M}])(?:monday|somvar|somvaar|\u0938\u094b\u092e\u0935\u093e\u0930|\u0b38\u0b4b\u0b2e\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
    /(?<![\p{L}\p{M}])(?:tuesday|mangalvar|mangalvaar|\u092e\u0902\u0917\u0932\u0935\u093e\u0930|\u0b2e\u0b19\u0b4d\u0b17\u0b33\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
    /(?<![\p{L}\p{M}])(?:wednesday|budhvar|budhvaar|\u092c\u0941\u0927\u0935\u093e\u0930|\u0b2c\u0b41\u0b27\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
    /(?<![\p{L}\p{M}])(?:thursday|guruvar|guruvaar|\u0917\u0941\u0930\u0941\u0935\u093e\u0930|\u0b17\u0b41\u0b30\u0b41\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
    /(?<![\p{L}\p{M}])(?:friday|shukravar|shukravaar|\u0936\u0941\u0915\u094d\u0930\u0935\u093e\u0930|\u0b36\u0b41\u0b15\u0b4d\u0b30\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
    /(?<![\p{L}\p{M}])(?:saturday|shanivar|shanivaar|\u0936\u0928\u093f\u0935\u093e\u0930|\u0b36\u0b28\u0b3f\u0b2c\u0b3e\u0b30)(?![\p{L}\p{M}])/iu,
  ];
  const dayMatches = weekdays.flatMap((pattern, index) => pattern.test(phrase) ? [index] : []);
  const relative = new Date(anchor);
  const unambiguousRelative = today !== tomorrow && dayMatches.length === 0;
  const weekdayOnly = dayMatches.length === 1 && !today && !tomorrow &&
    !/\b(?:last|previous|past)\b|\u092c\u0940\u0924\u0947|\u092a\u093f\u091b\u0932\u0947/iu.test(phrase);
  if (unambiguousRelative && tomorrow) relative.setDate(relative.getDate() + 1);
  if (weekdayOnly) {
    const days = (dayMatches[0] - relative.getDay() + 7) % 7;
    const future = /\b(?:next|upcoming|aane wala|agla)\b|\u0906\u0928\u0947|\u0905\u0917\u0932/iu.test(phrase);
    relative.setDate(relative.getDate() + (days || (future ? 7 : 0)));
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = exactDates.length === 1 ? exactDates[0] :
    !exactDates.length && (unambiguousRelative || weekdayOnly)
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

export function meetingAlertTime(day: string, time: string, minutesBefore: number): number | null {
  const event = parseReminderTime(day, time);
  if (event === null || ![0, 2, 5].includes(minutesBefore)) return null;
  return event - minutesBefore * 60_000;
}
