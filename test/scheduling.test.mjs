import test from 'node:test';
import assert from 'node:assert/strict';
import {availability,rankDates,dayNumber} from '../src/scheduling.mjs';
const schedule={anchor:'2026-12-07',rotation:['unavailable','available','tentative','available'],overrides:{'2026-12-09':'unavailable'}};
test('rotation repeats and override wins',()=>{
 assert.equal(availability('2026-12-07',schedule),'unavailable');
 assert.equal(availability('2026-12-08',schedule),'available');
 assert.equal(availability('2026-12-09',schedule),'unavailable');
 assert.equal(availability('2026-12-13',schedule),'tentative');
});
test('missing and pre-anchor schedules are unknown',()=>{
 assert.equal(availability('2026-12-06',schedule),'unknown');
 assert.equal(availability('2026-12-08',null),'unknown');
});
test('required attendee takes precedence',()=>{
 const results=rankDates('2026-12-07','2026-12-10',[{id:'a',required:true,schedule},{id:'b',schedule:{anchor:'2026-12-07',rotation:['available','unknown','available','available']}}]);
 assert.equal(results[0].date,'2026-12-10');
 assert.equal(results[1].counts.unknown,1);
});
test('invalid dates and ranges rejected',()=>{
 assert.throws(()=>dayNumber('2026-02-30'));
 assert.throws(()=>rankDates('2026-12-10','2026-12-07',[]));
});
test('calendar arithmetic ignores daylight saving',()=>{
 assert.equal(dayNumber('2026-11-02')-dayNumber('2026-11-01'),1);
});
