// Reparaciones de la casa: una tarjeta por arreglo con pasos, materiales por grupos,
// herramientas, tutoriales, profesional, garantía y costes. Dos vistas:
//   #/reparaciones               lista (filtros) + «Compra de arreglos»
//   #/reparaciones?id=<id>       detalle editable de una reparación
//
// Datos compartidos (sección «reparaciones»):
//   { id, name, desc, estado, prioridad, zona, cuando: {tipo:'mes'|'semana', valor}, fin,
//     pasos: [{id, text, done}],
//     materiales: [{id, grupo, name, qty, unit, price, link, estado}],   estado: pendiente|comprado|tengo
//     herramientas: [{id, name, price, link, estado}],
//     tutoriales: [{id, title, url}],
//     profesional: {nombre, telefono, presupuesto}, garantia: {hasta, notas}, costeReal }
// Coste estimado = materiales (cantidad × precio) + presupuesto del profesional.
// Las herramientas se cuentan aparte (se compran una vez y sirven para más arreglos).

import * as store from '../store.js';
import { h, icon, sheet, field, empty, sectionTitle, fmtDate, today, auditLine } from '../ui.js';
import { handle, reorderable } from '../components/reorder.js';

const SECTION = 'reparaciones';
const ESTADOS = [['idea', 'Idea'], ['plan', 'Planificada'], ['curso', 'En curso'], ['hecha', 'Hecha']];
const PRIORIDADES = [['urgente', 'Urgente'], ['normal', 'Normal'], ['baja', 'Cuando se pueda']];
const COMPRA = [['pendiente', 'Por comprar'], ['comprado', 'Comprado'], ['tengo', 'Lo tengo']];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const label = (list, k) => (list.find(([v]) => v === k) || [k, k])[1];

// ---------- Números ----------
const parseNum = (s) => {
  const v = parseFloat(String(s ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : null;
};
const fmt = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—'
  : v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }));
const eur = (v, d = 2) => (v == null ? '—' : fmt(v, d) + ' €');
const numInput = (value, placeholder) => h('input', {
  type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder,
  value: value == null ? '' : String(value).replace('.', ','),
});

// ---------- Cálculos ----------
const all = () => store.get(SECTION) || [];
const find = (id) => all().find((r) => r.id === id);
const matCost = (m) => (Number.isFinite(m.qty) && Number.isFinite(m.price) ? m.qty * m.price : 0);
const materialesTotal = (r) => (r.materiales || []).reduce((s, m) => s + matCost(m), 0);
const herramientasTotal = (r) => (r.herramientas || []).reduce((s, t) => s + (Number.isFinite(t.price) ? t.price : 0), 0);
const presupuesto = (r) => (r.profesional && Number.isFinite(r.profesional.presupuesto) ? r.profesional.presupuesto : 0);
const estimado = (r) => materialesTotal(r) + presupuesto(r);
const pendienteGastar = (r) => (r.estado === 'hecha' ? 0
  : (r.materiales || []).filter((m) => m.estado === 'pendiente').reduce((s, m) => s + matCost(m), 0)
    + (r.herramientas || []).filter((t) => t.estado === 'pendiente').reduce((s, t) => s + (t.price || 0), 0)
    + presupuesto(r));
const gastado = (r) => (Number.isFinite(r.costeReal) ? r.costeReal : estimado(r));
const progreso = (r) => { const p = r.pasos || []; return [p.filter((x) => x.done).length, p.length]; };

// Semana ISO de una fecha 'AAAA-MM-DD' -> 'AAAA-Www'
function isoWeek(ymdStr) {
  const d = new Date(ymdStr + 'T12:00:00');
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day + 3);
  const y = d.getFullYear();
  const first = new Date(y, 0, 4);
  const w = 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getDay() + 6) % 7)) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}
// Lunes de una semana ISO 'AAAA-Www' -> 'AAAA-MM-DD'
function weekMonday(w) {
  const [y, n] = w.split('-W').map(Number);
  const jan4 = new Date(y, 0, 4, 12);
  const mon = new Date(jan4); mon.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (n - 1) * 7);
  return `${mon.getFullYear()}-${String(mon.getMonth() + 1).padStart(2, '0')}-${String(mon.getDate()).padStart(2, '0')}`;
}
function cuandoLabel(c) {
  if (!c || !c.valor) return '';
  if (c.tipo === 'mes') { const [y, m] = c.valor.split('-'); return `${MESES[Number(m) - 1]} ${y}`; }
  const [y, n] = c.valor.split('-W');
  return `semana ${Number(n)} de ${y} (${fmtDate(weekMonday(c.valor))})`;
}
const cuandoKey = (c) => (!c || !c.valor ? '9999' : c.tipo === 'mes' ? c.valor + '-00' : weekMonday(c.valor));

// Zonas: habitaciones del plano + las que se hayan escrito a mano
function zonas() {
  const s = new Set(store.rooms().map((r) => r.name).filter(Boolean));
  all().forEach((r) => { if (r.zona) s.add(r.zona); });
  return [...s].sort((a, b) => a.localeCompare(b, 'es'));
}

function update(id, fn) {
  store.update(SECTION, (list) => { const x = list.find((r) => r.id === id); if (x) fn(x); });
}

const linkBtn = (url, title) => (url
  ? h('a', { class: 'icon-btn rep-link', href: url, target: '_blank', rel: 'noopener', title, 'aria-label': title, onclick: (e) => e.stopPropagation() }, icon('link'))
  : null);

// =====================================================================
//  LISTA
// =====================================================================
const KEY_FILTRO = 'casa:reparaciones-filtro';
function readFiltro() {
  try { return { estado: 'activas', zona: '', prioridad: '', vista: 'lista', ...JSON.parse(localStorage.getItem(KEY_FILTRO) || '{}') }; } catch { return { estado: 'activas', zona: '', prioridad: '', vista: 'lista' }; }
}
const saveFiltro = (f) => { try { localStorage.setItem(KEY_FILTRO, JSON.stringify(f)); } catch { /* */ } };

function listView(root) {
  const f = readFiltro();
  const body = h('div');

  const input = h('input', { type: 'text', placeholder: 'Nueva reparación', autocomplete: 'off', 'aria-label': 'Nueva reparación' });
  const addForm = h('form', {
    class: 'add-row',
    onsubmit: (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      const id = store.uid();
      store.update(SECTION, (list) => {
        list.push({ id, name, desc: '', estado: 'idea', prioridad: 'normal', zona: f.zona || '', cuando: null,
          pasos: [], materiales: [], herramientas: [], tutoriales: [], profesional: {}, garantia: {}, costeReal: null });
      });
      location.hash = '#/reparaciones?id=' + id;
    },
  }, input, h('button', { class: 'btn primary', type: 'submit' }, icon('plus'), 'Añadir'));

  const seg = h('div', { class: 'seg' },
    [['lista', 'Reparaciones'], ['compra', 'Compra de arreglos']].map(([v, l]) => h('button', {
      type: 'button', class: 'seg-btn', 'data-v': v, onclick: () => { f.vista = v; saveFiltro(f); draw(); },
    }, l)));

  const sel = (opts, key) => {
    const s = h('select', { value: f[key] }, opts.map(([v, l]) => h('option', { value: v }, l)));
    s.addEventListener('change', () => { f[key] = s.value; saveFiltro(f); draw(); });
    return s;
  };

  function resumen() {
    const list = all();
    const year = today().slice(0, 4);
    const pend = list.reduce((s, r) => s + pendienteGastar(r), 0);
    const gast = list.filter((r) => r.estado === 'hecha' && (r.fin || '').startsWith(year)).reduce((s, r) => s + gastado(r), 0);
    return h('div', { class: 'rep-resumen' },
      h('div', { class: 'fuel-total' },
        h('div', {}, h('span', {}, 'Pendiente de gastar'), h('strong', {}, eur(pend, 0))),
        h('div', {}, h('span', {}, `Gastado en ${year}`), h('strong', {}, eur(gast, 0))),
        h('div', {}, h('span', {}, 'Abiertas'), h('strong', {}, String(list.filter((r) => r.estado !== 'hecha').length)))),
      h('div', { class: 'rep-estados' }, ESTADOS.map(([k, l]) => h('span', { class: 'rep-estado e-' + k }, `${l} ${list.filter((r) => r.estado === k).length}`))));
  }

  function card(r) {
    const [hechos, total] = progreso(r);
    const urg = r.prioridad === 'urgente';
    return h('a', { class: 'card rep-card' + (r.estado === 'hecha' ? ' faded' : ''), href: '#/reparaciones?id=' + r.id },
      h('div', { class: 'rep-card-top' },
        h('span', { class: 'rep-estado e-' + r.estado }, label(ESTADOS, r.estado)),
        urg ? h('span', { class: 'rep-urgente' }, 'Urgente') : null,
        r.zona ? h('span', { class: 'badge' }, r.zona) : null),
      h('div', { class: 'rep-card-title' }, r.name),
      h('div', { class: 'rep-card-meta' },
        r.cuando && r.cuando.valor ? h('span', {}, icon('calendar'), cuandoLabel(r.cuando)) : null,
        total ? h('span', {}, `${hechos}/${total} pasos`) : null,
        h('span', {}, eur(estimado(r), 0))),
      total ? h('div', { class: 'rep-bar' }, h('div', { style: `width:${(hechos / total) * 100}%` })) : null);
  }

  function lista() {
    const prioOrd = { urgente: 0, normal: 1, baja: 2 };
    const estOrd = { curso: 0, plan: 1, idea: 2, hecha: 3 };
    let list = all().filter((r) => (f.estado === 'todas' ? true : f.estado === 'activas' ? r.estado !== 'hecha' : r.estado === f.estado)
      && (!f.zona || r.zona === f.zona) && (!f.prioridad || r.prioridad === f.prioridad));
    list = list.sort((a, b) => (estOrd[a.estado] - estOrd[b.estado]) || (prioOrd[a.prioridad] - prioOrd[b.prioridad])
      || cuandoKey(a.cuando).localeCompare(cuandoKey(b.cuando)) || a.name.localeCompare(b.name, 'es'));
    return list.length ? h('div', { class: 'rep-cards' }, list.map(card)) : empty('No hay reparaciones con estos filtros.');
  }

  // Compra de arreglos: todo lo pendiente de las reparaciones no hechas, por zona
  function compra() {
    const items = [];
    all().filter((r) => r.estado !== 'hecha' && (!f.zona || r.zona === f.zona)).forEach((r) => {
      (r.materiales || []).filter((m) => m.estado === 'pendiente').forEach((m) => items.push({ r, kind: 'materiales', it: m }));
      (r.herramientas || []).filter((t) => t.estado === 'pendiente').forEach((t) => items.push({ r, kind: 'herramientas', it: t }));
    });
    if (!items.length) return empty('Nada pendiente de comprar.');
    const byZona = new Map();
    items.forEach((x) => { const z = x.r.zona || 'Sin zona'; if (!byZona.has(z)) byZona.set(z, []); byZona.get(z).push(x); });
    const total = items.reduce((s, x) => s + (x.kind === 'materiales' ? matCost(x.it) : (x.it.price || 0)), 0);
    return h('div', {},
      h('p', { class: 'hint' }, `${items.length} cosas por comprar · ${eur(total)}. Al marcarlas quedan como compradas en su reparación.`),
      ...[...byZona].sort((a, b) => a[0].localeCompare(b[0], 'es')).map(([z, xs]) => h('div', {},
        sectionTitle(`${z} · ${eur(xs.reduce((s, x) => s + (x.kind === 'materiales' ? matCost(x.it) : (x.it.price || 0)), 0))}`),
        h('div', { class: 'list' }, xs.map(({ r, kind, it }) => {
          const cb = h('input', { type: 'checkbox', class: 'check', 'aria-label': 'Comprado' });
          cb.addEventListener('change', () => update(r.id, (x) => {
            const y = (x[kind] || []).find((i) => i.id === it.id); if (y) y.estado = 'comprado';
          }));
          return h('div', { class: 'row' }, cb,
            h('span', { class: 'row-main stacked' },
              h('span', { class: 'row-title' }, it.name + (kind === 'herramientas' ? ' (herramienta)' : '')),
              h('span', { class: 'row-desc' }, [
                kind === 'materiales' && Number.isFinite(it.qty) ? `${fmt(it.qty, it.qty % 1 ? 2 : 0)} ${it.unit || 'ud'}` : null,
                r.name,
              ].filter(Boolean).join(' · '))),
            linkBtn(it.link, 'Abrir enlace de compra'),
            h('strong', { class: 'fuel-num' }, eur(kind === 'materiales' ? matCost(it) : it.price)));
        })))));
  }

  function draw() {
    seg.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === f.vista)));
    const zonaSel = sel([['', 'Todas las zonas'], ...zonas().map((z) => [z, z])], 'zona');
    const filtros = f.vista === 'lista'
      ? h('div', { class: 'rep-filtros' },
        sel([['activas', 'Abiertas'], ['todas', 'Todas'], ...ESTADOS], 'estado'), zonaSel,
        sel([['', 'Cualquier prioridad'], ...PRIORIDADES], 'prioridad'))
      : h('div', { class: 'rep-filtros' }, zonaSel);
    body.replaceChildren(resumen(), seg, filtros, f.vista === 'lista' ? lista() : compra());
  }

  root.append(h('div', { class: 'view rep' }, addForm, body));
  const unsub = [store.subscribe(SECTION, draw), store.subscribe('config', draw)];
  draw();
  return () => unsub.forEach((u) => u());
}

// =====================================================================
//  DETALLE
// =====================================================================
function detailView(root, id) {
  const page = h('div', { class: 'view rep rep-detail' });
  root.append(page);
  let pendingPaint = false;
  let refocusPaso = false;

  // Si hay algo escrito SIN GUARDAR en un campo, el repintado espera a salir de él
  // (para no borrarlo si otro móvil cambia la ficha). Un campo vacío o ya guardado no frena.
  page.addEventListener('focusout', () => setTimeout(() => {
    if (pendingPaint && !typing()) { pendingPaint = false; paint(); }
  }, 0));
  const typing = () => {
    const a = document.activeElement;
    return !!a && page.contains(a) && /INPUT|TEXTAREA/.test(a.tagName) && a.type !== 'checkbox' && a.value !== a.defaultValue;
  };

  // Campo que guarda al cambiar
  const bind = (el, get, set) => {
    el.addEventListener('change', () => update(id, (x) => set(x, el)));
    return el;
  };

  function itemSheet(kind, item) {
    const isNew = !item;
    const it = item || { estado: 'pendiente' };
    const name = h('input', { type: 'text', value: it.name || '', required: true, autocomplete: 'off' });
    const price = numInput(it.price, kind === 'materiales' ? '€ por unidad' : '€');
    const link = h('input', { type: 'url', value: it.link || '', placeholder: 'https://…', autocomplete: 'off' });
    const estado = h('select', { value: it.estado || 'pendiente' }, COMPRA.map(([v, l]) => h('option', { value: v }, l)));
    let extra = [];
    let grupo, qty, unit;
    if (kind === 'materiales') {
      const r = find(id);
      const grupos = [...new Set((r.materiales || []).map((m) => m.grupo).filter(Boolean))];
      const dl = h('datalist', { id: 'rep-grupos' }, grupos.map((g) => h('option', { value: g })));
      grupo = h('input', { type: 'text', list: 'rep-grupos', value: it.grupo || '', placeholder: 'Ej. Fontanería', autocomplete: 'off' });
      qty = numInput(it.qty ?? 1, 'cantidad');
      unit = h('input', { type: 'text', value: it.unit || '', placeholder: 'ud, m, kg, L…', autocomplete: 'off' });
      extra = [field('Grupo', grupo), dl, h('div', { class: 'field-row' }, field('Cantidad', qty), field('Unidad', unit))];
    }
    sheet(isNew ? (kind === 'materiales' ? 'Nuevo material' : 'Nueva herramienta') : (kind === 'materiales' ? 'Material' : 'Herramienta'), [
      field('Nombre', name), ...extra,
      field(kind === 'materiales' ? 'Coste unitario (€)' : 'Coste (€)', price),
      field('Enlace de compra', link), field('Estado', estado),
    ], {
      onSave: () => {
        const data = {
          name: name.value.trim(), price: parseNum(price.value), link: link.value.trim(), estado: estado.value,
          ...(kind === 'materiales' ? { grupo: grupo.value.trim(), qty: parseNum(qty.value), unit: unit.value.trim() } : {}),
        };
        if (!data.name) return false;
        update(id, (x) => {
          x[kind] = x[kind] || [];
          if (isNew) x[kind].push({ id: store.uid(), ...data });
          else Object.assign(x[kind].find((i) => i.id === it.id) || {}, data);
        });
        return true;
      },
      onDelete: isNew ? null : () => update(id, (x) => { x[kind] = (x[kind] || []).filter((i) => i.id !== it.id); }),
    });
  }

  function tutorialSheet(t) {
    const isNew = !t;
    const title = h('input', { type: 'text', value: t ? t.title : '', placeholder: 'Ej. Cambiar un grifo', autocomplete: 'off' });
    const url = h('input', { type: 'url', value: t ? t.url : '', required: true, placeholder: 'https://…', autocomplete: 'off' });
    sheet(isNew ? 'Nuevo tutorial' : 'Tutorial', [field('Título', title), field('Enlace', url)], {
      onSave: () => {
        const u = url.value.trim();
        if (!u) return false;
        update(id, (x) => {
          x.tutoriales = x.tutoriales || [];
          const data = { title: title.value.trim() || u, url: u };
          if (isNew) x.tutoriales.push({ id: store.uid(), ...data });
          else Object.assign(x.tutoriales.find((i) => i.id === t.id) || {}, data);
        });
        return true;
      },
      onDelete: isNew ? null : () => update(id, (x) => { x.tutoriales = (x.tutoriales || []).filter((i) => i.id !== t.id); }),
    });
  }

  const estadoChip = (it, kind) => {
    const next = { pendiente: 'comprado', comprado: 'tengo', tengo: 'pendiente' };
    return h('button', {
      type: 'button', class: 'rep-compra c-' + (it.estado || 'pendiente'), title: 'Cambiar estado',
      onclick: (e) => { e.stopPropagation(); update(id, (x) => { const y = (x[kind] || []).find((i) => i.id === it.id); if (y) y.estado = next[y.estado || 'pendiente']; }); },
    }, label(COMPRA, it.estado || 'pendiente'));
  };

  function paint() {
    if (typing()) { pendingPaint = true; return; }
    const r = find(id);
    if (!r) { page.replaceChildren(empty('Esta reparación ya no existe.'), h('a', { class: 'btn block', href: '#/reparaciones' }, 'Volver a la lista')); return; }

    // --- Cabecera ---
    const title = bind(h('input', { type: 'text', class: 'rep-title-input', value: r.name, 'aria-label': 'Título' }), null,
      (x, el) => { if (el.value.trim()) x.name = el.value.trim(); });
    const estados = h('div', { class: 'seg seg-4' }, ESTADOS.map(([v, l]) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-selected': String(r.estado === v),
      onclick: () => update(id, (x) => {
        x.estado = v;
        if (v === 'hecha' && !x.fin) x.fin = today();
        if (v !== 'hecha') x.fin = '';
      }),
    }, l)));
    const prio = bind(h('select', { value: r.prioridad || 'normal' }, PRIORIDADES.map(([v, l]) => h('option', { value: v }, l))), null,
      (x, el) => { x.prioridad = el.value; });
    const dlZ = h('datalist', { id: 'rep-zonas' }, zonas().map((z) => h('option', { value: z })));
    const zona = bind(h('input', { type: 'text', list: 'rep-zonas', value: r.zona || '', placeholder: 'Habitación o zona', autocomplete: 'off' }), null,
      (x, el) => { x.zona = el.value.trim(); });

    // Cuándo: mes o semana
    const tipo = h('select', { value: r.cuando ? r.cuando.tipo : '' },
      [['', 'Sin fecha'], ['mes', 'Un mes'], ['semana', 'Una semana']].map(([v, l]) => h('option', { value: v }, l)));
    const mes = h('input', { type: 'month', value: r.cuando && r.cuando.tipo === 'mes' ? r.cuando.valor : '' });
    const semana = h('input', { type: 'date', value: r.cuando && r.cuando.tipo === 'semana' ? weekMonday(r.cuando.valor) : '' });
    const cuandoTxt = h('span', { class: 'hint' }, r.cuando && r.cuando.valor ? cuandoLabel(r.cuando) : '');
    const syncCuando = () => { mes.hidden = tipo.value !== 'mes'; semana.hidden = tipo.value !== 'semana'; };
    syncCuando();
    // El tipo se guarda aunque aún no haya fecha (valor vacío), para que no se pierda al repintar.
    const saveCuando = () => update(id, (x) => {
      if (!tipo.value) x.cuando = null;
      else if (tipo.value === 'mes') x.cuando = { tipo: 'mes', valor: mes.value || '' };
      else x.cuando = { tipo: 'semana', valor: semana.value ? isoWeek(semana.value) : '' };
    });
    tipo.addEventListener('change', () => { syncCuando(); saveCuando(); });
    mes.addEventListener('change', saveCuando);
    semana.addEventListener('change', saveCuando);

    const desc = bind(h('textarea', { rows: '3', placeholder: 'Descripción' }, r.desc || ''), null, (x, el) => { x.desc = el.value; });

    // --- Pasos ---
    const [hechos, totalP] = progreso(r);
    const pasosList = h('div', { class: 'list' }, (r.pasos || []).map((p) => {
      const cb = h('input', { type: 'checkbox', class: 'check', checked: !!p.done, 'aria-label': 'Hecho' });
      cb.addEventListener('change', () => update(id, (x) => { const y = x.pasos.find((i) => i.id === p.id); if (y) y.done = cb.checked; }));
      const txt = h('input', { type: 'text', class: 'rep-paso-txt' + (p.done ? ' done' : ''), value: p.text });
      txt.addEventListener('change', () => update(id, (x) => { const y = x.pasos.find((i) => i.id === p.id); if (y && txt.value.trim()) y.text = txt.value.trim(); }));
      return h('div', { class: 'row', 'data-id': p.id }, (r.pasos.length > 1 ? handle('Arrastrar paso') : null), cb, txt,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Borrar paso', onclick: () => update(id, (x) => { x.pasos = x.pasos.filter((i) => i.id !== p.id); }) }, icon('trash')));
    }));
    reorderable(pasosList, {
      item: '.row[data-id]',
      onDrop: (ids) => update(id, (x) => { x.pasos = ids.map((i) => x.pasos.find((p) => p.id === i)).filter(Boolean); }),
    });
    const pasoIn = h('input', { type: 'text', placeholder: 'Nuevo paso', autocomplete: 'off' });
    const pasoForm = h('form', {
      class: 'add-row', onsubmit: (e) => {
        e.preventDefault();
        const t = pasoIn.value.trim(); if (!t) return;
        pasoIn.value = '';
        refocusPaso = true;     // tras repintar, el cursor vuelve a «Nuevo paso»
        update(id, (x) => { x.pasos = x.pasos || []; x.pasos.push({ id: store.uid(), text: t, done: false }); });
      },
    }, pasoIn, h('button', { class: 'btn', type: 'submit' }, icon('plus')));
    pasoForm.classList.add('rep-paso-add');

    // --- Materiales por grupos ---
    const mats = r.materiales || [];
    const grupos = new Map();
    mats.forEach((m) => { const g = m.grupo || 'Sin grupo'; if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(m); });
    const matRow = (m) => h('button', { type: 'button', class: 'row row-btn rep-mat', onclick: () => itemSheet('materiales', m) },
      h('span', { class: 'row-main stacked' },
        h('span', { class: 'row-title' }, m.name),
        h('span', { class: 'row-desc' }, [
          Number.isFinite(m.qty) ? `${fmt(m.qty, m.qty % 1 ? 2 : 0)} ${m.unit || 'ud'}` : null,
          Number.isFinite(m.price) ? `× ${eur(m.price)}` : null,
        ].filter(Boolean).join(' '))),
      linkBtn(m.link, 'Abrir enlace de compra'),
      estadoChip(m, 'materiales'),
      h('strong', { class: 'fuel-num' }, eur(matCost(m))));
    const matBox = mats.length ? h('div', {}, ...[...grupos].map(([g, ms]) => h('div', { class: 'rep-grupo' },
      h('div', { class: 'rep-grupo-head' }, h('span', {}, g), h('strong', {}, eur(ms.reduce((s, m) => s + matCost(m), 0)))),
      h('div', { class: 'list' }, ms.map(matRow)))),
      h('div', { class: 'rep-total' }, h('span', {}, 'Total materiales'), h('strong', {}, eur(materialesTotal(r)))))
      : h('p', { class: 'hint' }, 'Sin materiales.');

    // --- Herramientas ---
    const tools = r.herramientas || [];
    const toolBox = tools.length ? h('div', { class: 'list' }, tools.map((t) => h('button', { type: 'button', class: 'row row-btn', onclick: () => itemSheet('herramientas', t) },
      h('span', { class: 'row-title' }, t.name), linkBtn(t.link, 'Abrir enlace de compra'), estadoChip(t, 'herramientas'),
      h('strong', { class: 'fuel-num' }, eur(t.price)))))
      : h('p', { class: 'hint' }, 'Sin herramientas.');

    // --- Tutoriales ---
    const tuts = r.tutoriales || [];
    const tutBox = tuts.length ? h('div', { class: 'list' }, tuts.map((t) => h('div', { class: 'row' },
      h('a', { class: 'row-title rep-tut', href: t.url, target: '_blank', rel: 'noopener' }, icon('link'), t.title || t.url),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Editar tutorial', onclick: () => tutorialSheet(t) }, icon('edit')))))
      : h('p', { class: 'hint' }, 'Sin tutoriales.');

    // --- Profesional y garantía ---
    const pro = r.profesional || {};
    const proNombre = bind(h('input', { type: 'text', value: pro.nombre || '', placeholder: 'Nombre o empresa', autocomplete: 'off' }), null,
      (x, el) => { x.profesional = { ...(x.profesional || {}), nombre: el.value.trim() }; });
    const proTel = bind(h('input', { type: 'tel', value: pro.telefono || '', placeholder: 'Teléfono', autocomplete: 'off' }), null,
      (x, el) => { x.profesional = { ...(x.profesional || {}), telefono: el.value.trim() }; });
    const proPres = bind(numInput(pro.presupuesto, '€'), null,
      (x, el) => { x.profesional = { ...(x.profesional || {}), presupuesto: parseNum(el.value) }; });
    const gar = r.garantia || {};
    const garHasta = bind(h('input', { type: 'date', value: gar.hasta || '' }), null,
      (x, el) => { x.garantia = { ...(x.garantia || {}), hasta: el.value }; });
    const garNotas = bind(h('input', { type: 'text', value: gar.notas || '', placeholder: 'Qué cubre, factura…', autocomplete: 'off' }), null,
      (x, el) => { x.garantia = { ...(x.garantia || {}), notas: el.value.trim() }; });
    const garVigente = gar.hasta ? (gar.hasta >= today() ? `En garantía hasta el ${fmtDate(gar.hasta)}` : `Garantía vencida el ${fmtDate(gar.hasta)}`) : '';

    // --- Costes ---
    const real = bind(numInput(r.costeReal, '€'), null, (x, el) => { x.costeReal = parseNum(el.value); });
    const est = estimado(r);
    const desv = Number.isFinite(r.costeReal) && est ? r.costeReal - est : null;

    page.replaceChildren(...[
      title,
      estados,
      h('div', { class: 'field-row' }, field('Prioridad', prio), field('Zona', zona)), dlZ,
      h('div', { class: 'field-row' }, field('Cuándo', tipo), h('label', { class: 'field' }, h('span', {}, tipo.value === 'semana' ? 'Cualquier día de la semana' : tipo.value === 'mes' ? 'Mes' : ' '), mes, semana)),
      cuandoTxt,
      field('Descripción', desc),
      r.estado === 'hecha' && r.fin ? h('p', { class: 'hint' }, `Terminada el ${fmtDate(r.fin)}`) : null,

      sectionTitle(totalP ? `Pasos · ${hechos}/${totalP}` : 'Pasos'),
      totalP ? h('div', { class: 'rep-bar' }, h('div', { style: `width:${(hechos / totalP) * 100}%` })) : null,
      pasosList, pasoForm,

      h('div', { class: 'rep-sec-head' }, sectionTitle('Materiales'),
        h('button', { type: 'button', class: 'btn small', onclick: () => itemSheet('materiales') }, icon('plus'), 'Material')),
      matBox,

      h('div', { class: 'rep-sec-head' }, sectionTitle('Herramientas'),
        h('button', { type: 'button', class: 'btn small', onclick: () => itemSheet('herramientas') }, icon('plus'), 'Herramienta')),
      toolBox,
      tools.length ? h('p', { class: 'hint' }, `Herramientas: ${eur(herramientasTotal(r))} (aparte del coste de la reparación).`) : null,

      h('div', { class: 'rep-sec-head' }, sectionTitle('Tutoriales'),
        h('button', { type: 'button', class: 'btn small', onclick: () => tutorialSheet() }, icon('plus'), 'Enlace')),
      tutBox,

      sectionTitle('Profesional'),
      field('Nombre', proNombre),
      h('div', { class: 'field-row' }, field('Teléfono', proTel), field('Presupuesto (€)', proPres)),
      pro.telefono ? h('a', { class: 'btn small rep-call', href: 'tel:' + pro.telefono.replace(/\s/g, '') }, 'Llamar') : null,

      sectionTitle('Garantía'),
      h('div', { class: 'field-row' }, field('Hasta', garHasta), field('Notas', garNotas)),
      garVigente ? h('p', { class: 'hint' + (gar.hasta < today() ? ' rep-vencida' : '') }, garVigente) : null,

      sectionTitle('Costes'),
      h('div', { class: 'card kv-list' },
        h('div', { class: 'kv' }, h('span', {}, 'Materiales'), h('strong', {}, eur(materialesTotal(r)))),
        presupuesto(r) ? h('div', { class: 'kv' }, h('span', {}, 'Presupuesto profesional'), h('strong', {}, eur(presupuesto(r)))) : null,
        h('div', { class: 'kv' }, h('span', {}, 'Coste estimado'), h('strong', {}, eur(est))),
        h('div', { class: 'kv' }, h('span', {}, 'Coste real'), real),
        desv != null ? h('div', { class: 'kv' }, h('span', {}, 'Desviación'),
          h('strong', { class: desv > 0 ? 'rep-mas' : 'rep-menos' }, (desv > 0 ? '+' : '') + eur(desv))) : null),

      auditLine(r),
      h('button', {
        type: 'button', class: 'btn block danger rep-borrar',
        onclick: () => { if (confirm(`¿Borrar «${r.name}»?`)) { store.update(SECTION, (list) => list.filter((x) => x.id !== id)); location.hash = '#/reparaciones'; } },
      }, icon('trash'), 'Borrar reparación'),
    ].filter((n) => n != null && n !== false));   // replaceChildren escribiría «null»
    if (refocusPaso) {
      refocusPaso = false;
      pasoIn.focus({ preventScroll: true });
    }
  }

  const unsub = store.subscribe(SECTION, paint);
  paint();
  return unsub;
}

export default function render(root, params) {
  const id = params && params.get('id');
  return id ? detailView(root, id) : listView(root);
}
