const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readEventLink(href) {
  const { searchParams } = new URL(href);
  const groupId = searchParams.get('family');
  const eventId = searchParams.get('event');
  if (!uuid.test(groupId ?? '') || !uuid.test(eventId ?? '')) return null;
  return { groupId: groupId.toLowerCase(), eventId: eventId.toLowerCase() };
}

export function eventLink(base, groupId, eventId) {
  const url = new URL('./', base);
  url.searchParams.set('family', groupId);
  url.searchParams.set('event', eventId);
  return url;
}

export function withoutEventLink(href) {
  const url = new URL(href);
  url.searchParams.delete('family');
  url.searchParams.delete('event');
  return url;
}
