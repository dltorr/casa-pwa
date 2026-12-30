// Avisos activos: al abrir la app sale una ventana con los avisos del calendario que ya han
// saltado y cuyo evento aún no ha terminado. La app los calcula ella misma, así que salen
// aunque la notificación no haya llegado. «Visto» los descarta EN ESTE MÓVIL.
//
// La hora del aviso se calcula igual que en la Raspberry (avisos.py): inicio del evento
// (9:00 en los de todo el día) menos la antelación de cada aviso, en minutos.

import * as store from '../store.js';
import { h, sheet, fmtDate } from '../ui.js';

const KEY = 'casa:avisos-vistos';
const HORA_TODO_EL_DIA = 9;
const isAllDay = (e) => e.allDay !== false || !e.startTime;
const clave = (e, mins) => `${e.id}|${e.start}|${e.startTime || ''}|${e.allDay}|${mins}`;
// Minutos de antelación de cada aviso: «avisos» (lista) o, en eventos antiguos, «aviso».
export function listaAvisos(e) {
  const v = Array.isArray(e && e.avisos) ? e.avisos : [e && e.aviso];
  return [...new Set(v.filter((m) => Number.isFinite(m) && m >= 0))];
}

function vistos() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function marcar(keys) {
  const v = vistos();
  const limite = Date.now() - 60 * 86400000;   // se olvidan a los 60 días
  Object.keys(v).forEach((k) => { if (v[k] < limite) delete v[k]; });
  keys.forEach((k) => { v[k] = Date.now(); });
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* sin espacio */ }
}

const at = (ymdStr, hhmm) => {
  const [y, m, d] = ymdStr.split('-').map(Number);
  const [hh, mm] = (hhmm || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};
function inicio(e) { return isAllDay(e) ? at(e.start, `${HORA_TODO_EL_DIA}:00`) : at(e.start, e.startTime); }
function fin(e) {
  if (isAllDay(e)) return at(e.end || e.start, '23:59');
  if (e.endTime) return at(e.end || e.start, e.endTime);
  return inicio(e) + 3600000;   // sin hora de fin: una hora
}

export function activos(now = Date.now()) {
  const v = vistos();
  return (store.get('calendario') || [])
    .filter((e) => e && e.start && fin(e) >= now)
    // Una fila por evento con todos sus avisos ya saltados y sin ver («Visto» los marca todos)
    .map((e) => ({ e, keys: listaAvisos(e).filter((m) => inicio(e) - m * 60000 <= now).map((m) => clave(e, m)).filter((k) => !v[k]) }))
    .filter((x) => x.keys.length)
    .sort((a, b) => inicio(a.e) - inicio(b.e));
}

function cuando(e) {
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const dia = new Date(at(e.start, '00:00'));
  const dd = Math.round((dia - hoy) / 86400000);
  const d = dd === 0 ? 'Hoy' : dd === 1 ? 'Mañana' : dd === -1 ? 'Ayer' : fmtDate(e.start);
  return isAllDay(e) ? `${d}, todo el día` : `${d} a las ${e.startTime}`;
}

let abierto = null;
export function mostrar() {
  if (abierto) return;
  const lista = activos();
  if (!lista.length) return;
  const box = h('div', { class: 'list avisos-list' });
  let pendientes = lista.slice();
  const pintar = () => {
    box.replaceChildren(...pendientes.map((x) => h('div', { class: 'row' },
      h('span', { class: 'row-main stacked' },
        h('span', { class: 'row-title' }, x.e.title || 'Evento'),
        h('span', { class: 'row-desc' }, cuando(x.e))),
      h('button', {
        type: 'button', class: 'btn small',
        onclick: () => {
          marcar(x.keys);
          pendientes = pendientes.filter((p) => p !== x);
          if (pendientes.length) pintar(); else abierto && abierto.close();
        },
      }, 'Visto'))));
  };
  pintar();
  abierto = sheet(lista.length === 1 ? 'Aviso' : `Avisos (${lista.length})`, [box], {
    saveLabel: 'Todo visto',
    onSave: () => { marcar(pendientes.flatMap((x) => x.keys)); return true; },
    onClose: () => { abierto = null; },
  });
}

// Al abrir la app y cuando cambie el calendario (llegan datos del servidor o salta un aviso).
let timer = null;
export function iniciar() {
  const comprobar = () => { clearTimeout(timer); timer = setTimeout(mostrar, 800); };
  store.subscribe('calendario', comprobar);
  setInterval(mostrar, 60000);   // si la app sigue abierta, los que vayan saltando
  document.addEventListener('visibilitychange', () => { if (!document.hidden) comprobar(); });
  comprobar();
}
