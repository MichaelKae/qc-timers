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
    if (editSlot.value && updateRecord(record, { slot: editSlot.value })) render();
    else editSlot.value = state.records.find((item) => item.id === record.id).slot;
  });

  const undo = row.querySelector('.undo');
  const resume = finished && !record.countOnly;
  undo.textContent = resume ? 'Возобновить отсчёт' : 'Отменить замер';
  undo.addEventListener('click', () => {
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
  const title = clockFormat.format(started);
  const record = {
    id: crypto.randomUUID(),
    track, started, title,
    sequence: state.records.filter((item) => item.title === title).length + 1,
    gate: gate.value.trim(),
    slot: mode.checked ? '' : state.slot,
    countOnly: mode.checked,
    people: '',
    status: 'active',
    ended: null,
  };
  if (save({ gate: record.gate, records: [...state.records, record] })) {
    if (record.sequence > 1) render();
    else rows.append(renderRow(record));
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
    button.setAttribute('aria-label', button.textContent + ' · ' + name);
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
}

function showJournal(show) {
  journal.hidden = !show;
  find('#work').hidden = show;
  const toggle = find('#journal-toggle');
  toggle.textContent = show ? 'К замерам' : 'Журнал';
  toggle.setAttribute('aria-expanded', String(show));
}

function updateSlot(value) {
  if (value && value !== state.slot) save({ slot: value });
  slot.value = state.slot;
  next.textContent = 'Открыть ' + nextSlot(state.slot);
}

gate.value = state.gate;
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
