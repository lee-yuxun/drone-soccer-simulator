/** Presentation only. Touch input stays with the original virtual simulator. */
export function layoutProfile(width, height, touch) {
  if (!touch || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '';
  const short = Math.min(width, height), long = Math.max(width, height);
  return short < 600 ? 'phone' : short <= 1100 && long <= 1800 ? 'tablet' : '';
}

/** The renderer already resizes to its container. Do not scale a fixed desktop canvas. */
export function mountMobileUI(stage, { seat = false } = {}) {
  const doc = stage.ownerDocument, win = doc.defaultView;
  const coarse = win.matchMedia('(any-pointer: coarse)');
  if (!doc.getElementById('mobile-ui-css')) {
    const css = doc.createElement('link');
    css.id = 'mobile-ui-css'; css.rel = 'stylesheet';
    css.href = new URL('./mobile-ui.css', import.meta.url).href;
    doc.head.append(css);
  }
  const sync = () => {
    const touch = coarse.matches || win.navigator.maxTouchPoints > 0;
    const profile = seat ? '' : layoutProfile(win.innerWidth, win.innerHeight, touch);
    if (profile) doc.body.dataset.simMobile = profile;
    else delete doc.body.dataset.simMobile;
  };
  sync();
  win.addEventListener('resize', sync, { passive: true });
  coarse.addEventListener('change', sync);
  if (!seat) {
    // Passive visual targets. They never receive pointer events or generate inputs.
    const layer = doc.createElement('div');
    layer.id = 'mobile-thumb-guides'; layer.setAttribute('aria-hidden', 'true');
    for (const id of ['left','right','p2-left','p2-right']) {
      const guide = doc.createElement('span');
      guide.className = 'mobile-thumb-guide'; guide.dataset.thumb = id;
      const axis = doc.createElement('i'); axis.textContent = id.endsWith('left') ? 'L' : 'R';
      guide.append(axis); layer.append(guide);
    }
    stage.after(layer);
  }
}
