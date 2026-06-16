---
name: wraith-automation
description: "Use this skill to verify wraith web-terminal UI changes in a headless browser. Covers starting the dev server, emulating a phone so the mobile key bar enables, driving the real MobileInputController through the browser tool, and asserting DOM state, computed styles, and geometry. Prefer this for end-to-end verification of mobile UI work (key bar, dot/bar mode, glyphs, sizing, keyboard-visibility) without mocks."
---

# wraith UI automation (headless browser)

Drive the **real served app** in the harness's built-in `browser` tool to verify UI behavior end-to-end. No new dependencies, no Playwright/Puppeteer install — the tool is Puppeteer/Chromium with CDP access.

Use this whenever a change touches `src/assets/` (app.ts / app.css / index.html) and you need to confirm behavior the unit tests can't see: mobile gating, mode transitions, computed sizes, layout/geometry, keyboard interactions.

## Prerequisites

- Repo at the wraith project root.
- The browser tool (`action: open` / `run`) — no install.
- `bun` available to run the server.

## Mental model

- The mobile UI only enables when `isPhoneSizedTouchDevice()` is true (`src/assets/app.ts`): `(maxTouchPoints > 0 OR pointer:coarse) AND shortest viewport edge ≤ 900`. A plain headless tab has `maxTouchPoints: 0`, `pointer: fine`, so the key bar stays disabled until you **emulate a phone** (below).
- `MobileInputController` initializes and renders even with no live PTY session, so you can verify the key bar UI without a working terminal.

## 1. Start the server

Run it in the background on an ephemeral port with a trivial shell command:

```bash
bun ./bin/wraith.ts --port 8099 -- /bin/sh
```

Confirm it is serving by `read`-ing `http://127.0.0.1:8099/` (expect the `wraith` title and the key-bar markup). Server is a long-running process — start it with `async: true` and a generous `timeout`, or restart it if the harness times it out.

## 2. Emulate a phone, then load the app

Open a tab at a phone viewport, then apply **CDP device-metrics emulation** before navigating. This is the only reliable way to flip the gating — the browser's stealth patches defeat `navigator.maxTouchPoints` / `matchMedia` injection (see Gotchas).

`browser` tool, `action: open` (name `wraith`, url `about:blank`, viewport `{width:390, height:844}`), then `action: run`:

```js
const URL = 'http://127.0.0.1:8099/';
const client = await page.target().createCDPSession();
await client.send('Emulation.setDeviceMetricsOverride', {
  width: 390, height: 844, mobile: true, deviceScaleFactor: 2,
});
await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });
await page.goto(URL, { waitUntil: 'load' });
await tab.waitFor('#mobile-controls');
await new Promise(r => setTimeout(r, 400)); // let the module app + controller init
const state = await page.evaluate(() => {
  const app = document.getElementById('app');
  return {
    mobileControls: app.dataset.mobileControls,   // expect 'enabled'
    mobileMode: app.dataset.mobileMode,           // expect 'dot' by default
    triggerDisplay: getComputedStyle(document.getElementById('mobile-key-trigger')).display, // 'flex' in dot
    barDisplay: getComputedStyle(document.getElementById('mobile-key-bar')).display,         // 'none' in dot
  };
});
display(state);
return state;
```

`mobileControls === 'enabled'` means the phone emulation took. The app's `<meta viewport width=device-width>` keeps the CSS viewport at 390 (not the 980 default you get on a page without the viewport meta).

## 3. Drive the UI and assert

Click real buttons with `page.click(selector)` (it fires `pointerdown` + `click`, which the controllers listen to), then read state with `page.evaluate`. Worked example — the dot ⇄ bar cycle:

```js
const delay = (ms) => new Promise(r => setTimeout(r, ms));
const read = () => page.evaluate(() => {
  const app = document.getElementById('app');
  const bar = document.getElementById('mobile-key-bar');
  const firstKey = bar.querySelector('.mk');
  return {
    mobileMode: app.dataset.mobileMode,
    triggerDisplay: getComputedStyle(document.getElementById('mobile-key-trigger')).display,
    barDisplay: getComputedStyle(bar).display,
    buttonTexts: Array.from(bar.querySelectorAll('button')).map(b => b.textContent.trim()),
    keyMinHeight: getComputedStyle(firstKey).minHeight,
    keyFontSize: getComputedStyle(firstKey).fontSize,
    keyFlexBasis: getComputedStyle(firstKey).flexBasis,
  };
});

await page.click('#mobile-key-trigger');        // dot -> bar
await delay(150);
const openBar = await read();                    // mobileMode 'bar', barDisplay 'flex'

await page.click('#mobile-dismiss-button');     // bar -> dot
await delay(150);
const closed = await read();                     // mobileMode 'dot', barDisplay 'none'

display({ openBar, closed });
return { openBar, closed };
```

Key selectors / hooks in the app:
- `#mobile-key-trigger` — the dot/pie (tap to open the bar).
- `#mobile-dismiss-button` — the ✕ on the bar (collapse to dot).
- `#app[data-mobile-mode]` — `'dot'` | `'bar'`.
- `#app[data-mobile-controls]` — `'enabled'` | `'hidden'`.
- `.mk` — every key button; assert `min-height`/`font-size`/`flex-basis` for sizing.

## 4. Simulate the soft keyboard (geometry checks)

A real keyboard shrinks the visual viewport. Simulate that by shrinking the device height via CDP; `handleViewportChange` recomputes `--viewport-height` and `#app` height, so the bar should track the bottom of the *visible* area.

```js
const client = await page.target().createCDPSession();
const measure = () => page.evaluate(() => {
  const app = document.getElementById('app');
  const r = document.getElementById('mobile-controls').getBoundingClientRect();
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  return {
    viewportHeightVar: getComputedStyle(app).getPropertyValue('--viewport-height').trim(),
    appHeight: Math.round(app.getBoundingClientRect().height),
    visualViewportHeight: Math.round(vh),
    barRectBottom: Math.round(r.bottom),
    barBottomWithinViewport: r.bottom <= vh + 1,
  };
});
const noKeyboard = await measure();
await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 500, mobile: true, deviceScaleFactor: 2 });
await new Promise(r => setTimeout(r, 300));
const withKeyboard = await measure();
display({ noKeyboard, withKeyboard });
```

Pass condition: when the viewport shrinks, `appHeight` shrinks with it (was stuck at `100dvh` before the `#app { min-height: 0; position: relative }` fix) and `barRectBottom === visualViewportHeight` (`barBottomWithinViewport: true`). Restore with `height: 844` when done.

## 5. Evidence and cleanup

- Screenshot: `await tab.screenshot({ save: '/tmp/wraith-<state>.png' })`.
- Close the tab (`action: close`, `name: wraith`) and stop the server job when finished.

## Gotchas

- **`navigator`/`matchMedia` injection does not work.** `Page.addScriptToEvaluateOnNewDocument` runs, but the browser's stealth patches reset `maxTouchPoints`/`pointer` afterward, so `isPhoneSizedTouchDevice` stays false. Use CDP `Emulation.setDeviceMetricsOverride` (`mobile: true`) + `setTouchEmulationEnabled` instead — it sets them at the browser level, below stealth.
- **`data-mobile-keyboard` is textarea-focus state, not viewport state.** It flips on input focus/blur, not on viewport shrink. The bar's *geometry* (above-keyboard) is driven by `--viewport-height`, which tracks `visualViewport.height` regardless — so the keyboard-visibility check keys off `--viewport-height`/`appHeight`/`barRectBottom`, not `data-mobile-keyboard`.
- **No real OS keyboard in headless.** Focusing the hidden textarea won't shrink the viewport; the CDP height shrink is the faithful simulation of the keyboard's effect.
- **No live PTY needed.** The key bar UI initializes without a working terminal session.
- **Re-assert after edits.** Unit tests (`bun test`) cover pure helpers; they do not cover the controller's DOM behavior. Re-run this harness after any `src/assets/` change that affects mobile UI.
