let nextSession = 0;
export function bindPowerBiPinch(report, controls, beginPinch) {
  const win = report.ownerDocument.defaultView;
  const session = `${Date.now()}-${++nextSession}`;
  let startDistance = 0;
  let touchGesture = null;
  let nativeGesture = null;
  let wheelGesture = null;
  let wheelLogScale = 0;
  let wheelTimer;
  let stopped = false;
  let stopNative = () => {};

  function distance(touches) {
    const [first, second] = Array.from(touches);
    return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
  }

  function start(event) {
    const touches = Array.from(event.touches);
    cancel();
    if (touches.length !== 2 || !touches.every(touch => controls.contains(touch.target))) return;
    event.preventDefault();
    startDistance = distance(touches);
    if (startDistance > 0) touchGesture = beginPinch();
  }

  function move(event) {
    if (!touchGesture) return;
    if (event.touches.length !== 2) {
      cancel();
      return;
    }
    event.preventDefault();
    touchGesture.update(distance(event.touches) / startDistance);
  }

  function cancel() {
    touchGesture?.cancel();
    touchGesture = null;
  }

  function end(event) {
    if (!touchGesture) return;
    event.preventDefault();
    const finalTouches = [...Array.from(event.touches), ...Array.from(event.changedTouches ?? [])];
    if (finalTouches.length === 2) touchGesture.update(distance(finalTouches) / startDistance);
    touchGesture.finish();
    touchGesture = null;
  }

  function wheel(event) {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    if (!wheelGesture) {
      wheelGesture = beginPinch();
      wheelLogScale = 0;
      if (!wheelGesture) return;
    }
    const deltaInPixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? win.innerHeight : 1);
    wheelLogScale = Math.max(-4, Math.min(4, wheelLogScale - deltaInPixels / 110));
    wheelGesture.update(Math.exp(wheelLogScale));
    win.clearTimeout(wheelTimer);
    wheelTimer = win.setTimeout(() => {
      wheelGesture?.finish();
      wheelGesture = null;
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
      if (stopped || event.session !== session) return;
      if (event.phase === "start") {
        nativeGesture?.cancel();
        nativeGesture = beginPinch();
      }
      if (event.phase === "cancel") {
        nativeGesture?.cancel();
        nativeGesture = null;
        return;
      }
      nativeGesture?.update(event.scale);
      if (event.phase === "end") {
        nativeGesture?.finish();
        nativeGesture = null;
      }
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
      nativeGesture?.cancel();
      nativeGesture = null;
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
    cancel();
    wheelGesture?.cancel();
    nativeGesture?.cancel();
    stopNative();
    for (const [event, listener] of Object.entries(listeners)) {
      controls.removeEventListener(event, listener);
    }
  };
}
