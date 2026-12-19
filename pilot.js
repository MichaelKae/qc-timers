const SESSION_KEY = 'qc-timers-pilot-token';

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
  const response = await fetch('./api/v1/' + route, options);
  return { code: response.status, data: response.ok ? await response.json() : null };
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
