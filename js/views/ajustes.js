// Ajustes: conexión al broker + habitaciones y ubicaciones (usadas por Almacenaje y, en el futuro, el mapa).

import * as store from '../store.js';
import { h, icon, field, empty, sectionTitle, sheet } from '../ui.js';
import { VERSION } from '../version.js';
import { FLOORS } from './casa.js';
import { handle, reorderable } from '../components/reorder.js';
import * as push from '../push.js';
import * as tipos from '../tipos.js';
import { BAR_SIZE, FIXED, info, order, setOrder, isHidden, setHidden, barRoutes, onTabsChange } from '../tabs.js';

function connectionForm() {
  const c = store.getConn();
  const url = h('input', { type: 'text', value: c.url || '', placeholder: 'wss://…:8084/mqtt', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const user = h('input', { type: 'text', value: c.user || '', autocapitalize: 'off', autocomplete: 'off' });
  const pass = h('input', { type: 'password', value: c.pass || '', autocomplete: 'off' });
  const statusLine = h('p', { class: 'hint' });
  const unsub = store.onStatus((s) => { statusLine.textContent = 'Estado: ' + s.text; });

  const form = h('form', {
    class: 'panel',
    onsubmit: (e) => {
      e.preventDefault();
      store.setConn({ url: url.value.trim(), user: user.value.trim(), pass: pass.value });
    },
  },
    field('URL del broker', url),
    field('Usuario (distingue mayúsculas)', user),
    field('Contraseña', pass),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Guardar y conectar'),
    statusLine);
  return { form, unsub };
}

const updateRoom = (roomId, fn) => store.update('config', (c) => {
  c.rooms = c.rooms || [];
  const r = c.rooms.find((x) => x.id === roomId);
  if (r) fn(r);
});

function roomCard(r) {
  const locInput = h('input', { type: 'text', placeholder: 'Nueva ubicación…', autocomplete: 'off', 'aria-label': 'Nueva ubicación en ' + r.name });

  return h('div', { class: 'card room' },
    h('div', { class: 'room-head' },
      h('span', { class: 'card-title' }, r.name),
      h('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'Renombrar',
        onclick: () => {
          const n = prompt('Nombre de la habitación', r.name);
          // Al renombrar se fija el código anterior: así los sensores siguen enlazados.
          if (n && n.trim()) updateRoom(r.id, (x) => { x.code = store.roomCode(x); x.name = n.trim(); });
        },
      }, icon('edit')),
      h('button', {
        class: 'icon-btn', type: 'button', 'aria-label': 'Borrar habitación',
        onclick: () => {
          if (!confirm(`¿Borrar "${r.name}" y sus ubicaciones? Los objetos quedarán sin ubicar.`)) return;
          store.update('config', (c) => { c.rooms = (c.rooms || []).filter((x) => x.id !== r.id); });
          store.update('almacen', (l) => l.map((i) => (i.roomId === r.id ? { ...i, roomId: '', locationId: '' } : i)));
        },
      }, icon('trash'))),
    h('div', { class: 'room-map' },
      h('button', {
        type: 'button', class: 'code-btn', 'aria-label': 'Cambiar código para sensores',
        onclick: () => {
          const c = prompt('Código para sensores (lo que el nodo manda en "ubic")', store.roomCode(r));
          if (c != null && store.slug(c)) updateRoom(r.id, (x) => { x.code = store.slug(c); });
        },
      }, 'código: ', h('code', {}, store.roomCode(r))),
      h('span', { class: 'hint' }, r.pos
        ? 'en el mapa · ' + ((FLOORS.find((f) => f.id === r.pos.floor) || {}).label || '').toLowerCase()
        : 'sin colocar'),
      h('a', { class: 'btn small', href: '#/casa?colocar=' + r.id }, r.pos ? 'Recolocar' : 'Colocar en el mapa')),
    h('div', { class: 'chips' },
      r.locations.length
        ? r.locations.map((l) => h('span', { class: 'chip' }, l.name,
          h('button', {
            class: 'chip-x', type: 'button', 'aria-label': 'Quitar ' + l.name,
            onclick: () => {
              updateRoom(r.id, (x) => { x.locations = x.locations.filter((i) => i.id !== l.id); });
              store.update('almacen', (list) => list.map((i) => (i.locationId === l.id ? { ...i, locationId: '' } : i)));
            },
          }, '×')))
        : h('span', { class: 'hint' }, 'Sin ubicaciones')),
    h('form', {
      class: 'add-row tight',
      onsubmit: (e) => {
        e.preventDefault();
        const n = locInput.value.trim();
        if (n) updateRoom(r.id, (x) => { x.locations.push({ id: store.uid(), name: n }); });
      },
    }, locInput, h('button', { class: 'icon-btn', type: 'submit', 'aria-label': 'Añadir ubicación' }, icon('plus'))));
}

function nameForm() {
  const input = h('input', { type: 'text', value: store.getUserName(), placeholder: 'Ej. Juan', autocomplete: 'given-name' });
  const saved = h('p', { class: 'hint' }, 'Aparece en las tarjetas como quién las crea o modifica. Se guarda solo en este móvil.');
  return h('form', {
    class: 'panel',
    onsubmit: (e) => {
      e.preventDefault();
      if (!input.value.trim()) return;
      store.setUserName(input.value);
      saved.textContent = 'Guardado: ' + store.getUserName();
    },
  }, field('Nombre de quien usa este móvil', input), h('button', { class: 'btn primary block', type: 'submit' }, 'Guardar nombre'), saved);
}

// Tipos de evento del calendario (compartidos): nombre, icono y color; se ordenan arrastrando.
function tiposPanel() {
  const list = h('div', { class: 'list tipos-list' });
  reorderable(list, {
    item: '.row[data-id]',
    onDrop: (ids) => store.update('tipos', (l) => {
      const actual = l.length ? l : tipos.DEFAULT_TIPOS.map((t) => ({ ...t }));
      const nueva = ids.map((id) => actual.find((t) => t.id === id)).filter(Boolean);
      l.splice(0, l.length, ...nueva);
    }),
  });

  function editar(t) {
    const isNew = !t;
    const cur = t || { name: '', icon: '●', color: tipos.COLORES[0] };
    let icono = cur.icon, color = cur.color;
    const name = h('input', { type: 'text', value: cur.name, required: true, placeholder: 'Ej. Médico', autocomplete: 'off' });
    const preview = h('span', { class: 'tipo-preview' });
    const custom = h('input', { type: 'text', value: '', placeholder: 'O escribe un emoji', autocomplete: 'off', class: 'tipo-custom' });
    const pintaPreview = () => { preview.textContent = icono; preview.style.color = color; };
    const iconBtns = [...tipos.SIMBOLOS, ...tipos.EMOJIS].map((c) => h('button', {
      type: 'button', class: 'tipo-ico', 'aria-pressed': String(c === icono),
      onclick: () => { icono = c; custom.value = ''; iconBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === c))); pintaPreview(); },
    }, c));
    custom.addEventListener('input', () => {
      const c = tipos.unIcono(custom.value);
      if (c) { icono = c; iconBtns.forEach((b) => b.setAttribute('aria-pressed', 'false')); pintaPreview(); }
    });
    const colorIn = h('input', { type: 'color', value: color, class: 'tipo-color-in', 'aria-label': 'Otro color' });
    const colorBtns = tipos.COLORES.map((c) => h('button', {
      type: 'button', class: 'tipo-color', style: `background:${c}`, 'aria-label': c, 'aria-pressed': String(c === color),
      onclick: () => { color = c; colorIn.value = c; colorBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('aria-label') === c))); pintaPreview(); },
    }));
    colorIn.addEventListener('input', () => { color = colorIn.value; colorBtns.forEach((b) => b.setAttribute('aria-pressed', 'false')); pintaPreview(); });
    pintaPreview();

    // Borrar: si hay eventos de este tipo, se pasan a otro
    const usados = t ? (store.get('calendario') || []).filter((e) => e.type === t.id).length : 0;
    const otros = t ? tipos.lista().filter((x) => x.id !== t.id) : [];
    const destino = h('select', {}, otros.map((x) => h('option', { value: x.id }, `${x.icon} ${x.name}`)));

    sheet(isNew ? 'Nuevo tipo de evento' : 'Tipo de evento', [
      h('div', { class: 'tipo-head' }, preview, field('Nombre', name)),
      h('div', { class: 'field' }, h('span', {}, 'Icono'), h('div', { class: 'tipo-icos' }, iconBtns), custom),
      h('div', { class: 'field' }, h('span', {}, 'Color'), h('div', { class: 'tipo-colores' }, colorBtns, colorIn)),
      t && usados && otros.length ? field(`Si lo borras, sus ${usados} evento${usados === 1 ? '' : 's'} pasan a`, destino) : null,
    ], {
      onSave: () => {
        const n = name.value.trim();
        if (!n) return false;
        store.update('tipos', (l) => {
          if (!l.length) l.push(...tipos.DEFAULT_TIPOS.map((x) => ({ ...x })));
          if (isNew) l.push({ id: store.uid(), name: n, icon: icono, color });
          else Object.assign(l.find((x) => x.id === t.id) || {}, { name: n, icon: icono, color });
        });
        return true;
      },
      onDelete: t && otros.length ? () => {
        if (usados) {
          const to = destino.value;
          store.update('calendario', (cal) => { cal.forEach((e) => { if (e.type === t.id) e.type = to; }); });
        }
        store.update('tipos', (l) => {
          if (!l.length) l.push(...tipos.DEFAULT_TIPOS.map((x) => ({ ...x })));
          const i = l.findIndex((x) => x.id === t.id);
          if (i >= 0) l.splice(i, 1);
        });
      } : null,
    });
  }

  function paint() {
    const l = tipos.lista();
    list.replaceChildren(...l.map((t) => h('div', { class: 'row', 'data-id': t.id },
      l.length > 1 ? handle('Arrastrar ' + t.name) : null,
      h('span', { class: 'tipo-row-ico', style: `color:${t.color}` }, t.icon),
      h('button', { type: 'button', class: 'row-title tipo-row-btn', onclick: () => editar(t) }, t.name),
      h('span', { class: 'tag', style: tipos.tagStyle(t) }, t.name),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Editar ' + t.name, onclick: () => editar(t) }, icon('edit')))));
  }
  paint();
  const unsub = store.subscribe('tipos', paint);
  const el = h('div', { class: 'panel' },
    h('p', { class: 'hint tabs-hint' }, 'Comunes a todos los móviles. El icono es el que sale en el calendario; ordénalos arrastrando ≡.'),
    list,
    h('button', { type: 'button', class: 'btn block tipo-add', onclick: () => editar(null) }, icon('plus'), 'Añadir tipo'));
  return { el, unsub };
}

// Avisos del calendario en este móvil (Web Push, los manda la Raspberry).
function avisosPanel() {
  const state = h('p', { class: 'hint' });
  const msg = h('p', { class: 'hint', hidden: true });
  const btn = h('button', { class: 'btn primary block', type: 'button' });
  const test = h('button', { class: 'btn block', type: 'button', hidden: true }, 'Enviar un aviso de prueba');
  let st = 'inactivo';
  const say = (t) => { msg.textContent = t; msg.hidden = !t; };
  async function paint() {
    st = await push.status();
    const text = {
      activo: 'Activados en este móvil.',
      inactivo: 'Desactivados en este móvil.',
      denegado: 'El permiso de notificaciones está denegado. Actívalo en los ajustes del móvil para esta app.',
      'no-soportado': push.isIOS() && !push.standalone()
        ? 'Para recibir avisos, añade la app a la pantalla de inicio y ábrela desde ahí.'
        : 'Este navegador no admite avisos.',
    }[st];
    state.textContent = text + (st !== 'no-soportado' && !push.serverReady() ? ' La Raspberry aún no ha publicado su clave de avisos.' : '');
    btn.hidden = st === 'no-soportado' || st === 'denegado';
    btn.textContent = st === 'activo' ? 'Desactivar avisos en este móvil' : 'Activar avisos en este móvil';
    btn.className = 'btn block ' + (st === 'activo' ? '' : 'primary');
    test.hidden = st !== 'activo';
  }
  btn.addEventListener('click', async () => {
    btn.disabled = true; say('');
    try {
      if (st === 'activo') await push.disable(); else await push.enable();
      say(st === 'activo' ? 'Avisos desactivados.' : 'Listo: este móvil recibirá los avisos del calendario.');
    } catch (err) { say(err.message || String(err)); }
    btn.disabled = false;
    paint();
  });
  test.addEventListener('click', () => {
    say(push.sendTest() ? 'Pedido a la Raspberry: debería llegar en unos segundos.' : 'Sin conexión con el servidor.');
  });
  paint();
  return h('div', { class: 'panel' }, state, btn, test, msg);
}

// Pestañas de este móvil: tarjetas que se ordenan arrastrando el asa (≡) o con las
// flechas, y un interruptor para mostrarlas u ocultarlas. Las 4 primeras activas van a la
// barra inferior (se ven en azul); el resto, dentro de «Más».
function tabsPanel() {
  const list = h('div', { class: 'tabs-list', 'data-noswipe': '' });
  reorderable(list, { item: '.tab-card', onDrop: setOrder });

  const move = (route, delta) => {
    const o = order();
    const i = o.indexOf(route);
    const j = i + delta;
    if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    setOrder(o);
  };

  function card(route, i, total, bar) {
    const [, ic, label] = info(route);
    const hidden = isHidden(route);
    const sw = !FIXED.has(route) && h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Mostrar ' + label });
    if (sw) {
      sw.checked = !hidden;
      sw.addEventListener('change', () => setHidden(route, !sw.checked));
    }
    const el = h('div', { class: 'tab-card' + (bar ? ' in-bar' : '') + (hidden ? ' is-hidden' : ''), 'data-id': route },
      handle('Arrastrar ' + label),
      h('span', { class: 'tab-row-name' }, icon(ic), h('span', {}, label)),
      h('span', { class: 'tab-arrows' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Subir ' + label, disabled: i === 0, onclick: () => move(route, -1) }, icon('chup')),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Bajar ' + label, disabled: i === total - 1, onclick: () => move(route, 1) }, icon('chdown'))),
      sw || h('span', { class: 'switch-spacer' }));
    return el;
  }

  function paint() {
    const o = order();
    const bar = new Set(barRoutes());
    list.replaceChildren(...o.map((r, i) => card(r, i, o.length, bar.has(r))));
  }
  paint();
  const unsub = onTabsChange(paint);

  const el = h('div', { class: 'panel' },
    h('p', { class: 'hint tabs-hint' },
      `Solo en este móvil. Las ${BAR_SIZE} primeras activas (en azul) salen abajo; el resto, dentro de «Más». `
      + 'Ordénalas arrastrando ≡ o con las flechas. Las ocultas no salen en ningún sitio, pero sus datos se siguen guardando.'),
    list);
  return { el, unsub };
}

export default function render(root) {
  const conn = connectionForm();
  const tabs = tabsPanel();
  const tiposEl = tiposPanel();

  const roomInput = h('input', { type: 'text', placeholder: 'Nueva habitación…', autocomplete: 'off', 'aria-label': 'Nueva habitación' });
  const roomForm = h('form', {
    class: 'add-row',
    onsubmit: (e) => {
      e.preventDefault();
      const name = roomInput.value.trim();
      if (!name) return;
      store.update('config', (c) => { c.rooms = c.rooms || []; c.rooms.push({ id: store.uid(), name, code: store.slug(name), locations: [] }); });
      roomInput.value = '';
    },
  }, roomInput, h('button', { class: 'btn primary', type: 'submit' }, icon('plus'), 'Añadir'));

  const roomsEl = h('div', { class: 'cards' });
  const draw = () => {
    const rs = store.rooms();
    roomsEl.replaceChildren(...(rs.length ? rs.map(roomCard) : [empty('Sin habitaciones todavía.')]));
  };

  root.append(h('div', { class: 'view' },
    sectionTitle('Tu nombre'),
    nameForm(),
    sectionTitle('Tipos de evento'),
    tiposEl.el,
    sectionTitle('Avisos del calendario'),
    avisosPanel(),
    sectionTitle('Pestañas'),
    tabs.el,
    sectionTitle('Conexión'),
    conn.form,
    sectionTitle('Habitaciones y ubicaciones'),
    roomForm,
    roomsEl,
    h('p', { class: 'hint center' }, 'Casa · versión ' + VERSION)));

  const unsub = store.subscribe('config', draw);
  draw();
  return () => { unsub(); conn.unsub(); tabs.unsub(); tiposEl.unsub(); };
}
