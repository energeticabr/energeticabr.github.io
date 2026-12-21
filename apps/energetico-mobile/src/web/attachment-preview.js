import { createPinchZoom } from "./pinch-zoom.js";
import { createLoadingIndicator, updateLoadingIndicator } from "../ui/loading-indicator.js";
import { beginLoadingTask } from "../ui/loading-task.js";

let nextPreviewId = 0;
const compactReportPdfLocations = new Map([
  ['dda-report-pdf', 'no relatório DDA'],
  ['nfe-report-pdf', 'no relatório de notas fiscais'],
  ['payslip-report-pdf', 'no relatório de holerites'],
  ['compact-report-pdf', 'no relatório'],
  ['contractor-report-pdf', 'no relatório de contratos'],
  ['provision-report-pdf', 'no relatório de provisões'],
]);

function previewKind(blob, fileName) {
  const type = String(blob.type || "").toLowerCase().split(";")[0];
  const extension = fileName.toLowerCase().split(".").at(-1);
  if (["html", "htm", "svg", "svgz", "xml"].includes(extension) || /html|svg|xml/.test(type)) return "unsupported";
  if (type === "application/pdf" || extension === "pdf") return "pdf";
  if (/^image\/(jpeg|jpg|pjpeg|png|gif|webp|avif|heic|heif|bmp|tiff)$/.test(type)
    || ["jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp", "tif", "tiff"].includes(extension)) return "image";
  if (/^video\//.test(type)
    || ["mp4", "mov", "m4v", "webm", "ogv", "avi", "mkv", "3gp"].includes(extension)) return "video";
  if (/^audio\//.test(type)
    || ["mp3", "m4a", "wav", "ogg", "oga", "aac", "flac"].includes(extension)) return "audio";
  if (["text/plain", "text/csv", "application/json"].includes(type) || ["txt", "csv", "json"].includes(extension)) return "text";
  return "unsupported";
}

async function hasJpegHeader(blob) {
  const bytes = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
  return bytes.length === 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function desktopBrowserCanEmbedPdf(documentRef, navigatorRef) {
  const userAgent = String(navigatorRef?.userAgent || "");
  if (!documentRef?.createElement || /Android|iPhone|iPad|iPod|jsdom|Node\.js/i.test(userAgent)) return false;
  return /Windows NT|Macintosh|X11|Linux x86_64/i.test(userAgent);
}

async function hasPdfHeader(blob) {
  const bytes = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  return bytes.length === 5
    && bytes[0] === 0x25
    && bytes[1] === 0x50
    && bytes[2] === 0x44
    && bytes[3] === 0x46
    && bytes[4] === 0x2d;
}

/** Owns a dialog outside the chat DOM. open() shows it before any asynchronous work. */
export function createAttachmentPreview({
  documentRef = globalThis.document,
  urlApi = globalThis.URL,
  exportMedia,
  loadPdfPreview = () => import("./pdf-preview.js"),
  readText = blob => blob.text(),
  maxTextBytes = 1_048_576,
  navigatorRef = documentRef?.defaultView?.navigator || globalThis.navigator,
  canEmbedPdf = () => desktopBrowserCanEmbedPdf(documentRef, navigatorRef),
} = {}) {
  const element = (tag, className, text) => {
    const node = documentRef.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const dialog = element("dialog", "attachment-preview-dialog");
  const title = element("h2", "attachment-preview-title");
  title.id = `attachment-preview-title-${++nextPreviewId}`;
  dialog.setAttribute("aria-labelledby", title.id);
  const header = element("header", "attachment-preview-header");
  const closeButton = element("button", "attachment-preview-close", "Fechar");
  closeButton.type = "button";
  closeButton.autofocus = true;
  const appendButton = element("button", "attachment-preview-append", "+");
  appendButton.type = "button";
  appendButton.dataset.previewAction = "append-pages";
  appendButton.setAttribute("aria-label", "Adicionar páginas ao anexo");
  appendButton.setAttribute("aria-haspopup", "menu");
  appendButton.setAttribute("aria-expanded", "false");
  appendButton.hidden = true;
  const appendMenu = element("div", "attachment-preview-append-menu");
  appendMenu.id = `${title.id}-append-menu`;
  appendMenu.setAttribute("role", "menu");
  appendMenu.setAttribute("aria-label", "Adicionar páginas ao anexo");
  appendMenu.hidden = true;
  appendButton.setAttribute("aria-controls", appendMenu.id);
  const appendFilesButton = element("button", "attachment-preview-append-files", "📎 ADICIONAR ANEXOS");
  const appendCameraButton = element("button", "attachment-preview-append-camera", "📷 FOTO/ ESCANEAR");
  for (const [button, mode] of [[appendFilesButton, "files"], [appendCameraButton, "camera"]]) {
    button.type = "button";
    button.dataset.previewAction = `append-${mode}`;
    button.setAttribute("role", "menuitem");
    button.tabIndex = -1;
  }
  appendMenu.append(appendFilesButton, appendCameraButton);
  header.append(title, appendButton, closeButton, appendMenu);
  const content = element("div", "attachment-preview-content");
  const status = element("p", "attachment-preview-status");
  status.setAttribute("role", "status");
  const footer = element("footer", "attachment-preview-footer");
  const reportMeta = element("div", "attachment-preview-report-meta");
  reportMeta.setAttribute("role", "status");
  reportMeta.setAttribute("aria-live", "polite");
  reportMeta.hidden = true;
  const ddaCopyButton = element('button', 'attachment-preview-dda-copy', 'Copiar linha digitável');
  ddaCopyButton.type = 'button';ddaCopyButton.hidden = true;
  ddaCopyButton.dataset.previewAction = 'copy-dda-barcode';
  ddaCopyButton.addEventListener('click', () => { void active?.pdf?.copyDdaPaymentLine?.(); });
  const backButton = element("button", "attachment-preview-back", "Voltar ao chat");
  const addToTrayButton = element("button", "attachment-preview-add-to-tray", "📎 BARRA");
  addToTrayButton.setAttribute("aria-label", "Adicionar este anexo à barra");
  const exportButton = element("button", "attachment-preview-export");
  const signActions = element("div", "attachment-preview-sign-actions");
  const signButton = element("button", "attachment-preview-sign", "✍️ Assinar relatório");
  const stampButton = element("button", "attachment-preview-stamp", "Inserir assinatura de Bernardo");
  signButton.type = stampButton.type = "button";
  signButton.dataset.previewAction = "sign";
  stampButton.dataset.previewAction = "stamp";
  signActions.hidden = signButton.hidden = stampButton.hidden = true;
  signActions.append(signButton, stampButton);
  const addChoice = element("section", "attachment-preview-add-choice");
  addChoice.hidden = true;
  addChoice.setAttribute("role", "group");
  addChoice.setAttribute("aria-label", "Escolher anexos para o novo fluxo");
  const addChoicePrompt = element("p", "attachment-preview-add-choice-prompt");
  const addChoiceActions = element("div", "attachment-preview-add-choice-actions");
  const addAllButton = element("button", "attachment-preview-add-all", "Todos os anexos");
  const addCurrentButton = element("button", "attachment-preview-add-current", "Somente este anexo");
  const cancelAddChoiceButton = element("button", "attachment-preview-add-cancel", "Cancelar");
  addAllButton.type = addCurrentButton.type = cancelAddChoiceButton.type = "button";
  addAllButton.dataset.previewAction = "add-all";
  addCurrentButton.dataset.previewAction = "add-current";
  cancelAddChoiceButton.dataset.previewAction = "cancel-add-choice";
  addChoicePrompt.textContent = "Este registro tem mais de um anexo. Como deseja continuar?";
  addChoiceActions.append(addAllButton, addCurrentButton, cancelAddChoiceButton);
  addChoice.append(addChoicePrompt, addChoiceActions);
  const forwardIcon = documentRef.createElementNS("http://www.w3.org/2000/svg", "svg");
  forwardIcon.setAttribute("viewBox", "0 0 24 24");
  forwardIcon.setAttribute("aria-hidden", "true");
  forwardIcon.setAttribute("focusable", "false");
  forwardIcon.setAttribute("fill", "none");
  forwardIcon.setAttribute("stroke", "currentColor");
  forwardIcon.setAttribute("stroke-width", "2");
  forwardIcon.setAttribute("stroke-linecap", "round");
  forwardIcon.setAttribute("stroke-linejoin", "round");
  const forwardGlyph = documentRef.createElementNS("http://www.w3.org/2000/svg", "path");
  forwardGlyph.setAttribute("d", "M12 15V2m0 0L7.5 6.5M12 2l4.5 4.5M5 10H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1");
  forwardIcon.append(forwardGlyph);
  exportButton.append(forwardIcon, element("span", "", "ENCAMINHAR"));
  backButton.type = addToTrayButton.type = exportButton.type = "button";
  addToTrayButton.dataset.previewAction = "add-to-tray";
  addToTrayButton.hidden = true;
  exportButton.dataset.previewAction = "export";
  const collectionNav = element("div", "attachment-preview-collection-nav");
  const previousButton = element("button", "attachment-preview-collection-previous", "‹ Anterior");
  const collectionStatus = element("span", "attachment-preview-collection-status");
  const nextButton = element("button", "attachment-preview-collection-next", "Próximo ›");
  previousButton.type = nextButton.type = "button";
  previousButton.dataset.previewAction = "previous";
  collectionStatus.dataset.previewAction = "collection-status";
  nextButton.dataset.previewAction = "next";
  collectionNav.append(previousButton, collectionStatus, nextButton);
  footer.append(collectionNav, addChoice, signActions, backButton, ddaCopyButton, addToTrayButton, exportButton, reportMeta);
  dialog.append(header, content, status, footer);
  documentRef.body.append(dialog);
  let active = null;
  let returnFocus = null;
  let destroyed = false;
  let collection = null;
  let addToTrayHandler = null;

  function setAppendMenuOpen(open) {
    appendMenu.hidden = !open;
    appendButton.setAttribute("aria-expanded", String(open));
  }

  function updateAppendControls() {
    const allowed = Boolean(active?.blob && ["pdf", "image"].includes(active.kind) && typeof active.onAppendPages === "function");
    appendButton.hidden = !allowed;
    appendButton.disabled = appendFilesButton.disabled = appendCameraButton.disabled = !allowed || Boolean(active?.append);
    if (appendButton.disabled) setAppendMenuOpen(false);
  }

  // Preview rendering may finish while selection/upload owns the status line.
  // Keep that latest status ready to restore when the operation is cancelled.
  function showPreviewStatus(session, ...nodes) {
    if (active !== session) return;
    session.statusContent = nodes.filter(node => node != null).map(node => typeof node === "string" ? documentRef.createTextNode(node) : node);
    if (!session.appendFeedback) status.replaceChildren(...session.statusContent);
  }

  async function appendPages(mode) {
    const session = active;
    if (appendMenu.hidden || !session?.blob || session.append || typeof session.onAppendPages !== "function" || !["pdf", "image"].includes(session.kind)) return;
    const operation = { abort: new AbortController() };
    session.append = operation;
    session.appendFeedback = true;
    const loader = createLoadingIndicator(documentRef, "Acrescentando páginas…", { compact: true, progress: 0, progressLabel: "Acréscimo de páginas" });
    // Nest the compact loader so the existing full-preview loading overlay
    // does not cover the original image/PDF during an append.
    const feedback = element("span", "attachment-preview-append-feedback");
    feedback.append(loader);
    status.replaceChildren(feedback);
    status.setAttribute("aria-busy", "true");
    updateAppendControls();
    const isCurrent = () => active === session && session.append === operation && !operation.abort.signal.aborted;
    const progress = beginLoadingTask(loader, { signal: operation.abort.signal, isCurrent });
    progress.prepared();
    const restoreStatus = () => {
      session.appendFeedback = false;
      status.replaceChildren(...session.statusContent);
    };
    try {
      const result = await session.onAppendPages(mode, {
        blob: session.blob,
        fileName: session.fileName,
        signal: operation.abort.signal,
        onProgress: value => {
          if (!isCurrent()) return;
          const percent = typeof value === "number" ? value : value?.percent;
          progress.report({ percent });
        },
      });
      if (!isCurrent()) return;
      if (result == null) {
        restoreStatus();
        return;
      }
      const replacementName = String(result.fileName || "arquivo.pdf");
      if (!result.blob || typeof result.blob.slice !== "function" || typeof result.blob.arrayBuffer !== "function" || previewKind(result.blob, replacementName) !== "pdf") {
        throw new Error("O resultado precisa ser um PDF válido.");
      }
      progress.acquired();
      const onClose = session.onClose;
      // Transfer dialog ownership; replacing its content is not a close.
      session.onClose = undefined;
      await openOne(result.blob, replacementName, {
        onClose, onAppendPages: session.onAppendPages, onSign: session.onSign, onStamp: session.onStamp, layout: session.layout,
      });
    } catch (error) {
      if (!isCurrent()) return;
      if (error?.name === "AbortError") restoreStatus();
      else if (error?.code === "ATTACHMENT_PREVIEW_STALE") {
        session.onAppendPages = undefined;
        status.textContent = error.message;
      }
      else status.textContent = `Não foi possível acrescentar páginas. ${error?.message || ""} Tente novamente no botão +.`;
    } finally {
      progress.stop();
      if (active === session && session.append === operation) {
        session.append = null;
        status.removeAttribute("aria-busy");
        updateAppendControls();
        (appendButton.hidden ? closeButton : appendButton).focus({ preventScroll: true });
      }
    }
  }

  appendButton.addEventListener("click", () => {
    if (appendButton.hidden || appendButton.disabled) return;
    setAppendMenuOpen(appendMenu.hidden);
    if (!appendMenu.hidden) appendFilesButton.focus({ preventScroll: true });
  });
  appendButton.addEventListener("keydown", event => {
    if (appendButton.hidden || appendButton.disabled || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    setAppendMenuOpen(true);
    (event.key === "ArrowUp" ? appendCameraButton : appendFilesButton).focus({ preventScroll: true });
  });
  appendMenu.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setAppendMenuOpen(false);
      appendButton.focus({ preventScroll: true });
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? appendFilesButton : event.key === "End" ? appendCameraButton
        : documentRef.activeElement === appendFilesButton ? appendCameraButton : appendFilesButton;
      next.focus({ preventScroll: true });
    } else if (event.key === "Tab") setAppendMenuOpen(false);
  });
  appendFilesButton.addEventListener("click", () => { void appendPages("files"); });
  appendCameraButton.addEventListener("click", () => { void appendPages("camera"); });
  dialog.addEventListener("click", event => {
    if (event.target !== appendButton && !appendMenu.contains(event.target)) setAppendMenuOpen(false);
  });

  function updateCollectionNavigation() {
    const hasCollection = Boolean(collection?.items?.length);
    collectionNav.hidden = !hasCollection || (compactReportPdfLocations.has(collection.layout) && collection.items.length === 1);
    if (!hasCollection) return;
    const last = collection.items.length - 1;
    previousButton.disabled = collection.index <= 0;
    nextButton.disabled = collection.index >= last;
    const previousLabel = collection.items[collection.index - 1]?.label;
    const nextLabel = collection.items[collection.index + 1]?.label;
    if (previousLabel) previousButton.textContent = `‹ ${previousLabel}`;
    if (nextLabel) nextButton.textContent = `${nextLabel} ›`;
    collectionStatus.textContent = `${collection.index + 1} de ${collection.items.length}`;
  }

  function selectedAttachments(session, includeAll) {
    const available = collection?.items?.length
      ? collection.items
      : [{ source: session.blob, fileName: session.fileName }];
    const indexes = includeAll
      ? available.map((_item, index) => index)
      : [collection?.items?.length ? collection.index : 0];
    return indexes.map(index => {
      const item = available[index];
      return {
        fileName: String(item?.fileName || session.fileName || "arquivo"),
        source: collection?.items?.length && index !== collection.index ? item.source : session.blob,
      };
    });
  }

  async function addAttachmentsToTray(session, attachments, choosingCollection) {
    const addToTray = addToTrayHandler;
    if (!session?.blob || typeof addToTray !== "function") return;
    addToTrayButton.disabled = true;
    addAllButton.disabled = true;
    addCurrentButton.disabled = true;
    cancelAddChoiceButton.disabled = true;
    status.textContent = attachments.length > 1
      ? `Adicionando ${attachments.length} anexos à barra…`
      : "Adicionando anexo à barra de anexos…";
    try {
      const added = await addToTray({ blob: session.blob, fileName: session.fileName, attachments });
      if (active !== session) return;
      if (added === false) {
        status.textContent = "Não foi possível adicionar os anexos à barra. Tente novamente.";
        addToTrayButton.disabled = false;
        addAllButton.disabled = false;
        addCurrentButton.disabled = false;
        cancelAddChoiceButton.disabled = false;
        return;
      }
      close();
    } catch {
      if (active === session) {
        status.textContent = "Não foi possível adicionar os anexos à barra. Tente novamente.";
        addToTrayButton.disabled = false;
        addAllButton.disabled = false;
        addCurrentButton.disabled = false;
        cancelAddChoiceButton.disabled = false;
      }
    }
    if (active === session && !choosingCollection) addToTrayButton.disabled = false;
  }

  function offerCollectionAttachmentChoice() {
    if (!active || !collection || collection.items.length <= 1) return false;
    addChoicePrompt.textContent = `Este registro tem ${collection.items.length} anexos. Deseja usar todos no novo fluxo ou somente o anexo aberto?`;
    addChoice.hidden = false;
    addToTrayButton.hidden = true;
    status.textContent = "Escolha quais anexos deseja levar ao novo fluxo.";
    addAllButton.focus({ preventScroll: true });
    return true;
  }

  addAllButton.addEventListener("click", () => {
    if (active) void addAttachmentsToTray(active, selectedAttachments(active, true), true);
  });
  addCurrentButton.addEventListener("click", () => {
    if (active) void addAttachmentsToTray(active, selectedAttachments(active, false), true);
  });
  cancelAddChoiceButton.addEventListener("click", () => {
    if (!active) return;
    addChoice.hidden = true;
    addToTrayButton.hidden = false;
    addToTrayButton.disabled = false;
    status.textContent = "Escolha encerrada. O arquivo continua aberto.";
    addToTrayButton.focus({ preventScroll: true });
  });

  function release() {
    ddaCopyButton.hidden = true;
    delete dialog.dataset.ddaCopy;
    if (!active) return;
    const previous = active;
    active = null;
    previous.append?.abort.abort();
    previous.abort.abort();
    previous.progressTask?.stop();
    previous.pdf?.destroy();
    previous.zoom?.destroy();
    previous.urls.forEach(url => urlApi.revokeObjectURL(url));
    previous.urls.clear();
    previous.onClose?.();
    updateAppendControls();
    status.removeAttribute("aria-busy");
    content.replaceChildren();
    addChoice.hidden = true;
    addAllButton.disabled = false;
    addCurrentButton.disabled = false;
    cancelAddChoiceButton.disabled = false;
    addToTrayButton.hidden = true;
    addToTrayButton.disabled = true;
    exportButton.disabled = true;
    signActions.hidden = signButton.hidden = stampButton.hidden = true;
  }

  function finishClosed() {
    release();
    if (typeof returnFocus === "function") returnFocus = returnFocus();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  function releaseCollection() {
    const previous = collection;
    collection = null;
    previous?.cleanup?.();
  }

  function close() {
    release();
    releaseCollection();
    addToTrayHandler = null;
    updateCollectionNavigation();
    if (dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
    finishClosed();
  }

  function explain(session, message) {
    if (active !== session) return;
    session.progressTask?.stop();
    session.zoom?.destroy();
    session.zoom = null;
    content.replaceChildren(element("p", "attachment-preview-explanation", message));
    showPreviewStatus(session, "Use ENCAMINHAR para acessar o arquivo original.");
  }

  function loading(session, label, progress) {
    if (active !== session || session.failed || session.previewReady) return;
    if (typeof progress === 'number' && Number.isFinite(progress)) session.progress = Math.max(session.progress, progress);
    updateLoadingIndicator(session.loader, { label, progress: session.progress, progressLabel: 'Progresso por etapas concluídas' });
    showPreviewStatus(session, session.loader);
  }

  function presentationProgress(session, value) {
    if (active !== session || session.abort.signal.aborted || session.failed || session.previewReady) return;
    const percent = value?.percent;
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return;
    // The file is acquired; these are completed preparation/render stages.
    loading(session, 'Preparando arquivo…', Math.min(99, Math.floor(66 + percent * 33 / 100)));
  }

  function ready(session, message) {
    if (active !== session || session.failed) return;
    session.progressTask.complete();
    session.previewReady = true;
    const badge = session.loader.querySelector('[role="progressbar"]');
    if (['nfe-report-pdf', 'contractor-report-pdf'].includes(session.layout) || (session.layout === 'provision-report-pdf' && session.kind === 'pdf')) {
      badge?.setAttribute('data-preview-complete', '');
    }
    if (session.layout === 'payslip-report-pdf') {
      reportMeta.replaceChildren(badge, documentRef.createTextNode(` ${message}`));
      reportMeta.hidden = false;
      showPreviewStatus(session, '');
    } else showPreviewStatus(session, badge, ` ${message}`);
  }

  async function showNativePdf(session) {
    if (!session.blob || !canEmbedPdf(session.blob, session.fileName) || !(await hasPdfHeader(session.blob))) return false;
    if (active !== session) return false;
    const pdfBlob = String(session.blob.type || "").toLowerCase().split(";")[0] === "application/pdf"
      ? session.blob
      : new Blob([session.blob], { type: "application/pdf" });
    const href = urlApi.createObjectURL(pdfBlob);
    session.urls.add(href);
    const frame = element("iframe", "attachment-preview-pdf-native");
    frame.title = session.fileName;
    frame.addEventListener('load', () => ready(session, 'PDF aberto no leitor do navegador.'), { once: true });
    frame.addEventListener('error', () => { if (active === session) explain(session, 'Não foi possível abrir o PDF neste navegador.'); }, { once: true });
    presentationProgress(session, { percent: 50 }); // Header accepted; await the browser's load event.
    loading(session, 'Preparando PDF…');
    frame.src = href;
    content.replaceChildren(frame);
    return true;
  }

  async function openOne(blobOrPromise, fileName = "arquivo", { onClose, onSign, signLabel, onStamp, onAppendPages, resolveReturnFocus, loadErrorMessage, label, initialPage = 1, layout = /^resumo-.+\.png$/i.test(String(fileName)) ? "flow-summary" : "media" } = {}) {
    if (destroyed) throw new Error("O visualizador já foi encerrado.");
    if (!dialog.open) returnFocus = typeof resolveReturnFocus === "function" ? resolveReturnFocus : documentRef.activeElement;
    release();
    const compactReport = compactReportPdfLocations.has(layout);
    const pagedReport = ['dda-report-pdf', 'nfe-report-pdf', 'payslip-report-pdf'].includes(layout);
    dialog.dataset.layout = compactReport || ['flow-summary', 'report-pdf'].includes(layout) ? layout : "media";
    if (compactReport) dialog.dataset.compactReportPdf = pagedReport ? 'paged' : 'scroll';
    else delete dialog.dataset.compactReportPdf;
    const reportLayout = dialog.dataset.layout !== "media";
    reportMeta.replaceChildren();
    reportMeta.hidden = true;
    closeButton.textContent = compactReport ? '×' : reportLayout ? '❌' : 'Fechar';
    closeButton.setAttribute('aria-label', compactReport ? 'Fechar PDF' : reportLayout ? 'Fechar relatório' : 'Fechar');
    previousButton.textContent = compactReport ? '‹ PDF anterior' : '‹ Anterior';
    nextButton.textContent = compactReport ? 'Próximo PDF ›' : 'Próximo ›';
    backButton.hidden = reportLayout && layout !== 'contractor-report-pdf';
    const session = { abort: new AbortController(), urls: new Set(), blob: null, pdf: null, zoom: null, kind: null, fileName: String(fileName || "arquivo"), onClose, onSign, onStamp, onAppendPages, layout,
      progress: 0, failed: false, loader: createLoadingIndicator(documentRef, 'Carregando arquivo…', { progress: 0, progressLabel: 'Carregamento do anexo' }) };
    active = session;
    session.progressTask = beginLoadingTask(value => {
      session.progress = Math.max(session.progress, value.percent);
      updateLoadingIndicator(session.loader, { progress: session.progress, progressLabel: value.progressLabel });
    }, { signal: session.abort.signal, isCurrent: () => active === session && !session.failed });
    const correction = layout === 'nfe-report-pdf' && /^CCe-.+-110110-(\d{2})\.pdf$/i.exec(session.fileName);
    const displayName = layout === 'provision-report-pdf'
      ? session.fileName.replace(/^PROV-[1-9]\d*-[a-f0-9]{64}-(?=.)/, '')
      : session.fileName;
    title.textContent = label || (correction ? `Carta de correção (CC-e) · ${correction[1]}` : displayName);
    title.title = (label || compactReport) ? session.fileName : '';
    updateCollectionNavigation();
    showPreviewStatus(session, session.loader);
    exportButton.disabled = true;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else { dialog.setAttribute("open", ""); dialog.setAttribute("aria-modal", "true"); }
    }
    closeButton.focus({ preventScroll: true });
    session.progressTask.prepared();
    try {
      const source = typeof blobOrPromise === 'function' ? blobOrPromise({
        signal: session.abort.signal,
        onProgress: value => {
          if (active !== session || session.abort.signal.aborted || session.failed || session.downloadComplete) return;
          session.progressTask.report(value);
          const loaded = Number.isFinite(value?.loaded) && value.loaded >= 0 ? value.loaded : null;
          const total = Number.isFinite(value?.total) && value.total > 0 ? value.total : null;
          const bytes = loaded === null ? '' : total === null ? ` ${loaded} bytes recebidos.` : ` ${loaded} de ${total} bytes.`;
          loading(session, `Carregando arquivo…${bytes}${value?.percent === null ? ' Tamanho total não informado.' : ''}`);
        },
      }) : blobOrPromise;
      const blob = typeof source?.then === 'function' ? await source : source;
      if (active !== session) return;
      if (!blob || typeof blob.slice !== "function" || typeof blob.arrayBuffer !== "function") throw new Error("Arquivo inválido.");
      session.downloadComplete = true;
      session.progressTask.acquired();
      loading(session, 'Preparando arquivo…');
      session.blob = blob;
      exportButton.disabled = typeof exportMedia !== "function";
      let kind = previewKind(blob, session.fileName);
      const type = String(blob.type || "").toLowerCase().split(";")[0].trim();
      const extension = session.fileName.toLowerCase().split(".").at(-1);
      const genericType = ["", "application/octet-stream", "binary/octet-stream"].includes(type);
      let detectedJpeg = false;
      if (kind === "unsupported" && genericType && !["html", "htm", "svg", "svgz", "xml"].includes(extension)) {
        detectedJpeg = await hasJpegHeader(blob);
        if (active !== session) return;
        if (detectedJpeg) kind = "image";
      }
      session.kind = kind;
      updateAppendControls();
      signButton.textContent = signLabel || '✍️ Assinar relatório';
      signButton.hidden = kind !== "pdf" || typeof onSign !== "function";
      stampButton.hidden = kind !== "pdf" || typeof onStamp !== "function";
      signActions.hidden = signButton.hidden && stampButton.hidden;
      signButton.disabled = stampButton.disabled = true;
      const canAddToTray = typeof addToTrayHandler === "function";
      addToTrayButton.hidden = !canAddToTray;
      addToTrayButton.disabled = !canAddToTray;
      if (kind === "image") {
        const img = element("img", "attachment-preview-image");
        let imageBaseWidth = 0;
        let imageBaseHeight = 0;
        const captureImageBaseSize = () => {
          if (imageBaseWidth > 0 && imageBaseHeight > 0) return true;
          const naturalWidth = Number(img.naturalWidth);
          const naturalHeight = Number(img.naturalHeight);
          const bounds = img.getBoundingClientRect?.() || {};
          const nextBaseWidth = Number(bounds.width) > 0
            ? Number(bounds.width)
            : naturalWidth > 0
              ? Math.min(naturalWidth, Math.max(1, content.clientWidth || 360))
              : 0;
          const nextBaseHeight = Number(bounds.height) > 0
            ? Number(bounds.height)
            : naturalWidth > 0 && naturalHeight > 0 && nextBaseWidth > 0
              ? naturalHeight * (nextBaseWidth / naturalWidth)
              : 0;
          if (!(nextBaseWidth > 0) || !(nextBaseHeight > 0)) return false;
          imageBaseWidth = nextBaseWidth;
          imageBaseHeight = nextBaseHeight;
          return true;
        };
        const applyImageZoom = zoom => {
          // The loading notice can change the phone's fitted image height
          // after load. Until explicit zoom sizes exist, use what is visible.
          if (layout === "flow-summary" && !img.style.width) {
            imageBaseWidth = imageBaseHeight = 0;
          }
          if (!captureImageBaseSize()) return false;
          img.style.maxWidth = "none";
          img.style.maxHeight = "none";
          img.style.width = `${Math.round(imageBaseWidth * zoom)}px`;
          img.style.height = `${Math.round(imageBaseHeight * zoom)}px`;
          return true;
        };
        img.alt = session.fileName;
        // Only the display copy gets a canonical MIME; export retains the original.
        const jpegType = ["image/jpg", "image/pjpeg"].includes(type)
          || (genericType && ["jpg", "jpeg"].includes(extension)) || detectedJpeg;
        const displayBlob = jpegType ? blob.slice(0, blob.size, "image/jpeg") : blob;
        const href = urlApi.createObjectURL(displayBlob);
        session.urls.add(href);
        img.addEventListener("load", () => {
          if (active !== session) return;
          captureImageBaseSize();
          const pendingZoom = session.zoom?.getZoom?.() || 1;
          if (pendingZoom !== 1) applyImageZoom(pendingZoom);
          ready(session, "Imagem pronta.");
        }, { once: true });
        img.addEventListener("error", () => {
          if (active !== session) return;
          session.failed = true;
          urlApi.revokeObjectURL(href);
          session.urls.delete(href);
          explain(session, "Este navegador não conseguiu mostrar esta imagem. Você pode abri-la em outro app.");
        }, { once: true });
        img.src = href;
        content.append(img);
        session.zoom = createPinchZoom({
          element: content,
          documentRef,
          onZoom: (zoom, { previousZoom = 1, midpoint, ratio = 1 }) => {
            if (!applyImageZoom(zoom)) return;
            if (midpoint && zoom !== previousZoom && ratio > 0) {
              const contentBounds = content.getBoundingClientRect?.() || { left: 0, top: 0 };
              const x = Number(midpoint.clientX) - Number(contentBounds.left || 0);
              const y = Number(midpoint.clientY) - Number(contentBounds.top || 0);
              content.scrollLeft = Math.max(0, (content.scrollLeft + x) * ratio - x);
              content.scrollTop = Math.max(0, (content.scrollTop + y) * ratio - y);
            }
          },
        });
        if (layout === "flow-summary") {
          const resizeSummary = () => {
            if (active !== session || !(img.naturalWidth > 0) || !(img.naturalHeight > 0)) return;
            // Measure the current CSS base (tablet width / phone fit), never
            // the previously zoomed pixels, then restore the user's zoom.
            img.style.width = img.style.height = img.style.maxWidth = img.style.maxHeight = "";
            imageBaseWidth = imageBaseHeight = 0;
            if (!captureImageBaseSize()) return;
            const zoom = session.zoom.getZoom();
            if (zoom !== 1) applyImageZoom(zoom);
          };
          const windowRef = documentRef.defaultView;
          const observer = windowRef?.ResizeObserver ? new windowRef.ResizeObserver(resizeSummary) : null;
          if (observer) observer.observe(content);
          else windowRef?.addEventListener("resize", resizeSummary);
          const pinch = session.zoom;
          session.zoom = {
            ...pinch,
            destroy() {
              observer?.disconnect();
              if (!observer) windowRef?.removeEventListener("resize", resizeSummary);
              pinch.destroy();
            },
          };
        }
        loading(session, "Carregando imagem…");
      } else if (kind === "video" || kind === "audio") {
        const media = element(kind, `attachment-preview-${kind}`);
        media.controls = true;
        media.preload = "auto";
        if (kind === "video") media.playsInline = true;
        const href = urlApi.createObjectURL(blob);
        session.urls.add(href);
        media.addEventListener("loadeddata", () => {
          ready(session, kind === "video" ? "Vídeo pronto." : "Áudio pronto.");
        }, { once: true });
        media.addEventListener("error", () => {
          if (active !== session) return;
          session.failed = true;
          urlApi.revokeObjectURL(href);
          session.urls.delete(href);
          explain(session, `Este navegador não conseguiu reproduzir este ${kind === "video" ? "vídeo" : "áudio"}. Você pode abri-lo em outro app.`);
        }, { once: true });
        media.src = href;
        content.append(media);
        loading(session, `Carregando ${kind === "video" ? "vídeo" : "áudio"}…`);
      } else if (kind === "text") {
        const text = await readText(blob.slice(0, maxTextBytes));
        if (active !== session) return;
        content.append(element("pre", "attachment-preview-text", text));
        ready(session, blob.size > maxTextBytes ? "Exibindo apenas o início do arquivo. Salve o original para ler tudo." : "Arquivo pronto.");
      } else if (kind === "pdf") {
        const { createPdfPreview } = await loadPdfPreview();
        if (active !== session) return;
        session.pdf = createPdfPreview({
          blob, container: content, documentRef, signal: session.abort.signal,
          onProgress: value => presentationProgress(session, value),
          onDdaCopyReady: available => { if (active === session) { ddaCopyButton.hidden = !available; if (available) dialog.dataset.ddaCopy = 'true'; else delete dialog.dataset.ddaCopy; } },
          fit: layout === 'report-pdf' ? 'page' : 'width',
          navigation: pagedReport ? 'paged' : 'scroll',
          rotatesWithViewport: compactReport,
          initialPage,
          onPageChange: page => {
            if (active !== session) return;
            session.signatureReady = Number.isInteger(page) && page > 0;
            signButton.disabled = stampButton.disabled = !session.signatureReady;
          },
          onError: () => {
            if (active !== session) return;
            ddaCopyButton.hidden = true;
            session.failed = true;
            session.signatureReady = false;
            signButton.disabled = stampButton.disabled = true;
            explain(session, "Não foi possível mostrar esta página do PDF. Tente abrir o arquivo em outro app.");
          },
        });
        await session.pdf.ready;
        if (active === session) {
          const summary = session.pdf.getSummary?.() || 'PDF pronto.';
          if (session.pdf.hasRenderingErrors?.() === true) {
            session.progressTask.stop();
            session.previewReady = true;
            const badge = session.loader.querySelector('[role="progressbar"]');
            showPreviewStatus(session, badge, ` Prévia parcial. ${summary}`);
          }
          else if (session.pdf.hasRenderedPages?.() === false) { session.progressTask.stop(); showPreviewStatus(session, summary); }
          else ready(session, summary);
          session.signatureReady = Number.isInteger(session.pdf.getCurrentPage?.());
          signButton.disabled = stampButton.disabled = !session.signatureReady;
        }
      } else {
        explain(session, "Este tipo de arquivo precisa de outro app para visualização. O arquivo original está disponível para abrir ou salvar.");
      }
    } catch (error) {
      if (active !== session) return;
      session.downloadComplete = true;
      session.pdf?.destroy();
      ddaCopyButton.hidden = true;
      session.pdf = null;
      session.signatureReady = false;
      signButton.disabled = stampButton.disabled = true;
      if (session.kind === "pdf") {
        try {
          if (await showNativePdf(session)) return;
        } catch {
          // Continue to the explicit download fallback below.
        }
      }
      if (!session.blob && loadErrorMessage) {
        explain(session, typeof loadErrorMessage === "function" ? loadErrorMessage(error) : loadErrorMessage);
        showPreviewStatus(session, '');
        return;
      }
      explain(session, session.blob
        ? "Não foi possível mostrar este arquivo. Se o PDF tiver senha ou estiver danificado, tente abri-lo em outro app."
        : `Não foi possível carregar este arquivo. Feche esta janela e tente novamente ${compactReportPdfLocations.get(layout) ?? 'no chat'}.`);
      if (!session.blob) showPreviewStatus(session, "O arquivo ainda não está disponível para salvar.");
    }
  }

  async function open(blobOrPromise, fileName = "arquivo", { onAddToTray, onAppendPages, returnLabel = "Voltar ao chat", onClose, onSign, signLabel, onStamp, resolveReturnFocus, loadErrorMessage, layout, initialPage } = {}) {
    backButton.textContent = returnLabel;
    releaseCollection();
    addToTrayHandler = typeof onAddToTray === "function" ? onAddToTray : null;
    updateCollectionNavigation();
    return openOne(blobOrPromise, fileName, { onClose: typeof onClose === "function" ? onClose : undefined, onSign, signLabel, onStamp, onAppendPages, resolveReturnFocus, loadErrorMessage, layout, initialPage });
  }

  async function openCollection(items, { onAddToTray, initialIndex = 0, layout, resolveReturnFocus, signal, onClose, loadErrorMessage, returnLabel = "Voltar ao chat" } = {}) {
    signal?.throwIfAborted();
    backButton.textContent = returnLabel;
    const normalized = (Array.isArray(items) ? items : [])
      .map(item => ({ source: item?.source, fileName: String(item?.fileName || "arquivo"), label: item?.label }))
      .filter(item => item.source != null);
    if (!normalized.length) throw new Error("Nenhum anexo disponível.");
    releaseCollection();
    addToTrayHandler = typeof onAddToTray === "function" ? onAddToTray : null;
    const index = Number.isInteger(initialIndex) && initialIndex >= 0 && initialIndex < normalized.length ? initialIndex : 0;
    const owner = collection = { items: normalized, index, layout, loadErrorMessage, cleanup() {
      signal?.removeEventListener('abort', abort);
      onClose?.();
    } };
    function abort() { if (collection === owner) close(); }
    signal?.addEventListener('abort', abort, { once: true });
    updateCollectionNavigation();
    try {
      const item = normalized[index];
      return await openOne(item.source, item.fileName, { layout, resolveReturnFocus, loadErrorMessage, label: item.label });
    } catch (error) {
      if (collection === owner) close();
      throw error;
    }
  }

  async function moveCollection(delta) {
    if (!collection) return;
    const index = collection.index + delta;
    if (index < 0 || index >= collection.items.length) return;
    collection.index = index;
    updateCollectionNavigation();
    const item = collection.items[index];
    await openOne(item.source, item.fileName, { layout: collection.layout, loadErrorMessage: collection.loadErrorMessage, label: item.label });
  }

  previousButton.addEventListener("click", () => { void moveCollection(-1); });
  nextButton.addEventListener("click", () => { void moveCollection(1); });
  updateCollectionNavigation();

  closeButton.addEventListener("click", close);
  backButton.addEventListener("click", close);
  dialog.addEventListener("click", event => {
    // A click whose target is the dialog itself came from the native backdrop
    // in browsers that expose HTMLDialogElement.showModal(). Controls and
    // content remain interactive because they have a different event target.
    if (event.target === dialog) close();
  });
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) close(); });
  exportButton.addEventListener("click", async () => {
    const session = active;
    if (!session?.blob || typeof exportMedia !== "function") return;
    exportButton.disabled = true;
    try {
      await exportMedia(session.blob, session.fileName);
    } catch (error) {
      if (active === session && error?.name !== "AbortError") status.textContent = "Não foi possível abrir ou salvar. Tente novamente.";
    } finally {
      if (active === session) exportButton.disabled = false;
    }
  });
  async function signatureAction(button, action) {
    const session = active, handler = session?.[action];
    const page = session?.pdf?.getCurrentPage?.();
    if (button.hidden || button.disabled || !session?.signatureReady || !Number.isInteger(page) || page < 1 || !session?.blob || typeof handler !== "function") return;
    signButton.disabled = stampButton.disabled = true;
    try { await handler({ blob: session.blob, fileName: session.fileName, page }); }
    catch (error) {
      if (active === session && error?.name !== "AbortError") status.textContent = error?.message || "Não foi possível abrir a assinatura. Tente novamente.";
    } finally {
      if (active === session) signButton.disabled = stampButton.disabled = !session.signatureReady;
    }
  }
  signButton.addEventListener("click", () => { void signatureAction(signButton, "onSign"); });
  stampButton.addEventListener("click", () => { void signatureAction(stampButton, "onStamp"); });
  addToTrayButton.addEventListener("click", async () => {
    const session = active;
    if (!session?.blob || typeof addToTrayHandler !== "function") return;
    if (offerCollectionAttachmentChoice()) return;
    void addAttachmentsToTray(session, selectedAttachments(session, false), false);
  });

  // Gallery editors are also used by the standalone portal. Let the app's
  // existing viewer own their preview only while it is installed in this document.
  const openEditorAttachments = event => {
    const detail = event.detail;
    if (destroyed || !event.cancelable || !Array.isArray(detail?.items) || !detail.items.length) return;
    event.preventDefault();
    const opening = openCollection(detail.items, { initialIndex: detail.index });
    const owner = collection;
    detail.close = () => { if (collection === owner) close(); };
    void opening.catch(() => { if (collection === owner) close(); });
  };
  documentRef.addEventListener('energetico:preview-attachments', openEditorAttachments);
  return Object.freeze({ open, openCollection, close, destroy() {
    if (destroyed) return;
    documentRef.removeEventListener('energetico:preview-attachments', openEditorAttachments);
    close(); dialog.remove(); destroyed = true;
  } });
}
