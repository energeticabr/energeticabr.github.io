let nextSession = 0;
const PINCH_THRESHOLD = 1.12;

export function bindPowerBiPinch(report, controls, changeZoom) {
  const win = report.ownerDocument.defaultView;
  const session = `${Date.now()}-${++nextSession}`;
  let startDistance = 0;
  let scale = 1;
  let wheelDelta = 0;
  let wheelTimer;
  let stopped = false;
  let stopNative = () => {};

  function finishPinch(finalScale) {
    if (stopped || !Number.isFinite(finalScale) || finalScale < 0) return;
    if (finalScale >= PINCH_THRESHOLD) void changeZoom("in");
    if (finalScale <= 1 / PINCH_THRESHOLD) void changeZoom("out");
  }

  function distance(touches) {
    const [first, second] = Array.from(touches);
    return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
  }

  function start(event) {
    const touches = Array.from(event.touches);
    startDistance = 0;
    if (touches.length !== 2 || !touches.every(touch => controls.contains(touch.target))) return;
    event.preventDefault();
    startDistance = distance(touches);
    scale = 1;
  }

  function move(event) {
    if (!startDistance || event.touches.length !== 2) return;
    event.preventDefault();
    scale = distance(event.touches) / startDistance;
  }

  function cancel() {
    startDistance = 0;
  }

  function end(event) {
    if (!startDistance) return;
    event.preventDefault();
    cancel();
    finishPinch(scale);
  }

  function wheel(event) {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    wheelDelta += event.deltaY;
    win.clearTimeout(wheelTimer);
    wheelTimer = win.setTimeout(() => {
      if (wheelDelta) void changeZoom(wheelDelta < 0 ? "in" : "out");
      wheelDelta = 0;
    }, 160);
  }

  // The web app owns this strip. Touches inside Microsoft's iframe stay
  // inside that frame and are observed by the native host where available.
  const listeners = { touchstart: start, touchmove: move, touchend: end, touchcancel: cancel, wheel };
  for (const [event, listener] of Object.entries(listeners)) {
    controls.addEventListener(event, listener, { passive: false });
  }

  async function startNative() {
    if (!win.Capacitor?.isPluginAvailable?.("PowerBiPinch")) return;
    const { PowerBiPinch } = await import("../native/plugins.js");
    if (stopped) return;
    const listener = await PowerBiPinch.addListener("pinch", event => {
      if (event.session === session) finishPinch(event.scale);
    });
    if (stopped) {
      await listener.remove();
      return;
    }

    let lastRegion = "";
    function updateRegion() {
      if (stopped) return;
      const { left, top, right, bottom } = report.getBoundingClientRect();
      const width = win.innerWidth;
      if (!width || right <= left || bottom <= top) return;
      const edges = [left, top, right, bottom].map(edge => edge / width);
      const region = edges.join(",");
      if (region === lastRegion) return;
      lastRegion = region;
      void PowerBiPinch.setRegion({ session, edges }).catch(() => {});
    }
    const observer = new win.ResizeObserver(updateRegion);
    observer.observe(report);
    win.addEventListener("resize", updateRegion);
    stopNative = () => {
      observer.disconnect();
      win.removeEventListener("resize", updateRegion);
      void PowerBiPinch.clearRegion({ session }).catch(() => {});
      void listener.remove().catch(() => {});
    };
    updateRegion();
  }

  void startNative().catch(() => { /* The zoom buttons remain available. */ });
  return () => {
    stopped = true;
    win.clearTimeout(wheelTimer);
    stopNative();
    for (const [event, listener] of Object.entries(listeners)) {
      controls.removeEventListener(event, listener);
    }
  };
}
