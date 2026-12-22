const TILE_SELECTOR = '.cameras-player__tile';
const DRAG_THRESHOLD = 8;

export function bindCameraGridDrag(grid, { canDrag, insertBefore }) {
  let gesture = null;
  let suppressClick = false;
  const tileAt = target => target.closest(TILE_SELECTOR);
  const destinationAt = event => tileAt(grid.ownerDocument.elementFromPoint(event.clientX, event.clientY) ?? grid);

  function finish() {
    if (!gesture) return;
    const { source, destination } = gesture;
    gesture = null;
    source.removeAttribute('data-drag-source');
    destination?.removeAttribute('data-drop-target');
  }

  grid.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    const source = tileAt(event.target);
    if (!source || event.target.closest('button') || !canDrag()) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, source };
  });
  grid.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    if (!gesture.dragging) {
      if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < DRAG_THRESHOLD) return;
      if (!canDrag()) { finish(); return; }
      gesture.dragging = suppressClick = true;
      gesture.source.setAttribute('data-drag-source', '');
      grid.setPointerCapture?.(event.pointerId);
    }
    event.preventDefault();
    const target = destinationAt(event);
    const destination = target !== gesture.source && grid.contains(target) ? target : null;
    if (destination === gesture.destination) return;
    gesture.destination?.removeAttribute('data-drop-target');
    gesture.destination = destination;
    destination?.setAttribute('data-drop-target', '');
  });
  grid.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const { source, dragging } = gesture;
    const destination = dragging ? destinationAt(event) : null;
    finish();
    if (destination && destination !== source && grid.contains(destination) && canDrag()) insertBefore(source, destination);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    grid.addEventListener(type, event => {
      // A touch pointer may lose its implicit capture on the video as the grid captures it.
      if (type === 'lostpointercapture' && event.target !== grid) return;
      if (gesture?.id === event.pointerId) finish();
    });
  }
  grid.addEventListener('pointerleave', () => {
    if (!gesture?.dragging) finish();
  });
  grid.addEventListener('dragstart', event => {
    if (tileAt(event.target) && canDrag()) event.preventDefault();
  });
  grid.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
}
