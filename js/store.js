// Capa de datos única. Las vistas NUNCA hablan con MQTT directamente: usan get/update/subscribe.
//
// Cada sección es un documento JSON publicado como retained en casa/<seccion>.
// Sincronización:
//  - Todo cambio se guarda primero en el móvil y queda marcado como "sin enviar".
//  - Se envía en cuanto hay conexión y el broker lo confirma.
//  - Al reconectar con cambios sin enviar, se fusiona lo del móvil con lo del broker
//    (sync.js). Si los dos móviles cambiaron lo mismo, se avisa para que decidas.

import { merge3, eq, eqItem } from './sync.js';

const PREFIX = 'casa/';
const WAIT_RETAINED_MS = 3000;  // espera a recibir lo del broker antes de enviar lo pendiente
const RECONNECT_MS = 4000;

const DEFAULTS = {
  batch: [],          // [{id, name, qty, desc}]
  compra: [],         // [{id, name, qty, desc}]
  tareas: [],         // [{id, title, done, date, notes}]
  calendario: [],     // [{id, title, type, start, end, notes}]
  // Tipos de evento (compartidos). Misma lista que DEFAULT_TIPOS en tipos.js.
  tipos: [
    { id: 'visita', name: 'Visita', icon: '●', color: '#1f6feb' },
    { id: 'viaje', name: 'Viaje', icon: '●', color: '#0e9f6e' },
    { id: 'organizacion', name: 'Organización', icon: '✱', color: '#8b5cf6' },
    { id: 'otro', name: 'Otro', icon: '●', color: '#6b7280' },
  ],
  almacen: [],        // [{id, name, qty, desc, roomId, locationId}]
  mejoras: [],        // [{id, name, desc, section, newSection, status, blockedReason, done, doneAt}]
  reparaciones: [],   // arreglos de la casa (ver views/reparaciones.js)
  combustible: [],    // repostajes [{id, veh, fuel, date, km, litros, euros, lleno, gasolinera, name}]
  semanal: [],        // un elemento por día con algo escrito: [{id: 'AAAA-MM-DD', comida, cena}]
  config: { rooms: [] },               // rooms: [{id, name, code, pos: {floor, x, y}, locations: [{id, name}]}]
  mapa: { plan: null, devices: [] },   // futuro: devices [{id, name, kind, roomId, x, y, topic}]
  // Rutina del peque: dos rutinas (mañana / noche) con hora límite y momento de inicio,
  // y sus tareas [{id, rutina, icon, name, done (ms o null), pts}]
  rutina: {
    manana: { hora: '08:30', inicio: null },
    noche: { hora: '20:30', inicio: null },
    tareas: [
      { id: 'm1', rutina: 'manana', icon: '🚽', name: 'Pis', done: null, pts: 0 },
      { id: 'm2', rutina: 'manana', icon: '👕', name: 'Vestirse', done: null, pts: 0 },
      { id: 'm3', rutina: 'manana', icon: '🥣', name: 'Desayunar', done: null, pts: 0 },
      { id: 'm4', rutina: 'manana', icon: '🪥', name: 'Dientes', done: null, pts: 0 },
      { id: 'm5', rutina: 'manana', icon: '👟', name: 'Zapatos', done: null, pts: 0 },
      { id: 'n1', rutina: 'noche', icon: '🛁', name: 'Baño', done: null, pts: 0 },
      { id: 'n2', rutina: 'noche', icon: '🧸', name: 'Recoger', done: null, pts: 0 },
      { id: 'n3', rutina: 'noche', icon: '🪥', name: 'Dientes', done: null, pts: 0 },
      { id: 'n4', rutina: 'noche', icon: '📖', name: 'Cuento', done: null, pts: 0 },
    ],
  },
};

export const SECTIONS = Object.keys(DEFAULTS);

const clone = (v) => JSON.parse(JSON.stringify(v));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const load = (key, fallback) => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* sin espacio */ } };

// ---------- Estado en el móvil ----------
const state = {};      // lo que ve el usuario
const base = {};       // lo último que sabemos que tiene el broker
const listeners = {};
const dirty = load('casa:dirty', {});   // secciones con cambios sin enviar
for (const s of SECTIONS) {
  listeners[s] = new Set();
  state[s] = load('casa:' + s, clone(DEFAULTS[s]));
  base[s] = load('casa:base:' + s, undefined);
}

const persist = (s) => save('casa:' + s, state[s]);
const saveBase = (s) => save('casa:base:' + s, base[s]);
function setDirty(s, v) {
  dirty[s] = v;
  save('casa:dirty', dirty);
  paintStatus();
}
const emit = (s) => listeners[s].forEach((fn) => fn(state[s]));

export function get(s) { return state[s]; }

export function set(s, value) {
  state[s] = value;
  persist(s);
  emit(s);
  setDirty(s, true);
  send(s);
}

// ---------- Quién usa este móvil (solo en este móvil, no se sincroniza) ----------
export const getUserName = () => localStorage.getItem('casa:user') || '';
export const setUserName = (n) => localStorage.setItem('casa:user', n.trim());

// Autoría: en estas secciones cada elemento guarda quién y cuándo lo creó y lo modificó.
const AUDITED = new Set(['batch', 'compra', 'tareas', 'calendario', 'almacen', 'mejoras', 'combustible', 'reparaciones']);

function stamp(s, prev, next) {
  if (!AUDITED.has(s) || !Array.isArray(next)) return next;
  const who = getUserName() || 'Sin nombre';
  const at = new Date().toISOString();
  const before = new Map((prev || []).map((i) => [i.id, i]));
  return next.map((i) => {
    const p = before.get(i.id);
    if (!p) return { ...i, createdBy: i.createdBy || who, createdAt: i.createdAt || at, updatedBy: who, updatedAt: at };
    if (eqItem(p, i)) return i;
    return { ...i, updatedBy: who, updatedAt: at };
  });
}

// Modifica una copia y la guarda. fn puede mutar la copia o devolver un valor nuevo.
export function update(s, fn) {
  const prev = state[s];
  const copy = clone(prev);
  const result = fn(copy);
  set(s, stamp(s, prev, result === undefined ? copy : result));
}

export function subscribe(s, fn) {
  listeners[s].add(fn);
  return () => listeners[s].delete(fn);
}

export const rooms = () => (state.config && state.config.rooms) || [];

// Código de habitación: lo que manda un sensor en "ubic". "Salón" -> "salon".
export const slug = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
export const roomCode = (r) => (r && (r.code || slug(r.name))) || '';

// ---------- Estado de conexión ----------
let raw = { text: 'sin configurar', ok: false };
let status = raw;
const statusListeners = new Set();

export function onStatus(fn) {
  statusListeners.add(fn);
  fn(status);
  return () => statusListeners.delete(fn);
}
function paintStatus() {
  const pending = Object.values(dirty).some(Boolean);
  status = { text: raw.text + (pending && !raw.ok ? ' · cambios sin enviar' : ''), ok: raw.ok };
  statusListeners.forEach((fn) => fn(status));
}
function setStatus(text, ok = false) {
  raw = { text, ok };
  paintStatus();
}

// ---------- Conflictos ----------
const conflicts = {};                 // seccion -> { remote } mientras el usuario decide
const conflictListeners = new Set();
const pendingConflictEvents = [];

export function onConflict(fn) {
  conflictListeners.add(fn);
  pendingConflictEvents.splice(0).forEach(fn);
}
function raiseConflict(s, list) {
  const ev = { section: s, conflicts: list };
  if (conflictListeners.size) conflictListeners.forEach((fn) => fn(ev));
  else pendingConflictEvents.push(ev);
}

// choices: { [key]: 'local' | 'remote' }
export function resolve(s, choices) {
  const ctx = conflicts[s];
  if (!ctx) return;
  const { value, conflicts: still } = merge3(base[s], state[s], ctx.remote, choices);
  if (still.length) { raiseConflict(s, still); return; } // el broker cambió mientras decidías
  delete conflicts[s];
  applyMerged(s, value, ctx.remote);
}

function applyMerged(s, value, remote) {
  base[s] = remote;
  saveBase(s);
  state[s] = value;
  persist(s);
  emit(s);
  if (eq(value, remote)) setDirty(s, false);
  else { setDirty(s, true); send(s); }
}

// ---------- Configuración del broker (solo en este móvil) ----------
export function getConn() {
  return load('casa:conn', null) || load('mqttCfg', {}); // mqttCfg = prueba anterior
}
export function setConn(c) {
  save('casa:conn', c);
  connect();
}

// ---------- MQTT ----------
let client = null;

// ---------- Dispositivos (mandos): mensajes que no son secciones de datos ----------
// Ej.: casa/chromecast/estado (retenido) y casa/chromecast/ack. No se guardan ni se fusionan.
// Si el mensaje no es JSON (p. ej. "online"/"offline" de un nodo) llega como texto.
const rawCache = new Map();
const rawListeners = new Map();
const prefixListeners = new Set();   // [{prefix, fn}]

function onRawMessage(topic, payload) {
  const text = payload.toString();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  rawCache.set(topic, data);
  (rawListeners.get(topic) || []).forEach((fn) => fn(data));
  prefixListeners.forEach((l) => { if (topic.startsWith(l.prefix)) l.fn(topic, data); });
}

// Todos los temas que empiezan por prefix (p. ej. 'casa/sensor/'). fn(topic, data).
export function onPrefix(prefix, fn) {
  const l = { prefix, fn };
  prefixListeners.add(l);
  rawCache.forEach((data, topic) => { if (topic.startsWith(prefix)) fn(topic, data); });
  return () => prefixListeners.delete(l);
}

export function onTopic(topic, fn) {
  if (!rawListeners.has(topic)) rawListeners.set(topic, new Set());
  rawListeners.get(topic).add(fn);
  if (rawCache.has(topic)) fn(rawCache.get(topic));
  return () => rawListeners.get(topic).delete(fn);
}

// Envía una orden a un dispositivo. Devuelve false si no hay conexión con el broker.
// opts.retain: el broker guarda el último (estado compartido entre móviles).
export function publishRaw(topic, data, opts = {}) {
  if (!client || !client.connected) return false;
  client.publish(topic, JSON.stringify(data), { qos: opts.retain ? 1 : 0, retain: !!opts.retain });
  return true;
}

// Borra un mensaje retenido del broker (publicar vacío con retain).
export function clearRetained(topic) {
  if (!client || !client.connected) return false;
  client.publish(topic, '', { qos: 1, retain: true });
  return true;
}

export const isConnected = () => !!(client && client.connected);
let lastError = '';
let reconnectTimer = null;
let waitTimer = null;
const awaiting = new Set();   // secciones de las que aún no ha llegado lo del broker tras conectar
const lastSent = {};          // último JSON enviado por sección (para reconocer el eco)

function send(s) {
  if (!client || !client.connected || conflicts[s] || awaiting.has(s) || !dirty[s]) return;
  const json = JSON.stringify(state[s]);
  lastSent[s] = json;
  client.publish(PREFIX + s, json, { qos: 1, retain: true }, (err) => {
    if (err) return;              // sigue "sin enviar"; se reintentará al reconectar
    base[s] = JSON.parse(json);
    saveBase(s);
    if (JSON.stringify(state[s]) === json) setDirty(s, false);
  });
}

function onMessage(topic, payload) {
  const s = topic.slice(PREFIX.length);
  if (!SECTIONS.includes(s)) { onRawMessage(topic, payload); return; }
  const json = payload.toString();
  let remote;
  try { remote = JSON.parse(json); } catch { return; }
  awaiting.delete(s);

  if (json === lastSent[s]) {     // el broker tiene justo lo último que enviamos
    base[s] = remote;
    saveBase(s);
    if (JSON.stringify(state[s]) === json) setDirty(s, false);
    else send(s);                 // lo cambiado después es solo nuestro: se envía
    return;
  }
  if (conflicts[s]) { conflicts[s].remote = remote; return; }

  if (!dirty[s]) {                // sin cambios locales: manda el broker
    state[s] = remote; persist(s);
    base[s] = remote; saveBase(s);
    emit(s);
    return;
  }

  const { value, conflicts: list } = merge3(base[s], state[s], remote);
  if (list.length) {
    conflicts[s] = { remote };
    raiseConflict(s, list);
    return;
  }
  applyMerged(s, value, remote);
}

function scheduleReconnect(delay = RECONNECT_MS) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, delay);
}

export function connect() {
  clearTimeout(reconnectTimer);
  const c = getConn();
  if (!c.url) { setStatus('sin configurar'); return; }
  if (typeof mqtt === 'undefined') { setStatus('sin red'); return; }
  if (client) { client.removeAllListeners(); client.end(true); }

  // Reconexión manual con un cliente nuevo cada vez: así no se reenvían envíos antiguos
  // al volver la conexión; lo pendiente pasa siempre por la fusión.
  lastError = '';
  setStatus('conectando…');
  const cl = mqtt.connect(c.url, {
    username: c.user,
    password: c.pass,
    clientId: 'casa-' + Math.random().toString(16).slice(2, 10),
    reconnectPeriod: 0,
    connectTimeout: 10000,
    clean: true,
  });
  client = cl;

  cl.on('connect', () => {
    lastError = '';
    setStatus('conectado', true);
    SECTIONS.forEach((s) => awaiting.add(s));
    cl.subscribe(PREFIX + '#', { qos: 1 }); // secciones (casa/x) y dispositivos (casa/x/y)
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => {            // secciones que el broker aún no tiene
      [...awaiting].forEach((s) => { awaiting.delete(s); send(s); });
    }, WAIT_RETAINED_MS);
  });
  cl.on('message', onMessage);
  cl.on('error', (err) => { lastError = err.message; setStatus('error: ' + lastError); });
  cl.on('close', () => {
    if (client !== cl) return;
    awaiting.clear();
    setStatus(lastError ? 'error: ' + lastError : 'desconectado');
    scheduleReconnect();
  });
}

// Reconectar en cuanto vuelve la red o la app pasa a primer plano.
const reconnectNow = () => { if (!client || !client.connected) scheduleReconnect(0); };
window.addEventListener('online', reconnectNow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) reconnectNow(); });
