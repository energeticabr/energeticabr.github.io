import { Camera, CameraResultType, CameraSource, MediaTypeSelection } from "@capacitor/camera";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { App } from "@capacitor/app";
import { LocalNotifications } from "@capacitor/local-notifications";

import { validateAttachment } from "../chat/file-policy.js";
import { Capacitor, DdaDeviceApproval, DocumentPicker, DocumentScanner, ShareInbox } from "./plugins.js";
import { editDocumentScan } from '../ui/document-scanner.js';
import { jpegOrientation } from './jpeg-orientation.js';

export class NativePermissionError extends Error {
  constructor(message = "Permissão negada pelo iPhone.") {
    super(message);
    this.name = "NativePermissionError";
    this.code = "NATIVE_PERMISSION_DENIED";
  }
}

function isCancellation(error) {
  const code = String(error?.code || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  return code.includes("cancel") || message.includes("cancelled") || message.includes("canceled");
}

function isPluginUnavailable(error) {
  const code = String(error?.code || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  return code.includes("plugin_not_implemented")
    || code.includes("unimplemented")
    || message.includes("plugin is not implemented")
    || message.includes("not implemented on android")
    || message.includes("não está implementado")
    || message.includes("nao esta implementado");
}

function normalizeNativeError(error) {
  if (isCancellation(error)) return null;
  const code = String(error?.code || "").toLowerCase();
  const name = String(error?.name || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  if (["notallowederror", "permissiondeniederror", "securityerror"].includes(name)
    || code.includes("permission") || message.includes("denied") || message.includes("permiss")) {
    return new NativePermissionError();
  }
  return error instanceof Error ? error : new Error("O iPhone não concluiu a operação.");
}

function base64ToBytes(value) {
  const decoded = globalThis.atob(String(value || ""));
  return Uint8Array.from(decoded, character => character.charCodeAt(0));
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(binary);
}

async function blobToBase64(blob) {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

function makeFile(blob, metadata, { FileCtor, randomUUID }) {
  const id = String(metadata.id || randomUUID());
  const type = String(metadata.type || blob.type || "application/octet-stream");
  const name = String(metadata.name || `arquivo-${id}`);
  const file = new FileCtor([blob], name, { type, lastModified: Date.now() });
  Object.defineProperties(file, {
    id: { value: id, enumerable: true },
    sourceId: { value: metadata.sourceId || null, enumerable: true },
    confirmedResult: { value: metadata.confirmedResult || null, enumerable: true },
    proposalDestination: { value: metadata.proposalDestination || null, enumerable: true },
  });
  validateAttachment(file);
  return file;
}

export function createNativePorts({
  camera = Camera,
  documentPicker = DocumentPicker,
  documentScanner = DocumentScanner,
  editScan = file => editDocumentScan(file),
  filesystem = Filesystem,
  shareInbox = ShareInbox,
  share = Share,
  app = App,
  localNotifications = LocalNotifications,
  capacitor = Capacitor,
  notificationApi = globalThis.Notification,
  navigatorRef = globalThis.navigator,
  fetchImpl = globalThis.fetch,
  FileCtor = globalThis.File,
  randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto)
    || (() => `${Date.now()}-${Math.random().toString(16).slice(2)}`),
  cacheDirectory = Directory.Cache,
} = {}) {
  if (typeof FileCtor !== "function") throw new TypeError("O dispositivo não oferece arquivos compatíveis.");

  async function readMediaBlob(media, fallbackType = "image/jpeg") {
    const sources = [media?.webPath, media?.uri, media?.path].filter(Boolean);
    let lastError = null;
    for (const source of sources) {
      try {
        const response = await fetchImpl(source);
        if (!response.ok) throw new Error("Não foi possível ler a mídia selecionada.");
        const blob = await response.blob();
        return !blob.type || blob.type === 'application/octet-stream'
          ? blob.slice(0, blob.size, `image/${mediaFormat(media, blob)}`) : blob;
      } catch (error) {
        lastError = error;
      }
    }
    const path = media?.path || media?.uri;
    if (path) {
      try {
        const contents = await filesystem.readFile({ path });
        return dataToBlob(contents.data, `image/${mediaFormat(media, null, fallbackType.split('/').at(-1))}`);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Não foi possível ler a mídia selecionada.");
  }

  function mediaFormat(media, blob, fallback = "jpeg") {
    const mimeFormat = String(blob?.type || '').split(';', 1)[0].toLowerCase().match(/^image\/([a-z0-9]+)$/)?.[1];
    const pathFormat = String(media?.uri || media?.path || media?.webPath || '').split(/[?#]/, 1)[0].match(/\.([a-z0-9]+)$/i)?.[1];
    const format = String(mimeFormat || media?.metadata?.format || media?.format || pathFormat || fallback)
      .toLowerCase().replace(/^\./, '');
    return format === 'jpg' ? 'jpeg' : format;
  }

  async function capturePhoto() {
    try {
      const photo = typeof camera.takePhoto === "function"
        ? await camera.takePhoto({ quality: 85, correctOrientation: true, saveToGallery: false })
        : await camera.getPhoto({
          quality: 85,
          resultType: CameraResultType.Uri,
          source: CameraSource.Camera,
          correctOrientation: true,
          saveToGallery: false,
        });
      const blob = await readMediaBlob(photo);
      const id = String(randomUUID());
      const format = mediaFormat(photo, blob);
      return [makeFile(blob, {
        id,
        name: `foto-${id}.${format}`,
        type: blob.type || `image/${format}`,
      }, { FileCtor, randomUUID })];
    } catch (error) {
      const normalized = normalizeNativeError(error);
      if (!normalized) return [];
      throw normalized;
    }
  }

  async function scanDocument() {
    let result;
    try {
      result = await documentScanner.scan();
    } catch (error) {
      if (isPluginUnavailable(error) || error?.code === 'SCAN_UNSUPPORTED') {
        const [photo] = await capturePhoto();
        if (!photo) return [];
        const edited = await editScan(photo);
        if (edited) validateAttachment(edited);
        return edited ? [edited] : [];
      }
      const normalized = normalizeNativeError(error);
      if (!normalized) return [];
      throw normalized;
    }
    try {
      const items = result?.items || [];
      if (!Array.isArray(items) || items.length > 20) throw new Error('Escaneie no máximo 20 páginas por vez.');
      let total = 0;
      for (const item of items) {
        validateAttachment(item);
        if (item.type !== 'image/jpeg' || !item.uri) throw new Error('O scanner devolveu uma página inválida.');
        total += item.size;
      }
      if (total > 60_000_000) throw new Error('O documento escaneado ultrapassa o limite de 60 MB.');
      const files = [];
      for (const item of items) {
        const contents = await filesystem.readFile({ path: item.uri });
        const blob = await dataToBlob(contents.data, 'image/jpeg');
        if (blob.size !== item.size) throw new Error('Não foi possível ler a página completa do scanner.');
        files.push(makeFile(blob, item, {FileCtor, randomUUID}));
      }
      if (files.length > 1) {
        // A native scanner check ends one document, not a batch of loose photos.
        // Build before returning anything so errors cannot enqueue partial pages.
        let bytes;
        try {
          const { PDFDocument, pushGraphicsState, concatTransformationMatrix, popGraphicsState } = await import('pdf-lib');
          const pdf = await PDFDocument.create();
          for (const file of files) {
            const jpeg = new Uint8Array(await file.arrayBuffer()), orientation = jpegOrientation(jpeg);
            const image = await pdf.embedJpg(jpeg), swap = orientation >= 5;
            const scale = 595.28 / (swap ? image.height : image.width);
            const width = image.width * scale, height = image.height * scale;
            const page = pdf.addPage(swap ? [height, width] : [width, height]);
            // EXIF rotations/reflections are PDF transforms: keep the JPEG intact.
            const matrix = {
              2: [-1, 0, 0, 1, width, 0], 3: [-1, 0, 0, -1, width, height], 4: [1, 0, 0, -1, 0, height],
              5: [0, -1, -1, 0, height, width], 6: [0, -1, 1, 0, 0, width],
              7: [0, 1, 1, 0, 0, 0], 8: [0, 1, -1, 0, height, 0],
            }[orientation];
            if (matrix) page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));
            page.drawImage(image, { x: 0, y: 0, width, height });
            if (matrix) page.pushOperators(popGraphicsState());
          }
          bytes = await pdf.save();
        } catch (cause) {
          throw new Error('Não foi possível gerar o PDF do escaneamento. Tente escanear novamente.', { cause });
        }
        const id = String(randomUUID());
        return [makeFile(new Blob([bytes], { type: 'application/pdf' }), {
          id, name: `documento-${id}.pdf`, type: 'application/pdf',
        }, { FileCtor, randomUUID })];
      }
      return files;
    } finally {
      // Only the native scanner may resolve its opaque session token into a path.
      if (result?.id) await documentScanner.release({ id: result.id }).catch(() => {});
    }
  }

  async function requestMicrophonePermission() {
    const getUserMedia = navigatorRef?.mediaDevices?.getUserMedia;
    if (typeof getUserMedia !== "function") return true;
    try {
      const stream = await getUserMedia.call(navigatorRef.mediaDevices, { audio: true });
      for (const track of stream?.getTracks?.() || []) track.stop?.();
      return true;
    } catch (error) {
      const normalized = normalizeNativeError(error);
      if (!normalized) return false;
      throw normalized;
    }
  }

  async function dataToBlob(data, type) {
    if (data instanceof Blob) return data;
    if (data?.blob instanceof Blob) return data.blob;
    return new Blob([base64ToBytes(data)], { type });
  }

  async function pickDocuments() {
    try {
      const result = await documentPicker.pick({ multiple: true });
      const files = [];
      for (const item of result?.items || []) {
        validateAttachment({ name: item.name, size: item.size, type: item.type });
        const contents = item.data
          ? { data: item.data }
          : await filesystem.readFile({ path: item.uri });
        const blob = await dataToBlob(contents.data, item.type || "application/octet-stream");
        files.push(makeFile(blob, {
          id: item.id || randomUUID(),
          name: item.name,
          type: item.type,
        }, { FileCtor, randomUUID }));
      }
      return files;
    } catch (error) {
      const normalized = normalizeNativeError(error);
      if (!normalized) return [];
      throw normalized;
    }
  }

  async function pickPhotos() {
    try {
      const result = typeof camera.chooseFromGallery === "function"
        ? await camera.chooseFromGallery({
          mediaType: MediaTypeSelection.Photo,
          allowMultipleSelection: true,
          limit: 20,
          quality: 85,
          correctOrientation: true,
        })
        : await camera.pickImages({ quality: 85, correctOrientation: true, limit: 20 });
      const files = [];
      const items = result?.results || result?.photos || [];
      for (const item of items) {
        const blob = await readMediaBlob(item);
        const id = String(randomUUID());
        const format = mediaFormat(item, blob);
        files.push(makeFile(blob, {
          id,
          name: `foto-${id}.${format}`,
          type: blob.type || `image/${format}`,
        }, { FileCtor, randomUUID }));
      }
      return files;
    } catch (error) {
      const normalized = normalizeNativeError(error);
      if (!normalized) return [];
      throw normalized;
    }
  }

  async function importSharedItems() {
    let result;
    try {
      result = await shareInbox.list();
    } catch (error) {
      // Older Android builds did not ship the optional share inbox plugin.
      // Treat an unavailable inbox as empty so login and in-app file picking
      // remain usable while the native bridge is being updated.
      if (isPluginUnavailable(error)) return [];
      throw error;
    }
    const files = [];
    for (const item of result?.items || []) {
      // The extension stages bytes before the user presses Add. Do not submit
      // an unapproved selection just because the containing app became active.
      if (item.state === "staged") continue;
      validateAttachment({ name: item.name, size: item.size, type: item.type });
      const contents = await shareInbox.read({ id: item.id });
      const blob = await dataToBlob(contents.data, item.type || "application/octet-stream");
      files.push(makeFile(blob, {
        id: item.id,
        sourceId: item.id,
        name: item.name,
        type: item.type,
        confirmedResult: item.confirmedResult,
        proposalDestination: item.proposalDestination,
      }, { FileCtor, randomUUID }));
    }
    return files;
  }

  async function discardSharedItem(id) {
    if (!String(id || "").trim()) throw new Error("Identificador compartilhado inválido.");
    try {
      await shareInbox.remove({ id: String(id) });
    } catch (error) {
      if (isPluginUnavailable(error)) return false;
      throw error;
    }
  }

  async function exportMedia(blob, fileName, { download = false, signal } = {}) {
    const safeName = String(fileName || "arquivo")
      .replace(/[\\/:*?"<>|\r\n]/g, "-")
      .slice(0, 180);
    if (signal?.aborted) return null;
    const data = await blobToBase64(blob);
    if (signal?.aborted) return null;
    const path = `shared/${randomUUID()}/${safeName}`;
    const written = await filesystem.writeFile({
      path,
      data,
      directory: cacheDirectory,
      recursive: true,
    });
    if (download) {
      try {
        if (signal?.aborted) return null;
        const result = await documentPicker.savePdf({ uri: written.uri });
        return result?.saved === true ? "downloaded" : null;
      } finally {
        try { await filesystem.deleteFile({ path, directory: cacheDirectory }); }
        catch { /* The temporary file remains in the app cache. */ }
      }
    }
    try {
      await share.share({ title: safeName, files: [written.uri] });
    } catch (error) {
      if (isCancellation(error)) return null;
      throw error;
    }
    return written.uri;
  }

  const flowReminderId = 74501;
  const provisionReminderId = 74502;
  const attachmentReminderId = 74503;

  async function scheduleFlowReminder({ title = "", body = "", delayMs = 300_000 } = {}) {
    if (typeof localNotifications?.schedule !== "function") return false;
    try {
      const checked = typeof localNotifications.checkPermissions === "function"
        ? await localNotifications.checkPermissions()
        : { display: "granted" };
      const permissions = checked?.display === "prompt"
        && typeof localNotifications.requestPermissions === "function"
        ? await localNotifications.requestPermissions()
        : checked;
      if (permissions?.display && permissions.display !== "granted") return false;
      await localNotifications.cancel({ notifications: [{ id: flowReminderId }] }).catch(() => {});
      await localNotifications.schedule({
        notifications: [{
          id: flowReminderId,
          title: String(title || "Energético"),
          body: String(body || "O fluxo está aguardando finalização."),
          schedule: { at: new Date(Date.now() + Math.max(1_000, Number(delayMs) || 300_000)) },
          extra: { kind: "active-flow-reminder" },
        }],
      });
      return true;
    } catch {
      return false;
    }
  }

  async function cancelFlowReminder() {
    if (typeof localNotifications?.cancel !== "function") return false;
    try {
      await localNotifications.cancel({ notifications: [{ id: flowReminderId }] });
      return true;
    } catch {
      return false;
    }
  }

  async function scheduleProvisionReminder({ title = "Energético", body = "Há provisões de pagamento vencidas ou com vencimento em até 2 dias.", delayMs = 7_200_000 } = {}) {
    if (typeof localNotifications?.schedule !== "function") return false;
    try {
      const checked = typeof localNotifications.checkPermissions === "function"
        ? await localNotifications.checkPermissions()
        : { display: "granted" };
      const permissions = checked?.display === "prompt"
        && typeof localNotifications.requestPermissions === "function"
        ? await localNotifications.requestPermissions()
        : checked;
      if (permissions?.display && permissions.display !== "granted") return false;
      await localNotifications.cancel({ notifications: [{ id: provisionReminderId }] }).catch(() => {});
      await localNotifications.schedule({
        notifications: [{
          id: provisionReminderId,
          title: String(title || "Energético"),
          body: String(body || "Há provisões de pagamento pendentes."),
          schedule: { at: new Date(Date.now() + Math.max(1_000, Number(delayMs) || 7_200_000)) },
          extra: { kind: "pending-provision-reminder" },
        }],
      });
      return true;
    } catch {
      return false;
    }
  }

  async function cancelProvisionReminder() {
    if (typeof localNotifications?.cancel !== "function") return false;
    try {
      await localNotifications.cancel({ notifications: [{ id: provisionReminderId }] });
      return true;
    } catch {
      return false;
    }
  }

  async function scheduleAttachmentReminder({
    title = "Energético",
    body = "Anexo recebido há 5 minutos sem postagem",
    delayMs = 300_000,
  } = {}) {
    if (typeof localNotifications?.schedule !== "function") return false;
    try {
      const checked = typeof localNotifications.checkPermissions === "function"
        ? await localNotifications.checkPermissions()
        : { display: "granted" };
      const permissions = checked?.display === "prompt"
        && typeof localNotifications.requestPermissions === "function"
        ? await localNotifications.requestPermissions()
        : checked;
      if (permissions?.display && permissions.display !== "granted") return false;
      await localNotifications.cancel({ notifications: [{ id: attachmentReminderId }] }).catch(() => {});
      await localNotifications.schedule({
        notifications: [{
          id: attachmentReminderId,
          title: String(title || "Energético"),
          body: String(body || "Anexo recebido há 5 minutos sem postagem"),
          schedule: { at: new Date(Date.now() + Math.max(1_000, Number(delayMs) || 300_000)) },
          extra: { kind: "attachment-without-posting" },
        }],
      });
      return true;
    } catch {
      return false;
    }
  }

  async function cancelAttachmentReminder() {
    if (typeof localNotifications?.cancel !== "function") return false;
    try {
      await localNotifications.cancel({ notifications: [{ id: attachmentReminderId }] });
      return true;
    } catch {
      return false;
    }
  }

  async function requestCameraStatusNotificationPermission() {
    try {
      if (capacitor?.isNativePlatform?.()) {
        if (typeof localNotifications?.checkPermissions !== "function"
          || typeof localNotifications?.requestPermissions !== "function") return false;
        const checked = await localNotifications.checkPermissions();
        if (checked?.display === "granted") return true;
        if (checked?.display === "denied") return false;
        const requested = await localNotifications.requestPermissions();
        return requested?.display === "granted";
      }
      if (typeof notificationApi !== "function") return false;
      if (notificationApi.permission === "granted") return true;
      if (notificationApi.permission === "denied" || typeof notificationApi.requestPermission !== "function") return false;
      return await notificationApi.requestPermission() === "granted";
    } catch { return false; }
  }

  async function notifyCameraStatus(event, { signal, isCurrent } = {}) {
    if (signal?.aborted || (typeof isCurrent === "function" && !isCurrent())
      || !event || (event.status !== "offline" && event.status !== "online")) return false;
    const label = String(event.label || "Câmera").trim().slice(0, 120) || "Câmera";
    const changedAt = new Date(event.changedAt);
    if (!Number.isFinite(changedAt.getTime())) return false;
    const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(changedAt);
    const offline = event.status === "offline";
    const title = offline ? "Câmera off-line" : "Câmera on-line";
    const body = offline ? `${label} ficou off-line às ${time}.` : `${label} voltou a ficar on-line às ${time}.`;
    try {
      if (capacitor?.isNativePlatform?.()) {
        if (typeof localNotifications?.schedule !== "function") return false;
        const permissions = await localNotifications.checkPermissions?.();
        if (permissions?.display && permissions.display !== "granted") return false;
        if (signal?.aborted || (typeof isCurrent === "function" && !isCurrent())) return false;
        const id = 2_000_000_000 + (Number(event.id) % 147_483_647);
        await localNotifications.schedule({ notifications: [{
          id,
          title,
          body,
          extra: { kind: "camera-status", eventId: Number(event.id), channelId: event.channelId },
        }] });
        return true;
      }
      if (typeof notificationApi !== "function" || notificationApi.permission !== "granted") return false;
      if (signal?.aborted || (typeof isCurrent === "function" && !isCurrent())) return false;
      new notificationApi(title, { body, tag: `energetico-camera-status-${event.id}` });
      return true;
    } catch { return false; }
  }

  return Object.freeze({
    ddaDeviceApproval: capacitor?.isNativePlatform?.() ? DdaDeviceApproval : undefined,
    async onResume(handler, onBackground) {
      const listener = await app.addListener("appStateChange", event => {
        if (event.isActive) return handler();
        return onBackground?.();
      });
      return () => listener.remove();
    },
    async onReportBack(handler) {
      const listener = await app.addListener("backButton", event => {
        if (!handler() && event.canGoBack) globalThis.history?.back();
      });
      return () => { void listener.remove().catch(() => {}); };
    },
    capturePhoto,
    scanDocument,
    requestMicrophonePermission,
    pickPhotos,
    pickDocuments,
    importSharedItems,
    setProposalShareDestination: destination => shareInbox.setProposalDestination({ destination:destination ? JSON.stringify(destination) : null }),
    discardSharedItem,
    exportMedia,
    scheduleFlowReminder,
    cancelFlowReminder,
    scheduleProvisionReminder,
    cancelProvisionReminder,
    scheduleAttachmentReminder,
    cancelAttachmentReminder,
    requestCameraStatusNotificationPermission,
    notifyCameraStatus,
  });
}
