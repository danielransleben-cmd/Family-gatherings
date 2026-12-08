import {dayNumber,availability} from './scheduling.mjs';
// Local wall-clock minutes; end may extend into the following day.
export function shiftConflicts(date,start,end,schedule){
 const day=dayNumber(date);
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||start>=1440||end<=start||end>2880) throw Error('Invalid event interval');
 const status=[];
 for(let offset=-1;offset<=1;offset++){
  const d=new Date((day+offset)*86400000).toISOString().slice(0,10);
  if(schedule?.holidays?.includes(d)&&!schedule?.overrides?.[d]) continue;
  const state=availability(d,schedule);
  const idx=day+offset-(schedule?.anchor?dayNumber(schedule.anchor):day+1);
  const shift=idx>=0&&schedule?.shifts?.length?schedule.shifts[idx%schedule.rotation.length]:null;
  const overridden=Boolean(schedule?.overrides?.[d]);
  const from=offset*1440+(!overridden&&shift?shift.start:0);
  const to=offset*1440+(!overridden&&shift?shift.end:1440);
  if(start<to&&end>from) status.push(state);
 }
 return ['unavailable','unknown','tentative','available'].find(s=>status.includes(s))??'available';
}
