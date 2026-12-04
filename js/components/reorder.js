// Ordenar una lista arrastrando un asa (≡). Lo usan Ajustes > Pestañas, Tareas y Mejoras.
//
// Durante el arrastre solo se mueve el elemento que va en el dedo; una línea azul marca
// dónde caerá. El orden nuevo se calcula AL SOLTAR y se entrega a onDrop(ids). Si el
// sistema interrumpe el gesto (pointercancel: p. ej. Safari decide hacer scroll), se
// cancela sin guardar nada. Cerca del borde de la pantalla la página se desplaza sola,
// para poder llevar un elemento de abajo del todo hasta arriba.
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
    // Todo en coordenadas de página (no de pantalla): así no cambian al hacer scroll.
    const sy0 = window.scrollY;
    const listTop = list.getBoundingClientRect().top + sy0;
    const pos = others.map((c) => {
      const r = c.getBoundingClientRect();
      return { top: r.top + sy0, bottom: r.bottom + sy0, mid: r.top + sy0 + r.height / 2 };
    });
    const r0 = el.getBoundingClientRect();
    const mid0 = r0.top + sy0 + r0.height / 2;
    const startPageY = e.clientY + sy0;
    let clientY = e.clientY;
    let target = items.indexOf(el);
    let raf = 0;
    el.classList.add('dragging');

    const paintDrag = () => {
      const dy = clientY + window.scrollY - startPageY;
      el.style.transform = `translateY(${dy}px)`;
      const mid = mid0 + dy;
      target = pos.filter((p) => p.mid < mid).length;   // cuántos quedan por encima
      const y = target === 0 ? pos[0].top - 4
        : target >= pos.length ? pos[pos.length - 1].bottom + 2
          : (pos[target - 1].bottom + pos[target].top) / 2 - 1;
      line.style.top = (y - listTop) + 'px';
      line.hidden = false;
    };

    // Scroll automático: con el dedo cerca del borde de arriba (bajo la cabecera) o de
    // abajo (sobre la barra de pestañas), la página se desplaza; más rápido cuanto más cerca.
    const ZONA = 70, VMAX = 18;
    const edges = () => {
      const hdr = document.querySelector('.app-header');
      const bar = document.querySelector('.tabbar');
      return {
        top: hdr ? hdr.getBoundingClientRect().bottom : 0,
        bottom: bar ? bar.getBoundingClientRect().top : window.innerHeight,
      };
    };
    const autoScroll = () => {
      raf = 0;
      const { top, bottom } = edges();
      let v = 0;
      if (clientY < top + ZONA) v = -VMAX * Math.min(1, (top + ZONA - clientY) / ZONA);
      else if (clientY > bottom - ZONA) v = VMAX * Math.min(1, (clientY - (bottom - ZONA)) / ZONA);
      if (!v) return;
      const before = window.scrollY;
      window.scrollBy(0, v);
      if (window.scrollY === before) return;   // ya en el tope
      paintDrag();
      raf = requestAnimationFrame(autoScroll);
    };

    const onMove = (ev) => {
      clientY = ev.clientY;
      paintDrag();
      if (!raf) raf = requestAnimationFrame(autoScroll);
    };
    const end = (save) => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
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
