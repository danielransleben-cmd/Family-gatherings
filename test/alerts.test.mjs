import test from 'node:test';
import assert from 'node:assert/strict';
import { birthdayAlerts } from '../src/alerts.mjs';

test('birthday alerts use the current day and the next six calendar days across a year boundary', () => {
  const birthdays = [
    { display_name: 'Today', birth_month: 12, birth_day: 29 },
    { display_name: 'This week', birth_month: 1, birth_day: 4 },
    { display_name: 'Next week', birth_month: 1, birth_day: 5 },
  ];
  assert.deepEqual(birthdayAlerts(birthdays, '2026-12-29').map(item => [item.title, item.date]), [
    ['Today · Birthday', '2026-12-29'], ['This week · Birthday', '2027-01-04'],
  ]);
});

test('February 29 birthday alerts match the calendar in leap years', () => {
  const birthdays = [{ display_name: 'Leap day', birth_month: 2, birth_day: 29 }];
  assert.equal(birthdayAlerts(birthdays, '2027-02-27').length, 0);
  assert.equal(birthdayAlerts(birthdays, '2028-02-27')[0].date, '2028-02-29');
});
