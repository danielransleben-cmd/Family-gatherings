const dayMs = 86400000;

export function unavailableDays(busy, timeZone, start, end) {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days = new Set();
  for (const period of busy) {
    const from = Math.max(Date.parse(period.start), start);
    const to = Math.min(Date.parse(period.end), end);
    if (!(to > from)) continue;
    const first = Date.parse(format.format(from) + 'T00:00:00Z');
    const last = Date.parse(format.format(to - 1) + 'T00:00:00Z');
    for (let day = first; day <= last; day += dayMs) {
      days.add(new Date(day).toISOString().slice(0, 10));
    }
  }
  return [...days].sort();
}
