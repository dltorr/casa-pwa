// Ordenar una lista arrastrando un asa (≡). Lo usan Ajustes > Pestañas, Tareas y Mejoras.
//
// Durante el arrastre solo se mueve el elemento que va en el dedo; una línea azul marca
// dónde caerá. El orden nuevo se calcula AL SOLTAR y se entrega a onDrop(ids). Si el
// sistema interrumpe el gesto (pointercancel: p. ej. Safari decide hacer scroll), se
// cancela sin guardar nada.
//
//   reorderable(list, { item: '.row[data-id]', onDrop: (ids) => ... })
//   handle(): crea el asa para ponerla dentro de cada elemento.
// Cada elemento lleva su id en data-id. La lista se puede repintar entera cuando quiera:
// el arrastre se engancha por delegación, no a cada elemento.

import { h } from '../ui.js';

export const handle = (label = 'Arrastrar para ordenar') =>
  h('span', { class: 'drag-handle', 'data-noswipe': '', 'aria-label': label, role: 'img' }, '≡');

export function reorderable(list, { item, onDrop }) {
  list.classList.add('reorder-list');
  const line = h('div', { class: 'drop-line', hidden: true });
  list.append(line);
  // La lista se repinta con replaceChildren: vuelve a poner la línea al final si falta.
  new MutationObserver(() => { if (line.parentNode !== list) list.append(line); })
    .observe(list, { childList: true });

  list.addEventListener('pointerdown', (e) => {
    const hd = e.target.closest('.drag-handle');
    const el = hd && hd.closest(item);
    if (!el || !list.contains(el) || e.button > 0) return;
    e.preventDefault();
    try { hd.setPointerCapture(e.pointerId); } catch { /* sin captura */ }

    const items = [...list.querySelectorAll(item)];
    const others = items.filter((c) => c !== el);
    if (!others.length) return;
    const listTop = list.getBoundingClientRect().top;
    // Posiciones fijas tomadas al empezar: durante el arrastre no cambia el orden de nada.
    const pos = others.map((c) => { const r = c.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 }; });
    const r0 = el.getBoundingClientRect();
    const startY = e.clientY;
    let target = items.indexOf(el);
    el.classList.add('dragging');

    const onMove = (ev) => {
      const dy = ev.clientY - startY;
      el.style.transform = `translateY(${dy}px)`;
      const mid = r0.top + r0.height / 2 + dy;
      target = pos.filter((p) => p.mid < mid).length;   // cuántos quedan por encima
      const y = target === 0 ? pos[0].top - 4
        : target >= pos.length ? pos[pos.length - 1].bottom + 2
          : (pos[target - 1].bottom + pos[target].top) / 2 - 1;
      line.style.top = (y - listTop) + 'px';
      line.hidden = false;
    };
    const end = (save) => {
      hd.removeEventListener('pointermove', onMove);
      hd.removeEventListener('pointerup', onUp);
      hd.removeEventListener('pointercancel', onCancel);
      el.classList.remove('dragging');
      el.style.transform = '';
      line.hidden = true;
      if (!save) return;
      const ids = others.map((c) => c.dataset.id);
      ids.splice(target, 0, el.dataset.id);
      if (ids.join() !== items.map((c) => c.dataset.id).join()) onDrop(ids);
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    hd.addEventListener('pointermove', onMove);
    hd.addEventListener('pointerup', onUp);
    hd.addEventListener('pointercancel', onCancel);
  });
}
