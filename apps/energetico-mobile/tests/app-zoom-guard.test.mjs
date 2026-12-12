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
          setZoom(value) { zoomRequest = value; zoom = value; },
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
  function pinchEvent(type, ...coordinates) {
    const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', {
      value: coordinates.map(clientX => ({ target: controls, clientX, clientY: 0 })),
    });
    controls.dispatchEvent(event);
    return event.defaultPrevented;
  }
  assert.equal(pinchEvent('touchstart', 0), false, 'single-finger input remains available');
  assert.equal(pinchEvent('touchstart', 0, 50), true);
  pinchEvent('touchmove', 0, 65);
  pinchEvent('touchmove', 0, 100);
  assert.equal(zoom, 1.25, 'hold the current zoom while the fingers move');
  pinchEvent('touchend', 0);
  pinchEvent('touchend');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(zoom, 1.5625, 'one pinch has exactly the same effect as pressing + once');

  pinchEvent('touchstart', 0, 100);
  pinchEvent('touchmove', 0, 50);
  pinchEvent('touchcancel');
  pinchEvent('touchend');
  assert.equal(zoom, 1.5625);
  pinchEvent('touchstart', 0, 100);
  pinchEvent('touchmove', 0, 40);
  pinchEvent('touchend');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(zoom, 1.25, 'pinching inward applies the same step as −');
  const trackpad = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -10 });
  controls.dispatchEvent(trackpad);
  controls.dispatchEvent(trackpad);
  assert.equal(trackpad.defaultPrevented, true);
  await new Promise(resolve => setTimeout(resolve, 190));
  assert.equal(zoom, 1.5625, 'a trackpad gesture applies a single report zoom step');
  assert.equal(doc.querySelector('.powerbi-dashboard iframe'), iframe);
  assert.equal(viewport.content, appViewport);

  doc.querySelector('[data-powerbi-zoom="fit"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(zoom, 0.12);
  report.close();
  assert.equal(pinchEvent('touchstart', 0, 50), false, 'closing removes the gesture listeners');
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
