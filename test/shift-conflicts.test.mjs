import {test} from 'node:test';import assert from 'node:assert/strict';import {shiftConflicts} from '../src/shift-conflicts.mjs';
const s={anchor:'2026-12-01',rotation:['unavailable','available'],shifts:[{start:420,end:1860},null]};
test('overnight carryover',()=>{assert.equal(shiftConflicts('2026-12-02',360,400,s),'unavailable');assert.equal(shiftConflicts('2026-12-02',480,600,s),'available')});
test('holiday suppresses shift',()=>assert.equal(shiftConflicts('2026-12-01',480,600,{...s,holidays:['2026-12-01']}),'available'));
test('override wins over holiday',()=>assert.equal(shiftConflicts('2026-12-01',480,600,{...s,holidays:['2026-12-01'],overrides:{'2026-12-01':'tentative'}}),'tentative'));
