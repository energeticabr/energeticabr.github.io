import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {JSDOM} from 'jsdom';
import {runBrowserLayout} from './helpers/browser-layout-runner.mjs';

test('RHID signing gallery keeps the close and PDF icons on the left and upload within the supplier card', {timeout:120_000}, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome/Edge unavailable');

  const root = fileURLToPath(new URL('..', import.meta.url));
  const server = await createServer({root, server:{host:'127.0.0.1', port:0}, logLevel:'silent'});
  try {
    await server.listen();
    const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/tests/fixtures/rhid-monthly-signing-layout.html';
    for (const [width, height, safeTop] of [[320,740,47], [390,844,47], [844,390,0], [1365,900,0]]) {
      const safeAreaInsets = safeTop ? {top:safeTop, right:0, bottom:34, left:0} : undefined;
      const {stdout} = await runBrowserLayout(browser, {width, height, url, safeAreaInsets, mobile:Boolean(safeTop)});
      const {window} = new JSDOM(stdout);
      const layout = JSON.parse(window.document.documentElement.dataset.layout);
      window.close();
      const {dialog, close, title, card, name, preview, sign, sources, scan, upload, input, draft, draftCard, draftButtons} = layout;
      const context = JSON.stringify({width, height, ...layout});

      assert.ok(dialog.top >= safeTop && dialog.bottom <= height - (safeAreaInsets?.bottom ?? 0) && dialog.right <= width, context);
      assert.ok(close.left - dialog.left <= 20 && close.top - dialog.top <= 20, context);
      assert.ok(close.width >= 44 && close.height >= 44 && close.right <= title.left, context);
      assert.ok(layout.previewIcon && preview.width >= 44 && preview.height >= 44 && preview.right <= name.left, context);
      assert.ok(layout.signFits && sign.height >= 44 && sign.left >= name.left && sign.right <= card.right, context);
      assert.ok(layout.nameColor !== layout.cardColor && name.height >= 28, context);
      assert.equal(layout.collapsed, true, context);
      assert.equal(layout.hoursLoaded, true, context);
      assert.ok(layout.hours.height > 0 && layout.hours.left >= card.left && layout.hours.right <= card.right, context);
      assert.match(layout.cardColor, /^rgb\((\d+), \1, \1\)$/, context);
      assert.ok(sources.left >= card.left && sources.right <= card.right && sources.bottom <= card.bottom, context);
      assert.ok(scan.height >= 44 && layout.sourceOptionsFit && !layout.sourceOverflow, context);
      assert.ok(upload.left >= card.left && upload.right <= card.right && upload.bottom <= card.bottom, context);
      assert.ok(upload.height >= 44 && input.width >= upload.width - 2 && layout.inputOpacity === '0', context);
      if (upload.bottom <= dialog.bottom) assert.ok(layout.uploadHitTarget, context);
      assert.equal(layout.horizontalOverflow, false, context);
      assert.ok(draft.left >= draftCard.left && draft.right <= draftCard.right && draft.bottom <= draftCard.bottom, context);
      assert.equal(draftButtons.length, 3, context);
      assert.equal(layout.draftHasDigitalSign, false, context);
      assert.ok(draftButtons.every(button => button.height >= 44 && button.left >= draft.left && button.right <= draft.right), context);
      assert.equal(layout.draftOverflow, false, context);
      assert.deepEqual(layout.previewColors,['rgb(199, 234, 210)','rgb(248, 204, 204)'],context);
      assert.ok(layout.discrepancyVisibleWhenCollapsed,context);
      assert.ok(layout.edit.height >= 44 && layout.edit.right <= layout.divergentRow.right, context);
      assert.equal(layout.previewOverflow,false,context);
      assert.ok(layout.deleteButton.height >= 44 && layout.deleteButton.right <= layout.divergentRow.right, context);
      const {deleteDialog, deleteChoices} = layout;
      assert.ok(deleteDialog.left >= 16 && deleteDialog.right <= width - 16 && deleteDialog.bottom <= height, context);
      assert.equal(deleteChoices.length, 2, context);
      assert.ok(deleteChoices.every(button=>button.height >= 44 && button.left >= deleteDialog.left && button.right <= deleteDialog.right), context);
      assert.equal(layout.deleteCancelFocused, true, context);
      assert.equal(layout.deleteCancelRestoredFocus, true, context);
      assert.deepEqual(layout.signatureStore,['signed hours','corrected and signed hours',true,0,0],context);
      assert.deepEqual(layout.signatureDelete,[true,['2']],context);
    }
  } finally {
    await server.close();
  }
});
