import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { installAppZoomGuard } from '../src/web/app-zoom-guard.js';
import { createPowerBiDashboardView } from '../src/ui/powerbi-dashboard-view.js';

function setup(t) {
  const dom = new JSDOM('<button id="menu">Menu</button><section class="powerbi-dashboard"><button id="back">Back</button><div class="powerbi-dashboard__frame-wrap"></div></section><div class="attachment-preview-pdf-viewport"></div>');
  const stop = installAppZoomGuard(dom.window.document);
  t.after(() => { stop(); dom.window.close(); });
  return { dom, doc: dom.window.document, stop };
}

function touch(dom, type, count) {
  const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: Array.from({ length: count }, (_, identifier) => ({ identifier })) });
  return event;
}

test('two fingers cannot magnify menu buttons; one finger and clicks remain usable', t => {
  const { dom, doc } = setup(t);
  const menu = doc.querySelector('#menu');
  for (const type of ['touchstart', 'touchmove']) {
    const pinch = touch(dom, type, 2); menu.dispatchEvent(pinch);
    assert.equal(pinch.defaultPrevented, true);
    const scroll = touch(dom, type, 1); menu.dispatchEvent(scroll);
    assert.equal(scroll.defaultPrevented, false);
  }
  let clicks = 0; menu.addEventListener('click', () => clicks++); menu.click(); menu.click();
  assert.equal(clicks, 2);
});

test('Safari native page gestures are cancelled throughout the app', t => {
  const { dom, doc } = setup(t);
  for (const selector of ['#menu', '#back', '.attachment-preview-pdf-viewport']) {
    for (const type of ['gesturestart', 'gesturechange']) {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      doc.querySelector(selector).dispatchEvent(event);
      assert.equal(event.defaultPrevented, true, `${selector}: ${type}`);
    }
  }
});

test('Power BI report and navigation keep the outer viewport fixed during pinch', t => {
  const { dom, doc } = setup(t);
  const frame = doc.querySelector('.powerbi-dashboard__frame-wrap');
  const pinch = touch(dom, 'touchstart', 2); frame.dispatchEvent(pinch);
  assert.equal(pinch.defaultPrevented, true);
  const gesture = new dom.window.Event('gesturestart', { bubbles: true, cancelable: true }); frame.dispatchEvent(gesture);
  assert.equal(gesture.defaultPrevented, true);
  const back = touch(dom, 'touchstart', 2); doc.querySelector('#back').dispatchEvent(back);
  assert.equal(back.defaultPrevented, true);
});

test('guard cleanup removes listeners rather than leaving a cancelled touch after disposal', t => {
  const { dom, doc, stop } = setup(t); stop(); stop();
  const pinch = touch(dom, 'touchstart', 2); doc.querySelector('#menu').dispatchEvent(pinch);
  assert.equal(pinch.defaultPrevented, false);
});

test('new mobile fields gain readable focus text without shrinking existing larger typography', async t => {
  const { dom, doc } = setup(t);
  doc.body.insertAdjacentHTML('beforeend', '<input id="small" style="font-size:12px"><input id="large" style="font-size:22px">');
  await new Promise(resolve => dom.window.queueMicrotask(resolve));
  assert.equal(dom.window.getComputedStyle(doc.querySelector('#small')).fontSize, '16px');
  assert.equal(dom.window.getComputedStyle(doc.querySelector('#large')).fontSize, '22px');
  const small = doc.querySelector('#small'); small.style.fontSize = '11px'; small.focus();
  assert.equal(dom.window.getComputedStyle(small).fontSize, '16px');
});

test('Power BI changes report zoom without enabling app page zoom while switching tabs', async t => {
  const dom = new JSDOM('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><button>Menu</button>');
  const doc = dom.window.document;
  dom.window.innerWidth = 390;
  dom.window.innerHeight = 844;
  const stop = installAppZoomGuard(doc);
  const viewport = doc.querySelector('meta[name="viewport"]');
  let iframe;
  let zoom = 0.12;
  let zoomRequest;
  const zoomRequests = [];
  let waitForZoomAck = null;
  let resetCount = 0;
  const events = new Map();
  const report = createPowerBiDashboardView({
    documentRef: doc,
    powerBiClient: {
      models: { TokenType: { Aad: 0 }, PageNavigationPosition: { Bottom: 0 }, LayoutType: { Custom: 1 }, DisplayOption: { FitToPage: 0 } },
      embed(container) {
        iframe = doc.createElement('iframe');
        container.append(iframe);
        iframe.contentDocument.body.textContent = 'Financeiro';
        return {
          on(event, handler) { events.set(event, handler); },
          off() {},
          async getZoom() { return zoom; },
          async setZoom(value) {
            zoomRequest = value;
            zoomRequests.push(value);
            await waitForZoomAck;
            zoom = value;
          },
          async updateSettings(settings) {
            assert.deepEqual(settings, { layoutType: 1, customLayout: { displayOption: 0 } });
            zoom = 0.12;
          },
        };
      },
      reset() { resetCount++; },
    },
  });
  t.after(() => { report.destroy(); stop(); dom.window.close(); });
  const appViewport = viewport.content;
  await report.open({ accessToken: 'test', getAccessToken: async () => 'test' });
  const dashboard = doc.querySelector('.powerbi-dashboard');
  assert.equal(dashboard.dataset.reportPortrait, 'true');
  assert.equal(dashboard.style.getPropertyValue('--report-width'), '844px');
  assert.equal(viewport.content, appViewport, 'opening the report must keep the app viewport at 1×');
  events.get('loaded')();
  doc.querySelector('[data-powerbi-zoom="in"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(zoomRequest, 0.25);

  iframe.contentDocument.body.textContent = 'Provisão Pgto';
  dom.window.innerWidth = 844;
  dom.window.innerHeight = 390;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.equal(dashboard.dataset.reportPortrait, 'false');
  assert.equal(doc.querySelector('.powerbi-dashboard iframe'), iframe);
  assert.equal(iframe.contentDocument.body.textContent, 'Provisão Pgto');
  assert.equal(viewport.content, appViewport);
  assert.equal(resetCount, 0);

  zoom = 1;
  doc.querySelector('[data-powerbi-zoom="in"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(zoom, 1.25, 'the report can also be enlarged on a large desktop viewport');

  const controls = dashboard.querySelector('.powerbi-dashboard__zoom');
  function pinchEvent(type, coordinates = [], changed = []) {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    const touches = values => values.map(clientX => ({ target: controls, clientX, clientY: 0 }));
    Object.defineProperties(event, {
      touches: { value: touches(coordinates) },
      changedTouches: { value: touches(changed) },
    });
    controls.dispatchEvent(event);
    return event.defaultPrevented;
  }
  async function waitFor(predicate, label) {
    const deadline = Date.now() + 1500;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(predicate(), label);
  }
  function atZoom(expected) { return Math.abs(zoom - expected) < 1e-10; }
  assert.equal(pinchEvent('touchstart', [0]), false, 'single-finger input remains available');
  assert.equal(pinchEvent('touchstart', [0, 100]), true);
  pinchEvent('touchmove', [0, 120]);
  await waitFor(() => atZoom(1.5), 'the first increase is visible while both fingers remain down');
  let releaseZoom;
  waitForZoomAck = new Promise(resolve => { releaseZoom = resolve; });
  pinchEvent('touchmove', [0, 140]);
  await waitFor(() => zoomRequest === 1.75, 'another scale reaches the report during the same gesture');
  const requestsBeforeBurst = zoomRequests.length;
  pinchEvent('touchmove', [0, 155]);
  pinchEvent('touchmove', [0, 170]);
  pinchEvent('touchmove', [0, 130]);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(zoomRequests.length, requestsBeforeBurst, 'wait for the outstanding SDK call');
  waitForZoomAck = null;
  releaseZoom();
  await waitFor(() => atZoom(1.625), 'after reversal only the last waiting scale is applied');
  assert.equal(zoomRequests.length, requestsBeforeBurst + 1);
  pinchEvent('touchend', [0], [125]);
  pinchEvent('touchend');
  await waitFor(() => !controls.hasAttribute('aria-busy'), 'the final touch position settles');
  assert.ok(atZoom(1.5625));

  pinchEvent('touchstart', [0, 100]);
  pinchEvent('touchmove', [0, 50]);
  pinchEvent('touchcancel');
  pinchEvent('touchend');
  await waitFor(() => !controls.hasAttribute('aria-busy'), 'cancellation discards waiting zoom');
  assert.ok(atZoom(1.5625));
  pinchEvent('touchstart', [0, 100]);
  pinchEvent('touchmove', [0, 80]);
  await waitFor(() => atZoom(1.25), 'pinching inward changes the zoom before release');
  pinchEvent('touchend');
  await waitFor(() => !controls.hasAttribute('aria-busy'), 'the touch gesture finishes');
  const trackpad = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -10 });
  controls.dispatchEvent(trackpad);
  await waitFor(() => atZoom(1.25 * Math.exp(10 / 110)), 'trackpad zoom starts during its input burst');
  controls.dispatchEvent(trackpad);
  assert.equal(trackpad.defaultPrevented, true);
  await waitFor(() => atZoom(1.25 * Math.exp(20 / 110)), 'the trackpad applies successive scales');
  await waitFor(() => !controls.hasAttribute('aria-busy'), 'the trackpad gesture finishes');
  assert.equal(doc.querySelector('.powerbi-dashboard iframe'), iframe);
  assert.equal(viewport.content, appViewport);

  doc.querySelector('[data-powerbi-zoom="fit"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(zoom, 0.12);
  pinchEvent('touchstart', [0, 10]);
  pinchEvent('touchmove', [0, 500]);
  await waitFor(() => atZoom(2), 'large gestures cannot exceed the report limit');
  pinchEvent('touchmove', [0, 50]);
  report.close();
  assert.equal(pinchEvent('touchstart', [0, 50]), false, 'closing removes the gesture listeners');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.ok(atZoom(2), 'a pending update cannot modify the closed report');
  dom.window.innerWidth = 390;
  dom.window.innerHeight = 844;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  assert.equal(dashboard.dataset.reportPortrait, 'false', 'closing removes the orientation listener');
  assert.match(viewport.content, /initial-scale=1/);
  assert.match(viewport.content, /maximum-scale=1/);
  assert.equal(doc.querySelector('.powerbi-dashboard'), null);
});

test('a raised field can grow with subsequent typography instead of retaining a permanent 16px cap', async t => {
  const { dom, doc } = setup(t);
  doc.head.insertAdjacentHTML('beforeend', '<style>input { font-size:12px } input.larger { font-size:22px }</style>');
  doc.body.insertAdjacentHTML('beforeend', '<input id="adaptive">');
  await new Promise(resolve => dom.window.queueMicrotask(resolve));
  const field = doc.querySelector('#adaptive');
  assert.equal(dom.window.getComputedStyle(field).fontSize, '16px');
  field.className = 'larger'; field.focus();
  assert.equal(dom.window.getComputedStyle(field).fontSize, '22px');
  field.blur(); field.style.setProperty('font-size', '24px'); field.focus();
  assert.equal(dom.window.getComputedStyle(field).fontSize, '24px');
});
