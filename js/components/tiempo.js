// Previsión del tiempo (Open-Meteo, sin clave) para la página principal.
// - Dos vistas: próximas 24 horas o 7 días, en una barra horizontal. Cada columna lleva
//   la hora o el día, el icono del cielo y la temperatura (en días, máxima y mínima).
//   Al tocarla se abre el desglose completo debajo de la barra.
// - Una o varias localidades, cada una en su línea (por móvil, localStorage; Lezama por
//   defecto), con su hora local a la derecha. Al tocar el nombre se cambia o se añade otra.
// - Se guarda la última previsión para mostrarla al momento y si no hay red.
import { h, sheet } from '../ui.js';

const LOCS_KEY = 'casa:tiempo-locs';   // lista de localidades (antes: una sola en 'casa:tiempo-loc')
const LOC_KEY_OLD = 'casa:tiempo-loc';
const MODO_KEY = 'casa:tiempo-modo';
const CACHE_KEY = 'casa:tiempo-cache2';  // {clave lat,lon: datos}
const DEFAULT_LOC = { name: 'Lezama', region: 'Bizkaia', lat: 43.2717, lon: -2.8333 };
const MAX_EDAD = 30 * 60 * 1000;   // se refresca si tiene más de 30 min

const HOURLY = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'precipitation_probability',
  'precipitation', 'snowfall', 'cloud_cover', 'wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m',
  'weather_code', 'uv_index', 'is_day'];
const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
  'apparent_temperature_min', 'precipitation_probability_max', 'precipitation_sum', 'snowfall_sum',
  'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant', 'uv_index_max', 'sunrise', 'sunset'];

const leer = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? def; } catch { return def; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio */ } };

// Códigos WMO -> [icono de día, icono de noche, descripción]
function cielo(code, dia = true) {
  const t = {
    0: ['☀️', '🌙', 'Despejado'], 1: ['🌤️', '🌙', 'Casi despejado'], 2: ['⛅', '☁️', 'Nubes y claros'],
    3: ['☁️', '☁️', 'Nublado'], 45: ['🌫️', '🌫️', 'Niebla'], 48: ['🌫️', '🌫️', 'Niebla con escarcha'],
    51: ['🌦️', '🌧️', 'Llovizna débil'], 53: ['🌦️', '🌧️', 'Llovizna'], 55: ['🌧️', '🌧️', 'Llovizna intensa'],
    56: ['🌧️', '🌧️', 'Llovizna helada'], 57: ['🌧️', '🌧️', 'Llovizna helada'],
    61: ['🌦️', '🌧️', 'Lluvia débil'], 63: ['🌧️', '🌧️', 'Lluvia'], 65: ['🌧️', '🌧️', 'Lluvia fuerte'],
    66: ['🌧️', '🌧️', 'Lluvia helada'], 67: ['🌧️', '🌧️', 'Lluvia helada'],
    71: ['🌨️', '🌨️', 'Nieve débil'], 73: ['🌨️', '🌨️', 'Nieve'], 75: ['❄️', '❄️', 'Nieve fuerte'], 77: ['🌨️', '🌨️', 'Granos de nieve'],
    80: ['🌦️', '🌧️', 'Chubascos débiles'], 81: ['🌧️', '🌧️', 'Chubascos'], 82: ['⛈️', '⛈️', 'Chubascos fuertes'],
    85: ['🌨️', '🌨️', 'Chubascos de nieve'], 86: ['❄️', '❄️', 'Chubascos de nieve fuertes'],
    95: ['⛈️', '⛈️', 'Tormenta'], 96: ['⛈️', '⛈️', 'Tormenta con granizo'], 99: ['⛈️', '⛈️', 'Tormenta con granizo'],
  }[code] || ['·', '·', '—'];
  return { ico: dia ? t[0] : t[1], txt: t[2] };
}
const RUMBOS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const rumbo = (deg) => (Number.isFinite(deg) ? RUMBOS[Math.round(deg / 45) % 8] : '');
const n0 = (v) => (Number.isFinite(v) ? String(Math.round(v)) : '–');
const n1 = (v) => (Number.isFinite(v) ? v.toLocaleString('es-ES', { maximumFractionDigits: 1 }) : '–');
const hora = (iso) => (iso ? iso.slice(11, 16) : '–');
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
function nombreDia(ymdStr, i) {
  if (i === 0) return 'Hoy';
  if (i === 1) return 'Mañana';
  const [y, m, d] = ymdStr.split('-').map(Number);
  return `${DIAS[new Date(y, m - 1, d).getDay()]} ${d}`;
}
function aire(aqi) {
  if (!Number.isFinite(aqi)) return null;
  const nivel = aqi <= 20 ? 'Buena' : aqi <= 40 ? 'Aceptable' : aqi <= 60 ? 'Moderada' : aqi <= 80 ? 'Mala' : aqi <= 100 ? 'Muy mala' : 'Pésima';
  return `${nivel} (${Math.round(aqi)})`;
}
const media = (a) => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const maximo = (a) => { const v = a.filter(Number.isFinite); return v.length ? Math.max(...v) : null; };

async function descargar(loc) {
  const base = `latitude=${loc.lat}&longitude=${loc.lon}&timezone=auto`;
  const fUrl = `https://api.open-meteo.com/v1/forecast?${base}&forecast_days=7&wind_speed_unit=kmh`
    + `&hourly=${HOURLY.join(',')}&daily=${DAILY.join(',')}`;
  const aUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?${base}&forecast_days=7&hourly=european_aqi`;
  const [f, a] = await Promise.all([
    fetch(fUrl).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
    fetch(aUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null),   // la calidad del aire es opcional
  ]);
  return { f, a, at: Date.now(), key: `${loc.lat},${loc.lon}` };
}

// Hora local de la localización, como 'AAAA-MM-DDTHH:00' (las horas de Open-Meteo van en esa zona)
function horaLocalActual(offsetS) {
  const d = new Date(Date.now() + offsetS * 1000);
  return d.toISOString().slice(0, 13) + ':00';
}

function detalle(pares) {
  return h('dl', { class: 'tiempo-det' }, pares.filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

// Cada elemento: {cuando, ico, txt, temp (texto o nodo), det: [[clave, valor], ...]}
function itemsHoras(data) {
  const H = data.f.hourly, A = data.a && data.a.hourly;
  const ahora = horaLocalActual(data.f.utc_offset_seconds || 0);
  let i0 = H.time.findIndex((t) => t >= ahora);
  if (i0 < 0) i0 = 0;
  const out = [];
  for (let i = i0; i < Math.min(i0 + 24, H.time.length); i++) {
    const c = cielo(H.weather_code[i], H.is_day[i] !== 0);
    const ai = A ? A.time.indexOf(H.time[i]) : -1;
    out.push({
      cuando: i === i0 ? 'Ahora' : hora(H.time[i]),
      titulo: i === i0 ? 'Ahora' : `A las ${hora(H.time[i])}`,
      ico: c.ico, txt: c.txt,
      temp: `${n0(H.temperature_2m[i])}°`,
      det: [
        ['Cielo', c.txt],
        ['Temperatura', `${n0(H.temperature_2m[i])}°`],
        ['Sensación térmica', `${n0(H.apparent_temperature[i])}°`],
        ['Prob. de lluvia', `${n0(H.precipitation_probability[i])} %`],
        ['Lluvia', `${n1(H.precipitation[i])} mm`],
        H.snowfall[i] > 0 ? ['Nieve', `${n1(H.snowfall[i])} cm`] : null,
        ['Viento', `${n0(H.wind_speed_10m[i])} km/h ${rumbo(H.wind_direction_10m[i])}`],
        ['Rachas', `${n0(H.wind_gusts_10m[i])} km/h`],
        ['Humedad', `${n0(H.relative_humidity_2m[i])} %`],
        ['Nubosidad', `${n0(H.cloud_cover[i])} %`],
        ['Índice UV', n1(H.uv_index[i])],
        ai >= 0 ? ['Calidad del aire', aire(A.european_aqi[ai])] : null,
      ].filter(Boolean),
    });
  }
  return out;
}

function itemsDias(data) {
  const D = data.f.daily, H = data.f.hourly, A = data.a && data.a.hourly;
  return D.time.map((dia, i) => {
    const c = cielo(D.weather_code[i]);
    const delDia = (arr, t) => arr.filter((_, k) => t[k].startsWith(dia));
    const hum = media(delDia(H.relative_humidity_2m, H.time));
    const nub = media(delDia(H.cloud_cover, H.time));
    const aqi = A ? maximo(delDia(A.european_aqi, A.time)) : null;
    const nombre = nombreDia(dia, i);
    return {
      cuando: nombre, titulo: nombre, ico: c.ico, txt: c.txt,
      temp: [h('span', {}, `${n0(D.temperature_2m_max[i])}°`), h('small', {}, `${n0(D.temperature_2m_min[i])}°`)],
      det: [
        ['Cielo', c.txt],
        ['Máx. / mín.', `${n0(D.temperature_2m_max[i])}° / ${n0(D.temperature_2m_min[i])}°`],
        ['Sensación térmica', `${n0(D.apparent_temperature_max[i])}° / ${n0(D.apparent_temperature_min[i])}°`],
        ['Prob. de lluvia', `${n0(D.precipitation_probability_max[i])} %`],
        ['Lluvia', `${n1(D.precipitation_sum[i])} mm`],
        D.snowfall_sum[i] > 0 ? ['Nieve', `${n1(D.snowfall_sum[i])} cm`] : null,
        ['Viento máx.', `${n0(D.wind_speed_10m_max[i])} km/h ${rumbo(D.wind_direction_10m_dominant[i])}`],
        ['Rachas', `${n0(D.wind_gusts_10m_max[i])} km/h`],
        ['Humedad media', hum != null ? `${n0(hum)} %` : null],
        ['Nubosidad media', nub != null ? `${n0(nub)} %` : null],
        ['Índice UV máx.', n1(D.uv_index_max[i])],
        ['Sol', `↑ ${hora(D.sunrise[i])} · ↓ ${hora(D.sunset[i])}`],
        aqi != null ? ['Calidad del aire', aire(aqi)] : null,
      ].filter(Boolean),
    };
  });
}

// Ventana para cambiar una localidad, añadir otra o quitarla.
// onPick(loc, añadir) · onQuitar (null si es la única)
function elegirLocalizacion(actual, onPick, onQuitar) {
  const q = h('input', { type: 'search', placeholder: 'Escribe una localidad', autocomplete: 'off', enterkeyhint: 'search' });
  const anadir = h('input', { type: 'checkbox', class: 'switch' });
  const res = h('div', { class: 'list tiempo-res' });
  const msg = (t) => res.replaceChildren(h('p', { class: 'hint' }, t));
  let s = null;
  const elegir = (loc) => { onPick(loc, anadir.checked); s.close(); };
  const buscar = async () => {
    const t = q.value.trim();
    if (t.length < 2) { msg('Escribe al menos 2 letras.'); return; }
    msg('Buscando…');
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(t)}&count=8&language=es&format=json`);
      const j = await r.json();
      const list = j.results || [];
      if (!list.length) { msg('No he encontrado esa localidad.'); return; }
      res.replaceChildren(...list.map((p) => {
        const region = [p.admin2 || p.admin1, p.country].filter(Boolean).join(', ');
        return h('button', {
          type: 'button', class: 'row tiempo-op',
          onclick: () => elegir({ name: p.name, region: p.admin2 || p.admin1 || p.country || '', lat: p.latitude, lon: p.longitude }),
        }, h('span', { class: 'row-title' }, p.name), h('span', { class: 'row-desc' }, region));
      }));
    } catch { msg('Sin conexión. Prueba otra vez.'); }
  };
  s = sheet('Localización del tiempo', [
    h('p', { class: 'hint' }, `Ahora: ${actual.name}${actual.region ? `, ${actual.region}` : ''}`),
    h('label', { class: 'switch-row' }, h('span', {}, 'Añadir como nueva localidad (si no, cambia esta)'), anadir),
    h('div', { class: 'tiempo-buscar' }, q, h('button', { type: 'button', class: 'btn', onclick: buscar }, 'Buscar')),
    res,
    h('div', { class: 'tiempo-acciones' },
      actual.lat !== DEFAULT_LOC.lat || actual.lon !== DEFAULT_LOC.lon
        ? h('button', { type: 'button', class: 'btn', onclick: () => elegir(DEFAULT_LOC) }, DEFAULT_LOC.name) : null,
      onQuitar ? h('button', { type: 'button', class: 'btn danger', onclick: () => { onQuitar(); s.close(); } }, 'Quitar esta línea') : null),
    h('p', { class: 'hint' }, 'Solo cambia en este móvil.'),
  ], { onSave: () => { buscar(); return false; }, saveLabel: 'Buscar' });
}

const claveLoc = (loc) => `${loc.lat},${loc.lon}`;
function horaEn(tz) {
  try { return new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date()); } catch { return ''; }
}
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// Devuelve {el, destroy}
export function tiempoWidget() {
  let locs = leer(LOCS_KEY, null);
  if (!Array.isArray(locs) || !locs.length) locs = [leer(LOC_KEY_OLD, DEFAULT_LOC)];
  let modo = leer(MODO_KEY, 'horas');
  const cache = leer(CACHE_KEY, {}) || {};
  const estado = {};   // clave -> {cargando, fallo}

  const seg = h('div', { class: 'seg tiempo-seg' },
    [['horas', 'Horas'], ['dias', '7 días']].map(([id, label]) => h('button', {
      type: 'button', class: 'seg-btn', 'data-modo': id,
      onclick: () => { modo = id; guardar(MODO_KEY, modo); lineas.forEach((l) => { l.sel = null; l.barra.scrollLeft = 0; }); pintar(); },
    }, label)));
  const el = h('section', { class: 'tiempo' });
  let lineas = [];

  const guardarLocs = () => guardar(LOCS_KEY, locs);
  function crearLineas() {
    lineas = locs.map((loc, idx) => {
      const L = { loc, sel: null };
      L.nombre = h('button', { type: 'button', class: 'tiempo-loc' });
      L.hora = h('span', { class: 'tiempo-estado' });
      L.barra = h('div', { class: 'tiempo-barra' });
      L.det = h('div', { class: 'tiempo-detalle', hidden: true });
      L.el = h('div', { class: 'tiempo-linea' },
        h('div', { class: 'tiempo-cab' }, L.nombre, idx === 0 ? seg : null, L.hora), L.barra, L.det);
      L.nombre.addEventListener('click', () => elegirLocalizacion(L.loc, (nueva, anadir) => {
        if (anadir) locs.push(nueva); else locs[idx] = nueva;
        guardarLocs(); crearLineas(); pintar(); actualizar(true);
      }, locs.length > 1 ? () => { locs.splice(idx, 1); guardarLocs(); crearLineas(); pintar(); } : null));
      return L;
    });
    el.replaceChildren(...lineas.map((l) => l.el));
  }

  function pintarLinea(L) {
    const k = claveLoc(L.loc);
    const data = cache[k];
    const st = estado[k] || {};
    L.nombre.textContent = `📍 ${L.loc.name} ▾`;
    const valido = data && data.f && data.f.hourly;
    L.hora.textContent = valido && data.f.timezone ? horaEn(data.f.timezone) : '';
    if (!valido) {
      L.det.hidden = true;
      L.barra.replaceChildren(h('p', { class: 'hint' }, st.cargando ? 'Cargando previsión…' : st.fallo ? 'No se ha podido cargar la previsión.' : ''));
      return;
    }
    let items;
    try { items = modo === 'dias' ? itemsDias(data) : itemsHoras(data); } catch {
      L.barra.replaceChildren(h('p', { class: 'hint' }, 'Previsión con datos incompletos.')); L.det.hidden = true; return;
    }
    if (L.sel != null && L.sel >= items.length) L.sel = null;
    const pintarDet = () => {
      L.barra.querySelectorAll('.tiempo-col').forEach((b, i) => b.setAttribute('aria-pressed', String(i === L.sel)));
      const it = L.sel != null ? items[L.sel] : null;
      L.det.hidden = !it;
      if (it) {
        L.det.replaceChildren(h('div', { class: 'tiempo-det-tit' }, `${it.ico} ${it.titulo} · ${L.loc.name}`),
          detalle([...it.det, ['Actualizado', `${st.fallo ? 'sin conexión · ' : ''}${hhmm(data.at)}`]]));
      }
    };
    const scroll = L.barra.scrollLeft;
    L.barra.replaceChildren(...items.map((it, i) => h('button', {
      type: 'button', class: 'tiempo-col', title: it.txt,
      onclick: () => { L.sel = L.sel === i ? null : i; pintarDet(); },
    }, h('span', { class: 'tiempo-cuando' }, it.cuando), h('span', { class: 'tiempo-ico' }, it.ico), h('span', { class: 'tiempo-temp' }, it.temp))));
    L.barra.scrollLeft = scroll;
    pintarDet();
  }

  function pintar() {
    seg.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.modo === modo)));
    lineas.forEach(pintarLinea);
  }

  async function actualizarLoc(loc, forzar) {
    const k = claveLoc(loc);
    const data = cache[k];
    const st = estado[k] || (estado[k] = {});
    if (st.cargando || (!forzar && data && Date.now() - data.at < MAX_EDAD)) return;
    st.cargando = true; pintar();
    try {
      cache[k] = await descargar(loc); st.fallo = false;
      // Solo se guardan las localidades en uso
      const usadas = new Set(locs.map(claveLoc));
      Object.keys(cache).forEach((c) => { if (!usadas.has(c)) delete cache[c]; });
      guardar(CACHE_KEY, cache);
    } catch { st.fallo = true; } finally { st.cargando = false; pintar(); }
  }
  const actualizar = (forzar = false) => locs.forEach((l) => actualizarLoc(l, forzar && !cache[claveLoc(l)]));

  crearLineas();
  pintar();
  actualizar();
  const timer = setInterval(() => actualizar(), 10 * 60 * 1000);
  const reloj = setInterval(() => lineas.forEach((L) => { const d = cache[claveLoc(L.loc)]; if (d && d.f && d.f.timezone) L.hora.textContent = horaEn(d.f.timezone); }), 30000);
  const onVis = () => { if (document.visibilityState === 'visible') { actualizar(); pintar(); } };
  document.addEventListener('visibilitychange', onVis);
  return { el, destroy: () => { clearInterval(timer); clearInterval(reloj); document.removeEventListener('visibilitychange', onVis); } };
}
