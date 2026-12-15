// Avisos del calendario en el móvil (Web Push).
//
// La Raspberry (contenedor «avisos») publica su clave pública en casa/push/vapid
// (retenido). Cada móvil que activa los avisos se suscribe con esa clave y publica su
// suscripción en casa/push/sub/<id del móvil> (retenido). La Raspberry revisa el
// calendario y manda los avisos a todas las suscripciones.
//
// En iPhone solo funciona con la app añadida a la pantalla de inicio (iOS 16.4+).

import * as store from './store.js';

const T_VAPID = 'casa/push/vapid';
const T_SUB = 'casa/push/sub/';
export const T_TEST = 'casa/push/test';
const KEY_ID = 'casa:dispositivo';
const KEY_ON = 'casa:avisos-activados';   // este móvil quiere avisos (sobrevive a las actualizaciones)

export function deviceId() {
  let id = localStorage.getItem(KEY_ID);
  if (!id) { id = store.uid(); localStorage.setItem(KEY_ID, id); }
  return id;
}

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

let vapid = null;
store.onTopic(T_VAPID, (v) => {
  vapid = v && typeof v === 'object' ? v.publicKey : null;
  if (vapid) refresh();   // la clave llega después de conectar: es cuando se puede resuscribir
});

// Avisos perdidos: en iPhone, al actualizarse la app puede desaparecer la suscripción
// aunque el permiso siga concedido. Si no se puede rehacer sola, se avisa con un banner.
const lostListeners = new Set();
let lost = false;
export const isLost = () => lost;
export function onLostChange(fn) { lostListeners.add(fn); return () => lostListeners.delete(fn); }
function setLost(v) { if (lost !== v) { lost = v; lostListeners.forEach((fn) => fn(v)); } }
export const serverReady = () => !!vapid;

function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentSub() {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

// 'activo' | 'inactivo' | 'denegado' | 'no-soportado'
export async function status() {
  if (!supported()) return 'no-soportado';
  if (Notification.permission === 'denied') return 'denegado';
  return (await currentSub()) ? 'activo' : 'inactivo';
}

function publishSub(sub) {
  return store.publishRaw(T_SUB + deviceId(), {
    sub: sub.toJSON(), user: store.getUserName() || 'Sin nombre', ua: navigator.userAgent.slice(0, 120), ts: Date.now(),
  }, { retain: true });
}

// Hay que llamarla desde un toque del usuario (el iPhone lo exige para pedir permiso).
export async function enable() {
  if (!supported()) throw new Error(isIOS() && !standalone()
    ? 'Añade la app a la pantalla de inicio y ábrela desde ahí.'
    : 'Este navegador no admite avisos.');
  if (!vapid) throw new Error('La Raspberry aún no ha publicado su clave de avisos.');
  if (!store.isConnected()) throw new Error('Sin conexión con el servidor.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permiso de notificaciones denegado.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // Si la Raspberry cambió de clave, la suscripción vieja ya no vale.
  if (sub && sub.options && sub.options.applicationServerKey) {
    const old = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey)))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (old !== vapid) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapid) });
  if (!publishSub(sub)) throw new Error('No se pudo enviar la suscripción.');
  localStorage.setItem(KEY_ON, '1');
  setLost(false);
}

export async function disable() {
  localStorage.removeItem(KEY_ON);
  setLost(false);
  const sub = await currentSub();
  if (sub) await sub.unsubscribe();
  store.clearRetained(T_SUB + deviceId());
}

// Al arrancar y al conectar: vuelve a publicar la suscripción (por si el broker la perdió)
// y, si este móvil tenía los avisos activados y la suscripción ha desaparecido (actualización
// en iPhone), se vuelve a suscribir sola. Si el sistema exige un toque, se muestra el banner.
let refreshing = false;
export async function refresh() {
  if (refreshing || !supported()) return;
  refreshing = true;
  try {
    const sub = await currentSub();
    const wanted = localStorage.getItem(KEY_ON) === '1';
    if (sub && Notification.permission === 'granted') {
      if (!localStorage.getItem(KEY_ON)) localStorage.setItem(KEY_ON, '1');   // activados antes de esta versión
      if (store.isConnected()) publishSub(sub);
      setLost(false);
    } else if (wanted && Notification.permission === 'granted' && vapid && store.isConnected()) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const nueva = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapid) });
        publishSub(nueva);
        setLost(false);
      } catch {
        setLost(true);   // hace falta un toque del usuario
      }
    } else if (wanted && Notification.permission !== 'granted') {
      setLost(true);
    }
  } catch { /* sin avisos */ }
  refreshing = false;
}

export const sendTest = () => store.publishRaw(T_TEST, { device: deviceId(), ts: Date.now() });
