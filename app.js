const find = (selector) => document.querySelector(selector);
const storageKey = 'qc-timers-v1';
const tracks = { cold: 'Холодный', warm: 'Тёплый' };
const gate = find('#gate');
const slot = find('#slot');
const next = find('#next');
const feedback = find('#feedback');
const mode = find('#count-only');
const journal = find('#journal');
const clockFormat = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function slotTime(date) {
  return clockFormat.format(date).slice(0, 5);
}

function currentSlot() {
  const date = new Date();
  date.setMinutes(Math.floor(date.getMinutes() / 10) * 10);
  return slotTime(date);
}

function nextSlot(value) {
  const date = new Date();
  const [hours, minutes] = value.split(':').map(Number);
  date.setHours(hours, minutes + 10);
  return slotTime(date);
}

function slotTimestamp(value, reference = Date.now()) {
  const date = new Date(reference);
  const [hours, minutes] = value.split(':').map(Number);
  date.setHours(hours, minutes, 0, 0);
  const difference = date.getTime() - reference;
  if (difference < -12 * 60 * 60 * 1000) date.setDate(date.getDate() + 1);
  if (difference > 12 * 60 * 60 * 1000) date.setDate(date.getDate() - 1);
  return date.getTime();
}

function slotIsOpen(timestamp, now = Date.now()) {
  return now >= timestamp - 60_000;
}

function hasActiveTimer(gateName, timestamp, exceptId) {
  return state.records.some((item) =>
    item.id !== exceptId &&
    item.status === 'active' &&
    !item.countOnly &&
    item.gate.toLowerCase() === gateName.toLowerCase() &&
    (item.slotAt ?? slotTimestamp(item.slot, item.started)) === timestamp);
}

let state = { gate: '', slot: currentSlot(), records: [] };
let canRead = true;
try {
  state = JSON.parse(localStorage.getItem(storageKey)) ?? state;
} catch {
  canRead = false;
  feedback.textContent = 'Не удалось прочитать замеры на телефоне. Запись отключена.';
}

function save(changes) {
  if (!canRead) return false;
  const updated = { ...state, ...changes };
  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
    state = updated;
    return true;
  } catch {
    feedback.textContent = 'Не удалось сохранить изменение на телефоне.';
    return false;
  }
}

function updateRecord(record, changes) {
  return save({
    records: state.records.map((item) => item.id === record.id ? { ...item, ...changes } : item),
  });
}

function duration(record, now = Date.now()) {
  const seconds = Math.max(0, Math.floor(((record.ended ?? now) - record.started) / 1000));
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
  const remainder = String(seconds % 60).padStart(2, '0');
  return `${Math.floor(seconds / 3600)}:${minutes}:${remainder}`;
}

function renderRow(record) {
  const row = find('#row-template').content.firstElementChild.cloneNode(true);
  const finished = record.status === 'finished';
  const duplicate = state.records.filter((item) => item.title === record.title).length > 1;
  row.querySelector('strong').textContent = record.title + (duplicate ? ` №${record.sequence}` : '');
  row.querySelector('small').textContent = record.slot ? `Слот ${record.slot}` : 'До открытия';
  const gateMeta = row.querySelector('.gate-meta');
  if (!finished) gateMeta.dataset.gate = record.gate;
  gateMeta.textContent = finished ? `${tracks[record.track]} · гейт ${record.gate}` : `Гейт ${record.gate}`;
  gateMeta.hidden = !finished && record.gate === gate.value.trim();
  const display = row.querySelector('output');
  display.textContent = record.countOnly ? '—' : duration(record);
  if (record.status === 'active' && !record.countOnly) display.dataset.started = record.started;

  const count = row.querySelector('.people input');
  count.value = record.people;
  count.addEventListener('input', () => {
    const digits = count.value.replace(/[^0-9]/g, '');
    if (updateRecord(record, { people: digits })) count.value = digits;
    else count.value = state.records.find((item) => item.id === record.id).people;
  });

  const finish = row.querySelector('.finish');
  finish.textContent = finished ? 'Копировать' : record.countOnly ? 'Готово' : 'Прошёл';
  finish.addEventListener('click', async () => {
    if (finished) {
      const result = record.countOnly ? count.value : `${count.value}\t${duration(record)}`;
      try {
        await navigator.clipboard.writeText(result);
        feedback.textContent = 'Результат скопирован.';
      } catch {
        feedback.textContent = 'Копирование недоступно. Значения видны в строке журнала.';
      }
      return;
    }
    if (record.countOnly && count.value === '') {
      count.focus();
      feedback.textContent = 'Введите количество людей.';
      return;
    }
    if (updateRecord(record, { status: 'finished', ended: Date.now() })) {
      render();
      feedback.textContent = 'Замер сохранён в журнале.';
    }
  });

  const editSlot = row.querySelector('.actions input');
  editSlot.closest('label').hidden = record.countOnly;
  editSlot.value = record.slot;
  editSlot.addEventListener('change', () => {
    const timestamp = slotTimestamp(editSlot.value, record.started);
    if (editSlot.value && record.status === 'active' &&
        (!slotIsOpen(timestamp) || hasActiveTimer(record.gate, timestamp, record.id))) {
      feedback.textContent = 'Слот ещё не открыт или в нём уже идёт замер.';
    } else if (editSlot.value && updateRecord(record, { slot: editSlot.value, slotAt: timestamp })) {
      render();
      return;
    }
    editSlot.value = record.slot;
  });

  const undo = row.querySelector('.undo');
  const resume = finished && !record.countOnly;
  undo.textContent = resume ? 'Возобновить отсчёт' : 'Отменить замер';
  undo.addEventListener('click', () => {
    if (resume && hasActiveTimer(record.gate, record.slotAt ?? slotTimestamp(record.slot, record.started), record.id)) {
      feedback.textContent = 'На этом гейте в этом слоте уже идёт замер.';
      return;
    }
    const status = resume ? 'active' : 'cancelled';
    if (updateRecord(record, { status, ended: null })) {
      if (resume) showJournal(false);
      render();
      feedback.textContent = resume ? 'Отсчёт возобновлён.' : 'Замер отменён.';
    }
  });

  return row;
}

function start(track, rows) {
  if (!gate.value.trim()) {
    gate.focus();
    feedback.textContent = 'Укажите гейт перед первым замером.';
    return;
  }
  const started = Date.now();
  const slotAt = mode.checked ? null : slotTimestamp(state.slot, started);
  if (slotAt !== null && (!slotIsOpen(slotAt, started) || hasActiveTimer(gate.value.trim(), slotAt))) {
    refreshControls(started);
    return;
  }
  const title = clockFormat.format(started);
  const record = {
    id: crypto.randomUUID(),
    track, started, title,
    sequence: state.records.filter((item) => item.title === title).length + 1,
    gate: gate.value.trim(),
    slot: mode.checked ? '' : state.slot,
    slotAt,
    countOnly: mode.checked,
    people: '',
    status: 'active',
    ended: null,
  };
  if (save({ gate: record.gate, records: [...state.records, record] })) {
    if (record.sequence > 1) render();
    else rows.append(renderRow(record));
    refreshControls();
    feedback.textContent = '';
  }
}

function render() {
  const trackSections = Object.entries(tracks).map(([track, name]) => {
    const section = find('#track-template').content.firstElementChild.cloneNode(true);
    section.querySelector('h2').textContent = name;
    const rows = section.querySelector('.rows');
    const button = section.querySelector('button');
    button.textContent = mode.checked ? '+ Записать' : '+ Засечь';
    button.addEventListener('click', () => start(track, rows));
    rows.replaceChildren(...state.records
      .filter((record) => record.track === track && record.status === 'active')
      .map(renderRow));
    return section;
  });
  find('#tracks').replaceChildren(...trackSections);
  const results = state.records.filter((record) => record.status === 'finished').reverse();
  const resultsBox = find('#results');
  resultsBox.replaceChildren(...results.map(renderRow));
  if (!results.length) resultsBox.textContent = 'Готовых замеров пока нет.';
  refreshControls();
}

function showJournal(show) {
  journal.hidden = !show;
  find('#work').hidden = show;
  const toggle = find('#journal-toggle');
  toggle.textContent = show ? 'К замерам' : 'Журнал';
  toggle.setAttribute('aria-expanded', String(show));
}

function updateSlot(value) {
  if (value && value !== state.slot) {
    if (slotIsOpen(slotTimestamp(value))) {
      save({ slot: value });
    } else {
      feedback.textContent = 'Слот открывается за минуту до начала.';
    }
  }
  slot.value = state.slot;
  refreshControls();
}

function refreshControls(now = Date.now()) {
  const current = slotTimestamp(state.slot, now);
  const upcoming = nextSlot(state.slot);
  const nextAt = slotTimestamp(upcoming, current);
  const nextOpen = slotIsOpen(nextAt, now);
  next.disabled = !nextOpen;
  const nextLabel = nextOpen ? 'Открыть ' + upcoming : 'Доступен с ' + slotTime(nextAt - 60_000);
  if (next.textContent !== nextLabel) next.textContent = nextLabel;
  const occupied = hasActiveTimer(gate.value.trim(), current);
  const blocked = !mode.checked && (occupied || !slotIsOpen(current, now));
  const label = mode.checked ? '+ Записать' : occupied ? 'Замер идёт' : blocked ? 'Слот закрыт' : '+ Засечь';
  for (const button of document.querySelectorAll('#tracks .primary')) {
    button.disabled = blocked;
    if (button.textContent !== label || !button.hasAttribute('aria-label')) {
      button.textContent = label;
      button.setAttribute('aria-label', label + ' · ' + button.closest('.track').querySelector('h2').textContent);
    }
  }
}

gate.value = state.gate;
gate.addEventListener('input', () => refreshControls());
gate.addEventListener('change', () => {
  if (!save({ gate: gate.value.trim() })) return;
  for (const meta of document.querySelectorAll('.gate-meta[data-gate]')) {
    meta.hidden = meta.dataset.gate === state.gate;
  }
});
slot.addEventListener('change', () => updateSlot(slot.value));
next.addEventListener('click', () => updateSlot(nextSlot(state.slot)));
mode.addEventListener('change', render);
find('#journal-toggle').addEventListener('click', () => showJournal(journal.hidden));
updateSlot(state.slot);
render();

function tick() {
  const now = Date.now();
  refreshControls(now);
  for (const display of document.querySelectorAll('output[data-started]')) {
    const value = duration({ started: Number(display.dataset.started) }, now);
    if (display.textContent !== value) display.textContent = value;
  }
}

setInterval(tick, 250);
document.addEventListener('visibilitychange', tick);
window.addEventListener('pageshow', tick);

async function prepareOffline() {
  const status = find('#offline');
  try {
    let controlled = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (controlled && document.visibilityState === 'visible') {
        status.textContent = 'Обновление готово. Перезагрузите страницу.';
      }
      controlled = true;
    });
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    status.textContent = 'Готово к работе без интернета';
    status.classList.add('offline-ready');
  } catch {
    status.textContent = 'Автономный режим недоступен. Откройте приложение по HTTPS.';
  }
}

prepareOffline();
