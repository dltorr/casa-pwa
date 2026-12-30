// Previsión del tiempo (Open-Meteo, sin clave) para la página principal.
// - Dos vistas: próximas 24 horas o 7 días, en una barra horizontal. Cada columna lleva
//   la hora o el día, el icono del cielo y la temperatura (en días, máxima y mínima).
//   Al tocarla se abre el desglose completo debajo de la barra.
// - Localización por móvil (localStorage), Lezama por defecto; se cambia con un buscador.
// - Se guarda la última previsión para mostrarla al momento y si no hay red.
import { h, sheet } from '../ui.js';

const LOC_KEY = 'casa:tiempo-loc';
const MODO_KEY = 'casa:tiempo-modo';
const CACHE_KEY = 'casa:tiempo-cache';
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

function elegirLocalizacion(onPick) {
  const q = h('input', { type: 'search', placeholder: 'Escribe una localidad', autocomplete: 'off', enterkeyhint: 'search' });
  const res = h('div', { class: 'list tiempo-res' });
  const msg = (t) => res.replaceChildren(h('p', { class: 'hint' }, t));
  let s = null;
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
          onclick: () => { onPick({ name: p.name, region: p.admin2 || p.admin1 || p.country || '', lat: p.latitude, lon: p.longitude }); s.close(); },
        }, h('span', { class: 'row-title' }, p.name), h('span', { class: 'row-desc' }, region));
      }));
    } catch { msg('Sin conexión. Prueba otra vez.'); }
  };
  s = sheet('Localización del tiempo', [
    h('div', { class: 'tiempo-buscar' }, q, h('button', { type: 'button', class: 'btn', onclick: buscar }, 'Buscar')),
    res,
    h('button', { type: 'button', class: 'btn', onclick: () => { onPick(DEFAULT_LOC); s.close(); } }, `Volver a ${DEFAULT_LOC.name}`),
    h('p', { class: 'hint' }, 'Solo cambia en este móvil.'),
  ], { onSave: () => { buscar(); return false; }, saveLabel: 'Buscar' });
}

// Devuelve {el, destroy}
export function tiempoWidget() {
  let loc = leer(LOC_KEY, DEFAULT_LOC);
  let modo = leer(MODO_KEY, 'horas');
  let data = leer(CACHE_KEY, null);
  let cargando = false, fallo = false;

  const locBtn = h('button', { type: 'button', class: 'tiempo-loc' });
  const estado = h('span', { class: 'tiempo-estado' });
  const seg = h('div', { class: 'seg tiempo-seg' },
    [['horas', 'Horas'], ['dias', '7 días']].map(([id, label]) => h('button', {
      type: 'button', class: 'seg-btn', 'data-modo': id,
      onclick: () => { modo = id; guardar(MODO_KEY, modo); sel = null; barra.scrollLeft = 0; pintar(); },
    }, label)));
  const barra = h('div', { class: 'tiempo-barra' });
  const det = h('div', { class: 'tiempo-detalle', hidden: true });
  let sel = null;   // índice de la columna abierta (null = ninguna)
  const el = h('section', { class: 'tiempo' },
    h('div', { class: 'tiempo-cab' }, locBtn, seg, estado), barra, det);

  locBtn.addEventListener('click', () => elegirLocalizacion((nueva) => {
    loc = nueva; guardar(LOC_KEY, loc); data = null; sel = null; pintar(); actualizar(true);
  }));

  function pintarDetalle(items) {
    barra.querySelectorAll('.tiempo-col').forEach((b, i) => b.setAttribute('aria-pressed', String(i === sel)));
    const it = sel != null ? items[sel] : null;
    det.hidden = !it;
    if (it) det.replaceChildren(h('div', { class: 'tiempo-det-tit' }, `${it.ico} ${it.titulo}`), detalle(it.det));
  }

  function pintar() {
    locBtn.textContent = `📍 ${loc.name} ▾`;
    seg.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.modo === modo)));
    const valido = data && data.key === `${loc.lat},${loc.lon}` && data.f && data.f.hourly;
    if (!valido) {
      estado.textContent = '';
      det.hidden = true;
      barra.replaceChildren(h('p', { class: 'hint' }, cargando ? 'Cargando previsión…' : fallo ? 'No se ha podido cargar la previsión.' : ''));
      return;
    }
    const d = new Date(data.at);
    estado.textContent = `${fallo ? 'sin red · ' : ''}${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    let items;
    try { items = modo === 'dias' ? itemsDias(data) : itemsHoras(data); } catch {
      barra.replaceChildren(h('p', { class: 'hint' }, 'Previsión con datos incompletos.')); det.hidden = true; return;
    }
    if (sel != null && sel >= items.length) sel = null;
    const scroll = barra.scrollLeft;
    barra.replaceChildren(...items.map((it, i) => h('button', {
      type: 'button', class: 'tiempo-col', title: it.txt,
      onclick: () => { sel = sel === i ? null : i; pintarDetalle(items); },
    }, h('span', { class: 'tiempo-cuando' }, it.cuando), h('span', { class: 'tiempo-ico' }, it.ico), h('span', { class: 'tiempo-temp' }, it.temp))));
    barra.scrollLeft = scroll;
    pintarDetalle(items);
  }

  async function actualizar(forzar = false) {
    const valido = data && data.key === `${loc.lat},${loc.lon}`;
    if (!forzar && valido && Date.now() - data.at < MAX_EDAD) return;
    if (cargando) return;
    cargando = true; pintar();
    const pedida = loc;
    try {
      const nuevo = await descargar(pedida);
      if (pedida !== loc) return;   // se cambió de sitio mientras tanto
      data = nuevo; fallo = false; guardar(CACHE_KEY, data);
    } catch { fallo = true; } finally { cargando = false; pintar(); }
  }

  pintar();
  actualizar();
  const timer = setInterval(() => actualizar(), 10 * 60 * 1000);
  const onVis = () => { if (document.visibilityState === 'visible') { actualizar(); pintar(); } };
  document.addEventListener('visibilitychange', onVis);
  return { el, destroy: () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); } };
}
