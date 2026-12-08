// Date-only scheduling in local calendar days; no DST-sensitive arithmetic.
export function dayNumber(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid date');
  const ms = Date.parse(date+'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10)!==date) throw new Error('Invalid date');
  return ms/86400000;
}
export const statuses = ['available','unavailable','tentative','unknown'];
export function availability(date, schedule) {
  const day = dayNumber(date);
  const override = schedule?.overrides?.[date];
  if (statuses.includes(override)) return override;
  const rotation = schedule?.rotation;
  if (!rotation?.length || !schedule.anchor) return 'unknown';
  const offset = day-dayNumber(schedule.anchor);
  if (offset<0) return 'unknown';
  const status = rotation[offset % rotation.length];
  return statuses.includes(status)?status:'unknown';
}
export function rankDates(start,end,members) {
  const first=dayNumber(start), last=dayNumber(end);
  if(last<first || last-first>366) throw new Error('Invalid planning range');
  const results=[];
  for(let day=first;day<=last;day++){
    const date=new Date(day*86400000).toISOString().slice(0,10);
    const counts={available:0,unavailable:0,tentative:0,unknown:0};
    let requiredUnavailable=0, requiredUnconfirmed=0;
    const attendees=members.map(m=>{
      const status=availability(date,m.schedule);
      counts[status]++;
      if(m.required && status==='unavailable') requiredUnavailable++;
      if(m.required && status!=='available') requiredUnconfirmed++;
      return {id:m.id,status};
    });
    results.push({date,counts,requiredUnavailable,requiredUnconfirmed,attendees});
  }
  return results.sort((a,b)=>a.requiredUnavailable-b.requiredUnavailable || a.requiredUnconfirmed-b.requiredUnconfirmed || b.counts.available-a.counts.available || b.counts.tentative-a.counts.tentative || a.date.localeCompare(b.date));
}
