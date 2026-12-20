const SESSION_KEY = 'qc-timers-pilot-token';
// The Pages deployment can point this at its approved HTTPS API.
const PAGES_ORIGIN = 'https://michaelkae.github.io';
const PAGES_API_BASE = 'https://qc-timers.tail20e16b.ts.net/api/v1/';
const API_BASE = location.origin === PAGES_ORIGIN ? PAGES_API_BASE : './api/v1/';

export async function pilotRequest(route, payload) {
  const headers = { Accept: 'application/json' };
  const token = sessionStorage.getItem(SESSION_KEY);
  if (token) headers.Authorization = 'Bearer ' + token;
  const options = { headers, cache: 'no-store', signal: AbortSignal.timeout(8000) };
  if (payload) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(API_BASE + route, options);
  const json = response.headers.get('Content-Type')?.includes('application/json');
  return { code: response.status, data: json ? await response.json() : null };
}

export function setPilotToken(token) {
  sessionStorage.setItem(SESSION_KEY, token);
}

export function availableSlot(shift, now) {
  return shift.slots.reduce((current, slot) => {
    const opens = Date.parse(slot.opensAt);
    return opens <= now && (!current || opens > Date.parse(current.opensAt)) ? slot : current;
  }, null);
}

export function measurementPayload(record) {
  return {
    id: record.id,
    eventId: record.pilot.eventId,
    configRevision: record.pilot.revision,
    gateId: record.gate,
    lineId: record.pilot.lineId,
    mode: record.countOnly ? 'count_only' : 'timer',
    slotId: record.pilot.slotId,
    startedAt: new Date(record.started).toISOString(),
    endedAt: new Date(record.ended).toISOString(),
    count: Number(record.people),
    waitSeconds: record.countOnly ? null : Math.floor((record.ended - record.started) / 1000),
  };
}
