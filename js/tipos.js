// Tipos de evento del calendario: compartidos entre todos los móviles (sección «tipos»).
//   [{ id, name, icon, color }]   — el orden de la lista es el del desplegable.
// icon: un carácter (emoji o símbolo) que se pinta en la vista del mes.
// Los eventos guardan el id del tipo en «type». Si un tipo ya no existe, se ven como «Otro».

import * as store from './store.js';

export const DEFAULT_TIPOS = [
  { id: 'visita', name: 'Visita', icon: '●', color: '#1f6feb' },
  { id: 'viaje', name: 'Viaje', icon: '●', color: '#0e9f6e' },
  { id: 'organizacion', name: 'Organización', icon: '✱', color: '#8b5cf6' },
  { id: 'otro', name: 'Otro', icon: '●', color: '#6b7280' },
];

// Sugerencias para el icono: símbolos sencillos y emojis
export const SIMBOLOS = ['●', '★', '✱', '▲', '■', '◆', '♥', '✚', '✓', '!'];
export const EMOJIS = ['🎂', '✈️', '🏥', '🦷', '💼', '🎉', '🏠', '🚗', '🍽️', '⚽', '🎓', '👶', '🐶', '💊', '🛒', '🔧'];
export const COLORES = ['#1f6feb', '#0e9f6e', '#8b5cf6', '#ef4444', '#f59e0b', '#ec4899', '#0ea5e9', '#6b7280'];

const FALLBACK = { id: 'otro', name: 'Otro', icon: '●', color: '#6b7280' };

export const lista = () => {
  const l = store.get('tipos');
  return Array.isArray(l) && l.length ? l : DEFAULT_TIPOS;
};
export const tipo = (id) => lista().find((t) => t.id === id) || lista().find((t) => t.id === 'otro') || FALLBACK;

// Etiqueta con el color del tipo (fondo al ~15 %)
export const tagStyle = (t) => `color:${t.color};background:${t.color}26`;

// Primer carácter visible (un emoji puede ocupar varios «caracteres» de JS)
export function unIcono(s) {
  const txt = String(s || '').trim();
  if (!txt) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter('es', { granularity: 'grapheme' }).segment(txt)[Symbol.iterator]().next();
    return seg.value ? seg.value.segment : '';
  }
  return Array.from(txt)[0];
}
