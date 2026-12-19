const find = (selector) => document.querySelector(selector);
const storageKey = 'qc-timers-v1';
const tracks = { cold: 'Холодный', warm: 'Тёплый' };
const gate = find('#gate');
const slot = find('#slot');
const next = find('#next');
const feedback = find('#feedback');
const notice = find('#notice');
const noticeUndo = find('#notice-undo');
const menu = find('#measurement-menu');
const menuError = find('#menu-error');
const mode = find('#count-only');
const journal = find('#journal');
const clockFormat = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function slotTime(date) {
  return clockFormat.format(date).slice(0, 5);
}

function currentSlot(now = Date.now()) {
  const date = new Date(now + 60_000);
  date.setMinutes(Math.floor(date.getMinutes() / 10) * 10, 0, 0);
  return date.getTime();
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

function activeTimer(gateName, track, timestamp, exceptId) {
  return state.records.find((item) =>
    item.id !== exceptId &&
    item.status === 'active' &&
    !item.countOnly &&
    item.track === track &&
    item.gate.toLowerCase() === gateName.toLowerCase() &&
    (item.slotAt ?? slotTimestamp(item.slot, item.started)) === timestamp);
}

let state = { gate: '', records: [] };
let canRead = true;
let noticeTimeout;
let selectedRecord;

function showNotice(message, action = null, actionLabel = 'Отменить') {
  clearTimeout(noticeTimeout);
  notice.hidden = false;
  feedback.textContent = message;
  noticeUndo.hidden = !action;
  noticeUndo.textContent = actionLabel;
  noticeUndo.onclick = action;
  if (action) noticeTimeout = setTimeout(hideNotice, 12_000);
}

function hideNotice() {
  notice.hidden = true;
  noticeUndo.onclick = null;
}

find('#notice-close').addEventListener('click', hideNotice);

try {
  state = JSON.parse(localStorage.getItem(storageKey)) ?? state;
} catch {
  canRead = false;
  showNotice('Не удалось прочитать замеры на телефоне. Запись отключена.');
}

function save(changes) {
  if (!canRead) return false;
  const updated = { ...state, ...changes };
  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
    state = updated;
    return true;
  } catch {
    const message = 'Не удалось сохранить изменение на телефоне.';
    if (menu.open) menuError.textContent = message;
    else showNotice(message);
    return false;
  }
}

function updateRecord(record, changes) {
  return save({
    records: state.records.map((item) => item.id === record.id ? { ...item, ...changes } : item),
  });
}

function restoreRecord(record, status, ended = null) {
  if (status === 'active' && !record.countOnly &&
      activeTimer(record.gate, record.track, record.slotAt ?? slotTimestamp(record.slot, record.started), record.id)) {
    const message = 'В этом слоте на том же контуре и гейте уже идёт замер.';
    if (menu.open) menuError.textContent = message;
    else showNotice(message);
    return false;
  }
  if (!updateRecord(record, { status, ended })) return false;
  if (menu.open) menu.close();
  if (status === 'active') showJournal(false);
  render();
  showNotice(status === 'active' ? 'Замер снова активен' : 'Замер возвращён в журнал');
  return true;
}

function discardRecord(record, reversible) {
  if (!updateRecord(record, { status: 'cancelled' })) return;
  if (menu.open) menu.close();
  render();
  const restore = reversible ? () => restoreRecord(record, record.status, record.ended) : null;
  showNotice('Замер отменён', restore, 'Вернуть');
}

function showConfirmation(confirm) {
  find('#menu-actions').hidden = confirm;
  find('#menu-confirm').hidden = !confirm;
  menuError.textContent = '';
  if (confirm) find('#menu-back').focus();
}

function openMenu(id) {
  selectedRecord = state.records.find((item) => item.id === id);
  const { track, gate, slot, title, status, countOnly } = selectedRecord;
  find('#menu-context').textContent = [tracks[track], `гейт ${gate}`, slot && `слот ${slot}`, `старт ${title}`]
    .filter(Boolean).join(' · ');
  find('#menu-slot-form').hidden = countOnly;
  find('#menu-slot').value = slot;
  find('#menu-resume').hidden = status !== 'finished' || countOnly;
  showConfirmation(false);
  menu.showModal();
  find('#menu-close').focus();
}

find('#menu-close').addEventListener('click', () => menu.close());
menu.addEventListener('click', (event) => {
  if (event.target === menu) menu.close();
});
find('#menu-discard').addEventListener('click', () => showConfirmation(true));
find('#menu-back').addEventListener('click', () => {
  showConfirmation(false);
  find('#menu-discard').focus();
});
find('#menu-confirm-discard').addEventListener('click', () => discardRecord(selectedRecord, true));
find('#menu-resume').addEventListener('click', () => restoreRecord(selectedRecord, 'active'));
find('#menu-slot-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = find('#menu-slot').value;
  const timestamp = slotTimestamp(value, selectedRecord.started);
  if (selectedRecord.status === 'active' && !slotIsOpen(timestamp)) {
    menuError.textContent = 'Этот слот ещё не открыт.';
    return;
  }
  if (selectedRecord.status === 'active' && activeTimer(selectedRecord.gate, selectedRecord.track, timestamp, selectedRecord.id)) {
    menuError.textContent = 'В этом слоте на том же контуре и гейте уже идёт замер.';
    return;
  }
  if (updateRecord(selectedRecord, { slot: value, slotAt: timestamp })) {
    menu.close();
    render();
    showNotice('Слот изменён');
  }
});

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
  display.setAttribute('aria-label', 'Длительность замера');
  display.textContent = record.countOnly ? '—' : duration(record);
  if (record.status === 'active' && !record.countOnly) display.dataset.started = record.started;

  const count = row.querySelector('.people input');
  count.setAttribute('aria-label', `Людей, ${tracks[record.track].toLowerCase()} контур, старт ${record.title}`);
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
        showNotice('Результат скопирован');
      } catch {
        showNotice('Копирование недоступно. Значения видны в журнале.');
      }
      return;
    }
    if (record.countOnly && count.value === '') {
      count.focus();
      showNotice('Введите количество людей');
      return;
    }
    if (updateRecord(record, { status: 'finished', ended: Date.now() })) {
      render();
      showNotice('Замер сохранён', () => restoreRecord(record, 'active'), 'Вернуть в работу');
    }
  });

  const more = row.querySelector('.more');
  more.setAttribute('aria-label', `Действия с замером ${record.title}${duplicate ? ' №' + record.sequence : ''}`);
  more.addEventListener('click', () => openMenu(record.id));

  return row;
}

function start(track) {
  if (!gate.value.trim()) {
    gate.focus();
    showNotice('Укажите гейт перед первым замером');
    return;
  }
  const started = Date.now();
  const slotAt = mode.checked ? null : currentSlot(started);
  if (slotAt !== null && activeTimer(gate.value.trim(), track, slotAt)) {
    refreshControls(started);
    return;
  }
  const title = clockFormat.format(started);
  const record = {
    id: crypto.randomUUID(),
    track, started, title,
    sequence: state.records.filter((item) => item.title === title).length + 1,
    gate: gate.value.trim(),
    slot: slotAt === null ? '' : slotTime(slotAt),
    slotAt,
    countOnly: mode.checked,
    people: '',
    status: 'active',
    ended: null,
  };
  if (save({ gate: record.gate, records: [...state.records, record] })) {
    render();
    showNotice(`Замер ${record.title} начат`, () => discardRecord(record, false), 'Отменить старт');
  }
}

function render() {
  const trackSections = Object.entries(tracks).map(([track, name]) => {
    const section = find('#track-template').content.firstElementChild.cloneNode(true);
    section.dataset.track = track;
    section.querySelector('h2').textContent = name;
    const rows = section.querySelector('.rows');
    const active = state.records.filter((record) => record.track === track && record.status === 'active');
    rows.replaceChildren(...active.map(renderRow));
    if (!active.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'Нет активных замеров';
      rows.append(empty);
    }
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

function refreshControls(now = Date.now()) {
  const current = currentSlot(now);
  const currentLabel = slotTime(current);
  const nextAt = current + 10 * 60_000;
  const nextLabel = slotTime(nextAt) + ' с ' + slotTime(nextAt - 60_000);
  if (slot.textContent !== currentLabel) slot.textContent = currentLabel;
  if (next.textContent !== nextLabel) next.textContent = nextLabel;
  const context = find('#launch-context');
  const gateLabel = gate.value.trim() ? `Гейт ${gate.value.trim()}` : 'Укажите гейт';
  const contextLabel = mode.checked ? `${gateLabel} · только количество` : `${gateLabel} · слот ${currentLabel}`;
  if (context.textContent !== contextLabel) context.textContent = contextLabel;
  for (const button of document.querySelectorAll('#launch .primary')) {
    const occupied = !mode.checked && activeTimer(gate.value.trim(), button.dataset.track, current);
    button.disabled = Boolean(occupied);
    const status = button.querySelector('span');
    let label = '+ Засечь';
    if (mode.checked) label = '+ Записать';
    else if (occupied) label = 'Замер идёт';
    if (status.textContent !== label) status.textContent = label;
  }
}

gate.value = state.gate;
for (const button of document.querySelectorAll('#launch .primary')) {
  button.addEventListener('click', () => start(button.dataset.track));
}
gate.addEventListener('input', () => refreshControls());
gate.addEventListener('change', () => {
  if (!save({ gate: gate.value.trim() })) return;
  for (const meta of document.querySelectorAll('.gate-meta[data-gate]')) {
    meta.hidden = meta.dataset.gate === state.gate;
  }
  refreshControls();
});
mode.addEventListener('change', render);
find('#journal-toggle').addEventListener('click', () => showJournal(journal.hidden));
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
