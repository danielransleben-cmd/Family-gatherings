export function node(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false));
  return element;
}

export function rememberedDetails(openSections, key, label, ...content) {
  const details = node('details', { open: openSections.has(key) }, node('summary', {}, label), content);
  details.ontoggle = () => {
    if (details.open) openSections.add(key);
    else openSections.delete(key);
  };
  return details;
}

export function button(label, action, props = {}) {
  const control = node('button', { type: 'button', textContent: label, ...props });
  if (action) control.onclick = async () => {
    control.disabled = true;
    try { await action(); } finally { control.disabled = false; }
  };
  return control;
}

export function field(label, name, options = {}) {
  return node('label', {}, label, node('input', { name, ...options }));
}

export function select(label, name, choices, value) {
  const control = node('select', { name }, choices.map(choice => {
    const [key, caption] = Array.isArray(choice) ? choice : [choice, choice];
    return node('option', { value: key, textContent: caption });
  }));
  if (value !== undefined) control.value = value;
  return node('label', { className: 'select-field' }, label, control);
}

export function form(label, action, ...fields) {
  const submit = button(label, null, { type: 'submit', className: 'primary' });
  const message = node('p', { className: 'message' });
  message.setAttribute('role', 'status');
  const element = node('form', {}, fields, submit, message);
  element.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    element.setAttribute('aria-busy', 'true');
    message.classList.remove('message-error', 'message-success');
    message.textContent = '';
    try {
      const result = await action(Object.fromEntries(new FormData(element)));
      if (typeof result === 'string') {
        message.classList.add('message-success');
        message.textContent = result;
      }
    } catch (error) {
      message.classList.add('message-error');
      message.textContent = error.message;
    } finally {
      element.removeAttribute('aria-busy');
      submit.disabled = false;
    }
  };
  return element;
}

export function card(title, ...children) {
  return node('section', {}, node('h2', { textContent: title }), children);
}

export function copyableLink(url, label, copyLabel) {
  const status = node('p', { className: 'message' });
  status.setAttribute('role', 'status');
  return [
    field(label, 'share-link', { value: url.href, readOnly: true }),
    button(copyLabel, async () => {
      try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = 'Copied.';
      } catch { status.textContent = 'Select the link above to copy it.'; }
    }),
    status,
  ];
}

export function dateLabel(date) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
}

export function localInput(date) {
  if (!date) return '';
  const value = new Date(date);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function eventTimes(start, end) {
  const starts_at = start ? new Date(start).toISOString() : null;
  const ends_at = end ? new Date(end).toISOString() : null;
  if (ends_at && (!starts_at || ends_at <= starts_at)) throw Error('Choose an end time after the start.');
  return { starts_at, ends_at };
}
