// Combustible: repostajes del coche (gasolina y GLP) y de la furgo (diésel), con gasto,
// consumo, €/km y precio por gasolinera. Datos compartidos (sección «combustible»):
//   [{id, veh: 'coche'|'furgo', fuel: 'gasolina'|'glp'|'diesel', date: 'AAAA-MM-DD',
//     km, litros, euros, lleno, gasolinera, name}]
// «odo» = cuentakilómetros total del vehículo en ese repostaje.
// «km»  = en gasolina, el parcial del coche (km hechos con gasolina; se pone a cero al
//         repostar gasolina). En repostajes antiguos, km con ese combustible desde el
//         anterior del mismo combustible (se siguen usando si no hay cuentakilómetros).
// Km que se usan en los cálculos (kmMap):
//   gasolina: el parcial («km»), exacto.
//   GLP:      cuentakilómetros desde el GLP anterior − km de gasolina de los repostajes de
//             gasolina que hay entre medias (aproximado: el parcial no se corta al echar GLP).
//   diésel:   cuentakilómetros desde el repostaje anterior, exacto.
// Consumo (L/100 km): solo de lleno a lleno (este repostaje y el anterior del mismo
// combustible, llenos), que es lo único que no se falsea con repostajes parciales.

import * as store from '../store.js';
import { h, icon, sheet, field, empty, sectionTitle, fmtDate, today, auditLine } from '../ui.js';

const VEHICULOS = [['coche', 'Coche'], ['furgo', 'Furgo']];
const FUELS = { coche: ['gasolina', 'glp'], furgo: ['diesel'] };
const FUEL_LABEL = { gasolina: 'Gasolina', glp: 'GLP', diesel: 'Diésel' };
const FUEL_COLOR = { gasolina: '#f59e0b', glp: '#0ea5e9', diesel: '#64748b' };

// ---------- Números (coma o punto) ----------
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

const all = () => store.get('combustible') || [];
const byDate = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || '');

// ---------- Cálculos ----------
function stats(list) {
  const sum = (f) => list.reduce((s, r) => s + (Number.isFinite(r[f]) ? r[f] : 0), 0);
  const euros = sum('euros'), litros = sum('litros');
  const conKm = list.filter((r) => Number.isFinite(r.km) && r.km > 0);
  const km = conKm.reduce((s, r) => s + r.km, 0);
  const eurosConKm = conKm.reduce((s, r) => s + (r.euros || 0), 0);
  return { n: list.length, euros, litros, km, eurKm: km ? eurosConKm / km : null, precio: litros ? euros / litros : null };
}

// L/100 km de lleno a lleno, por combustible
function consumo(list) {
  const sorted = list.slice().sort(byDate);
  let L = 0, K = 0;
  sorted.forEach((r, i) => {
    const prev = sorted[i - 1];
    if (r.lleno && prev && prev.lleno && Number.isFinite(r.km) && r.km > 0 && Number.isFinite(r.litros)) {
      L += r.litros; K += r.km;
    }
  });
  return K ? (L / K) * 100 : null;
}

// Km de cada repostaje para los cálculos (ver arriba). Devuelve Map id -> {km, aprox}.
function kmMap(list) {
  const out = new Map();
  const sorted = list.slice().sort((a, b) => byDate(a, b) || ((a.odo || 0) - (b.odo || 0)));
  sorted.forEach((r, i) => {
    const legacy = Number.isFinite(r.km) ? { km: r.km, aprox: false } : null;
    if (r.fuel === 'gasolina') { out.set(r.id, legacy); return; }
    if (!Number.isFinite(r.odo)) { out.set(r.id, legacy); return; }
    let j = i - 1;
    while (j >= 0 && !(sorted[j].fuel === r.fuel && Number.isFinite(sorted[j].odo))) j--;
    if (j < 0) { out.set(r.id, legacy); return; }
    let km = r.odo - sorted[j].odo;
    let aprox = false;
    if (r.fuel === 'glp') {
      for (let k = j + 1; k < i; k++) {
        if (sorted[k].fuel === 'gasolina' && Number.isFinite(sorted[k].km)) km -= sorted[k].km;
      }
      aprox = true;
    }
    out.set(r.id, km > 0 ? { km, aprox } : legacy);
  });
  return out;
}
// Copia de los repostajes con el km calculado (para stats y consumo)
const conKmCalculado = (list) => {
  const m = kmMap(list);
  return list.map((r) => { const k = m.get(r.id); return { ...r, km: k ? k.km : null, kmAprox: !!(k && k.aprox) }; });
};

const ym = (d) => (d || '').slice(0, 7);
const thisMonth = () => today().slice(0, 7);
const thisYear = () => today().slice(0, 4);

// ---------- Formulario: un repostaje (o dos, gasolina y GLP en la misma parada) ----------
function repostar(vehInicial) {
  let veh = vehInicial;
  const stations = [...new Set(all().map((r) => r.gasolinera).filter(Boolean))].sort();
  const dl = h('datalist', { id: 'gasolineras' }, stations.map((s) => h('option', { value: s })));
  const date = h('input', { type: 'date', value: today(), required: true });
  const station = h('input', { type: 'text', list: 'gasolineras', placeholder: 'Gasolinera', autocomplete: 'off' });
  const odo = numInput('', 'km totales del vehículo');
  const odoHint = h('p', { class: 'hint' });

  const blocks = {};
  const block = (fuel) => {
    const km = fuel === 'gasolina' ? numInput('', 'km del parcial') : null;
    const litros = numInput('', 'litros');
    const euros = numInput('', '€');
    const lleno = h('input', { type: 'checkbox', checked: true });
    const precio = h('span', { class: 'fuel-precio' });
    const upd = () => {
      const l = parseNum(litros.value), e = parseNum(euros.value);
      precio.textContent = l && e ? `${fmt(e / l, 3)} €/L` : '';
    };
    litros.addEventListener('input', upd);
    euros.addEventListener('input', upd);
    const el = h('fieldset', { class: 'fuel-block' },
      h('legend', {}, h('span', { class: 'fuel-dot', style: `background:${FUEL_COLOR[fuel]}` }), FUEL_LABEL[fuel], precio),
      h('div', { class: 'field-row' }, field('Litros', litros), field('€ totales', euros)),
      km ? field('Km con gasolina (parcial)', km) : null,
      h('label', { class: 'check-row' }, lleno, 'Depósito lleno'));
    blocks[fuel] = { el, km, litros, euros, lleno };
    return el;
  };
  const blocksBox = h('div');
  const seg = h('div', { class: 'seg' }, VEHICULOS.map(([id, label]) => h('button', {
    type: 'button', class: 'seg-btn', 'data-veh': id,
    onclick: () => { veh = id; paint(); },
  }, label)));
  const hint = h('p', { class: 'hint' });
  const error = h('p', { class: 'form-error', hidden: true });
  function paint() {
    seg.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.veh === veh)));
    Object.keys(blocks).forEach((k) => delete blocks[k]);
    blocksBox.replaceChildren(...FUELS[veh].map(block));
    hint.textContent = veh === 'coche' ? 'Rellena solo el combustible que hayas echado, o los dos.' : '';
    hint.hidden = veh !== 'coche';
    const prev = all().filter((r) => r.veh === veh && Number.isFinite(r.odo)).sort((a, b) => b.odo - a.odo)[0];
    odoHint.textContent = prev ? `Último apuntado: ${fmt(prev.odo, 0)} km` : '';
    odoHint.hidden = !prev;
  }
  paint();

  sheet('Repostar', [
    seg, h('div', { class: 'field-row' }, field('Fecha', date), field('Gasolinera', station)), dl,
    field('Cuentakilómetros', odo), odoHint,
    hint, blocksBox, error,
  ], {
    saveLabel: 'Guardar',
    onSave: () => {
      const recs = [];
      for (const fuel of FUELS[veh]) {
        const b = blocks[fuel];
        const l = parseNum(b.litros.value), e = parseNum(b.euros.value), k = b.km ? parseNum(b.km.value) : null;
        if (l == null && e == null && k == null) continue;
        if (!l || !e) { error.textContent = `${FUEL_LABEL[fuel]}: faltan los litros o los €.`; error.hidden = false; return false; }
        recs.push({
          id: store.uid(), veh, fuel, date: date.value || today(), odo: parseNum(odo.value), km: k, litros: l, euros: e,
          lleno: b.lleno.checked, gasolinera: station.value.trim(),
          name: `${veh === 'coche' ? 'Coche' : 'Furgo'} · ${FUEL_LABEL[fuel]} · ${date.value}`,
        });
      }
      if (!recs.length) { error.textContent = 'Pon al menos los litros y los € de un combustible.'; error.hidden = false; return false; }
      store.update('combustible', (list) => { list.push(...recs); });
      return true;
    },
  });
}

// ---------- Editar un repostaje ----------
function editar(id) {
  const r = all().find((x) => x.id === id);
  if (!r) return;
  const stations = [...new Set(all().map((x) => x.gasolinera).filter(Boolean))].sort();
  const dl = h('datalist', { id: 'gasolineras-ed' }, stations.map((s) => h('option', { value: s })));
  const date = h('input', { type: 'date', value: r.date || today(), required: true });
  const station = h('input', { type: 'text', list: 'gasolineras-ed', value: r.gasolinera || '', autocomplete: 'off' });
  const litros = numInput(r.litros, 'litros');
  const euros = numInput(r.euros, '€');
  const odo = numInput(r.odo, 'km totales del vehículo');
  // Parcial de gasolina; en los demás, solo si es un registro antiguo con km y sin cuentakilómetros
  const showKm = r.fuel === 'gasolina' || (Number.isFinite(r.km) && !Number.isFinite(r.odo));
  const km = showKm ? numInput(r.km, 'km') : null;
  const lleno = h('input', { type: 'checkbox', checked: !!r.lleno });
  const error = h('p', { class: 'form-error', hidden: true });
  sheet(`${r.veh === 'coche' ? 'Coche' : 'Furgo'} · ${FUEL_LABEL[r.fuel]}`, [
    h('div', { class: 'field-row' }, field('Fecha', date), field('Gasolinera', station)), dl,
    h('div', { class: 'field-row' }, field('Litros', litros), field('€ totales', euros)),
    field('Cuentakilómetros', odo),
    km ? field(r.fuel === 'gasolina' ? 'Km con gasolina (parcial)' : `Km con ${FUEL_LABEL[r.fuel]} (registro antiguo)`, km) : null,
    h('label', { class: 'check-row' }, lleno, 'Depósito lleno'),
    error, auditLine(r),
  ], {
    onSave: () => {
      const l = parseNum(litros.value), e = parseNum(euros.value);
      if (!l || !e) { error.textContent = 'Faltan los litros o los €.'; error.hidden = false; return false; }
      store.update('combustible', (list) => {
        const x = list.find((i) => i.id === id);
        if (!x) return;
        Object.assign(x, {
          date: date.value || x.date, gasolinera: station.value.trim(), litros: l, euros: e,
          odo: parseNum(odo.value), km: km ? parseNum(km.value) : (x.km ?? null), lleno: lleno.checked,
          name: `${x.veh === 'coche' ? 'Coche' : 'Furgo'} · ${FUEL_LABEL[x.fuel]} · ${date.value || x.date}`,
        });
      });
      return true;
    },
    onDelete: () => store.update('combustible', (list) => list.filter((i) => i.id !== id)),
  });
}

// ---------- Gráficas ----------
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs, text) => {
  const e = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, String(v)));
  if (text != null) e.textContent = text;
  return e;
};
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Gasto de los últimos 12 meses, barras apiladas por combustible
function gastoMensual(list, fuels) {
  const now = new Date();
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const val = (m, f) => list.filter((r) => ym(r.date) === m && r.fuel === f).reduce((s, r) => s + (r.euros || 0), 0);
  const tot = months.map((m) => fuels.reduce((s, f) => s + val(m, f), 0));
  const max = Math.max(...tot);
  if (!max) return null;
  const W = 300, H = 140, L = 30, B = 18, T = 10, bw = (W - L) / 12;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img' });
  [0, max / 2, max].forEach((v) => {
    const y = T + (1 - v / max) * (H - T - B);
    svg.append(svgEl('line', { x1: L, x2: W, y1: y, y2: y, class: 'chart-grid' }));
    svg.append(svgEl('text', { x: L - 4, y: y + 3, class: 'chart-label', 'text-anchor': 'end' }, fmt(v, 0)));
  });
  months.forEach((m, i) => {
    let y0 = H - B;
    fuels.forEach((f) => {
      const v = val(m, f);
      if (!v) return;
      const hgt = (v / max) * (H - T - B);
      svg.append(svgEl('rect', { x: L + i * bw + bw * 0.15, y: y0 - hgt, width: bw * 0.7, height: hgt, rx: 2, fill: FUEL_COLOR[f] }));
      y0 -= hgt;
    });
    svg.append(svgEl('text', { x: L + i * bw + bw / 2, y: H - 5, class: 'chart-label', 'text-anchor': 'middle' }, MESES[Number(m.slice(5)) - 1].slice(0, 1).toUpperCase()));
  });
  return svg;
}

// Precio por litro de cada repostaje, una línea por combustible
function precioLitro(list, fuels) {
  const pts = list.filter((r) => r.litros && r.euros && r.date).sort(byDate);
  if (pts.length < 2) return null;
  const t = (d) => new Date(d).getTime();
  const t0 = t(pts[0].date), t1 = Math.max(t(pts[pts.length - 1].date), t0 + 86400000);
  const ps = pts.map((r) => r.euros / r.litros);
  let lo = Math.min(...ps), hi = Math.max(...ps);
  const pad = Math.max((hi - lo) * 0.15, 0.02); lo -= pad; hi += pad;
  const W = 300, H = 130, L = 34, R = 6, T = 8, B = 20;
  const x = (d) => L + ((t(d) - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img' });
  [hi - pad, (hi + lo) / 2, lo + pad].forEach((v) => {
    svg.append(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'chart-grid' }));
    svg.append(svgEl('text', { x: L - 4, y: y(v) + 3, class: 'chart-label', 'text-anchor': 'end' }, fmt(v, 2)));
  });
  fuels.forEach((f) => {
    const fp = pts.filter((r) => r.fuel === f);
    if (!fp.length) return;
    if (fp.length > 1) {
      svg.append(svgEl('polyline', {
        points: fp.map((r) => `${x(r.date).toFixed(1)},${y(r.euros / r.litros).toFixed(1)}`).join(' '),
        fill: 'none', stroke: FUEL_COLOR[f], 'stroke-width': 2, 'stroke-linejoin': 'round',
      }));
    }
    fp.forEach((r) => svg.append(svgEl('circle', { cx: x(r.date), cy: y(r.euros / r.litros), r: 2.2, fill: FUEL_COLOR[f] })));
  });
  [[L, 'start', pts[0].date], [W - R, 'end', pts[pts.length - 1].date]].forEach(([xv, a, d]) => {
    svg.append(svgEl('text', { x: xv, y: H - 5, class: 'chart-label', 'text-anchor': a }, fmtDate(d)));
  });
  return svg;
}

const legend = (fuels) => h('div', { class: 'fuel-legend' },
  fuels.map((f) => h('span', {}, h('span', { class: 'fuel-dot', style: `background:${FUEL_COLOR[f]}` }), FUEL_LABEL[f])));

// ---------- Vista ----------
export default function render(root) {
  let veh = 'coche';
  const seg = h('div', { class: 'seg' }, VEHICULOS.map(([id, label]) => h('button', {
    type: 'button', class: 'seg-btn', 'data-veh': id, onclick: () => { veh = id; draw(); },
  }, label)));
  const body = h('div');

  function fuelCard(list, fuel) {
    const year = list.filter((r) => (r.date || '').startsWith(thisYear()));
    const month = list.filter((r) => ym(r.date) === thisMonth());
    const s = stats(list), sy = stats(year), sm = stats(month);
    const kv = (k, v) => h('div', { class: 'kv' }, h('span', {}, k), h('strong', {}, v));
    return h('div', { class: 'card fuel-card' },
      h('div', { class: 'fuel-card-head' }, h('span', { class: 'fuel-dot', style: `background:${FUEL_COLOR[fuel]}` }), FUEL_LABEL[fuel]),
      h('div', { class: 'kv-list' },
        kv('Este mes', `${eur(sm.euros)} · ${fmt(sm.km, 0)} km`),
        kv('Este año', `${eur(sy.euros)} · ${fmt(sy.km, 0)} km`),
        kv('Coste por km', s.eurKm == null ? '—' : `${fmt(s.eurKm * 100, 1)} €/100 km`),
        kv('Consumo', consumo(list) == null ? '— (hace falta lleno a lleno)' : `${fmt(consumo(list), 1)} L/100 km`),
        kv('Precio medio', s.precio == null ? '—' : `${fmt(s.precio, 3)} €/L`)));
  }

  function ahorroGlp(list) {
    const g = stats(list.filter((r) => r.fuel === 'gasolina'));
    const l = stats(list.filter((r) => r.fuel === 'glp'));
    if (g.eurKm == null || l.eurKm == null) {
      return h('p', { class: 'hint' }, 'El ahorro del GLP sale cuando haya km apuntados con los dos combustibles.');
    }
    const ahorro = l.km * (g.eurKm - l.eurKm);
    return h('div', { class: 'card fuel-ahorro' },
      h('div', {}, `Con GLP cada km cuesta ${fmt(l.eurKm * 100, 1)} €/100 km frente a ${fmt(g.eurKm * 100, 1)} con gasolina.`),
      h('strong', {}, ahorro >= 0 ? `Ahorro con GLP: ${eur(ahorro, 0)}` : `El GLP ha salido ${eur(-ahorro, 0)} más caro`),
      h('div', { class: 'hint' }, `Sobre ${fmt(l.km, 0)} km hechos con GLP.`));
  }

  function porGasolinera(list, fuels) {
    const rows = [];
    fuels.forEach((f) => {
      const m = new Map();
      list.filter((r) => r.fuel === f && r.gasolinera && r.litros && r.euros).forEach((r) => {
        const k = r.gasolinera;
        const a = m.get(k) || { l: 0, e: 0, n: 0 };
        a.l += r.litros; a.e += r.euros; a.n++;
        m.set(k, a);
      });
      [...m].sort((a, b) => a[1].e / a[1].l - b[1].e / b[1].l).forEach(([name, a]) => rows.push({ f, name, ...a }));
    });
    if (!rows.length) return null;
    return h('div', { class: 'list' }, rows.map((r) => h('div', { class: 'row' },
      h('span', { class: 'fuel-dot', style: `background:${FUEL_COLOR[r.f]}` }),
      h('span', { class: 'row-title' }, r.name),
      h('span', { class: 'badge' }, `${r.n}×`),
      h('strong', { class: 'fuel-num' }, `${fmt(r.e / r.l, 3)} €/L`))));
  }

  function lista(list) {
    const sorted = list.slice().sort(byDate).reverse();
    if (!sorted.length) return empty('Sin repostajes todavía. Pulsa «Repostar».');
    const out = [];
    let mes = null;
    sorted.forEach((r) => {
      const m = ym(r.date);
      if (m !== mes) {
        mes = m;
        const [y, mm] = m.split('-');
        const tot = sorted.filter((x) => ym(x.date) === m).reduce((s, x) => s + (x.euros || 0), 0);
        out.push(h('div', { class: 'fuel-month' }, h('span', {}, `${MESES[Number(mm) - 1]} ${y}`), h('span', {}, eur(tot))));
      }
      out.push(h('button', { type: 'button', class: 'row row-link fuel-row', onclick: () => editar(r.id) },
        h('span', { class: 'fuel-dot', style: `background:${FUEL_COLOR[r.fuel]}` }),
        h('span', { class: 'row-main stacked' },
          h('span', { class: 'row-title' }, `${fmtDate(r.date)} · ${FUEL_LABEL[r.fuel]}${r.lleno ? '' : ' · parcial'}`),
          h('span', { class: 'row-desc' }, [
            `${fmt(r.litros, 2)} L`, r.litros && r.euros ? `${fmt(r.euros / r.litros, 3)} €/L` : null,
            Number.isFinite(r.km) ? `${r.kmAprox ? '≈ ' : ''}${fmt(r.km, 0)} km` : null,
            Number.isFinite(r.odo) ? `cuentakm ${fmt(r.odo, 0)}` : null, r.gasolinera || null,
          ].filter(Boolean).join(' · '))),
        h('strong', { class: 'fuel-num' }, eur(r.euros))));
    });
    return h('div', { class: 'list' }, out);
  }

  function draw() {
    seg.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.veh === veh)));
    const fuels = FUELS[veh];
    const list = conKmCalculado(all().filter((r) => r.veh === veh));
    const sy = stats(list.filter((r) => (r.date || '').startsWith(thisYear())));
    const sm = stats(list.filter((r) => ym(r.date) === thisMonth()));
    const gm = gastoMensual(list, fuels);
    const pl = precioLitro(list, fuels);
    const gas = porGasolinera(list, fuels);
    body.replaceChildren(...[
      h('div', { class: 'fuel-total' },
        h('div', {}, h('span', {}, 'Este mes'), h('strong', {}, eur(sm.euros, 0))),
        h('div', {}, h('span', {}, 'Este año'), h('strong', {}, eur(sy.euros, 0))),
        h('div', {}, h('span', {}, 'Coste por km'), h('strong', {}, stats(list).eurKm == null ? '—' : `${fmt(stats(list).eurKm * 100, 1)} €/100 km`))),
      ...fuels.map((f) => fuelCard(list.filter((r) => r.fuel === f), f)),
      veh === 'coche' ? ahorroGlp(list) : null,
      gm ? sectionTitle('Gasto por mes') : null, gm ? h('div', { class: 'card' }, gm, fuels.length > 1 ? legend(fuels) : null) : null,
      pl ? sectionTitle('Precio por litro') : null, pl ? h('div', { class: 'card' }, pl, fuels.length > 1 ? legend(fuels) : null) : null,
      gas ? sectionTitle('Por gasolinera (más barata primero)') : null, gas,
      sectionTitle('Repostajes'),
      lista(list),
    ].filter((n) => n != null && n !== false));   // replaceChildren escribiría «null»
  }

  root.append(h('div', { class: 'view fuel' },
    seg,
    h('button', { class: 'btn primary block top', type: 'button', onclick: () => repostar(veh) }, icon('plus'), 'Repostar'),
    body));
  const unsub = store.subscribe('combustible', draw);
  draw();
  return unsub;
}
