const fixed = [
  [0, 1, "New Year's Day"],
  [5, 19, 'Juneteenth'],
  [6, 4, 'Independence Day'],
  [10, 11, 'Veterans Day'],
  [11, 25, 'Christmas Day'],
];

function date(year, month, day) {
  return new Date(Date.UTC(year, month, day));
}

function nthWeekday(year, month, weekday, occurrence) {
  const first = date(year, month, 1);
  return date(year, month, 1 + (weekday - first.getUTCDay() + 7) % 7 + (occurrence - 1) * 7);
}

function lastMonday(year, month) {
  const last = date(year, month + 1, 0);
  last.setUTCDate(last.getUTCDate() - (last.getUTCDay() + 6) % 7);
  return last;
}

// Gregorian computus (Meeus–Jones–Butcher).
function easter(year) {
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const yearInCentury = year % 100;
  const correction = Math.floor((century + 8) / 25);
  const moon = (19 * golden + century - Math.floor(century / 4)
    - Math.floor((century - correction + 1) / 3) + 15) % 30;
  const sunday = (32 + 2 * (century % 4) + 2 * Math.floor(yearInCentury / 4) - moon - yearInCentury % 4) % 7;
  const adjustment = Math.floor((golden + 11 * moon + 22 * sunday) / 451);
  const result = moon + sunday - 7 * adjustment + 114;
  return date(year, Math.floor(result / 31) - 1, result % 31 + 1);
}

export function holidayDates(year) {
  if (!Number.isInteger(year) || year < 1900 || year > 9998) throw Error('Enter a year from 1900 to 9998.');
  const byDate = new Map();
  const add = (day, name) => {
    if (day.getUTCFullYear() !== year) return;
    const iso = day.toISOString().slice(0, 10);
    const names = byDate.get(iso) ?? [];
    byDate.set(iso, [...names, name]);
  };
  const addFixed = (y, month, day, name) => {
    const actual = date(y, month, day);
    add(actual, name);
    const weekday = actual.getUTCDay();
    if (weekday === 0 || weekday === 6) {
      add(date(y, month, day + (weekday === 0 ? 1 : -1)), name + ' (observed)');
    }
  };
  for (const [month, day, name] of fixed) {
    if (name === 'Juneteenth' && year < 2021) continue;
    addFixed(year, month, day, name);
  }
  addFixed(year + 1, ...fixed[0]);
  add(nthWeekday(year, 0, 1, 3), 'Martin Luther King Jr. Day');
  add(nthWeekday(year, 1, 1, 3), "Presidents' Day");
  const easterSunday = easter(year);
  add(date(year, easterSunday.getUTCMonth(), easterSunday.getUTCDate() - 2), 'Good Friday');
  add(easterSunday, 'Easter Sunday');
  add(lastMonday(year, 4), 'Memorial Day');
  add(nthWeekday(year, 8, 1, 1), 'Labor Day');
  add(nthWeekday(year, 9, 1, 2), 'Columbus Day / Indigenous Peoples’ Day');
  const thanksgiving = nthWeekday(year, 10, 4, 4);
  add(thanksgiving, 'Thanksgiving');
  add(date(year, 10, thanksgiving.getUTCDate() + 1), 'Day after Thanksgiving');
  add(date(year, 11, 24), 'Christmas Eve');
  add(date(year, 11, 31), "New Year's Eve");
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([day, names]) => ({ day, label: names.join(' / ') }));
}
