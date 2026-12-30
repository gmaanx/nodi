// One notice at a time, as a pill of liquid glass at the top of the screen.
// Chromium bends the page behind the rim through a displacement map; other
// browsers show the same pill with plain blur.
const region = document.querySelector('#toast-region');
const canBend = navigator.userAgentData?.brands?.some(b => b.brand === 'Chromium');
const marks = { done: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', warn: '<path d="M12 7v6M12 17v.01"/>' };
let timer = 0;

function bend(el) {
  const w = el.offsetWidth, h = el.offsetHeight, rim = 10;
  // Red shifts sideways, green shifts vertically, mid-grey leaves the centre still.
  const map = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="x"><stop stop-color="#f00"/><stop offset="1" stop-color="#000"/></linearGradient><linearGradient id="y" x2="0" y2="1"><stop stop-color="#0f0"/><stop offset="1" stop-color="#000"/></linearGradient><filter id="b"><feGaussianBlur stdDeviation="5"/></filter></defs><rect width="100%" height="100%" fill="#000"/><rect width="100%" height="100%" fill="url(#x)"/><rect width="100%" height="100%" fill="url(#y)" style="mix-blend-mode:screen"/><rect x="${rim}" y="${rim}" width="${w - rim * 2}" height="${h - rim * 2}" rx="${h / 2 - rim}" fill="#808000" filter="url(#b)"/></svg>`;
  const image = document.querySelector('#glass feImage');
  image.setAttribute('width', w); image.setAttribute('height', h);
  image.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(map)}`);
  el.classList.add('bends');
}

export function dismiss() {
  clearTimeout(timer);
  const el = region.firstElementChild;
  if (!el) return;
  el.classList.add('leaving');
  timer = setTimeout(() => { el.remove(); if (region.matches(':popover-open')) region.hidePopover(); }, 200);
}

/** kind: 'done' | 'warn'; action: { label, run } */
export function toast(message, { kind = 'done', action } = {}) {
  clearTimeout(timer);
  const swapping = region.childElementCount > 0, el = document.createElement('div');
  el.className = `toast ${kind} ${swapping ? 'swap' : ''}`;
  el.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${marks[kind]}</svg><span></span>`;
  el.querySelector('span').textContent = message;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = action.label;
    b.onclick = () => { dismiss(); action.run(); };
    el.append(b);
  }
  region.replaceChildren(el);
  // Reopening the popover lifts it above any open dialog.
  if (region.showPopover) { if (region.matches(':popover-open')) region.hidePopover(); region.showPopover(); }
  if (canBend) bend(el);
  timer = setTimeout(dismiss, action ? 7000 : Math.min(6000, 2200 + message.length * 35));
}
