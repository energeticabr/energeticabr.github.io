const CAMERA_DATE = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });

export function cameraAddedAtTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;
}

export function compareCameraAddedAt(first, second) {
  return cameraAddedAtTimestamp(second.addedAt) - cameraAddedAtTimestamp(first.addedAt) || 0;
}

export function formatCameraAddedAt(value) {
  const timestamp = cameraAddedAtTimestamp(value);
  if (!Number.isFinite(timestamp)) return 'Data indisponível';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : CAMERA_DATE.format(timestamp);
  return 'Adicionada em ' + day;
}
