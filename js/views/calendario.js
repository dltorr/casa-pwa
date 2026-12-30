// Calendario general: eventos (visitas, viajes…) + tareas con fecha.

import * as store from '../store.js';
import { h, icon, sheet, field, empty, sectionTitle, ymd, fmtDate, today, auditLine } from '../ui.js';
import { taskRow } from './tareas.js';
import * as tipos from '../tipos.js';
import { listaAvisos } from '../components/avisos-activos.js';

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const UPCOMING_MAX = 30;   // cuántos eventos se listan en «Próximos eventos»

// Avisos en el móvil: «avisos» = lista de minutos de antelación (y «aviso» = el primero,
// para la Raspberry antigua). Los manda la Raspberry (contenedor «avisos»). En los eventos
// de todo el día se cuenta desde las 9:00.
const AVISOS = [['', 'No avisar'], ['0', 'A la hora'], ['5', '5 min antes'], ['15', '15 min antes'],
  ['30', '30 min antes'], ['60', '1 h antes'], ['120', '2 h antes'], ['1440', '1 día antes'],
  ['2880', '2 días antes'], ['10080', '1 semana antes'], ['otro', 'Otro…']];
const UNIDADES = [['1', 'minutos'], ['60', 'horas'], ['1440', 'días'], ['10080', 'semanas']];
export function avisoLabel(min) {
  if (min == null) return '';
  const p = AVISOS.find(([v]) => v === String(min));
  if (p) return p[1];
  const [mult, name] = [...UNIDADES].reverse().find(([m]) => min % Number(m) === 0);
  return `${min / Number(mult)} ${name} antes`;
}

// Hora: los eventos antiguos no tienen ni allDay ni startTime -> son de todo el día.
const isAllDay = (e) => e.allDay !== false || !e.startTime;
const lastDay = (e) => e.end || e.start;

// Texto de hora de un evento visto en un día concreto.
// Varios días con hora: «desde 18:30» el primero, «hasta 20:00» el último, «Todo el día» en medio.
function timeLabel(e, day) {
  if (isAllDay(e)) return 'Todo el día';
  const multi = e.start !== lastDay(e);
  if (!multi) return e.endTime ? `${e.startTime}–${e.endTime}` : e.startTime;
  if (day === e.start) return 'desde ' + e.startTime;
  if (day === lastDay(e) && e.endTime) return 'hasta ' + e.endTime;
  return 'Todo el día';
}

// Orden dentro de un día: primero los de todo el día, luego por hora de inicio.
const sortTime = (e, day) => (!isAllDay(e) && e.start === day ? e.startTime : '');
const byTime = (day) => (a, b) => sortTime(a, day).localeCompare(sortTime(b, day)) || a.title.localeCompare(b.title, 'es');

// Iconos de los tipos presentes en un día, en el orden de la lista de tipos
function iconosDia(events) {
  if (!events.length) return [];
  const orden = tipos.lista();
  const presentes = [...new Set(events.map((e) => tipos.tipo(e.type).id))]
    .sort((a, b) => orden.findIndex((t) => t.id === a) - orden.findIndex((t) => t.id === b));
  const out = presentes.slice(0, 3).map((id) => {
    const t = tipos.tipo(id);
    return h('i', { class: 'cal-ico', style: `color:${t.color}`, 'aria-label': t.name }, t.icon);
  });
  if (presentes.length > 3) out.push(h('i', { class: 'cal-ico more' }, '+'));
  return out;
}

function eventRow(e, day) {
  return h('button', { class: 'row row-btn', type: 'button', onclick: () => eventSheet(e.id) },
    (() => { const t = tipos.tipo(e.type); return h('span', { class: 'tag', style: tipos.tagStyle(t) }, t.name); })(),
    h('span', { class: 'ev-time' }, timeLabel(e, day)),
    h('span', { class: 'row-title' }, e.title),
    listaAvisos(e).length ? h('span', { class: 'ev-bell', title: 'Avisos: ' + listaAvisos(e).map(avisoLabel).join(', ') }, icon('bell')) : null);
}

function eventSheet(id, day) {
  const isNew = !id;
  const e = isNew
    ? { title: '', type: tipos.lista()[0].id, start: day, end: '', allDay: true, startTime: '', endTime: '', notes: '' }
    : store.get('calendario').find((x) => x.id === id);
  if (!e) return;

  const title = h('input', { type: 'text', value: e.title, required: true, placeholder: 'Ej. Visita de los abuelos' });
  const type = h('select', { value: tipos.lista().some((t) => t.id === e.type) ? e.type : tipos.tipo(e.type).id },
    tipos.lista().map((t) => h('option', { value: t.id }, `${t.icon} ${t.name}`)));
  const start = h('input', { type: 'date', value: e.start, required: true });
  const end = h('input', { type: 'date', value: e.end || '' });
  const notes = h('textarea', { rows: '3', placeholder: 'Notas' }, e.notes || '');

  const allDay = h('input', { type: 'checkbox', class: 'switch' });
  allDay.checked = isNew ? false : isAllDay(e);
  const startTime = h('input', { type: 'time', value: e.startTime || '' });
  const endTime = h('input', { type: 'time', value: e.endTime || '' });
  const times = h('div', { class: 'field-row' }, field('Hora inicio', startTime), field('Hora fin (opcional)', endTime));
  const syncTimes = () => { times.hidden = allDay.checked; startTime.required = !allDay.checked; };
  allDay.addEventListener('change', () => { syncTimes(); if (!allDay.checked && !startTime.value) startTime.focus(); });
  syncTimes();

  // Avisos encadenados: siempre hay una casilla más en «No avisar»; al elegir un aviso en
  // la última, aparece otra debajo. Cada casilla: preajustes + «Otro…» con número y unidad.
  const NOMBRES = ['Avisar', 'Segundo aviso', 'Tercer aviso'];
  const avisoBox = h('div', { class: 'avisos-box' });
  const avisoHint = h('p', { class: 'hint' });
  let filas = [];
  function filaAviso(min) {
    const cur = min == null ? '' : String(min);
    const isPreset = AVISOS.some(([v]) => v === cur);
    const sel = h('select', { value: isPreset ? cur : 'otro' }, AVISOS.map(([v, l]) => h('option', { value: v }, l)));
    const [uMult] = !isPreset ? [...UNIDADES].reverse().find(([m]) => min % Number(m) === 0) : ['60'];
    const num = h('input', { type: 'number', inputmode: 'numeric', min: '0', step: '1', value: !isPreset ? String(min / Number(uMult)) : '' });
    const unit = h('select', { value: uMult }, UNIDADES.map(([v, l]) => h('option', { value: v }, l)));
    const otro = h('div', { class: 'field-row' }, field('Cuánto antes', num), field('Unidad', unit));
    const lab = h('span');
    const wrap = h('label', { class: 'field aviso-sel' }, lab, sel);
    const f = {
      sel, num, el: h('div', {}, wrap, otro),
      setNombre: (i) => { lab.textContent = NOMBRES[i] || `Aviso ${i + 1}`; },
      valor: () => (sel.value === '' ? null
        : sel.value === 'otro' ? (num.value !== '' && Number(num.value) >= 0 ? Math.round(Number(num.value) * Number(unit.value)) : NaN)
          : Number(sel.value)),
    };
    const sync = () => { otro.hidden = sel.value !== 'otro'; num.required = sel.value === 'otro'; };
    sel.addEventListener('change', () => { sync(); rehacer(); if (sel.value === 'otro') num.focus(); });
    sync();
    return f;
  }
  function rehacer() {
    // Quita las casillas vacías salvo la última y añade una vacía al final si hace falta
    filas = filas.filter((f, i) => f.sel.value !== '' || i === filas.length - 1);
    if (!filas.length || filas[filas.length - 1].sel.value !== '') filas.push(filaAviso(null));
    filas.forEach((f, i) => f.setNombre(i));
    avisoBox.replaceChildren(...filas.map((f) => f.el));
    avisoHint.textContent = filas.length > 1 && allDay.checked ? 'En los eventos de todo el día se cuenta desde las 9:00.' : '';
  }
  filas = listaAvisos(e).map(filaAviso);
  rehacer();
  allDay.addEventListener('change', rehacer);

  sheet(isNew ? 'Nuevo evento' : 'Evento', [
    field('Título', title), field('Tipo', type),
    h('label', { class: 'switch-row' }, h('span', {}, 'Todo el día'), allDay),
    field('Desde', start), field('Hasta (opcional)', end), times,
    avisoBox, avisoHint,
    field('Notas', notes),
    isNew ? null : auditLine(e),
  ], {
    onSave: () => {
      const data = {
        title: title.value.trim(),
        type: type.value,
        start: start.value,
        end: end.value && end.value > start.value ? end.value : '',
        allDay: allDay.checked,
        startTime: allDay.checked ? '' : startTime.value,
        endTime: allDay.checked ? '' : endTime.value,
        notes: notes.value,
      };
      const vals = filas.map((f) => f.valor()).filter((v) => v !== null);
      if (vals.some((v) => !Number.isFinite(v))) return false;
      data.avisos = [...new Set(vals)];
      data.aviso = data.avisos.length ? data.avisos[0] : null;
      if (!data.title || !data.start) return false;
      if (!data.allDay && !data.startTime) return false;
      // En un solo día, una hora de fin anterior o igual a la de inicio no tiene sentido: se descarta.
      if (!data.end && data.endTime && data.endTime <= data.startTime) data.endTime = '';
      store.update('calendario', (list) => {
        if (isNew) list.push({ id: store.uid(), ...data });
        else Object.assign(list.find((i) => i.id === id) || {}, data);
      });
    },
    onDelete: isNew ? null : () => store.update('calendario', (list) => list.filter((i) => i.id !== id)),
  });
}

export default function render(root) {
  const cursor = new Date();
  cursor.setDate(1);
  let selected = today();

  const monthTitle = h('span', { class: 'cal-title' });
  const head = h('div', { class: 'cal-head' },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mes anterior', onclick: () => { cursor.setMonth(cursor.getMonth() - 1); draw(); } }, icon('back')),
    monthTitle,
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mes siguiente', onclick: () => { cursor.setMonth(cursor.getMonth() + 1); draw(); } }, icon('chevron')));
  const grid = h('div', { class: 'cal-grid' });
  const dayTitle = sectionTitle('');
  const dayList = h('div', { class: 'list' });
  const addBtn = h('button', { class: 'btn primary block', type: 'button', onclick: () => eventSheet(null, selected) }, icon('plus'), 'Añadir evento');
  const upcomingList = h('div', { class: 'upcoming' });

  const itemsOn = (day) => ({
    events: store.get('calendario').filter((e) => e.start <= day && lastDay(e) >= day).sort(byTime(day)),
    tasks: store.get('tareas').filter((t) => t.date === day),
  });

  function draw() {
    const month = cursor.toLocaleDateString('es-ES', { month: 'long' });
    monthTitle.textContent = month.charAt(0).toUpperCase() + month.slice(1) + ' ' + cursor.getFullYear();
    const offset = (cursor.getDay() + 6) % 7; // lunes = 0
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1 - offset);
    const now = today();

    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
      const key = ymd(d);
      const { events, tasks } = itemsOn(key);
      const cls = ['cal-day',
        d.getMonth() !== cursor.getMonth() && 'out',
        key === now && 'today',
        key === selected && 'sel'].filter(Boolean).join(' ');
      cells.push(h('button', { type: 'button', class: cls, onclick: () => { selected = key; draw(); } },
        h('span', { class: 'num' }, d.getDate()),
        // Un icono por cada tipo de evento del día (hasta 3, y «+» si hay más); tareas, su punto.
        h('span', { class: 'dots' },
          ...iconosDia(events),
          tasks.length ? h('i', { class: 'dot task' }) : null)));
    }
    grid.replaceChildren(...WEEKDAYS.map((w) => h('span', { class: 'cal-wd' }, w)), ...cells);

    dayTitle.textContent = fmtDate(selected, true);
    const { events, tasks } = itemsOn(selected);
    const rows = [
      ...events.map((e) => eventRow(e, selected)),
      ...tasks.map((t) => taskRow(t, { showDate: false })),
    ];
    dayList.replaceChildren(...(rows.length ? rows : [empty('Nada este día.')]));
    drawUpcoming(now);
  }

  // Próximos eventos desde hoy, agrupados por día. Uno que ya ha empezado y sigue va en «hoy».
  function drawUpcoming(now) {
    const list = store.get('calendario')
      .filter((e) => lastDay(e) >= now)
      .map((e) => ({ e, day: e.start < now ? now : e.start }))
      .sort((a, b) => a.day.localeCompare(b.day) || byTime(a.day)(a.e, b.e))
      .slice(0, UPCOMING_MAX);
    if (!list.length) { upcomingList.replaceChildren(empty('No hay eventos próximos.')); return; }
    const out = [];
    let group = null;
    list.forEach(({ e, day }) => {
      if (day !== group) {
        group = day;
        out.push(h('div', { class: 'up-day' }, day === now ? 'Hoy · ' + fmtDate(day) : fmtDate(day)));
      }
      out.push(eventRow(e, day));
    });
    upcomingList.replaceChildren(...out);
  }

  root.append(h('div', { class: 'view' }, head, grid, dayTitle, dayList, addBtn,
    sectionTitle('Próximos eventos'), upcomingList));
  const unsubs = ['calendario', 'tareas', 'tipos'].map((s) => store.subscribe(s, draw));
  draw();
  return () => unsubs.forEach((u) => u());
}
