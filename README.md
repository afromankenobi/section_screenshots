# Full Page Screenshot

Chrome extension that captures full-page and element screenshots via the Chrome DevTools Protocol.

## Features

- **Full page** — stitches the entire scrollable page into one PNG, suppressing fixed/sticky headers during capture
- **Pick element** — hover to select any element; scrollable elements are stitched across their full scroll height

## Installation

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this directory

No build step required.

## Usage

Click the extension icon in the toolbar. Two buttons appear:

- **Full page** — captures and downloads the entire page
- **Pick element…** — activates a crosshair; click any element to capture it

Screenshots are saved to your default downloads folder as `screenshot_<hostname>_<timestamp>.png`.

## Development

Edit any `.js` file, then reload the extension at `chrome://extensions` (click the refresh icon on the extension card). Changes to `popup.html` or `popup.js` take effect immediately on next popup open.

## Tests

End-to-end tests run against a real headed Chrome instance.

```bash
cd tests
npm install
npm test
```

Run a single test by name:

```bash
npx playwright test --grep "full page"
```

Tests serve `tests/fixtures/test-page.html` on port 9876 via a local HTTP server (started automatically). The test suite opens tabs through the extension service worker so `chrome.debugger` can attach without conflicting with Playwright's own CDP session.

Test reports are written to `tests/playwright-report/`.
