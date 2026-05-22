/**
 * End-to-end tests for the screenshot extension.
 *
 * Strategy:
 *   - Load the extension into a real Chrome context via Playwright
 *   - Open fixture tabs via chrome.tabs.create (through the service worker) so the
 *     tab has NO Playwright CDP session attached — this lets chrome.debugger.attach
 *     in the extension succeed without conflict
 *   - Trigger captures via the service worker's _test hook
 *   - Detect completion via chrome.downloads.search (also through the SW)
 *   - Assert dimensions and pixel values against the deterministic test-page fixture
 *
 * Test page pixel reference (see fixtures/test-page.html):
 *   Full-page bands (each 400px tall):
 *     Band 1 (y  200): rgb(229, 62,  62)   red
 *     Band 2 (y  600): rgb( 49,130, 206)   blue
 *     Band 3 (y 1000): rgb( 56,161, 105)   green
 *     Band 4 (y 1400): rgb(214,158,  46)   yellow
 *     Band 5 (y 1800): rgb(128, 90, 213)   purple
 *   Scrollable element (600×300 visible, 900px content):
 *     Scroll 1 (content y  150): rgb(252,129,129)   light red
 *     Scroll 2 (content y  450): rgb( 99,179,237)   light blue
 *     Scroll 3 (content y  750): rgb(104,211,145)   light green
 */

const { test, expect, chromium } = require('@playwright/test');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { PNG } = require('pngjs');

const EXTENSION_PATH = path.resolve(__dirname, '../..');
const FIXTURE_URL = 'http://localhost:9876/test-page.html';

// ─── helpers ────────────────────────────────────────────────────────────────

function readPng(filePath) {
  return PNG.sync.read(fs.readFileSync(filePath));
}

function pixel(png, x, y) {
  const i = (y * png.width + x) * 4;
  return { r: png.data[i], g: png.data[i + 1], b: png.data[i + 2] };
}

/**
 * Open the fixture URL in a new Chrome tab via chrome.tabs.create (through the SW).
 * The resulting tab has no Playwright CDP session, so chrome.debugger.attach succeeds.
 */
async function openFixtureTab(sw) {
  return sw.evaluate(url => new Promise(resolve => {
    chrome.tabs.create({ url }, tab => {
      if (tab.status === 'complete') {
        setTimeout(() => resolve(tab.id), 500);
        return;
      }
      const id = tab.id;
      function onUpdated(tabId, info) {
        if (tabId === id && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(onUpdated);
          setTimeout(() => resolve(id), 500);
        }
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  }), FIXTURE_URL);
}

/**
 * Poll chrome.downloads.search until a completed download whose startTime
 * is after `afterMs` appears. Playwright saves extension downloads to its
 * artifact dir with UUID names, so we match on startTime only.
 */
async function waitForScreenshot(sw, afterMs, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 300));
    const items = await sw.evaluate(() =>
      new Promise(resolve => chrome.downloads.search({ orderBy: ['-startTime'], limit: 5 }, resolve))
    );
    const match = items.find(d =>
      d.state === 'complete' && new Date(d.startTime).getTime() > afterMs
    );
    if (match) return match.filename;
  }
  throw new Error('Screenshot download did not complete within 5s');
}

// ─── fixtures ───────────────────────────────────────────────────────────────

let sharedContext;
let sw; // extension service worker

test.beforeAll(async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ext-'));
  sharedContext = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
    viewport: { width: 1280, height: 800 },
  });

  [sw] = sharedContext.serviceWorkers();
  if (!sw) sw = await sharedContext.waitForEvent('serviceworker', { timeout: 15_000 });
});

test.afterAll(async () => {
  await sharedContext.close();
});

// ─── tests ──────────────────────────────────────────────────────────────────

test('full page — captures entire page height and all band colors', async () => {
  const tabId = await openFixtureTab(sw);
  const startMs = Date.now();

  try {
    await sw.evaluate(async id => { await self._test.captureFullPage(id); }, tabId);
    const file = await waitForScreenshot(sw, startMs);
    const png = readPng(file);

    // Page has 5 × 400px bands = 2000px total (plus the scrollable section below)
    expect(png.height).toBeGreaterThanOrEqual(2000);
    expect(png.width).toBeGreaterThanOrEqual(1270);

    // Sample at x=50 (left edge), clear of centered text (text starts at x≈388)
    // Band 1 center (y≈200) — red rgb(229,62,62)
    const b1 = pixel(png, 50, 200);
    expect(b1.r).toBeGreaterThan(200);
    expect(b1.g).toBeLessThan(80);
    expect(b1.b).toBeLessThan(80);

    // Band 3 center (y≈1000) — green rgb(56,161,105)
    const b3 = pixel(png, 50, 1000);
    expect(b3.g).toBeGreaterThan(140);
    expect(b3.r).toBeLessThan(80);

    // y=810 = 10px into second viewport slice — must be green, not cyan rgb(0,200,200).
    // If captureFullPage stops hiding fixed/sticky elements, the 60px cyan header
    // from the fixture would reappear here, making this assertion fail.
    const noRepeat = pixel(png, 50, 810);
    expect(noRepeat.g).toBeGreaterThan(140); // green
    expect(noRepeat.b).toBeLessThan(120);    // not cyan (b≈200)

    // Band 5 center (y≈1800) — purple rgb(128,90,213)
    const b5 = pixel(png, 50, 1800);
    expect(b5.b).toBeGreaterThan(190);
    expect(b5.r).toBeGreaterThan(100);
    expect(b5.g).toBeLessThan(110);
  } finally {
    await sw.evaluate(id => chrome.tabs.remove(id), tabId).catch(() => {});
  }
});

test('element picker — non-scrollable div captured at its exact dimensions and color', async () => {
  const tabId = await openFixtureTab(sw);

  try {
    // band-2 is at document y 400–800, fully within the 800px viewport at scrollY=0
    const band2 = await sw.evaluate(tabId =>
      new Promise((resolve, reject) =>
        chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: () => {
            const r = document.getElementById('band-2').getBoundingClientRect();
            return { x: r.left, y: r.top, width: r.width, height: r.height };
          },
        }, results => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(results[0].result);
        })
      )
    , tabId);

    const startMs = Date.now();
    await sw.evaluate(async ({ id, msg }) => { await self._test.captureElement(id, msg); }, {
      id: tabId,
      msg: {
        rect: band2,
        scrollable: false,
        scrollHeight: band2.height,
        clientHeight: band2.height,
        currentScrollTop: 0,
      },
    });
    const file = await waitForScreenshot(sw, startMs);
    const png = readPng(file);

    // Must match band-2 dimensions (400px tall, full viewport width)
    expect(png.width).toBeGreaterThanOrEqual(1270);
    expect(png.height).toBeGreaterThanOrEqual(395);
    expect(png.height).toBeLessThanOrEqual(405);

    // Sample at x=50 (left of centered text) — must be solid blue rgb(49,130,206)
    const center = pixel(png, 50, png.height >> 1);
    expect(center.b).toBeGreaterThan(180);
    expect(center.r).toBeLessThan(80);
  } finally {
    await sw.evaluate(id => chrome.tabs.remove(id), tabId).catch(() => {});
  }
});

test('element picker — scrollable div stitches full scroll height with correct bands', async () => {
  const tabId = await openFixtureTab(sw);

  try {
    // The scrollable div is at document y≈2040 (past the 800px viewport at scrollY=0).
    // Scroll the page to y=2000 so the element is in the viewport, capture its
    // viewport-relative rect, and set window.__ssTarget (captureElement drives
    // el.scrollTop through this reference via Runtime.evaluate).
    const info = await sw.evaluate(tabId =>
      new Promise((resolve, reject) =>
        chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: () => {
            window.scrollTo(0, 2000);
            const el = document.getElementById('scrollable');
            window.__ssTarget = el;
            const r = el.getBoundingClientRect();
            return {
              rect: { x: r.left, y: r.top, width: r.width, height: r.height },
              scrollHeight: el.scrollHeight,   // 900
              clientHeight: el.clientHeight,   // 300
              currentScrollTop: el.scrollTop,  // 0
            };
          },
        }, results => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(results[0].result);
        })
      )
    , tabId);

    const startMs = Date.now();
    await sw.evaluate(async ({ id, msg }) => { await self._test.captureElement(id, msg); }, {
      id: tabId,
      msg: { ...info, scrollable: true },
    });
    const file = await waitForScreenshot(sw, startMs);
    const png = readPng(file);

    // Output must span the full scroll height: 900px × 600px
    expect(png.width).toBeGreaterThanOrEqual(595);
    expect(png.height).toBeGreaterThanOrEqual(895);

    // Sample at x=50 (left of centered text in 600px-wide scroll bands, text starts at x≈95)
    // Scroll band 1 center (content y≈150) — light red rgb(252,129,129)
    const s1 = pixel(png, 50, 150);
    expect(s1.r).toBeGreaterThan(230);
    expect(s1.g).toBeLessThan(150);
    expect(s1.b).toBeLessThan(150);

    // Scroll band 2 center (content y≈450) — light blue rgb(99,179,237)
    const s2 = pixel(png, 50, 450);
    expect(s2.b).toBeGreaterThan(210);
    expect(s2.r).toBeLessThan(130);

    // Scroll band 3 center (content y≈750) — light green rgb(104,211,145)
    const s3 = pixel(png, 50, 750);
    expect(s3.g).toBeGreaterThan(190);
    expect(s3.r).toBeLessThan(130);
  } finally {
    await sw.evaluate(id => chrome.tabs.remove(id), tabId).catch(() => {});
  }
});
