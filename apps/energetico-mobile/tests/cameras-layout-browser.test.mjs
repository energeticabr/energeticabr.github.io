import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';
import { runBrowserLayout } from './helpers/browser-layout-runner.mjs';

function assertQualityButton(buttons, id) {
  assert.equal(buttons.length, 1);
  const [{ id: channel, bounds, tile, dismiss, label, clickable }] = buttons;
  assert.equal(channel, id);
  assert.equal(label, 'HD');
  assert.ok(clickable && bounds.width >= 24 && bounds.height >= 24,
    `Controle ${id} em ${JSON.stringify({ bounds, tile, dismiss, clickable })}`);
  assert.ok(bounds.width < dismiss.width && bounds.height < dismiss.height,
    `Canal ${id}: botão ${bounds.width}×${bounds.height}, X ${dismiss.width}×${dismiss.height}`);
  assert.equal(bounds.right, dismiss.right);
  assert.ok(bounds.top >= dismiss.top + 30 && bounds.top <= dismiss.bottom);
  if (bounds.top < dismiss.bottom) assert.ok(bounds.bottom >= tile.bottom - 2);
  assert.ok(bounds.left >= tile.left && bounds.right <= tile.right
    && bounds.top >= tile.top && bounds.bottom <= tile.bottom);
}

function assertFocusedChrome(chrome, width, height, aspect = 16 / 9) {
  const { image, videoBox, dismiss } = chrome;
  assert.equal(chrome.backVisible, false);
  assert.equal(chrome.headerVisible, false);
  assert.equal(chrome.actionsVisible, false);
  assert.deepEqual([videoBox.left, videoBox.top, videoBox.right], [0, 0, width]);
  assert.ok(Math.abs(videoBox.bottom - height) <= 1, JSON.stringify(chrome));
  assert.ok(Math.abs(image.right - image.left - Math.min(width, videoBox.height * aspect)) < 1);
  assert.ok(chrome.dismissClickable && dismiss.width >= 44 && dismiss.height >= 44);
  assert.ok(dismiss.top === 0 && dismiss.right <= width && dismiss.right >= width - 59, JSON.stringify(chrome));
}

test('usa somente células vagas para adicionar câmeras à grade', { timeout: 45000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const cacheDir = await mkdtemp(join(tmpdir(), 'cameras-vacancies-'));
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  t.after(async () => { await server.close(); await rm(cacheDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/cameras-layout.html?vacancies`;
  for (const { width, height, vacant } of [
    { width: 390, height: 844, vacant: [10, 11, 13, 14, 16, 17, 19] },
    { width: 1280, height: 589, vacant: [9, 10, 11, 13, 14, 15, 17, 18, 19] },
    { width: 844, height: 160, vacant: [9, 10, 11] },
  ]) {
    const { stdout } = await runBrowserLayout(browser, { width, height, url, mobile: width < 700 });
    const dom = new JSDOM(stdout);
    const { vacancies, filledVacancy } = JSON.parse(dom.window.document.documentElement.dataset.layout);
    dom.window.close();
    for (let count = 20; count > 0; count--) {
      const { tiles, withoutAdd, stage, add, cell } = vacancies[count];
      const context = `${count} câmeras em ${width}×${height}`;
      assert.equal(Boolean(add), vacant.includes(count), context);
      assert.equal(tiles.length, count, context);
      assert.deepEqual(withoutAdd, tiles, context);
      if (count >= 9) {
        const columns = height > width ? 3 : count > 16 ? 5 : 4;
        assert.equal(new Set(tiles.map(tile => tile.top)).size, Math.ceil(count / columns), context);
        assert.ok(tiles.every(tile => Math.abs(tile.width - stage.width / columns) < 1), context);
      }
      if (add) {
        assert.ok(cell.left >= tiles.at(-1).right && cell.top === tiles.at(-1).top, context);
        assert.ok(add.width >= 44 && add.height >= 44 && add.left >= cell.left && add.right <= cell.right
          && add.top >= cell.top && add.bottom <= cell.bottom, context);
      }
    }
    if (vacant.includes(15)) assert.deepEqual(filledVacancy,
      { count: 16, add: false, focusReturned: true, existingRetained: true });
  }
});

test('exibe e preenche a célula vaga de um visual de vinte câmeras com uma offline', { timeout: 60000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const cacheDir = await mkdtemp(join(tmpdir(), 'cameras-offline-vacancy-'));
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  t.after(async () => { await server.close(); await rm(cacheDir, { recursive: true, force: true }); });
  for (const [width, height] of [[390, 844], [844, 390], [1871, 912]]) {
    const { stdout } = await runBrowserLayout(browser, { width, height, mobile: width < 700,
      url: `http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/cameras-layout.html?offline-vacancy` });
    const dom = new JSDOM(stdout);
    const { offlineVacancy } = JSON.parse(dom.window.document.documentElement.dataset.layout);
    dom.window.close();
    const { before, cell, clickable, after, existingRetained, replacement, savedRetained } = offlineVacancy;
    const context = `${width}×${height}`;
    assert.equal(before.videos.length, 19, context);
    assert.ok(before.add && clickable, context);
    assert.ok(cell.left >= before.videos.at(-1).right && cell.top === before.videos.at(-1).top, context);
    assert.ok(before.add.width >= 44 && before.add.height >= 44, context);
    assert.equal(after.videos.length, 20, context);
    assert.equal(after.add, null, context);
    assert.ok(existingRetained && savedRetained, context);
    assert.equal(replacement, 'camera-21', context);
  }
});

test('lista e visualizador cabem na orientação natural do telefone e do desktop', { timeout: 120000 }, async t => {
  const browser = [process.env.CHROME_BIN, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => path && existsSync(path));
  if (!browser) return t.skip('Chrome unavailable');
  const cacheDir = await mkdtemp(join(tmpdir(), 'cameras-layout-'));
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir, logLevel: 'silent', server: { host:'127.0.0.1',port:0 } });
  await server.listen(); t.after(async () => { await server.close(); await rm(cacheDir, { recursive:true,force:true }); });
  const viewports = [
    {width:844,height:320,modes:['full-grid'],iphoneOrientation:90},
    {width:844,height:390,modes:['eleven-grid', 'twelve-grid', 'full-grid'],iphoneOrientation:90},
    {width:844,height:390,modes:['twelve-grid', 'full-grid'],iphoneOrientation:-90},
    {width:320,height:844},{width:390,height:844},{width:844,height:320},{width:844,height:390},{width:1871,height:912},
    {width:1024,height:390,modes:['stacked-grid']}];
  for (const {width,height,modes,iphoneOrientation} of viewports) for (const mode of modes ?? ['list', 'visuals', 'player', 'pair', 'picker-grid', 'single', 'full-grid',
    ...(height < width ? ['twelve-grid'] : []), ...([390, 844].includes(width) && [390, 844].includes(height) ? ['stacked-grid'] : []),
    ...(width === 844 && height === 390 ? ['live-grid'] : [])]) {
    const safeAreaInsets = (['pair', 'eleven-grid', 'twelve-grid'].includes(mode) && width === 844 && height === 390)
      || (mode === 'full-grid' && iphoneOrientation)
      ? { top: 0, left: 59, right: 59, bottom: 21 } : undefined;
    const { stdout, screenshot } = await runBrowserLayout(browser, { width,height,mobile:width < 700 || height < 500,
      userAgent: iphoneOrientation ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
        : mode === 'live-grid' ? 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' : undefined,
      safeAreaInsets,
      captureScreenshot: width === 390 && mode === 'single' && Boolean(process.env.CAMERA_CONTROLS_SCREENSHOT),
      url:`http://127.0.0.1:${server.httpServer.address().port}/tests/fixtures/cameras-layout.html?${mode}${iphoneOrientation ? '#orientation=' + iphoneOrientation : ''}` });
    if (screenshot) writeFileSync(process.env.CAMERA_CONTROLS_SCREENSHOT, screenshot);
    const dom=new JSDOM(stdout), layout=JSON.parse(dom.window.document.documentElement.dataset.layout); dom.window.close();
    if (layout.player && height < width) {
      const { stage, back, backClickable, headerControls } = layout.playerChrome;
      const context = `${mode} em ${width}×${height}`;
      if (mode === 'single') {
        assert.ok(stage.top > 0, context);
        assert.deepEqual([stage.left, stage.right], [0, width], context);
        assert.equal(backClickable, false, context);
        assert.ok(!headerControls.includes('cameras-player__back'), context);
        assert.ok(headerControls.includes('cameras-player__expand'), context);
      } else {
        assert.deepEqual([stage.top, stage.right, stage.bottom, stage.left],
          [0, width, height, Math.max(48, safeAreaInsets?.left ?? 0)], context);
        assert.deepEqual(headerControls, ['cameras-player__back'], context);
        assert.ok(backClickable && back.top === 0 && back.right <= stage.left
          && back.width >= 44 && back.height >= 44, context);
      }
    }
    if (['eleven-grid', 'stacked-grid', 'picker-grid'].includes(mode)) {
      const { add, addCell, tiles } = layout;
      assert.ok(add && layout.addClickable, `Add button at ${width}x${height} in ${mode}`);
      assert.ok(tiles.every(tile => addCell.right <= tile.left || addCell.left >= tile.right
        || addCell.bottom <= tile.top || addCell.top >= tile.bottom), 'Add cell must be separate from every video');
      assert.ok(Math.abs(add.left + add.right - addCell.left - addCell.right) < 1);
      assert.ok(Math.abs(add.top + add.bottom - addCell.top - addCell.bottom) < 1);
      assert.ok(add.left >= addCell.left && add.right <= addCell.right
        && add.top >= addCell.top && add.bottom <= addCell.bottom);
      assert.ok(add.width >= 44 && add.width === add.height);
    } else if (layout.player) assert.equal(layout.add, null);
    if (mode === 'eleven-grid') {
      const { add, addCell, tiles, focusPhoto, restoredAdd } = layout;
      const fourth = tiles[3];
      const last = tiles.at(-1);
      assert.deepEqual([addCell.left, addCell.right, addCell.top, addCell.bottom],
        [fourth.left, fourth.right, last.top, last.bottom]);
      assert.deepEqual(restoredAdd, add);
      assert.equal(focusPhoto.videoBox.top, 0);
      assert.ok(focusPhoto.videoBox.bottom >= height - 1, 'The focused video extends to the bottom of the screen');
      assertFocusedChrome(focusPhoto, width, height);
      assertFocusedChrome(focusPhoto.resized, width, height, 4 / 3);
      assert.equal(focusPhoto.add, false);
      assert.deepEqual(layout.cornerDoubleTap, { hitsVideoThenDismiss: true, focused: true, retained: true });
    }
    if (mode === 'picker-grid') {
      const { bounds, modal, checkboxFocused, focusRestored, cards, options, footer, overflowY,
        scrollTop, lastReachable, lastSelected, footerAfterScroll, longName } = layout.cameraPicker;
      const context = `Seletor em ${width}×${height}`;
      const contains = (outer, inner) => inner.left >= outer.left && inner.right <= outer.right
        && inner.top >= outer.top && inner.bottom <= outer.bottom;
      assert.ok(modal && checkboxFocused && focusRestored);
      assert.ok(bounds.left >= 0 && bounds.top >= 0 && bounds.right <= width && bounds.bottom <= height);
      assert.ok(contains(bounds, footer) && options.bottom <= footer.top, context);
      assert.equal(cards.length, 21);
      for (const [index, card] of cards.entries()) {
        assert.ok(Math.abs(card.width - card.height) < 1, `Cartão ${index + 1} quadrado em ${context}`);
        assert.ok(card.left >= options.left && card.right <= options.right && contains(card, card.frame), context);
        for (const control of card.controls) {
          assert.ok(contains(card, control) && control.top >= card.frame.bottom, context);
        }
        if (card.image) {
          assert.equal(card.image.fit, 'contain');
          assert.ok(contains(card.frame, card.image.bounds), context);
        }
        assert.ok(cards.slice(index + 1).every(next => next.top >= card.bottom || next.left >= card.right), context);
      }
      assert.equal(cards.filter(card => card.image).length, 20);
      assert.equal(longName.channel, 'Canal 1');
      assert.ok(longName.channelFits && longName.accessible.endsWith(' · Canal 1'), context);
      assert.equal(overflowY, 'auto');
      assert.ok(scrollTop > 0 && lastReachable && lastSelected, context);
      assert.deepEqual(footerAfterScroll, footer);
    }
    if (mode === 'pair') {
      const { afterClick, firstNameBounds, afterSwitch, focused, afterReturn, afterSpace, remainingNames, remainingFit,
        dismissAfterClick, dismissAfterSwitch, dismissAfterReturn, dismissAfterSpace } = layout.nameInteraction;
      assert.deepEqual(afterClick, ['camera-1']);
      assert.deepEqual(afterSwitch, ['camera-3']);
      assert.deepEqual(focused.names, ['camera-3']);
      assert.deepEqual(focused.fit, ['contain', 'contain']);
      assertFocusedChrome(focused.chrome, width, height);
      assert.equal(focused.restored, true);
      assert.ok(focused.tile.width > layout.tiles[1].width || focused.tile.height > layout.tiles[1].height);
      assert.deepEqual(afterReturn, []);
      assert.deepEqual(afterSpace, ['camera-1']);
      assert.deepEqual(dismissAfterClick, afterClick);
      assert.deepEqual(dismissAfterSwitch, afterSwitch);
      assert.deepEqual(focused.dismisses, focused.names);
      assert.deepEqual(dismissAfterReturn, afterReturn);
      assert.deepEqual(dismissAfterSpace, afterSpace);
      assert.deepEqual(remainingNames, ['camera-3']);
      assert.deepEqual(remainingFit, ['contain', 'contain']);
      assertQualityButton(layout.nameInteraction.firstQuality, 'camera-1');
      assertQualityButton(layout.nameInteraction.secondQuality, 'camera-3');
      assertQualityButton(focused.quality, 'camera-3');
      assert.deepEqual(layout.nameInteraction.remainingQuality, []);
      assertQualityButton(layout.nameInteraction.remainingQualityAfterClick, 'camera-3');
      const remaining = layout.nameInteraction.remainingChrome;
      assert.equal(remaining.backVisible, false);
      assert.deepEqual([remaining.video.left, remaining.video.right], [0, width]);
      const [first] = layout.tiles;
      assert.ok(firstNameBounds.left >= first.left && firstNameBounds.left <= first.left + 8
        && firstNameBounds.right <= first.right && firstNameBounds.bottom <= first.bottom
        && firstNameBounds.bottom >= first.bottom - 10);
    }
    if (layout.player) {
      const initialChannels = mode === 'single' ? ['camera-1'] : [];
      assert.deepEqual(layout.visibleNames, initialChannels, `Initial camera names in ${mode} at ${width}x${height}`);
      assert.deepEqual(layout.visibleDismisses, initialChannels, `Initial dismiss buttons in ${mode} at ${width}x${height}`);
      assert.deepEqual(layout.visibleQuality, []);
    }
    if (mode === 'single') assertQualityButton(layout.singleQuality, 'camera-1');
    if (mode === 'full-grid') {
      assertQualityButton(layout.wallQuality[0], 'camera-1');
      assertQualityButton(layout.wallQuality[1], 'camera-5');
      assert.deepEqual(layout.qualityDoubleTap, { hitsVideoThenQuality: true, focused: true, quality: 'HD' });
    }
    if (layout.player && mode !== 'stacked-grid') {
      assert.deepEqual(layout.mediaFit, Array.from({ length: layout.tiles.length }, () => ['contain', 'contain']),
        `Video and saved frame fit in ${mode} at ${width}x${height}`);
    }
    if (layout.closeButtons) {
      assert.equal(layout.closeButtons.length, layout.tiles.length);
      for (const { tile, button, overlays, clickable, name, camera, channel, visibleAfterTap } of layout.closeButtons) {
        const context = `${mode} at ${width}x${height}, iPhone orientation ${iphoneOrientation ?? 'n/a'}`;
        assert.deepEqual(overlays, [], `Unexpected text or tile controls in ${context}`);
        assert.equal(name, camera);
        assert.deepEqual(visibleAfterTap, [channel], context);
        assert.ok(clickable, `Close button is covered in ${context}`);
        assert.equal(button.width, 44);
        assert.equal(button.height, 44);
        const touchesRightEdge = Math.abs(tile.right - width) < 0.05;
        const iphoneCutoutOnLeft = touchesRightEdge && iphoneOrientation === 90;
        const rightInset = touchesRightEdge ? (iphoneCutoutOnLeft ? 12 : safeAreaInsets?.right ?? 0) : 0;
        const topInset = tile.top === 0 ? (iphoneCutoutOnLeft ? 16 : Math.min(8, rightInset)) : 0;
        assert.equal(button.top, tile.top + topInset, context);
        assert.ok(Math.abs(button.right - (tile.right - Math.min(rightInset, tile.width - button.width))) < 0.05);
        assert.ok(button.right <= width - rightInset);
        assert.ok(button.left >= tile.left && button.bottom <= tile.bottom);
      }
    }
    if (mode === 'stacked-grid') {
      const { saved, live, advanced, regularSplit, expanded, restored, contextFallback, contextRestored, fallbackFit,
        savedLensEdges, liveLensEdges, visibleWidth, originalWidth, tileWidth } = layout.stacked;
      assert.equal(regularSplit, false);
      assert.equal(expanded, false);
      assert.equal(contextFallback, true);
      assert.deepEqual(fallbackFit, ['contain', 'contain']);
      if (width === 1024) {
        assert.deepEqual(saved, ['red', 'green']);
        assert.deepEqual(live, ['red', 'green']);
        assert.equal(savedLensEdges, true, 'As duas lentes preservam as bordas na imagem salva');
        assert.equal(liveLensEdges, true, 'As duas lentes preservam as bordas no vídeo ao vivo');
        assert.deepEqual(advanced, ['blue', 'green']);
        assert.equal(contextRestored, true);
        assert.equal(restored, true);
        assert.ok(visibleWidth >= tileWidth - 2 && visibleWidth > originalWidth * 1.5);
      } else {
        assert.deepEqual([saved, live, advanced], [null, null, null]);
        assert.equal(restored, false);
      }
    } else if (mode === 'live-grid') {
      assert.equal(layout.playbackError, undefined);
      assert.deepEqual(layout.cycles, Array.from({ length: 3 }, () => ({
        zoomedVideoIsOnTop: true, renderableVideos: 5, restored: Array(5).fill(true),
      })));
      assert.deepEqual(layout.frameRecovery, { advancing: true, loading: false, live: true });
    } else if (['full-grid', 'twelve-grid', 'eleven-grid', 'picker-grid'].includes(mode)) {
      const count = mode === 'full-grid' ? 20 : mode === 'twelve-grid' ? 12 : 11;
      const columns = height > width ? 3 : count === 20 ? 5 : 4;
      assert.equal(layout.tiles.length, count);
      assert.equal(new Set(layout.tiles.map(tile => tile.left)).size, columns);
      assert.equal(new Set(layout.tiles.map(tile => tile.top)).size, Math.ceil(count / columns));
      assert.ok(layout.tiles.every(tile => tile.width >= 100 && tile.height >= 44
        && tile.left >= 0 && tile.right <= width && tile.top >= 0 && tile.bottom <= height));
    } else if (mode === 'list') {
      assert.deepEqual(layout.thumbnailFit, ['contain']);
      const { add, grid, tag, heading, editor, button, focused, focusRestored, yoosee, replacement } = layout.enrollmentLayout;
      assert.ok(heading.right <= add.left && add.right <= grid.left && grid.right <= tag.left && tag.right <= width,
        `Cabeçalho em ${width}x${height}: ${JSON.stringify({ heading, add, grid, tag, viewport: layout.viewport })}`);
      assert.ok(add.width >= 44 && add.height >= 44 && focused && focusRestored);
      assert.ok(editor.left >= 0 && editor.right <= width && editor.top >= 0 && editor.bottom <= height);
      assert.ok(button.width >= 44 && button.left >= editor.left && button.right <= editor.right);
      assert.ok(replacement.fits && replacement.focused && replacement.restored);
      assert.ok(replacement.bounds.left >= 0 && replacement.bounds.right <= width
        && replacement.bounds.top >= 0 && replacement.bounds.bottom <= height);
      assert.ok(yoosee.fits && yoosee.selected && yoosee.checkbox.width >= 18,
        JSON.stringify({ width, height, yoosee }));
      assert.ok(yoosee.editor.left >= 0 && yoosee.editor.right <= width && yoosee.editor.bottom <= height);
      assert.ok(yoosee.button.top >= yoosee.choices.bottom && yoosee.button.bottom <= yoosee.editor.bottom,
        JSON.stringify({ width, height, yoosee }));
      assert.equal(layout.cards.length, 10);
      assert.equal(layout.listCameraHeadings.at(-1).cameraId, 'camera-group-camera-10');
      assert.ok(layout.cards.every(card => card.left >= 0 && card.right <= width));
      const inactive = layout.inactiveLayout;
      assert.deepEqual(inactive.cards, ['camera-10']);
      assert.deepEqual(inactive.tabs.map(tab => tab.label), ['Câmeras', 'Visuais', 'INATIVAS (1)']);
      assert.deepEqual(inactive.tabs.map(tab => tab.selected), ['false', 'false', 'true']);
      assert.ok(inactive.tabs.every(({ bounds, fits }, index) => fits
        && bounds.left >= (inactive.tabs[index - 1]?.bounds.right ?? 0)
        && bounds.right <= width && bounds.height >= 44 && Math.abs(bounds.width - inactive.tabs[0].bounds.width) < 1),
      `Tabs at ${width}x${height}: ${JSON.stringify(inactive.tabs)}`);
      const summary = layout.summaryLayout;
      assert.equal(summary?.clusters.length, 2);
      for (const { bounds, fits } of summary.clusters) {
        assert.ok(fits && bounds.left >= 0 && bounds.right <= width
          && bounds.top >= summary.filterBottom && bounds.bottom <= summary.firstCardTop,
        `Resumo de câmeras em ${width}x${height}: ${JSON.stringify(bounds)}`);
      }
      assert.deepEqual(summary.clusters.map(({ text }) => text), ['Câmeras 8 / Canais 10', 'On-line 7 / Off-line 1 / Total 8']);
      assert.deepEqual(summary.colors.slice(2), ['rgb(20, 101, 52)', 'rgb(171, 37, 28)', 'rgb(0, 0, 0)']);
      const { create, filter, appFilter, tagLoadError, createEditor, nameFocused, clear, filteredCount, assignment, checkbox, checked } = layout.tagsLayout;
      for (const [name, bounds] of Object.entries({ create, filter, appFilter, createEditor, clear, assignment })) {
        assert.ok(bounds.left >= 0 && bounds.right <= width && bounds.top >= 0 && bounds.bottom <= height,
          `${name} at ${width}x${height}: ${JSON.stringify(bounds)}; ${JSON.stringify(layout.tagsLayout)}`);
      }
      assert.ok(create.right > width / 2 && create.right <= layout.tabs.right && create.bottom <= layout.tabs.top);
      assert.ok(filter.height >= 44 && clear.width >= 44 && clear.height >= 44);
      assert.ok(filter.right <= appFilter.left && filter.top === appFilter.top && appFilter.height >= 44,
        `Filtros em ${width}x${height}: ${JSON.stringify({ filter, appFilter })}`);
      if (width === 320) {
        assert.match(tagLoadError.notice, /Não foi possível carregar as tarjas/);
        assert.equal(tagLoadError.filter.top, tagLoadError.appFilter.top);
        assert.ok(tagLoadError.status.top >= tagLoadError.filter.bottom && tagLoadError.retry.top >= tagLoadError.status.bottom);
      }
      assert.ok(checkbox.width > 0 && checkbox.width <= 24 && checkbox.height <= 24);
      assert.equal(nameFocused, true);
      assert.equal(filteredCount, 3);
      assert.equal(checked, true);
      for (const { plus, pencil, heading, selectGroup } of [...layout.listCameraHeadings, ...layout.selectionCameraHeadings]) {
        assert.ok(plus.left >= pencil.right && plus.right <= heading.right && plus.width === 44 && plus.height === 44);
        assert.ok(selectGroup && selectGroup.left >= plus.right && selectGroup.right <= heading.right
          && selectGroup.width === 44 && selectGroup.height === 44,
        `Group checkbox must fit to the right of the plus button at ${width}x${height}`);
      }
      for (const { heading, selectGroup, deleteCamera } of layout.listCameraHeadings) {
        assert.ok(deleteCamera && deleteCamera.left >= selectGroup.right && deleteCamera.top === selectGroup.top
          && deleteCamera.right <= heading.right && deleteCamera.width === 44 && deleteCamera.height === 44,
        `X ao lado da seleção em ${width}x${height}`);
      }
      const { modal, cancelFocused, focusRestored: deletionFocusRestored } = layout.cameraDeletionLayout;
      assert.ok(cancelFocused && deletionFocusRestored && modal.left >= 0 && modal.top >= 0
        && modal.right <= width && modal.bottom <= height);
      assert.ok(layout.noSignalStatus, `Channel status ribbon missing at ${width}x${height}`);
      const { ribbon, label, lastOnline, preview } = layout.noSignalStatus;
      assert.equal(label, 'Canal sem sinal');
      assert.ok(ribbon.left >= preview.left && ribbon.right <= preview.right
        && ribbon.top >= preview.top && ribbon.bottom <= preview.bottom,
      `Channel status ribbon is outside its preview at ${width}x${height}: ${JSON.stringify(layout.noSignalStatus)}`);
      assert.ok(lastOnline.left >= preview.left && lastOnline.right <= preview.right
        && lastOnline.top >= preview.top && lastOnline.bottom <= preview.bottom,
      `Last-online text is outside its preview at ${width}x${height}: ${JSON.stringify(layout.noSignalStatus)}`);
      assert.equal(layout.listHeadings.length, 10);
      assert.equal(layout.selectionHeadings.length, 10);
      assert.ok(layout.listHeadings.every(({ checkbox }) => !checkbox));
      assert.ok(layout.selectionHeadings.every(({ checkbox }) => checkbox));
      for (const cards of [layout.listHeadings, layout.selectionHeadings]) {
        assert.deepEqual(cards.map(card => card.channelLabel),
          ['Canal 1', 'Canal 2', 'Canal 3', ...Array(cards.length - 3).fill('Canal 1')]);
        for (const { heading, checkbox, hasPencil } of cards) {
          assert.equal(hasPencil, false);
          if (checkbox) assert.ok(checkbox.right <= heading.right);
        }
      }
      for (const headings of [layout.listCameraHeadings, layout.selectionCameraHeadings]) {
        assert.equal(headings.length, 8);
        assert.equal(new Set(headings.map(camera => camera.groupColor)).size, headings.length);
        for (const { heading, title, badge, app, badgeColor, pencil, pencilCount, cameraId } of headings) {
          assert.equal(pencilCount, 1);
          assert.ok(badge.left - title.right >= 0 && badge.left - title.right <= 12
            && badge.right <= heading.right && badge.top >= heading.top && badge.bottom <= heading.bottom,
          `Etiqueta de ${cameraId} em ${width}x${height}: ${JSON.stringify({ heading, title, badge })}`);
          if (cameraId === 'camera-group-camera-9') assert.ok(title.width >= 100, 'O nome longo precisa de espaço para leitura');
          assert.ok(pencil.left >= badge.right || pencil.top >= Math.max(title.bottom, badge.bottom));
          assert.equal(badgeColor, { yoosee: 'rgb(18, 58, 114)', icsee: 'rgb(20, 83, 45)', v380: 'rgb(250, 204, 21)' }[app]);
          assert.ok(pencil.width === 44 && pencil.height === 44 && pencil.right <= heading.right,
            `Pencil must be fully visible with a 44px circular touch target at ${width}x${height}`);
        }
      }
      const selectionColors = new Map(layout.selectionCameraHeadings.map(camera => [camera.cameraId, camera.groupColor]));
      for (const camera of layout.listCameraHeadings) assert.equal(camera.groupColor, selectionColors.get(camera.cameraId));
      assert.equal(layout.groups.length, 1);
      const [{ bounds, children }] = layout.groups;
      assert.equal(children.length, 3);
      assert.ok(children.every(card => card.left > bounds.left && card.right < bounds.right
        && card.top > bounds.top && card.bottom < bounds.bottom));
      const [first, second] = children;
      if (width < 700) assert.ok(second.top >= first.bottom);
      else assert.ok(second.left >= first.right && second.top === first.top);
    } else if (mode === 'visuals') {
      assert.equal(layout.visualCards.length, 2);
      assert.ok(layout.tabs.left >= 0 && layout.tabs.right <= width);
      for (const { bounds, title, pencil, open, edit, remove } of layout.visualCards) {
        assert.ok(bounds.left >= 0 && bounds.right <= width);
        assert.ok(pencil.left - title.right >= 0 && pencil.left - title.right <= 12,
          `Pencil must sit directly after the visual name at ${width}x${height}`);
        assert.equal(pencil.width, 44);
        assert.equal(pencil.height, 44);
        assert.ok(pencil.right < open.left && open.right < bounds.right);
        assert.ok(edit.top >= open.bottom && edit.bottom <= bounds.bottom);
        assert.ok(remove.top >= edit.bottom && remove.right <= bounds.right && remove.bottom <= bounds.bottom);
        assert.ok(remove.height >= 44 && remove.width === edit.width);
        assert.ok(edit.width === open.width && edit.height >= 44 && edit.right < bounds.right);
      }
      const confirmation = layout.deleteConfirmation;
      assert.ok(confirmation.bounds.left >= 0 && confirmation.bounds.right <= width && confirmation.bounds.bottom <= height);
      assert.ok(confirmation.focusOnCancel);
      const { bounds, inputFocused } = layout.visualEditor;
      assert.ok(bounds.left >= 0 && bounds.right <= width && bounds.top >= 0 && bounds.bottom <= height);
      assert.ok(inputFocused);
      const { checked, save, cancel, lastSelectable } = layout.visualCameraEditor;
      assert.deepEqual(checked, ['camera-1', 'camera-2', 'missing-camera']);
      assert.ok(lastSelectable, `The last selected camera is covered at ${width}x${height}`);
      assert.ok(cancel.left >= 0 && cancel.right <= save.left && save.right <= width);
      assert.ok(save.bottom <= height && cancel.bottom <= height);
    } else {
      assert.equal(layout.portrait,String(height > width));
      if (height < width) assert.equal(layout.liveStateColor, 'rgb(242, 244, 246)');
      if (mode === 'single') {
        assert.equal(layout.liveStateText, 'Canal sem sinal');
        assert.ok(!layout.playerChrome.headerControls.includes('cameras-player__back'));
        assert.ok(layout.singleDismissClickable, `X is covered at ${width}x${height}`);
        assert.equal(layout.tiles[0].left, layout.player.left);
        assert.equal(layout.tiles[0].right, layout.player.right);
        assert.deepEqual(layout.movableActions, ['PTZ', 'Áudio', 'Foto', 'Gravações']);
        assert.deepEqual(layout.fixedActions, ['Áudio', 'Foto', 'Gravações']);
        assert.equal(layout.fixedHasPtzPanel, false);
      }
      const expectedTiles = mode === 'single' ? 1 : mode === 'pair' ? 2 : 8;
      assert.equal(layout.tiles.length,expectedTiles);
      assert.equal(layout.savedFrames.length, 1);
      const [{ label, tile, imageLoaded }] = layout.savedFrames;
      assert.ok(imageLoaded);
      if (mode === 'single') assert.ok(label.left >= tile.left && label.right <= tile.right && label.bottom <= tile.bottom);
      else assert.equal(label, null);
      assert.ok(layout.player.width <= width + 1 && layout.player.height <= height + 1);
      const minimumTileHeight = height < 400 ? 40 : 100;
      assert.ok(layout.tiles.every(tile => tile.width > 100 && tile.height > minimumTileHeight
        && tile.left >= 0 && tile.right <= width && tile.top >= 0 && tile.bottom <= height));
      if (mode === 'player') {
        assert.deepEqual(layout.saveVisualConfirmation, { open: true, fits: true, clickable: true });
        assert.equal(layout.skipsInactiveCamera, true);
        assert.equal(layout.restoresInactiveCamera, true);
        assert.equal(layout.keepsVideoFocused, true);
        assert.deepEqual(layout.focused.cover, layout.focused.stage, `Focused camera must cover the whole stage at ${width}x${height}`);
        assertFocusedChrome(layout.focused.chrome, width, height);
        assert.deepEqual(layout.unavailableChannels.map(({ label, offline }) => ({ label, offline })), [
          { label: 'Canal sem sinal', offline: false }, { label: 'OFF-LINE', offline: true },
        ]);
        for (const { tile, ribbon, noSpinner } of layout.unavailableChannels) {
          assert.ok(noSpinner);
          assert.ok(ribbon.left >= tile.left && ribbon.right <= tile.right
            && ribbon.top >= tile.top && ribbon.bottom <= tile.bottom);
        }
        for (const [view, count] of [[layout.seven, 7], [layout.six, 6]]) {
          assert.equal(view.videos.length, count);
          const rows = new Map();
          assert.equal(view.add, null);
          for (const cell of view.videos) {
            rows.set(cell.top, (rows.get(cell.top) ?? 0) + cell.width);
            assert.ok(cell.top >= view.stage.top && cell.bottom <= view.stage.bottom);
          }
          assert.equal(rows.size, height > width ? Math.ceil(count / 2) : 2);
          assert.ok([...rows.values()].every(width => Math.abs(width - view.stage.width) < 2));
        }
        const first = layout.six.videos[0];
        const initial = layout.tiles[0];
        assert.ok(first.width * first.height > initial.width * initial.height);
        for (const view of ['focused', 'individual']) {
          const { stage, videos, add } = layout[view];
          assert.equal(add, null);
          assert.equal(videos.length, 1);
          const [video] = videos;
          assert.ok(Math.abs(video.left - stage.left) < 2 && Math.abs(video.top - stage.top) < 2
            && Math.abs(video.width - stage.width) < 2 && Math.abs(video.height - stage.height) < 2,
          `The camera must fill the stage in ${view} mode at ${width}x${height}: ${JSON.stringify(layout[view])}`);
        }
        assert.equal(layout.restored.videos.length, 8);
        assert.ok(layout.restored.videos.every((video, index) =>
          video.left === layout.tiles[index].left && video.top === layout.tiles[index].top
          && video.width === layout.tiles[index].width && Math.abs(video.height - layout.tiles[index].height) < 2));
      }
      if (mode === 'pair') {
        const [first, second] = layout.tiles;
        if (height > width) {
          assert.ok(Math.abs(first.left - second.left) < 2 && second.top > first.top);
        } else {
          assert.ok(second.left > first.left && Math.abs(first.top - second.top) < 2);
        }
      }
      if (mode === 'single') {
        assert.ok(layout.controls.width > 40 && layout.controls.height > 40);
        assert.ok(layout.drawer.width > 40 && layout.drawer.height > 25);
        assert.ok(layout.drawer.left >= 0 && layout.drawer.right <= width + 1);
        assert.ok(layout.recording.width > 0 && layout.recordingTime.width > 0);
        assert.ok(layout.recordingTime.top >= layout.drawer.top - 1
          && layout.recordingTime.bottom <= layout.drawer.bottom + 1,
        `Recording time is outside the drawer at ${width}x${height}: ${JSON.stringify(layout)}`);
      }
    }
  }
});
