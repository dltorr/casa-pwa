// «Álvaro es un puto»: contador compartido. Cada toque suma uno: «Álvaro puto 2, 3, 4…».
import * as store from '../store.js';
import { h } from '../ui.js';

export default function render(root) {
  const text = h('div', { class: 'alv-text' });
  const btn = h('button', {
    type: 'button', class: 'alv-btn',
    onclick: () => {
      store.update('alvaro', (d) => { d.n = (Number.isFinite(d.n) ? d.n : 1) + 1; });
      text.classList.remove('pop'); void text.offsetWidth; text.classList.add('pop');
    },
  }, '¡Otra!');
  const reset = h('button', {
    type: 'button', class: 'btn small alv-reset',
    onclick: () => { if (confirm('¿Volver a empezar desde 1?')) store.update('alvaro', (d) => { d.n = 1; }); },
  }, 'Volver a 1');
  const paint = () => {
    const n = store.get('alvaro').n;
    text.textContent = `Álvaro puto ${Number.isFinite(n) ? n : 1}`;
  };
  root.append(h('div', { class: 'view alv' }, text, btn, reset));
  const unsub = store.subscribe('alvaro', paint);
  paint();
  return unsub;
}
