const positionOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 };

export const locatedSignatureFileName = "assinatura-desenhada-localizada.png";

export async function captureSignatureLocation({
  runtime = globalThis.Capacitor,
  navigatorRef = globalThis.navigator,
} = {}) {
  const capturedAt = new Date().toISOString();
  let position;
  if (runtime?.isNativePlatform?.()) {
    const { Geolocation } = await import("@capacitor/geolocation");
    position = await Geolocation.getCurrentPosition(positionOptions);
  } else {
    position = await new Promise((resolve, reject) => {
      navigatorRef.geolocation.getCurrentPosition(resolve, reject, positionOptions);
    });
  }
  const { latitude, longitude, accuracy } = position.coords;
  if (![latitude, longitude, accuracy, position.timestamp].every(Number.isFinite)
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0
    || Math.abs(Date.now() - position.timestamp) > 60_000) {
    throw new Error("O aparelho não retornou uma localização atual.");
  }
  return { capturedAt, location: { latitude, longitude, accuracy, measuredAt: new Date(position.timestamp).toISOString() } };
}
