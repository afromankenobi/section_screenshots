(function () {
  if (window.__screenshotPickerActive) return;
  window.__screenshotPickerActive = true;

  const style = document.createElement('style');
  style.textContent = '* { cursor: crosshair !important; }';
  document.head.appendChild(style);

  const highlight = document.createElement('div');
  highlight.style.cssText = [
    'position:fixed', 'pointer-events:none', 'z-index:2147483647',
    'border:2px solid #4af', 'background:rgba(68,170,255,0.15)',
    'box-sizing:border-box', 'display:none',
  ].join(';');
  document.body.appendChild(highlight);

  const label = document.createElement('div');
  label.style.cssText = [
    'position:fixed', 'bottom:16px', 'left:50%', 'transform:translateX(-50%)',
    'background:rgba(0,0,0,0.75)', 'color:#fff', 'padding:5px 12px',
    'border-radius:4px', 'font:13px/1.4 sans-serif',
    'z-index:2147483647', 'pointer-events:none',
  ].join(';');
  document.body.appendChild(label);

  let hovered = null;

  // Walk up from el to find the nearest scrollable ancestor
  function findScrollable(el) {
    let node = el;
    while (node && node !== document.documentElement && node !== document.body) {
      if (node.scrollHeight > node.clientHeight + 2) return node;
      node = node.parentElement;
    }
    return el;
  }

  function onMove(e) {
    const raw = e.target;
    if (raw === highlight || raw === label) return;
    hovered = findScrollable(raw);
    const r = hovered.getBoundingClientRect();
    const scrollable = hovered.scrollHeight > hovered.clientHeight + 2;
    label.textContent = scrollable
      ? `Click to capture full scroll (${hovered.scrollHeight}px) · Esc cancel`
      : 'Click to capture element · Esc cancel';
    Object.assign(highlight.style, {
      display: 'block',
      left: r.left + 'px', top: r.top + 'px',
      width: r.width + 'px', height: r.height + 'px',
    });
  }

  function onClick(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!hovered || hovered === highlight || hovered === label) return;
    const r = hovered.getBoundingClientRect();
    // Store reference for background to scroll via Runtime.evaluate
    window.__ssTarget = hovered;
    cleanup();
    chrome.runtime.sendMessage({
      action: 'elementPicked',
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      scrollHeight: hovered.scrollHeight,
      clientHeight: hovered.clientHeight,
      currentScrollTop: hovered.scrollTop,
      scrollable: hovered.scrollHeight > hovered.clientHeight + 2,
    });
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      cleanup();
      chrome.runtime.sendMessage({ action: 'pickerCancelled' });
    }
  }

  function cleanup() {
    window.__screenshotPickerActive = false;
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    highlight.remove();
    label.remove();
    style.remove();
  }

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
})();
