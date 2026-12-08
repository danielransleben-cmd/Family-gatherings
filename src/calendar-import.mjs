import { rpc } from './auth.mjs';
import { button, dateLabel, field, form, node } from './ui.mjs';

const maxFileBytes = 10 * 1024 * 1024;
const reviewPageSize = 30;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function checkbox(name, text, options = {}) {
  const control = node('input', { type: 'checkbox', name, ...options });
  return [control, node('label', { className: 'check' }, control, text)];
}

function repeatUntilDefault() {
  const nextYear = new Date();
  nextYear.setFullYear(nextYear.getFullYear() + 1);
  return nextYear.toLocaleDateString('sv-SE');
}

export function calendarImport(ctx) {
  const files = node('input', { type: 'file', accept: '.ics,text/calendar', multiple: true });
  const cutoff = field('Expand repeats through', 'repeat-through', { type: 'date', required: true, value: repeatUntilDefault() });
  const through = cutoff.querySelector('input');
  const preview = node('div');
  const progress = node('p', { className: 'message' });
  progress.setAttribute('role', 'status');
  let revision = 0;
  let sources = [];

  function renderReview({ rows, recurring, cancelled, issues }, { calendarBatchSize, importPayload }) {
    preview.replaceChildren();
    const [privateControl, privateOption] = checkbox('include-private', 'Include events marked private or confidential');
    const [detailsControl, detailsOption] = checkbox('include-details', 'Include event locations and notes');
    const [, confirmation] = checkbox('confirm-share', 'Share the selected events with this family', { required: true });
    const count = node('p', { className: 'muted' });
    count.setAttribute('aria-live', 'polite');
    const list = node('ul', { className: 'records calendar-import-list' });
    const controls = node('div', { className: 'actions' });
    const excluded = new Set();
    let page = 0;
    let importing = false;
    const publicRows = rows.filter(row => !row.private);
    const eligible = () => privateControl.checked ? rows : publicRows;
    const selection = () => eligible().filter(row => !excluded.has(row.key));
    const updateSelection = () => {
      const selected = selection();
      count.textContent = selected.length + ' selected out of ' + rows.length + ' events';
      editor.querySelector('[type=submit]').disabled = importing || !selected.length;
    };

    function drawReview() {
      const visibleRows = eligible();
      page = Math.max(0, Math.min(page, Math.ceil(visibleRows.length / reviewPageSize) - 1));
      const start = page * reviewPageSize;
      const visible = visibleRows.slice(start, start + reviewPageSize);
      list.replaceChildren(...visible.map(row => {
        const [pick, label] = checkbox(undefined,
          node('span', {}, node('strong', {}, row.title),
            node('span', { className: 'muted calendar-import-date' },
              row.all_day ? dateFormat.format(new Date(row.starts_at)) + ' · All day' : dateLabel(row.starts_at),
              row.private ? ' · Private' : ''),
            detailsControl.checked && row.location && node('span', { className: 'muted calendar-import-date' }, row.location),
            detailsControl.checked && row.description && node('span', { className: 'muted calendar-import-date' }, row.description)), { checked: !excluded.has(row.key) });
        pick.onchange = () => {
          if (pick.checked) excluded.delete(row.key);
          else excluded.add(row.key);
          updateSelection();
        };
        return node('li', {}, label);
      }));
      controls.replaceChildren(
        start > 0 && button('Previous events', () => { page--; drawReview(); }),
        start + reviewPageSize < visibleRows.length && button('More events', () => { page++; drawReview(); }),
      );
      updateSelection();
    }

    const opts = node('fieldset', { className: 'schedule-fieldset' },
      rows.length !== publicRows.length && privateOption, detailsOption, confirmation);
    const editor = form('Import selected events', async () => {
      const selected = selection();
      if (!selected.length) return 'Choose at least one event.';
      let added = 0;
      let processed = 0;
      const includeDetails = detailsControl.checked;
      importing = true;
      review.inert = true;
      files.disabled = through.disabled = opts.disabled = true;
      try {
        for (let offset = 0; offset < selected.length; offset += calendarBatchSize) {
          const batch = selected.slice(offset, offset + calendarBatchSize);
          const events = await Promise.all(batch.map(row => importPayload(row, includeDetails)));
          added += await rpc('import_calendar_events', { p_group: ctx.group.id, p_events: events });
          processed += batch.length;
          progress.textContent = 'Checked ' + processed + ' of ' + selected.length + ' events.';
        }
        progress.textContent = 'Imported ' + added + ' events. ' + (processed - added) + ' already on this calendar.';
        progress.classList.add('message-success');
        preview.replaceChildren(button('View family calendar', () => ctx.go('events')));
      } catch (error) {
        progress.textContent = 'Imported ' + added + ' events before the import paused. Retry to continue without duplicates.';
        throw error;
      } finally {
        importing = false;
        review.inert = false;
        files.disabled = through.disabled = opts.disabled = false;
      }
    }, opts);

    privateControl.onchange = () => { page = 0; drawReview(); };
    detailsControl.onchange = drawReview;
    const notes = [];
    if (recurring) notes.push(recurring + ' repeating series expanded through ' + through.value + '.');
    if (cancelled) notes.push(cancelled + ' cancelled entries skipped.');
    if (issues.length) notes.push(issues.length + ' entries or series had errors.');
    const review = node('details', { open: rows.length <= reviewPageSize }, node('summary', {}, 'Review events'), list, controls);
    preview.append(count, notes.length ? node('p', { className: 'muted' }, notes.join(' ')) : '',
      issues.length ? node('details', {}, node('summary', {}, 'Review import errors'), node('ul', {},
        issues.slice(0, reviewPageSize).map(issue => node('li', {}, issue.name + ' · ' + issue.problem)))) : '',
      review, editor);
    drawReview();
  }

  async function prepare() {
    preview.replaceChildren();
    progress.classList.remove('message-success');
    if (!sources.length || !through.reportValidity()) return;
    const requested = ++revision;
    const end = through.value;
    progress.textContent = 'Reading calendar events…';
    try {
      const tools = await import('./bulk-calendar.mjs');
      if (requested !== revision) return;
      const { expandCalendar, maxCalendarEvents } = tools;
      const rows = new Map();
      const issues = [];
      let cancelled = 0;
      let recurring = 0;
      for (const { name, text } of sources) {
        try {
          const result = expandCalendar(text, end);
          for (const row of result.rows) rows.set(row.key, row);
          cancelled += result.cancelled;
          recurring += result.recurring;
          issues.push(...result.issues);
        } catch (error) {
          issues.push({ name, problem: error.message });
        }
        if (rows.size > maxCalendarEvents) throw Error('Select files with up to 20,000 events in total, or import them in groups.');
      }
      progress.textContent = '';
      renderReview({ rows: [...rows.values()].sort((a, b) => a.starts_at.localeCompare(b.starts_at)), issues, cancelled, recurring }, tools);
    } catch (error) { if (requested === revision) progress.textContent = error.message; }
  }

  files.onchange = async () => {
    const after = ++revision;
    sources = [];
    preview.replaceChildren();
    progress.classList.remove('message-success');
    progress.textContent = '';
    try {
      const chosen = [...files.files];
      if (chosen.some(file => !/\.ics$/i.test(file.name))) throw Error('Choose .ics files. Unzip a calendar export first if it came as a ZIP.');
      if (chosen.reduce((size, file) => size + file.size, 0) > maxFileBytes) throw Error('Choose up to 10 MB of calendar files at once.');
      const read = await Promise.all(chosen.map(async file => ({ name: file.name, text: await file.text() })));
      if (after !== revision) return;
      sources = read;
      prepare();
    } catch (error) {
      if (after === revision) progress.textContent = error.message;
    }
  };
  through.onchange = prepare;
  return node('details', {}, node('summary', {}, 'Import whole calendar'),
    node('p', { className: 'muted' }, 'Choose one or more .ics files and review which events to share with this family.'),
    node('label', {}, 'Calendar files', files), cutoff, progress, preview);
}
