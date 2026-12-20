import { availableSlot, measurementPayload, pilotRequest, setPilotToken } from './pilot.js';

const find = (selector) => document.querySelector(selector);
const storageKey = 'qc-timers-v1';
const maxCount = 999;
const tracks = { cold: 'Холодный', warm: 'Тёплый' };
const manualGate = find('#gate');
const pilotGate = find('#pilot-gate');
let gate = manualGate;
const slot = find('#slot');
const slotPicker = find('#slot-picker');
const next = find('#next');
const feedback = find('#feedback');
const notice = find('#notice');
const noticeUndo = find('#notice-undo');
const menu = find('#measurement-menu');
const menuError = find('#menu-error');
const finishDialog = find('#finish-dialog');
const finishError = find('#finish-error');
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

function activeTimer(gateName, track, timestamp, exceptId, pilot = null) {
  return state.records.find((item) =>
    item.id !== exceptId &&
    item.status === 'active' &&
    !item.countOnly &&
    (pilot
      ? item.pilot?.eventId === pilot.eventId && item.pilot.lineId === pilot.lineId
      : !item.pilot && item.track === track) &&
    item.gate.toLowerCase() === gateName.toLowerCase() &&
    (item.slotAt ?? slotTimestamp(item.slot, item.started)) === timestamp);
}

let state = { gate: '', records: [] };
let canRead = true;
let noticeTimeout;
let selectedRecord;
let finishDraft;
let manualSlot;
let slotOptionsKey;
let syncing = false;
let pilotAvailable = false;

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
    if (finishDialog.open) finishError.textContent = message;
    else if (menu.open) menuError.textContent = message;
    else showNotice(message);
    return false;
  }
}

function updateRecord(record, changes) {
  return save({
    records: state.records.map((item) => item.id === record.id ? { ...item, ...changes } : item),
  });
}

function normalizeCount(value) {
  const text = value.trim();
  if (!/^[0-9]*$/.test(text)) return null;
  const count = text.replace(/^0+(?=[0-9])/, '');
  return count.length <= String(maxCount).length ? count : null;
}

function setCountField(input, value) {
  input.value = normalizeCount(value) ?? value;
  input.dataset.acceptedCount = input.value;
}

function editCountField(input, saveCount, reject) {
  const value = normalizeCount(input.value);
  if (value === null) {
    input.value = input.dataset.acceptedCount;
    reject?.();
    return;
  }
  if (saveCount(value)) setCountField(input, value);
  else input.value = input.dataset.acceptedCount;
}

function lineLabel(record) {
  return record.pilot?.lineLabel ?? tracks[record.track];
}

function isLocked(record) {
  return Boolean(state.records.find((item) => item.id === record.id)?.delivery?.payload);
}

function restoreRecord(record, status, ended = null) {
  if (isLocked(record)) return false;
  if (status === 'active' && !record.countOnly &&
      activeTimer(record.gate, record.track, record.slotAt ?? slotTimestamp(record.slot, record.started), record.id, record.pilot)) {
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
  if (isLocked(record)) return;
  if (!updateRecord(record, { status: 'cancelled' })) return;
  if (menu.open) menu.close();
  render();
  const restore = reversible ? () => restoreRecord(record, record.status, record.ended) : null;
  showNotice('Замер отменён', restore, 'Вернуть');
}

function showConfirmation(confirm) {
  find('#menu-actions').hidden = confirm;
  find('#menu-confirm').hidden = !confirm;
  find('#menu-counter').hidden = true;
  menuError.textContent = '';
  if (confirm) find('#menu-back').focus();
}

function openMenu(id) {
  selectedRecord = state.records.find((item) => item.id === id);
  const { gate, slot, title, status, countOnly } = selectedRecord;
  const locked = isLocked(selectedRecord);
  find('#menu-context').textContent = [lineLabel(selectedRecord), `гейт ${gate}`, slot && `слот ${slot}`, `старт ${title}`]
    .filter(Boolean).join(' · ');
  find('#menu-slot-form').hidden = countOnly || Boolean(selectedRecord.pilot);
  find('#menu-slot').value = slot;
  find('#menu-resume').hidden = status !== 'finished' || countOnly || locked;
  find('#menu-discard').hidden = locked;
  find('#menu-counter-open').hidden = locked;
  showConfirmation(false);
  if (locked) menuError.textContent = 'Отправляемый или принятый замер сохранён в журнале.';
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
function updateCounter() {
  const record = state.records.find((item) => item.id === selectedRecord.id);
  const count = Number(record.people);
  const unit = record.pilot?.unit === 'vehicles' ? 'машин' : 'людей';
  find('#counter-value').textContent = `${count} ${unit}`;
  find('#counter-minus').disabled = count <= 0;
  find('#counter-plus').disabled = count >= maxCount;
}

function stepCounter(amount) {
  if (isLocked(selectedRecord)) return;
  const record = state.records.find((item) => item.id === selectedRecord.id);
  const people = String(Math.max(0, Math.min(maxCount, Number(record.people) + amount)));
  if (!updateRecord(record, { people })) return;
  const field = find(`[data-record-id="${record.id}"] .people input`);
  if (field) setCountField(field, people);
  updateCounter();
}

find('#menu-counter-open').addEventListener('click', () => {
  find('#menu-actions').hidden = true;
  find('#menu-counter').hidden = false;
  updateCounter();
  find('#counter-plus').focus();
});
find('#counter-minus').addEventListener('click', () => stepCounter(-1));
find('#counter-plus').addEventListener('click', () => stepCounter(1));
find('#counter-done').addEventListener('click', () => menu.close());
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

function refreshFinishConfirmation() {
  const count = normalizeCount(find('#finish-count').value);
  find('#finish-confirm').disabled = count === null || count === '';
}

function confirmFinish(id) {
  const record = state.records.find((item) => item.id === id);
  if (record?.status !== 'active') return;
  const ended = Date.now();
  finishDraft = { id, ended };
  find('#finish-context').textContent = [
    lineLabel(record), `гейт ${record.gate}`, record.slot ? `слот ${record.slot}` : 'до открытия',
    `старт ${record.title}`,
  ].join(' · ');
  const preview = find('#finish-duration');
  preview.hidden = record.countOnly;
  preview.textContent = record.countOnly ? '' : duration({ ...record, ended });
  const input = find('#finish-count');
  const slots = record.pilot && !record.countOnly && record.pilot.eventId === state.pilotShift?.eventId
    ? slotsForGate(state.pilotShift, record.gate).filter((item) => Date.parse(item.opensAt) <= record.started)
    : [];
  const finishSlot = find('#finish-slot');
  finishSlot.replaceChildren(...slots.map((item) => new Option(slotDescription(item), item.id)));
  finishSlot.value = record.pilot?.slotId ?? '';
  find('#finish-slot-field').hidden = !finishSlot.value;
  setCountField(input, record.people);
  refreshFinishConfirmation();
  find('#finish-count-label').textContent = record.pilot?.unit === 'vehicles' ? 'Машин' : 'Людей';
  finishError.textContent = '';
  finishDialog.showModal();
}

for (const selector of ['#finish-close', '#finish-back']) {
  find(selector).addEventListener('click', () => finishDialog.close());
}
finishDialog.addEventListener('click', (event) => {
  if (event.target === finishDialog) finishDialog.close();
});
find('#finish-count').addEventListener('input', (event) => {
  finishError.textContent = '';
  editCountField(event.target, () => true, () => {
    finishError.textContent = `Введите целое число от 0 до ${maxCount}.`;
  });
  refreshFinishConfirmation();
});
find('#finish-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const record = state.records.find((item) => item.id === finishDraft?.id);
  if (record?.status !== 'active') return;
  const people = normalizeCount(find('#finish-count').value);
  if (people === null || people === '') return;
  const changes = { status: 'finished', ended: finishDraft.ended, finishedAt: Date.now(), people };
  if (!find('#finish-slot-field').hidden) {
    const choice = slotsForGate(state.pilotShift, record.gate).find((item) => item.id === find('#finish-slot').value);
    if (!choice || Date.parse(choice.opensAt) > record.started) return;
    changes.slot = choice.label;
    changes.slotAt = Date.parse(choice.startsAt);
    changes.pilot = { ...record.pilot, slotId: choice.id, slotNumber: choice.number };
  }
  if (!updateRecord(record, changes)) return;
  finishDialog.close();
  render();
  showNotice('Замер сохранён', () => restoreRecord(record, 'active'), 'Вернуть в работу');
});

function renderRow(record) {
  const row = find('#row-template').content.firstElementChild.cloneNode(true);
  row.dataset.recordId = record.id;
  const finished = record.status === 'finished';
  const duplicate = state.records.filter((item) => item.title === record.title).length > 1;
  row.querySelector('strong').textContent = record.title + (duplicate ? ` №${record.sequence}` : '');
  row.querySelector('small').textContent = record.pilot?.slotNumber
    ? `Замер №${record.pilot.slotNumber} · ${record.slot}` : record.slot ? `Слот ${record.slot}` : 'До открытия';
  const attempt = attemptNumber(record);
  row.querySelector('.attempt').textContent = attempt > 1 ? `Попытка №${attempt}` : '';
  const gateMeta = row.querySelector('.gate-meta');
  if (!finished && !record.pilot) gateMeta.dataset.gate = record.gate;
  gateMeta.textContent = finished || record.pilot ? `${lineLabel(record)} · гейт ${record.gate}` : `Гейт ${record.gate}`;
  gateMeta.hidden = !finished && !record.pilot && record.gate === gate.value.trim();
  const display = row.querySelector('output');
  display.setAttribute('aria-label', 'Длительность замера');
  display.textContent = record.countOnly ? '—' : duration(record);
  if (record.status === 'active' && !record.countOnly) display.dataset.started = record.started;

  const count = row.querySelector('.people input');
  const unit = record.pilot?.unit === 'vehicles' ? 'Машин' : 'Людей';
  count.closest('label').firstChild.textContent = unit + ' ';
  count.setAttribute('aria-label', `${unit}, ${lineLabel(record)}, старт ${record.title}`);
  setCountField(count, record.people);
  count.addEventListener('input', () => {
    editCountField(count, (people) => updateRecord(record, { people }));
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
    confirmFinish(record.id);
  });

  const more = row.querySelector('.more');
  more.setAttribute('aria-label', `Действия с замером ${record.title}${duplicate ? ' №' + record.sequence : ''}`);
  more.addEventListener('click', () => openMenu(record.id));
  if (record.pilot && finished) {
    row.dataset.deliveryId = record.id;
    renderDelivery(row, record);
  }

  return row;
}

function attemptNumber(record) {
  const slotKey = record.slotAt ?? (record.slot ? slotTimestamp(record.slot, record.started) : currentSlot(record.started));
  const line = record.pilot?.lineId ?? record.track;
  const event = record.pilot?.eventId;
  let number = 1;
  for (const previous of state.records) {
    if (previous.id === record.id) break;
    if (previous.status === 'cancelled' || previous.countOnly !== record.countOnly ||
        previous.gate.toLowerCase() !== record.gate.toLowerCase() ||
        previous.pilot?.eventId !== event || (previous.pilot?.lineId ?? previous.track) !== line) continue;
    if (record.countOnly) {
      if (event || new Date(previous.started).toDateString() === new Date(record.started).toDateString()) number++;
    } else if ((previous.slotAt ?? slotTimestamp(previous.slot, previous.started)) === slotKey) {
      number++;
    }
  }
  return number;
}

function slotsForGate(shift, gateId) {
  return shift.gates.find((item) => item.id === gateId)?.slots ?? shift.slots;
}

function slotDescription(item) {
  return item.number ? `№${item.number} · ${item.label}` : item.label;
}

function pickSlot(shift, gateId, now) {
  const slots = slotsForGate(shift, gateId);
  const selected = manualSlot?.eventId === shift.eventId && manualSlot.gateId === gateId
    ? slots.find((item) => item.id === manualSlot.id && Date.parse(item.opensAt) <= now) : null;
  return selected || availableSlot({ slots }, now);
}

function start(track) {
  if (!gate.value.trim()) {
    gate.focus();
    showNotice('Укажите гейт перед первым замером');
    return;
  }
  const started = Date.now();
  const shift = state.pilotShift;
  const selectedSlot = shift && pickSlot(shift, gate.value, started);
  const line = shift && pilotLine(track);
  if (shift && (!line || !pilotIsOpen(shift, started) || (!mode.checked && !selectedSlot))) return;
  const slotAt = mode.checked ? null : shift ? Date.parse(selectedSlot.startsAt) : currentSlot(started);
  const pilot = shift ? {
    eventId: shift.eventId, revision: shift.revision, lineId: line.id, lineLabel: line.label,
    unit: line.unit, slotId: mode.checked ? null : selectedSlot.id,
    slotNumber: mode.checked ? null : selectedSlot.number,
  } : null;
  if (slotAt !== null && activeTimer(gate.value.trim(), track, slotAt, null, pilot)) {
    refreshControls(started);
    return;
  }
  const title = clockFormat.format(started);
  const record = {
    id: crypto.randomUUID(),
    track, started, title,
    sequence: state.records.filter((item) => item.title === title).length + 1,
    gate: gate.value.trim(),
    slot: slotAt === null ? '' : shift ? selectedSlot.label : slotTime(slotAt),
    slotAt,
    ...(pilot && { pilot }),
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
  const hash = show ? '#journal' : '';
  if (location.hash !== hash) {
    history.pushState(null, '', location.pathname + location.search + hash);
  }
  renderScreen();
}

function renderScreen() {
  const show = location.hash === '#journal';
  journal.hidden = !show;
  find('#work').hidden = show;
  const toggle = find('#journal-toggle');
  toggle.textContent = show ? 'К замерам' : 'Журнал';
  toggle.setAttribute('aria-expanded', String(show));
}

function refreshControls(now = Date.now()) {
  const shift = state.pilotShift;
  const selectedSlot = shift && pickSlot(shift, gate.value, now);
  const slots = shift ? slotsForGate(shift, gate.value) : [];
  const opened = slots.filter((item) => Date.parse(item.opensAt) <= now);
  slotPicker.hidden = !shift || !opened.length || mode.checked;
  slot.hidden = !slotPicker.hidden;
  if (!slotPicker.hidden) {
    const automatic = availableSlot({ slots }, now);
    const options = [['', 'По времени · ' + (automatic ? slotDescription(automatic) : '—')],
      ...opened.map((item) => [item.id, slotDescription(item)])];
    const key = JSON.stringify(options);
    if (slotOptionsKey !== key) {
      slotPicker.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
      slotOptionsKey = key;
    }
    const selected = manualSlot?.eventId === shift.eventId && manualSlot.gateId === gate.value ? manualSlot.id : '';
    if (slotPicker.value !== selected) slotPicker.value = opened.some((item) => item.id === selected) ? selected : '';
  }
  const current = shift ? Date.parse(selectedSlot?.startsAt) : currentSlot(now);
  const currentLabel = shift ? selectedSlot?.label ?? '—' : slotTime(current);
  const nextAt = current + 10 * 60_000;
  const upcoming = slots.find((item) => Date.parse(item.opensAt) > now);
  const nextLabel = shift
    ? upcoming ? upcoming.label + ' с ' + new Intl.DateTimeFormat('ru-RU', {
      timeZone: shift.timeZone, hour: '2-digit', minute: '2-digit',
    }).format(Date.parse(upcoming.opensAt)) : '—'
    : slotTime(nextAt) + ' с ' + slotTime(nextAt - 60_000);
  if (slot.textContent !== currentLabel) slot.textContent = currentLabel;
  if (next.textContent !== nextLabel) next.textContent = nextLabel;
  const context = find('#launch-context');
  const gateLabel = gate.value.trim() ? `Гейт ${gate.value.trim()}` : 'Укажите гейт';
  const contextLabel = mode.checked ? `${gateLabel} · только количество` : `${gateLabel} · слот ${currentLabel}`;
  const selectedGate = shift?.gates.find((item) => item.id === gate.value);
  const gateClosed = selectedGate && isClosed(selectedGate, now);
  const launchLabel = gateClosed ? `${gateLabel} · закрыт` : contextLabel;
  if (context.textContent !== launchLabel) context.textContent = launchLabel;
  if (shift) {
    for (const option of pilotGate.options) {
      const item = shift.gates.find((candidate) => candidate.id === option.value);
      if (!item) continue;
      const closed = Boolean(isClosed(item, now));
      const label = item.label + (closed ? ' · закрыт' : '');
      if (option.disabled !== closed) option.disabled = closed;
      if (option.textContent !== label) option.textContent = label;
    }
  }
  for (const button of document.querySelectorAll('#launch .primary')) {
    const track = button.dataset.track;
    const line = shift && pilotLine(track, now);
    const unavailable = Boolean(shift && !line);
    button.hidden = unavailable;
    const section = find(`#tracks [data-track="${track}"]`);
    if (section) section.hidden = unavailable && !section.querySelector('.row');
    const pilot = line && { eventId: shift.eventId, lineId: line.id };
    const occupied = !mode.checked && activeTimer(gate.value.trim(), track, current, null, pilot);
    const blocked = shift && (!line || !pilotIsOpen(shift, now) || (!mode.checked && !selectedSlot));
    button.disabled = Boolean(occupied || blocked);
    const name = button.querySelector('strong');
    const displayName = line?.label ?? tracks[track];
    if (name.textContent !== displayName) name.textContent = displayName;
    const status = button.querySelector('span');
    let label = '+ Засечь';
    if (mode.checked) label = '+ Записать';
    else if (occupied) label = 'Замер идёт';
    if (blocked) label = !gate.value ? 'Выберите гейт' : !line ? 'Недоступен' : 'Слот закрыт';
    if (status.textContent !== label) status.textContent = label;
  }
}

function pilotLine(track, now = Date.now()) {
  const selectedGate = state.pilotShift.gates.find((item) => item.id === gate.value);
  if (!selectedGate || isClosed(selectedGate, now)) return undefined;
  const lines = selectedGate.lines;
  const known = lines.find((line) => line.id === (track === 'cold' ? 'хк' : 'тк'));
  const line = known || (lines.some((item) => ['хк', 'тк'].includes(item.id))
    ? undefined : lines[track === 'cold' ? 0 : 1]);
  return line && !isClosed(line, now) ? line : undefined;
}

function isClosed(place, now) {
  return place.closedAt && Date.parse(place.closedAt) <= now;
}

function pilotIsOpen(shift, now) {
  return !state.workClosed && Date.parse(shift.startsAt) <= now && now < Date.parse(shift.expiresAt);
}

function configureGate() {
  const shift = state.pilotShift;
  manualGate.hidden = Boolean(shift);
  pilotGate.hidden = !shift;
  gate = shift ? pilotGate : manualGate;
  if (shift) {
    pilotGate.replaceChildren(new Option('Выбрать', ''), ...shift.gates.map((item) => new Option(item.label, item.id)));
    pilotGate.value = shift.gates.some((item) => item.id === state.gate) ? state.gate : '';
  } else {
    manualGate.value = state.gate;
  }
}

function renderDelivery(row, record) {
  const label = row.querySelector('.delivery');
  const status = record.delivery?.status;
  label.hidden = false;
  label.textContent = {
    pending: 'Ждёт связи', accepted: 'Принят ботом', written: 'В таблице',
    rejected: 'Отклонён в тесте', needs_attention: 'Проверить таблицу',
  }[status] ?? (record.people === '' || normalizeCount(record.people) === null ? 'Проверьте количество' : 'На телефоне');
  row.querySelector('.people input').readOnly = Boolean(record.delivery?.payload);
}

function updateDelivery(record, delivery) {
  if (!updateRecord(record, { delivery })) return false;
  const row = find(`[data-delivery-id="${record.id}"]`);
  if (row) renderDelivery(row, { ...record, delivery });
  return true;
}

async function syncPilot(refresh = false) {
  if (syncing || !navigator.onLine || menu.open || finishDialog.open) return;
  if (!refresh && !state.pilotShift) return;
  syncing = true;
  const panel = find('#pilot-panel');
  const message = find('#pilot-status');
  try {
    if (refresh) {
      const { code, data } = await pilotRequest('shifts/current');
      pilotAvailable = code === 200 || code === 401;
      find('#pilot-login').hidden = code !== 401;
      if (code === 401) {
        panel.hidden = false;
        message.textContent = 'Введите код для связи с тестовым сервером.';
        return;
      }
      if (code === 200 && data === null) {
        if (!state.workClosed && save({ workClosed: true })) refreshControls();
        panel.hidden = false;
        message.textContent = 'Рабочая смена закрыта. Замеры остаются на телефоне.';
        return;
      }
      if (code === 200 && data && JSON.stringify(data) !== JSON.stringify(state.pilotShift)) {
        if (save({ pilotShift: data, workClosed: false })) {
          configureGate();
          render();
        }
      } else if (code === 200 && data && state.workClosed && save({ workClosed: false })) {
        refreshControls();
      }
      if (!state.pilotShift) return;
    }
    panel.hidden = false;
    find('#pilot-title').textContent = state.pilotShift.title;
    find('#pilot-sync').hidden = false;
    message.textContent = 'Тестовая смена';
    const ids = state.records.filter((record) => record.pilot && record.status === 'finished').map((record) => record.id);
    for (const id of ids) {
      const record = state.records.find((item) => item.id === id);
      if (record.status !== 'finished' || record.people === '' ||
          Date.now() - (record.finishedAt ?? record.ended) < 13_000) continue;
      const prior = record.delivery;
      if (['rejected', 'written'].includes(prior?.status)) continue;
      if (!prior && normalizeCount(record.people) === null) continue;
      const payload = prior?.payload ?? measurementPayload(record);
      const accepted = ['accepted', 'needs_attention'].includes(prior?.status);
      if (!prior && !updateDelivery(record, { payload, status: 'pending' })) continue;
      const response = accepted
        ? await pilotRequest('measurements/' + id)
        : await pilotRequest('measurements', payload);
      if (response.code === 401) {
        find('#pilot-login').hidden = false;
        message.textContent = 'Введите код для отправки замеров.';
        return;
      }
      if (response.code === 403 && ['work_shift_closed', 'measurement_outside_work_shift'].includes(response.data?.error)) {
        message.textContent = 'Отправка вне рабочей смены закрыта. Замер сохранён на телефоне.';
        return;
      }
      if (response.code >= 500) break;
      if (response.data?.status === 'accepted') {
        const status = response.data.sheetStatus === 'pending' ? 'accepted' : response.data.sheetStatus;
        if (status !== prior?.status) updateDelivery(record, { payload, status });
      } else if ([409, 422].includes(response.code)) {
        updateDelivery(record, { payload, status: 'rejected' });
      }
    }
  } catch {
    if (state.pilotShift) message.textContent = 'Сервер недоступен. Замеры остаются на телефоне.';
  } finally {
    syncing = false;
  }
}

configureGate();
slotPicker.addEventListener('change', () => {
  manualSlot = slotPicker.value ? { eventId: state.pilotShift.eventId, gateId: gate.value, id: slotPicker.value } : null;
  refreshControls();
});
for (const button of document.querySelectorAll('#launch .primary')) {
  button.addEventListener('click', () => start(button.dataset.track));
}
manualGate.addEventListener('input', () => refreshControls());
function changeGate() {
  if (!save({ gate: gate.value.trim() })) return;
  for (const meta of document.querySelectorAll('.gate-meta[data-gate]')) {
    meta.hidden = meta.dataset.gate === state.gate;
  }
  refreshControls();
}
manualGate.addEventListener('change', changeGate);
pilotGate.addEventListener('change', changeGate);
mode.addEventListener('change', render);
find('#journal-toggle').addEventListener('click', () => showJournal(journal.hidden));
window.addEventListener('popstate', renderScreen);
window.addEventListener('hashchange', renderScreen);
renderScreen();
render();
if (state.pilotShift) {
  find('#pilot-panel').hidden = false;
  find('#pilot-title').textContent = state.pilotShift.title;
  find('#pilot-status').textContent = 'Конфигурация сохранена на телефоне';
  find('#pilot-sync').hidden = false;
}
find('#pilot-sync').addEventListener('click', () => syncPilot(true));
find('#pilot-login').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = find('#pilot-token');
  setPilotToken(input.value);
  input.value = '';
  syncPilot(true);
});
window.addEventListener('online', () => syncPilot(true));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncPilot(true);
});
setInterval(() => {
  if (state.pilotShift || pilotAvailable) syncPilot(true);
}, 15_000);
syncPilot(true);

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
