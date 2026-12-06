const STACKED_ASPECT = 8 / 9;
const MIN_LENS_WIDTH = 0.75;
const MAX_PREVIEW_WIDTH = 960;
const FRAME_INTERVAL = 60;

function splitLayout(width, height, tileWidth, tileHeight, pixelRatio) {
  if (!tileWidth || !tileHeight) return null;
  const originalAspect = width / height;

  const tileAspect = tileWidth / tileHeight;
  const lensHeight = height / 2;
  const cropWidth = Math.max(width * MIN_LENS_WIDTH, Math.min(width, tileAspect * lensHeight / 2));
  const splitAspect = 2 * cropWidth / lensHeight;
  const originalCoverage = Math.min(tileAspect / originalAspect, originalAspect / tileAspect);
  const splitCoverage = Math.min(tileAspect / splitAspect, splitAspect / tileAspect);
  if (splitCoverage < originalCoverage * 1.08) return null;

  const outputWidth = Math.max(1, Math.floor(Math.min(cropWidth, MAX_PREVIEW_WIDTH / 2, tileWidth * pixelRatio / 2)));
  return {
    cropLeft: (width - cropWidth) / 2, cropWidth, lensHeight,
    outputWidth, outputHeight: Math.max(1, Math.round(outputWidth * lensHeight / cropWidth)),
  };
}

export function bindStackedCameraPreview(tile, video, savedFrame, savedImage) {
  const documentRef = tile.ownerDocument;
  const windowRef = documentRef.defaultView;
  const canSplit = windowRef.ResizeObserver && video.requestVideoFrameCallback && video.cancelVideoFrameCallback;

  let enabled = true;
  let canvas, context;
  let pendingFrame = null;

  function cancelFrame() {
    if (pendingFrame !== null) video.cancelVideoFrameCallback(pendingFrame);
    pendingFrame = null;
  }

  function contextLost() {
    cancelFrame();
    canvas.hidden = true;
  }

  function refresh() {
    cancelFrame();
    const usingSavedImage = !savedFrame.hidden;
    const width = usingSavedImage ? savedImage.naturalWidth : video.videoWidth;
    const height = usingSavedImage ? savedImage.naturalHeight : video.videoHeight;
    const ready = usingSavedImage ? savedImage.complete : video.readyState >= 2;
    // Keep both views in frame when an 8:9 stream cannot be split.
    const stacked = Math.abs(width / height - STACKED_ASPECT) <= 0.015;
    tile.toggleAttribute('data-stacked-source', stacked);
    const layout = canSplit && enabled && ready && stacked
      ? splitLayout(width, height, tile.clientWidth, tile.clientHeight, windowRef.devicePixelRatio || 1) : null;
    if (!layout) {
      if (canvas) canvas.hidden = true;
      return;
    }
    if (!canvas) {
      canvas = documentRef.createElement('canvas');
      canvas.className = 'cameras-player__stacked-preview';
      canvas.hidden = true;
      canvas.setAttribute('aria-hidden', 'true');
      context = canvas.getContext('2d', { alpha: false });
      canvas.addEventListener('contextlost', contextLost);
      canvas.addEventListener('contextrestored', refresh);
      tile.append(canvas);
    }
    if (!context) return;
    if (context.isContextLost?.()) {
      contextLost();
      return;
    }

    const { cropLeft, cropWidth, lensHeight, outputWidth, outputHeight } = layout;
    if (canvas.width !== outputWidth * 2) canvas.width = outputWidth * 2;
    if (canvas.height !== outputHeight) canvas.height = outputHeight;
    const source = usingSavedImage ? savedImage : video;
    function draw() {
      try {
        context.drawImage(source, cropLeft, 0, cropWidth, lensHeight, 0, 0, outputWidth, outputHeight);
        context.drawImage(source, cropLeft, lensHeight, cropWidth, lensHeight, outputWidth, 0, outputWidth, outputHeight);
        canvas.hidden = false;
      } catch {
        canvas.hidden = true;
      }
    }
    draw();
    if (usingSavedImage || video.paused) return;

    let previousFrameAt = -Infinity;
    function nextFrame(now) {
      pendingFrame = null;
      if (context.isContextLost?.()) {
        contextLost();
        return;
      }
      if (now - previousFrameAt >= FRAME_INTERVAL) {
        draw();
        previousFrameAt = now;
      }
      pendingFrame = video.requestVideoFrameCallback(nextFrame);
    }
    pendingFrame = video.requestVideoFrameCallback(nextFrame);
  }

  const mediaEvents = ['loadedmetadata', 'loadeddata', 'playing', 'pause', 'resize', 'emptied'];
  for (const event of mediaEvents) video.addEventListener(event, refresh);
  savedImage.addEventListener('load', refresh);
  const observer = canSplit ? new windowRef.ResizeObserver(refresh) : null;
  observer?.observe(tile);
  refresh();
  return {
    refresh,
    setEnabled(value) {
      if (enabled === value) return;
      enabled = value;
      refresh();
    },
    destroy() {
      cancelFrame();
      observer?.disconnect();
      for (const event of mediaEvents) video.removeEventListener(event, refresh);
      savedImage.removeEventListener('load', refresh);
      canvas?.removeEventListener('contextlost', contextLost);
      canvas?.removeEventListener('contextrestored', refresh);
      canvas?.remove();
    },
  };
}
