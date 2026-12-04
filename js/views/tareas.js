// Tareas. Las que tienen fecha aparecen también en el calendario.
// Las pendientes se ordenan a mano arrastrando el asa (campo «orden», compartido entre
// móviles); las que aún no tienen orden van detrás, por fecha. Las hechas, al final.

import * as store from '../store.js';
import { h, icon, sheet, field, empty, fmtDate, today, auditLine } from '../ui.js';
import { handle, reorderable } from '../components/reorder.js';

export function toggleTask(id, done) {
  store.update('tareas', (list) => {
    const x = list.find((t) => t.id === id);
    if (x) x.done = done;
  });
}

export function taskSheet(id) {
  const t = store.get('tareas').find((x) => x.id === id);
  if (!t) return;
  const title = h('input', { type: 'text', value: t.title, required: true });
  const date = h('input', { type: 'date', value: t.date || '' });
  const notes = h('textarea', { rows: '3', placeholder: 'Notas' }, t.notes || '');

  sheet('Tarea', [
    field('Título', title),
    field('Fecha (opcional · aparece en el calendario)', date),
    field('Notas', notes),
    auditLine(t),
  ], {
    onSave: () => store.update('tareas', (list) => {
      const x = list.find((i) => i.id === id);
      if (!x) return;
      x.title = title.value.trim() || x.title;
      x.date = date.value;
      x.notes = notes.value;
    }),
    onDelete: () => store.update('tareas', (list) => list.filter((i) => i.id !== id)),
  });
}

export function taskRow(t, { showDate = true, drag = false } = {}) {
  const late = !t.done && t.date && t.date < today();
  return h('div', { class: 'row' + (t.done ? ' done' : ''), 'data-id': t.id },
    drag ? handle('Arrastrar ' + t.title) : null,
    h('input', {
      type: 'checkbox', class: 'check', checked: t.done, 'aria-label': 'Hecha',
      onchange: (e) => toggleTask(t.id, e.target.checked),
    }),
    h('button', { class: 'row-main', type: 'button', onclick: () => taskSheet(t.id) },
      h('span', { class: 'row-title' }, t.title),
      showDate && t.date ? h('span', { class: 'badge' + (late ? ' late' : '') }, fmtDate(t.date)) : null));
}

export default function render(root) {
  const input = h('input', { type: 'text', placeholder: 'Nueva tarea…', autocomplete: 'off', 'aria-label': 'Nueva tarea' });
  const addForm = h('form', {
    class: 'add-row',
    onsubmit: (e) => {
      e.preventDefault();
      const title = input.value.trim();
      if (!title) return;
      store.update('tareas', (list) => {
        const max = Math.max(-1, ...list.map((t) => (typeof t.orden === 'number' ? t.orden : -1)));
        list.push({ id: store.uid(), title, done: false, date: '', notes: '', orden: max + 1 });
      });
      input.value = '';
    },
  }, input, h('button', { class: 'btn primary', type: 'submit' }, icon('plus'), 'Añadir'));

  const list = h('div', { class: 'list' });
  const doneList = h('div', { class: 'list' });
  const key = (t) => t.date || '9999-99-99';
  const ord = (t) => (typeof t.orden === 'number' ? t.orden : Infinity);

  // Al soltar: las pendientes quedan numeradas 0, 1, 2… en el orden nuevo.
  reorderable(list, {
    item: '.row[data-id]',
    onDrop: (ids) => store.update('tareas', (all) => {
      ids.forEach((id, i) => { const x = all.find((t) => t.id === id); if (x) x.orden = i; });
    }),
  });

  function draw() {
    const all = store.get('tareas');
    const pending = all.filter((t) => !t.done)
      .sort((a, b) => (ord(a) - ord(b)) || key(a).localeCompare(key(b)));
    const done = all.filter((t) => t.done).sort((a, b) => key(a).localeCompare(key(b)));
    list.replaceChildren(...(pending.length ? pending.map((t) => taskRow(t, { drag: pending.length > 1 }))
      : [empty(done.length ? 'Todo hecho.' : 'Sin tareas. Añade la primera.')]));
    doneList.replaceChildren(...done.map((t) => taskRow(t)));
  }

  root.append(h('div', { class: 'view' }, addForm, list, doneList));
  const unsub = store.subscribe('tareas', draw);
  draw();
  return unsub;
}
