let pendingTabId = null;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'captureFullPage') {
    captureFullPage(msg.tabId);
  } else if (msg.action === 'startPicking') {
    pendingTabId = msg.tabId;
    chrome.scripting.executeScript({ target: { tabId: msg.tabId }, files: ['picker.js'] });
  } else if (msg.action === 'elementPicked') {
    if (pendingTabId !== null) captureElement(pendingTabId, msg);
    pendingTabId = null;
  } else if (msg.action === 'pickerCancelled') {
    pendingTabId = null;
  }
});

// Wait two animation frames so the page has repainted after a scroll
async function waitForPaint(tabId) {
  await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
    expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))',
    awaitPromise: true,
    timeout: 3000,
  });
}

async function captureElement(tabId, msg) {
  const { rect, scrollable, scrollHeight, clientHeight, currentScrollTop } = msg;
  try {
    await chrome.debugger.attach({ tabId }, '1.3');

    // Page.captureScreenshot clip uses document coordinates; rect comes from
    // getBoundingClientRect() which is viewport-relative, so add page scroll.
    const { result: scrollResult } = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: 'JSON.stringify({x: window.scrollX, y: window.scrollY})',
    });
    const pageScroll = JSON.parse(scrollResult.value);
    const docClip = {
      x: rect.x + pageScroll.x,
      y: rect.y + pageScroll.y,
      width: rect.width,
      height: rect.height,
      scale: 1,
    };

    if (!scrollable) {
      const { data } = await chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', {
        format: 'png',
        clip: docClip,
      });
      await chrome.debugger.detach({ tabId });
      await saveScreenshot(tabId, data);
      return;
    }

    // Scroll-and-stitch: step through the element's scroll range
    const slices = [];
    let scrollTop = 0;
    const maxScroll = scrollHeight - clientHeight;

    while (true) {
      await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
        expression: `window.__ssTarget.scrollTop = ${scrollTop}`,
      });
      await waitForPaint(tabId);

      const { data } = await chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', {
        format: 'png',
        clip: docClip,
      });
      slices.push({ data, y: scrollTop });

      if (scrollTop >= maxScroll) break;
      scrollTop = Math.min(scrollTop + clientHeight, maxScroll);
    }

    // Restore original scroll position
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: `window.__ssTarget.scrollTop = ${currentScrollTop}`,
    });
    await chrome.debugger.detach({ tabId });

    const stitched = await stitch(slices, rect.width, rect.height, scrollHeight);
    await saveScreenshot(tabId, stitched);
  } catch (err) {
    chrome.debugger.detach({ tabId }).catch(() => {});
    console.error('Element capture failed:', err);
    throw err;
  }
}

async function captureFullPage(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, '1.3');

    const { result } = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: 'JSON.stringify({sh:document.documentElement.scrollHeight,iw:window.innerWidth,ih:window.innerHeight,ox:window.scrollX,oy:window.scrollY})',
    });
    const { sh, iw, ih, ox, oy } = JSON.parse(result.value);

    // Fixed/sticky elements repeat in every slice — hide them before scrolling.
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: `window.__ssFixed = Array.from(document.querySelectorAll('*'))
        .filter(el => { const p = getComputedStyle(el).position; return p === 'fixed' || p === 'sticky'; })
        .map(el => { const v = el.style.visibility; el.style.visibility = 'hidden'; return [el, v]; });`,
    });

    const slices = [];
    let scrollY = 0;
    const maxScroll = sh - ih;

    while (true) {
      await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
        expression: `window.scrollTo(0, ${scrollY})`,
      });
      await waitForPaint(tabId);

      const { data } = await chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', { format: 'png' });
      slices.push({ data, y: scrollY });

      if (scrollY >= maxScroll) break;
      scrollY = Math.min(scrollY + ih, maxScroll);
    }

    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: `window.scrollTo(${ox}, ${oy})`,
    });
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
      expression: `window.__ssFixed.forEach(([el, v]) => el.style.visibility = v); delete window.__ssFixed;`,
    });
    await chrome.debugger.detach({ tabId });

    const stitched = await stitch(slices, iw, ih, sh);
    await saveScreenshot(tabId, stitched);
  } catch (err) {
    chrome.debugger.detach({ tabId }).catch(() => {});
    console.error('Full page capture failed:', err);
    throw err;
  }
}

// Stitch vertical slices into one canvas image.
// Each slice is a screenshot of `sliceH` pixels showing content starting at `y` in a total of `totalH`.
async function stitch(slices, width, sliceH, totalH) {
  const canvas = new OffscreenCanvas(width, totalH);
  const ctx = canvas.getContext('2d');

  for (const { data, y } of slices) {
    const blob = await fetch(`data:image/png;base64,${data}`).then(r => r.blob());
    const bitmap = await createImageBitmap(blob);
    ctx.drawImage(bitmap, 0, y);
    bitmap.close();
  }

  const finalBlob = await canvas.convertToBlob({ type: 'image/png' });
  const buffer = await finalBlob.arrayBuffer();
  // Chunk to avoid call stack overflow on large images
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

// Exposed for automated tests — allows tests to trigger captures without going through the popup
self._test = { captureFullPage, captureElement };

async function saveScreenshot(tabId, base64data) {
  const tab = await chrome.tabs.get(tabId);
  const hostname = new URL(tab.url).hostname.replace(/\./g, '_');
  await chrome.downloads.download({
    url: `data:image/png;base64,${base64data}`,
    filename: `screenshot_${hostname}_${Date.now()}.png`,
    saveAs: false,
  });
}
