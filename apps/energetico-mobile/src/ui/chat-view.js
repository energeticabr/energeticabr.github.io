import { matchesSearchTerms, normalizeSearchText } from '../../../../portal/core/search-text.js';
import { pendingProvisionAttachmentTray } from './pending-provision-attachment-tray.js';
import { payrollAssignmentTableMarkup } from './payroll-assignment-table.js';
import { supplierDefaultsComparisonMarkup } from './attendance-supplier-defaults-comparison.js';
import { bindSearchableFilterSelects } from './searchable-filter-selects.js';
import { fieldChangesMarkup, provisionVariationChangesMarkup } from './provision-variation-changes.js';
import { loadingIndicatorMarkup, updateLoadingIndicator } from "./loading-indicator.js";
import { createCameraChooser } from './document-scanner.js';
import { canDeleteRhidAdjustment } from '../chat/rhid-adjustment-ownership.js';
import { filterRhidMascotDays, rhidMascotFilters, rhidMascotPageSize, rhidMascotPunchMode } from '../chat/rhid-mascot-report.js';
import { postingCompletion } from "../chat/posting-completion.js";
import { postingCompletionMarkup } from "./posting-completion.js";
import { provisionSettlementReviewMarkup } from './provision-settlement-review.js';
import { createProvisionSettlementSelection } from './provision-settlement-selection.js';
import { createLaunchDiscountSelection, renderLaunchDiscountSelection } from "./launch-discount-selection.js";
import { provisionSettlementLaunchSummaryMarkup } from './provision-settlement-launch-summary.js';
import { reportNavigationMarkup } from "./report-navigation.js";
import { pendingReportPrintMarkup } from "./report-print.js";
import { PAYROLL_LAUNCH_REPLY_ID, PAYROLL_PROVISION_REPLY_ID, isSupplierPayrollMenu } from "../chat/supplier-payroll.js";
import { MEAL_VOUCHER_REPLY_ID, TRANSPORT_VOUCHER_REPLY_ID } from '../chat/meal-voucher.js';
import { diaryFieldVisitOptionId, isInLocoDiaryOption, selectedDiaryTypeVisitId } from '../chat/diary-field-visit-options.js';
import { PAYROLL_BREAKDOWN_REPLY_ID, isPayrollBreakdownMenu } from '../chat/payroll-breakdown.js';
import { escapeHtml } from "./escape-html.js";
import { normalizeProvisionSnapshotForFlow } from "../chat/provision-snapshot.js";
import { galleryPairForOption, pairedGalleryMenu } from "./menu-gallery-pairs.js";
import { auditLogRow, renderAuditLogTable } from "./audit-log-table.js";
import { createSignaturePlacement } from "../web/signature-placement.js";
import { signatureDocumentLayout as documentSignatureLayout } from "../web/signature-document-layout.js";
import { normalizeSignaturePixels, renderSignatureStrokes, signatureOutputSize } from "../web/signature-image.js";
import { captureSignatureLocation, locatedSignatureFileName } from "../native/signature-location.js";
import { reportOrientation } from "../native/report-orientation.js";
import { isDatabaseRegistrationOption, isSupplierGroupingDatabaseFilter, latestDatabaseFilter, supportsFullNameDatabaseFilter } from "../chat/database-filter.js";
import { isActiveDateQuestion, isDateQuestion } from "../chat/date-input.js";
import { isDemandsAreaOption, isInitialAreaSelectionMenu, showsWeeklyPayslipsInMenu } from "../chat/area-menu.js";
import { orderEffectivePaymentDateOptions } from "../chat/launch-payment-date-options.js";
import { LAUNCH_ATTACHMENT_CONTINUE_ID, attachmentFinishOption, isDiaryAttachmentPrompt, isDocumentAttachmentPrompt, withDocumentAttachmentPrompt, withLaunchAttachmentPrompt } from "../chat/attachment-finish.js";
import { isRhidAttendanceDayFinalized, isRhidAttendanceRowDiscrepant, isRhidAttendanceRowWithoutPunches, isValidRhidReportDate, suggestedRhidAdjustmentTime, summarizeRhidAttendance } from "../chat/rhid-attendance-table.js";
import { PRESENCE_OTHER_DATES_REPLY_ID } from "../chat/presence-date-scope.js";
import { attendanceDeletablePunchContext, attendanceEditablePunchContext, attendanceValidationDate, pendingAttendanceDeletionContext } from "../chat/attendance-rhid-badges.js";
import { ATTENDANCE_NOTHING_TO_REPORT, attendanceIrregularity, isAttendanceHolidayReason } from "../chat/attendance-irregularity.js";
import { attendanceBulkEligible, attendanceClockExempt } from "../chat/attendance-bulk-selection.js";
import { createPowerBiDashboardView } from "./powerbi-dashboard-view.js";
import { createCamerasView } from "./cameras-view.js";
import { observeSignatureTrace } from "../web/signature-trace.js";
import { createVoiceInputController } from "./voice-input.js";
import { normalizeConstructionDiaryText } from "./construction-diary-text.js";
import { numberDiaryActivityDraft, diaryActivitiesForSubmission } from "./construction-diary-items.js";
import { appendRecentDiaryActivity, diaryActivityInDraft } from "../chat/construction-diary-activity-suggestions.js";
import { provisionDateKey, provisionDueState, provisionNumericValue } from "../chat/pending-provision-dates.js";
import Decimal from "decimal.js";
import { buildEditChanges, cancelEditReview, confirmEditChanges, ensureEditReviewStyles } from '../../../../portal/ui/edit-review.js';

const MASCOT_URL = new URL("../../pwa/icons/mascote-192.png", import.meta.url).href;
const PENDING_PROVISIONS_MASCOT_URL = new URL('../../../../assets/report-mascots/pending-provisions.png', import.meta.url).href;
const HOLERITE_MASCOT_URL = new URL('../assets/mascot-loading-clipboard.webp', import.meta.url).href;
const CARGOS_MASCOT_URL = new URL('../../../../assets/report-mascots/cargos.png', import.meta.url).href;
const ATTENDANCE_SUMMARY_MASCOT_URL = new URL('../../../../assets/report-mascots/attendance-summary.png', import.meta.url).href;
const SUPPLIER_PAYROLL_REPORT_MASCOT_URL = new URL('../../../../assets/report-mascots/supplier-payroll.png', import.meta.url).href;
const TRANCID_REPORT_MASCOT_URL = new URL('../../../../assets/report-mascots/trancid-cards.png', import.meta.url).href;
const STAGE_PROGRESS_MASCOT_URL = new URL('../../../../assets/report-mascots/stage-progress.png', import.meta.url).href;
const COMMERCIAL_RECEIPTS_MASCOT_URL = new URL('../../../../assets/report-mascots/commercial-receipts.png', import.meta.url).href;
const COMMERCIAL_MILESTONES_MASCOT_URL = new URL('../../../../assets/report-mascots/commercial-milestones.png', import.meta.url).href;
const COMMERCIAL_DOCUMENTS_MASCOT_URL = new URL('../../../../assets/report-mascots/commercial-documents.png', import.meta.url).href;
const SAC_PATHOLOGIES_MASCOT_URL = new URL('../../../../assets/report-mascots/sac-pathologies.png', import.meta.url).href;
const DEPRECIATION_REPORT_MASCOT_URL = new URL('../../../../assets/report-mascots/depreciation.png', import.meta.url).href;
const DOCUMENT_CONTROL_REPORT_MASCOT_URL = new URL('../../../../assets/report-mascots/document-control.png', import.meta.url).href;
const TASK_ASSOCIATION_REPORT_MASCOT_URL = new URL('../../../../assets/report-mascots/task-association.png', import.meta.url).href;
const CONTRACTOR_CONTROL_REPORT_MASCOT_URL = new URL('../../../../assets/report-mascots/contractor-control.png', import.meta.url).href;
const PAYMENT_LEDGER_MASCOT_URL = new URL("../../../../assets/report-mascots/payment-ledger.png", import.meta.url).href;
const MANAGEMENT_REPORT_MASCOT_URL = new URL("../../../../assets/report-mascots/management-expenses.png", import.meta.url).href;
const PROVISION_REPORT_MASCOT_URL = new URL("../../../../assets/report-mascots/provision-report.png", import.meta.url).href;
const ORDER_VALIDATION_MASCOT_URL = new URL("../../../../assets/report-mascots/order-validation.png", import.meta.url).href;
const TAP_MOVE_TOLERANCE_PX = 8;
const RELEASE_CLICK_COMMAND = Symbol("chat-release-click-command");
const VOICE_INPUT_FLOW_PATTERN = /^construction_diary_(?:create|fill)$/;

function isIOSDevice(navigatorRef) {
  return /iPhone|iPad|iPod/i.test(navigatorRef?.userAgent || "")
    || (navigatorRef?.platform === "MacIntel" && Number(navigatorRef?.maxTouchPoints) > 1);
}

function isVoiceInputFlow(flow) {
  return VOICE_INPUT_FLOW_PATTERN.test(String(flow?.id || ""));
}

function isDiaryActivitiesQuestion(message, flow) {
  return isVoiceInputFlow(flow) && message?.type === "poll"
    && /atividades\s+executadas/i.test(String(message.question || message.prompt || ""));
}

function isDiaryNumberedTextPrompt(state) {
  if (!isVoiceInputFlow(state?.activeFlow)) return false;
  const message = [...(state.messages || [])].reverse()
    .find(item => item?.role !== "user" && (item?.type === "poll" || item?.type === "text"));
  const question = String(message?.question || message?.prompt || message?.text || "");
  const occurrences = /ocorr[eê]ncias?\s+(?:ou|e)\s+imprevistos?/i.test(question);
  if (!occurrences && !/atividades\s+executadas/i.test(question)) return false;
  // Nada apontado is an alternative to the free-text occurrences list.
  // Other answer choices still mark the question as structured input.
  const textPrompt = occurrences ? {
    ...message,
    options: (message?.options || []).filter(option => {
      const label = String(option?.label || option?.title || "")
        .replace(/^[^a-zA-ZÀ-ÿ]+/, "").trim();
      return !/^nada\s+apontado$/i.test(label);
    }),
  } : message;
  return !isStructuredVoicePrompt(textPrompt, state.messages || [], databaseFilterForView(state.messages || []), state.activeFlow);
}

function isStructuredVoicePrompt(message, visibleMessages, databaseFilter, activeFlow = null) {
  if (databaseFilter || isActiveDateQuestion(visibleMessages) || isActiveDocumentIdQuestion(visibleMessages)) return true;
  if (Array.isArray(message?.options) && message.options.length) {
    const diaryFlow = isVoiceInputFlow(activeFlow);
    const flowActions = new Set(["abandon_construction_diary", "navigation_back", "navigation_main_menu"]);
    const hasAnswerChoices = message.options.some(option => {
      const replyId = String(option?.reply || option?.id || "").trim().toLocaleLowerCase("pt-BR");
      return !diaryFlow || !flowActions.has(replyId);
    });
    if (hasAnswerChoices) return true;
  }
  const question = String(message?.question || message?.prompt || "");
  return /(?:quantidade|quantos|quantas|n[úu]mero|cpf|cnpj|data|dia|hora|hor[áa]rio|valor|telefone|whatsapp|e-?mail)/i.test(question);
}

function shouldShowVoiceInput(state, latestAssistantMessage, visibleMessages, databaseFilter, generatedSignatureChoice) {
  if (generatedSignatureChoice || !state?.activeFlow) return false;
  if (isStructuredVoicePrompt(latestAssistantMessage, visibleMessages, databaseFilter, state.activeFlow)) return false;
  return isVoiceInputFlow(state.activeFlow)
    || Boolean(String(latestAssistantMessage?.question || latestAssistantMessage?.prompt || "").trim());
}

function localDateIso(value = new Date()) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function saoPauloDateIso(value = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value);
    const part = name => parts.find(item => item.type === name)?.value || "";
    const year = part("year");
    const month = part("month");
    const day = part("day");
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch { /* mantém a data local se o fuso não estiver disponível */ }
  return localDateIso(value);
}

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function parseByteValue(value) {
  const digits = String(value || "").replace(/[^\d]/g, "");
  if (!digits) return null;
  const bytes = Number(digits);
  return Number.isFinite(bytes) ? bytes : null;
}

function formatByteValue(value) {
  return formatBytes(parseByteValue(value) || 0);
}

function formatCompressionReduction(original, compressed) {
  const originalBytes = parseByteValue(original);
  const compressedBytes = parseByteValue(compressed);
  if (!originalBytes || compressedBytes == null) return "";
  const reduction = ((originalBytes - compressedBytes) / originalBytes) * 100;
  return ` (${reduction.toFixed(1)}% de redução)`;
}

function formatDisplayedByteValues(value) {
  let text = String(value ?? "");
  // Compression responses commonly arrive as “original → compressed bytes”.
  // Convert both sides so the user never has to compare raw byte counts.
  text = text.replace(/(\d[\d.,\s]*)\s*(?:→|->)\s*(\d[\d.,\s]*)\s*bytes(?:\s*\(\s*[\d.,]+\s*%\s*de\s+redução\s*\))?/gi,
    (_, original, compressed) => `${formatByteValue(original)} → ${formatByteValue(compressed)}${formatCompressionReduction(original, compressed)}`);
  // Also normalize the descriptive form used by some VM responses.
  text = text.replace(/(original\s+)(\d[\d.,\s]*)\s*bytes(\s*[,;:\-]\s*compactado\s+)(\d[\d.,\s]*)\s*bytes(?:\s*\(\s*[\d.,]+\s*%\s*de\s+redução\s*\))?/gi,
    (_, prefix, original, middle, compressed) => `${prefix}${formatByteValue(original)}${middle}${formatByteValue(compressed)}${formatCompressionReduction(original, compressed)}`);
  return text.replace(/(\d[\d.,\s]*)\s*bytes\b/gi, (_, bytes) => formatByteValue(bytes));
}

function formatChatText(value) {
  // Escape first: the only HTML accepted from message formatting is our own <strong>.
  return escapeHtml(formatDisplayedByteValues(String(value ?? "").replace(/\r\n?/g, "\n")))
    .replace(/(^|[^*])(\*{1,2})([^\s*](?:[^*\n]*[^\s*])?)\2(?!\*)/g,
      (_, prefix, marker, content) => `${prefix}<strong>${content}</strong>`);
}

const QUESTION_FIELD_LABELS = [
  "DATA DE PAGAMENTO PREVISTO",
  "DATA DE PAGAMENTO EFETUADO",
  "DATA DE PAGAMENTO",
  "DATA PGTO PREVISTO",
  "DATA PGTO EFETUADO",
  "OBSERVAÇÕES ENTREGA",
  "PAGAMENTO NA ENTREGA",
  "FORMA DE PGTO",
  "TIPO DE OPERAÇÃO",
  "TIPO DE TRANSAÇÃO",
  "PESSOA RELACIONADA",
  "UNIDADE DE MEDIDA",
  "FORMA DE PAGAMENTO",
  "VALOR UNITÁRIO",
  "VALOR TOTAL",
  "DATA DE VENCIMENTO",
  "TIPO DE HOMOLOGAÇÃO",
  "TIPO DE DOCUMENTO",
  "TIPO DE MARCO",
  "TIPO DE DESPESA",
  "DATA/HORA",
  "SUBFAMÍLIA",
  "OBSERVAÇÕES",
  "DOCUMENTO",
  "FORNECEDOR",
  "PROFISSÃO",
  "FILIAL",
  "PRODUTO",
  "UNIDADE",
  "QUANTIDADE",
  "VALOR",
  "PAGAMENTO",
  "CONTRATO",
  "IMÓVEL",
  "ETAPA",
  "STATUS",
  "FAMÍLIA",
  "DESCRIÇÃO",
  "OBSERVAÇÃO",
  "MOTIVAÇÃO",
  "MOTIVO",
  "PRIORIDADE",
  "OPERAÇÃO",
  "RELATÓRIO",
  "PROVISÃO",
  "COTAÇÃO",
  "PERÍODO",
  "EMISSÃO",
  "VALIDADE",
  "IDENTIFICAÇÃO",
  "PRESENÇA",
  "ATIVIDADE",
  "LANÇAMENTO",
  "DESPESA",
  "CLIENTE",
  "OBRA",
  "CONTA",
  "TAREFA",
  "RESPONSÁVEL",
  "FUNÇÃO",
  "EQUIPAMENTO",
  "ANEXO",
  "ASSINATURA",
  "NÚMERO",
  "CÓDIGO",
  "HOMOLOGAÇÃO",
  "TÍTULO",
  "ENDEREÇO",
  "CIDADE",
  "TELEFONE",
  "WHATSAPP",
  "E-MAIL",
  "EMAIL",
  "CPF",
  "CNPJ",
  "NOME",
  "ID",
].sort((left, right) => right.length - left.length);

function normalizedQuestionWithMap(value) {
  const raw = String(value ?? "");
  let normalized = "";
  const map = [];
  let offset = 0;
  for (const character of raw) {
    const folded = character
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleUpperCase("pt-BR");
    for (let index = 0; index < folded.length; index += 1) {
      normalized += folded[index];
      map.push({ start: offset, end: offset + character.length });
    }
    offset += character.length;
  }
  return { raw, normalized, map };
}

function questionFieldRange(value) {
  const { raw, normalized, map } = normalizedQuestionWithMap(value);
  // This yes/no question is about expiry, not the document mentioned first.
  const validityQuestion = /\bPOSSUI\s+(DATA\s+DE\s+VALIDADE)\s*\?/u.exec(normalized);
  if (validityQuestion) {
    const start = validityQuestion.index + validityQuestion[0].indexOf(validityQuestion[1]);
    const end = start + validityQuestion[1].length;
    return { start: map[start].start, end: map[end - 1].end };
  }
  let best = null;
  for (const label of QUESTION_FIELD_LABELS) {
    const needle = label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleUpperCase("pt-BR");
    let searchFrom = 0;
    while (searchFrom < normalized.length) {
      const match = normalized.indexOf(needle, searchFrom);
      if (match < 0) break;
      const start = map[match]?.start;
      const end = map[match + needle.length - 1]?.end;
      const before = start === undefined ? "" : raw[start - 1];
      const after = end === undefined ? "" : raw[end];
      const wordCharacter = /[\p{L}\p{N}_]/u;
      if (!wordCharacter.test(before || "") && !wordCharacter.test(after || "")) {
        const candidate = { start, end };
        if (!best || start < best.start || (start === best.start && end > best.end)) {
          best = candidate;
        }
        break;
      }
      searchFrom = match + needle.length;
    }
  }
  return best;
}

function formatQuestionText(value) {
  const text = String(value ?? "");
  const range = questionFieldRange(text);
  const formatted = formatChatText(text);
  if (!range) return formatted;
  const fieldHtml = formatChatText(text.slice(range.start, range.end));
  const highlighted = formatted.replace(
    fieldHtml,
    `<span class="chat-question-field">${fieldHtml}</span>`,
  );
  const settlementAmount = /^[^\p{L}\p{N}]*CONFIRMA A BAIXA DE TODOS OS ITENS PENDENTES SELECIONADOS DO DESCRITIVO \d+ NO VALOR DE (R\$[^\S\r\n]*\d[\d.]*,\d{2})\?/iu.exec(text)?.[1];
  if (!settlementAmount) return highlighted;
  const amountHtml = escapeHtml(settlementAmount);
  return highlighted.replace(amountHtml, () => `<span class="chat-question-field">${amountHtml}</span>`);
}

function assistantAvatar() {
  return `<span class="chat-avatar chat-avatar--assistant"><img src="${MASCOT_URL}" alt="Mascote Energético"></span>`;
}

const RHID_SIGNED_GALLERY_ID = 'action_hr_gallery_rhid_signed';
const ACCOUNTING_PAYSLIPS_FIRST_OPENING = Date.parse('2026-12-30T08:00:00-03:00');

function hrGalleryAction(option) {
  const identifiers = [option?.id, option?.reply, option?.value].map(value => String(value || ""));
  return identifiers.includes("action_hr_gallery_idfolha")
    || identifiers.includes("action_hr_gallery_folhapgto")
    || identifiers.includes("action_hr_gallery_presencas")
    || identifiers.includes("action_hr_gallery_validar_presencas")
    || identifiers.includes("action_hr_gallery_funcionarios")
    || identifiers.includes(RHID_SIGNED_GALLERY_ID);
}

function isHrPayrollGalleryMenu(message) {
  return isHumanResourcesMenu(message);
}

function hrPayrollGalleryOptions(options) {
  const definitions = [
    { id: "action_hr_gallery_idfolha", reply: "action_hr_gallery_idfolha", label: "📚 GALERIA IDFOLHA" },
    { id: "action_hr_gallery_folhapgto", reply: "action_hr_gallery_folhapgto", label: "💵 GALERIA FOLHA PGTO" },
    { id: "action_hr_gallery_presencas", reply: "action_hr_gallery_presencas", label: "📋 GALERIA DESCRITIVO PRESENÇA" },
    { id: "action_hr_gallery_funcionarios", reply: "action_hr_gallery_funcionarios", label: "👷 FUNCIONÁRIOS RH" },
  ];
  return definitions.map(definition => {
    const option = options.find(option => draftReplyId(option).trim().toLowerCase() === definition.id);
    return definition.id === "action_hr_gallery_presencas" ? { ...option, ...definition } : option || definition;
  });
}

function userAvatar(account) {
  const name = String(account?.name || account?.username || "Usuário").trim();
  const parts = name.split(/\s+/).filter(Boolean);
  const initials = `${parts[0]?.[0] || "U"}${parts.length > 1 ? parts.at(-1)?.[0] || "" : ""}`.toUpperCase();
  return `<span class="chat-avatar chat-avatar--user" aria-hidden="true">${escapeHtml(initials)}</span>`;
}

function mainMenuDiaryRank(option) {
  const replyId = String(option?.reply || option?.id || "").trim().toLowerCase();
  if (replyId === "start_pending_construction_diary" || replyId === "resume_latent_construction_diary") return 2;
  if (replyId === "append_today_construction_diary_photos") return 1;
  if (replyId === "start_today_pending_attendance") return 1.5;
  return 0;
}

function powerBiDashboardOption() {
  return { id: "action_powerbi_dashboard", reply: "action_powerbi_dashboard", label: "📊 POWER BI" };
}


function areaMenuLabel(option) {
  return normalizedDateText(option?.label || option?.title).replace(/^[^\p{L}]+/u, "").trim();
}

function isPersonalExpensesArea(option) {
  return draftReplyId(option).trim().toLowerCase() === "group_personal_expenses"
    || areaMenuLabel(option) === "gastos pessoais";
}

function energeticAreaOptions(options) {
  const hasPowerBi = options.some(option => draftReplyId(option).trim().toLowerCase() === "action_powerbi_dashboard");
  // Preserve Power BI for the same menu responses, replacing the retired area in place.
  const powerBiIndex = hasPowerBi ? -1 : options.findIndex(isPersonalExpensesArea);
  return options.flatMap((option, index) => {
    if (draftReplyId(option).trim().toLowerCase() === "action_cameras") return [];
    if (index === powerBiIndex || draftReplyId(option).trim().toLowerCase() === "action_powerbi_dashboard") {
      const powerBi = index === powerBiIndex ? powerBiDashboardOption() : option;
      return [powerBi, { id: "action_cameras", reply: "action_cameras", label: "📷 CÂMERAS" }];
    }
    if (isPersonalExpensesArea(option)
      || draftReplyId(option).trim().toLowerCase() === "group_nb_participacoes"
      || areaMenuLabel(option) === "nb participacoes") return [];
    return [option];
  });
}

function draftMenuOptions(message) {
  const question = String(message?.question || message?.prompt || message?.text || "");
  const options = Array.isArray(message?.options)
    ? message.options.map(option => ({ ...option })).filter(option => !isInlineDraftSaveOption(option)
      && !["action_contractor_reports", "home-pending-supplier-payments-report"].includes(String(option?.reply || option?.id || "").trim().toLowerCase()))
    : [];
  // LOG DE AÇÕES belongs to the Auditoria e Documentos submenu. Filter it
  // from the root area chooser even if an older VM response still includes
  // the legacy option there; do not synthesize it into the root menu.
  const isRootAreaMenu = isInitialAreaSelectionMenu(message);
  const hasPendingDiaryList = options.some(option => draftReplyId(option).trim().toLowerCase() === "start_pending_construction_diary");
  const menuOptions = isRootAreaMenu
    ? options
      .filter(option => String(option?.reply || option?.id || "").trim().toLowerCase() !== "audit_log")
      .sort((left, right) => mainMenuDiaryRank(left) - mainMenuDiaryRank(right))
      .map(option => {
        const replyId = String(option?.reply || option?.id || "").trim().toLowerCase();
        if (replyId === "append_today_construction_diary_photos") return { ...option, tone: undefined };
        if (replyId === "start_pending_construction_diary"
          || (replyId === "resume_latent_construction_diary" && !hasPendingDiaryList)) {
          return {
            ...option,
            tone: "danger",
            menuDisplayLabel: String(option.label || option.title).replace(/(?:come[çc]ar|continuar)\s+di[áa]rio\s+de\s+obras/i, "DIÁRIO"),
          };
        }
        if (replyId === "resume_latent_construction_diary") return { ...option, tone: undefined };
        return option;
      })
    : options;
  if (isRootAreaMenu) return energeticAreaOptions(menuOptions);
  if (!/RASCUNHOS?/i.test(question)) return menuOptions;

  const deleteIds = new Set(menuOptions
    .map(option => String(option.reply || option.id || ""))
    .filter(value => value.startsWith("draft_delete:"))
    .map(value => value.slice("draft_delete:".length)));
  const result = [];
  const resumeIds = new Set();
  for (const option of menuOptions) {
    const reply = String(option.reply || option.id || "");
    if (reply.startsWith("draft_delete:")) {
      const draftId = reply.slice("draft_delete:".length);
      const rawLabel = String(option.label || option.title || draftId);
      const title = rawLabel.replace(/^🗑️\s*EXCLUIR\s*•\s*/i, "").replace(/^▶️\s*RETOMAR\s*•\s*/i, "");
      result.push({ ...option, label: `🗑️ EXCLUIR • ${title}` });
      continue;
    }
    if (reply.startsWith("draft_resume:")) {
      const draftId = reply.slice("draft_resume:".length);
      if (resumeIds.has(draftId)) continue;
      resumeIds.add(draftId);
    }
    result.push(option);
    if (!reply.startsWith("draft_resume:")) continue;
    const draftId = reply.slice("draft_resume:".length);
    if (!draftId || deleteIds.has(draftId)) continue;
    const rawLabel = String(option.label || option.title || draftId);
    const title = rawLabel.replace(/^▶️\s*RETOMAR\s*•\s*/i, "");
    result.push({ id: `draft_delete:${draftId}`, reply: `draft_delete:${draftId}`, label: `🗑️ EXCLUIR • ${title}` });
  }
  return result;
}

function isInlineDraftSaveOption(option) {
  const reply = String(option?.reply || option?.id || "").trim().toLowerCase();
  const label = String(option?.label || option?.title || "");
  return reply === "save_draft_main_menu"
    || reply === "draft_menu"
    || reply === "portal_draft_exit_save"
    || reply === "portal_transfer_draft_save"
    || reply.startsWith("draft_resume:")
    || reply.startsWith("draft_delete:")
    || /salvar\s+rascunho\s+e\s+retornar\s+ao\s+menu\s+(inicial|principal)/i.test(label);
}

function draftReplyId(option) {
  const scopedId = String(option?.id || "");
  const reply = String(option?.reply || "");
  if (scopedId.startsWith("choice:") && (/^\d+$/.test(reply) || reply.startsWith("choice:"))) {
    return scopedId;
  }
  return reply || scopedId;
}

function launchPayrollEntryId(option) {
  return String(draftReplyId(option)).match(/^(?:choice:launch_payroll_entries:)?(\d+)$/)?.[1] || "";
}

function launchPayrollSelectionKey(message) {
  const id = String(message?.id || "").trim();
  if (id) return `id:${id}`;
  const replyIds = Array.isArray(message?.options) ? message.options.map(option => String(draftReplyId(option))) : [];
  return JSON.stringify([String(message?.question || message?.prompt || ""), replyIds]);
}

function normalizedDateText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

function isPendingDocumentUpdatePoll(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText([message?.question, message?.prompt, message?.text]
    .filter(Boolean)
    .join(" "));
  return /\bqual\s+documento\s+pendente\s+deseja\s+atualizar\b/u.test(question);
}

function pendingDocumentRecordId(option) {
  const explicitId = [option?.document_id, option?.documentId, option?.record_id, option?.recordId]
    .map(value => String(value ?? "").trim())
    .find(value => /^\d+$/u.test(value));
  if (explicitId) return explicitId;

  for (const value of [option?.reply, option?.id]) {
    const reference = String(value ?? "").trim();
    const match = reference.match(/^(?:document|doc):(\d+)$/iu) || reference.match(/^(\d+)$/u);
    if (match) return match[1];
  }

  const label = String(option?.label || option?.title || "");
  const match = label.match(/^\s*(\d+)\s*[-–—]\s+/u)
    || label.match(/^\s*.*?\bASSINAR\s*[—–-]\s*(\d+)\s*[-–—]\s+/iu);
  return match?.[1] || "";
}

function documentDeleteAction(option, message) {
  if (option?.terminal_option) return null;
  if (option?.delete_action) return option.delete_action;
  if (!isPendingDocumentUpdatePoll(message)) return null;
  const documentId = pendingDocumentRecordId(option);
  if (!documentId) return null;
  return {
    id: `pending_document_delete:${documentId}`,
    reply: `pending_document_delete:${documentId}`,
    title: "🗑️ EXCLUIR",
  };
}

function isMultipleLaunchSupplierPoll(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText([
    message?.question,
    message?.prompt,
    message?.text,
  ].filter(Boolean).join(" "));
  return /\bha\s+mais\s+de\s+um\s+fornecedor\b/u.test(question)
    && /\bnas\s+linhas\b/u.test(question)
    && /\bqual\s+fornecedor\b/u.test(question)
    && /\bagrupar\b/u.test(question)
    && /\bnovo\s+pedido\b/u.test(question);
}

function databaseFilterForView(messages = []) {
  const databaseFilter = latestDatabaseFilter(messages);
  if (databaseFilter) return databaseFilter;

  const latestPoll = [...messages].reverse()
    .find(message => message?.role !== "user" && message?.type === "poll");
  return isMultipleLaunchSupplierPoll(latestPoll)
    ? { key: "", message: latestPoll }
    : null;
}

function expiredTemporaryAttachmentOptions(message, options) {
  const messageText = normalizedDateText([
    message?.question,
    message?.prompt,
    message?.text,
    message?.caption,
  ].filter(Boolean).join(" "));
  const isExpiredTemporaryAttachment = /anexo\s+temporario\s+nao\s+esta\s+mais\s+disponivel/.test(messageText)
    && /dados\s+do\s+formulario\s+foram\s+preservados/.test(messageText)
    && /reenvie\s+o\s+arquivo/.test(messageText);
  if (!isExpiredTemporaryAttachment || options.some(option => draftReplyId(option).trim().toLowerCase() === "attachment_upload_skip")) {
    return options;
  }
  return [...options, {
    id: "attachment_upload_skip",
    reply: "attachment_upload_skip",
    label: "➡️ PROSSEGUIR SEM ANEXO",
  }];
}

function databaseFilteredOptions(message, options, draft = "", enabled = true) {
  if (!enabled || (message?.databaseFilter !== true && !isMultipleLaunchSupplierPoll(message))) return options;
  // The server can match supplier IDs and normalized fields absent from these labels.
  if (isSupplierGroupingDatabaseFilter(message)) return options;
  const query = String(draft || "").trim();
  if (!query || (query.split(/\s+/u).length > 2 && !supportsFullNameDatabaseFilter(message) && !isMultipleLaunchSupplierPoll(message))) return options;
  const words = normalizeSearchText(query).split(' ').filter(Boolean);
  if (!words.length) return options;
  return options.filter(option => {
    const replyId = String(option?.reply || option?.id || "").trim();
    if (replyId === PRESENCE_OTHER_DATES_REPLY_ID || replyId === 'pending_attendance_other_date') return true;
    if (isDatabaseRegistrationOption(option)) return true;
    const searchable = normalizeSearchText([
      option?.label,
      option?.title,
      option?.name,
      option?.displayName,
      option?.text,
      option?.searchText,
      option?.value,
      option?.id,
      option?.reply,
    ].filter(value => value != null).join("\0"));
    return matchesSearchTerms(searchable, words);
  });
}

function numericChoiceId(option) {
  const label = String(option?.label || option?.title || "");
  const labelMatch = label.match(/^\s*(\d+)\s*(?:[-–—:]|$)/u);
  if (labelMatch) return Number(labelMatch[1]);

  for (const candidate of [option?.source_values?.ID, option?.sourceValues?.ID, option?.ID, option?.id, option?.reply]) {
    const value = String(candidate ?? "").trim();
    if (/^\d+$/u.test(value)) return Number(value);
  }
  return null;
}

function orderMeasurementUnitOptions(message, options) {
  if (message.presentation === "product_unit_frequency") return options;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  if (!/\bunidade\s+de\s+medida\b/u.test(question)) return options;

  const rows = options.map((option, index) => {
    const label = String(option?.label || option?.title || "");
    return {
      option,
      index,
      id: numericChoiceId(option),
      isRecommended: option?.recommended === true || /⭐/u.test(label),
    };
  });
  if (rows.filter(row => row.id !== null).length < 2 && !rows.some(row => row.isRecommended && row.index > 0)) return options;

  return rows
    .sort((left, right) => {
      if (left.isRecommended !== right.isRecommended) return left.isRecommended ? -1 : 1;
      if (left.id === null) return right.id === null ? left.index - right.index : 1;
      if (right.id === null) return -1;
      return left.id - right.id || left.index - right.index;
    })
    .map(row => row.option);
}

function orderWorksiteVisitBranchOptions(message, options) {
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  if (!/\bqual\s+(?:e\s+)?a\s+filial\s+da\s+visita\s+em\s+obra\b/u.test(question)) return options;
  const preferred = [], others = [];
  for (const option of options) {
    const label = String(option?.label || option?.title || '').trim().replace(/^(?:⭐\s*)+/u, '');
    const code = label.match(/^\d+\s*[-–—]\s*(\d+)\s*[-–—]/u)?.[1]
      ?? label.match(/^(\d{3})\s*[-–—]/u)?.[1];
    if (code === '004') preferred.push({ ...option, worksiteVisitBranchLabel: `⭐ ${label}` });
    else others.push(option);
  }
  return [...preferred, ...others];
}

function orderProvisionPaymentMethodOptions(message, options, activeFlow) {
  if (activeFlow?.id !== "payment_settlement") return options;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  if (!/\bforma\s+de\s+pagamento\b/u.test(question)) return options;
  if (message.presentation === "payment_method_frequency") return options;

  // Only rearrange database choices. Non-numeric controls keep their slots,
  // and the original objects/reply IDs are preserved for submission.
  const rows = options.map((option, index) => ({ option, index, id: numericChoiceId(option) }));
  const ordered = rows.filter(row => row.id !== null)
    .sort((left, right) => left.id - right.id || left.index - right.index);
  let next = 0;
  return rows.map(row => row.id === null ? row.option : ordered[next++].option);
}

function paymentProvisionProductOptions(message, options, activeFlow, currentPoll) {
  if (!currentPoll || activeFlow?.id !== "payment_provision") return options;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  if (!/\bqual\s+(?:e\s+)?(?:o\s+)?produto\b/u.test(question)) return options;
  return options.filter(option => numericChoiceId(option) !== 0 || normalizedDateText(
    option?.label || option?.title || option?.text,
  ).replace(/^[^a-z]+/u, "").trim() !== "em branco");
}

function formatDateDraft(value, deleting = false) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 8);
  if (digits.length < 2) return digits;
  if (digits.length === 2) return deleting ? digits : `${digits}/`;
  if (digits.length < 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  if (digits.length === 4) {
    const month = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    return deleting ? month : `${month}/`;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function isActiveDocumentIdQuestion(messages = []) {
  const latest = [...messages].reverse().find(message => message?.role !== "user");
  const question = String(latest?.question || latest?.prompt || latest?.text || "").toUpperCase();
  return /CPF\s*\/\s*CNPJ/.test(question)
    && /COMPROVANTE/.test(question)
    && /(?:APONTAR|INFORMAR)/.test(question);
}

function formatDocumentIdDraft(value) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 14);
  if (digits.length <= 11) {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length <= 12) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

function dateDraftCaret(rawValue, rawCaret, formattedValue) {
  const caret = Number.isFinite(rawCaret) ? rawCaret : String(rawValue || "").length;
  if (caret >= String(rawValue || "").length && formattedValue.length > String(rawValue || "").length) {
    return formattedValue.length;
  }
  const digitCount = (String(rawValue || "").slice(0, caret).match(/\d/g) || []).length;
  if (!digitCount) return 0;
  let seen = 0;
  for (let index = 0; index < formattedValue.length; index += 1) {
    if (/\d/.test(formattedValue[index])) seen += 1;
    if (seen === digitCount) return index + 1;
  }
  return formattedValue.length;
}

function datePickerTriggerMarkup(busy) {
  return `<div class="chat-date-picker-trigger-wrap"><button class="chat-date-picker-trigger" type="button" data-action="open-date-picker" aria-label="Selecionar data pelo calendário" title="Selecionar data pelo calendário"${busy ? " disabled" : ""}>📅</button></div>`;
}

function navigationOptionKind(option) {
  const replyId = draftReplyId(option).trim().toLowerCase();
  const label = String(option?.label || option?.title || "");
  if (option?.navigation_back === true
    || replyId === "navigation_back"
    || /retornar\s+(?:à|a)\s+pergunta\s+anterior/i.test(label)) return "back";
  if (option?.navigation_main_menu === true
    || replyId === "navigation_main_menu"
    || /retornar\s+ao\s+menu\s+(?:inicial|principal)/i.test(label)) return "home";
  return "";
}

function draftTitle(option) {
  return String(option?.label || option?.title || option?.id || "")
    .replace(/^🗑️\s*EXCLUIR\s*•\s*/i, "")
    .replace(/^▶️\s*RETOMAR\s*•\s*/i, "");
}

function pollButton(option, busy, { deleteButton = false, deleteClass = "chat-draft-delete", galleryButton = false, launchMenuButton = false, suppliesButton = false, displayLabel = null, displayIcon = "", finishAttachments = false, diaryVisit = false, inLocoVisit = false, edited = false } = {}) {
  const replyId = draftReplyId(option);
  const label = option.label || option.title || option.id;
  const disabled = busy || option?.disabled === true;
  if (replyId === LAUNCH_ATTACHMENT_CONTINUE_ID) {
    return `<button class="chat-choice-button chat-choice-button--finish" type="button" data-action="finish-flow"${disabled ? " disabled" : ""}>${escapeHtml(label)}</button>`;
  }
  if (finishAttachments) {
    return `<button class="chat-choice-button chat-choice-button--finish" type="button" data-action="finish-flow" aria-label="Finalizar anexos"${disabled ? " disabled" : ""}>✅ FINALIZAR</button>`;
  }
  if (deleteButton) {
    const title = option?.deleteTitle || draftTitle(option);
    const noun = option?.deleteFor === "document" ? "documento" : "rascunho";
    return `<button class="${escapeHtml(deleteClass)}" type="button" data-action="select-reply" data-reply-id="${escapeHtml(replyId)}" data-label="${escapeHtml(`Excluir ${noun} • ${title}`)}" aria-label="Excluir ${noun}: ${escapeHtml(title)}" title="Excluir ${noun}: ${escapeHtml(title)}"${disabled ? " disabled" : ""}>🗑️</button>`;
  }
  const toneClass = option?.tone === "danger"
    ? " chat-choice-button--danger"
    : option?.tone === "finish" ? " chat-choice-button--finish" : "";
  const galleryClass = galleryButton ? " chat-choice-button--gallery" : "";
  const launchMenuClass = launchMenuButton ? " chat-choice-button--launch-menu-primary" : "";
  const suppliesClass = suppliesButton ? " chat-choice-button--supplies" : "";
  const diaryClass = option.menuDisplayLabel ? " chat-choice-button--diary"
    : draftReplyId(option) === "start_today_pending_attendance" ? " chat-choice-button--today-attendance" : "";
  const galleryAttribute = galleryButton ? " data-gallery-button" : "";
  let content = displayIcon
    ? `<span class="chat-supplies-button-icon" aria-hidden="true">${escapeHtml(displayIcon)}</span><span class="chat-supplies-button-text">${escapeHtml(displayLabel || label)}</span>`
    : displayLabel ? escapeHtml(displayLabel) : formatChatText(label);
  if (replyId === 'action_codex') {
    content = `<svg class="chat-choice-button__codex-icon" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>${content}`;
  }
  if (edited) content = `<span role="img" aria-label="Editado">⭐</span> ${content}`;
  if (replyId === 'pending_payment_provisions_due' && !String(label).trimStart().startsWith('🔴')) {
    content = `🔴 ${content}`;
  }
  if (inLocoVisit) {
    const prefix = String(label).match(/^\s*\d+\s*-\s*/)?.[0] || '';
    const text = String(label).slice(prefix.length).replace(/⭐\uFE0F?\s*/gu, '');
    content = `${formatChatText(prefix)}<span class="chat-diary-in-loco-visit" role="img" aria-label="Visita em campo" title="Visita em campo nesta data e filial">⭐</span> ${formatChatText(text)}`;
  } else if (diaryVisit && diaryFieldVisitOptionId(option)) {
    const date = String(label).match(/(\(\d{2}\/\d{2}\/\d{4}\))\s*$/);
    const icon = '<span class="chat-diary-field-visit" role="img" aria-label="Visita em campo" title="Visita em campo nesta data e filial">🏠</span>';
    content = date ? `${formatChatText(String(label).slice(0, date.index))}<span class="chat-diary-visit-date">${escapeHtml(date[1])}${icon}</span>` : `${content}${icon}`;
  }
  if (replyId.trim().toLowerCase() === "action_rhid_attendance_report") {
    return `<button class="chat-choice-button" type="button" data-action="open-rhid-attendance-report" data-reply-id="${escapeHtml(replyId)}" aria-label="Abrir relatório de presenças RHID"${disabled ? " disabled" : ""}>${formatChatText(label)}</button>`;
  }
  if (replyId === 'action_rhid_monthly_signing') {
    return `<button class="chat-choice-button chat-choice-button--danger" type="button" data-action="open-rhid-monthly-signing" data-value="${escapeHtml(option.month)}" aria-label="Abrir relatórios mensais RHID"${disabled ? " disabled" : ""}>${escapeHtml(label)}</button>`;
  }
  if (replyId === 'action_rhid_monthly_preview') {
    return `<button class="chat-choice-button${galleryClass}" type="button" data-action="open-rhid-monthly-preview"${galleryAttribute}${disabled ? " disabled" : ""}>${content}</button>`;
  }
  if (replyId === RHID_SIGNED_GALLERY_ID) {
    return `<button class="chat-choice-button${galleryClass}" type="button" data-action="open-rhid-signed-gallery" data-reply-id="${RHID_SIGNED_GALLERY_ID}"${galleryAttribute}${disabled ? " disabled" : ""}>${content}</button>`;
  }
  if (replyId.trim().toLowerCase() === "document_signing_draw_signature") {
    return `<button class="chat-choice-button${toneClass}${galleryClass}${launchMenuClass}" type="button" data-action="open-signature-pad" data-label="${escapeHtml(label)}"${galleryAttribute}${disabled ? " disabled" : ""}>${formatChatText(label)}</button>`;
  }
  const observationClass = replyId === "description_observation_keep"
    || replyId === "choice:observacao_grupo_baixa:description_observation_keep"
    ? " chat-choice-button--observation" : "";
  if (observationClass) content = `<span class="chat-choice-button__observation">${content}</span>`;
  return `<button class="chat-choice-button${toneClass}${galleryClass}${launchMenuClass}${suppliesClass}${diaryClass}${observationClass}" type="button" data-action="select-reply" data-reply-id="${escapeHtml(replyId)}" data-label="${escapeHtml(label)}"${galleryAttribute}${disabled ? " disabled" : ""}>${content}</button>`;
}

function compressionPreviewData(message) {
  return message?.attachment_compression_preview
    || message?.attachmentCompressionPreview
    || message?.attachment_compression
    || null;
}

function compressionChoiceOption(options, choice) {
  const expected = choice === "compressed"
    ? ["attachment_compression_use_compressed", "attachment_compression_use"]
    : ["attachment_compression_use_original", "attachment_compression_keep"];
  return options.find(option => expected.includes(draftReplyId(option).trim().toLowerCase())) || null;
}

function compressionPreviewMedia(item, label) {
  const mimeType = String(item?.mimeType || "").toLocaleLowerCase();
  const fileName = String(item?.fileName || "arquivo");
  const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(fileName);
  const media = item?.previewUrl
    ? `<img class="chat-compression-preview__image" src="${escapeHtml(item.previewUrl)}" alt="Prévia da versão ${escapeHtml(label)}">`
    : `<span class="chat-compression-preview__icon" aria-hidden="true">${isPdf ? "📄" : "🖼️"}</span>`;
  return `<div class="chat-compression-preview__media">${media}</div>`;
}

function compressionPreviewMarkup(preview, options, busy) {
  if (!preview?.original || !preview?.compressed) return "";
  const original = preview.original;
  const compressed = preview.compressed;
  const originalOption = compressionChoiceOption(options, "original");
  const compressedOption = compressionChoiceOption(options, "compressed");
  const choiceButton = (option, label) => option
    ? pollButton({ ...option, label }, busy)
    : "";
  return `<div class="chat-compression-preview" role="group" aria-label="Comparar anexo original e comprimido">
    <article class="chat-compression-preview__card">
      <strong>ORIGINAL — ${escapeHtml(formatBytes(original.size))}</strong>
      ${compressionPreviewMedia(original, "original")}
      <small>${escapeHtml(original.fileName || "arquivo")}</small>
      ${choiceButton(originalOption, "Usar original")}
    </article>
    <article class="chat-compression-preview__card">
      <strong>COMPRIMIDA — ${escapeHtml(formatBytes(compressed.size))}</strong>
      ${compressionPreviewMedia(compressed, "comprimida")}
      <small>${escapeHtml(compressed.fileName || "arquivo")}</small>
      ${choiceButton(compressedOption, "Usar comprimida")}
    </article>
  </div>`;
}

function changeTableMarkup(table = {}) {
  table = table || {};
  const headers = Array.isArray(table.headers) && table.headers.length
    ? table.headers
    : ["Mudança", "Campo", "Antes", "Depois"];
  const rows = Array.isArray(table.rows) ? table.rows : [];
  if (!rows.length) return "";
  return `<div class="chat-change-table" role="table" aria-label="Alterações no cadastro do fornecedor"><strong>${formatChatText(table.title || "⚠️ ALTERAÇÕES NO CADASTRO DO FORNECEDOR")}</strong><div class="chat-change-table-row chat-change-table-row--header" role="row">${headers.map(header => `<span role="columnheader">${escapeHtml(header)}</span>`).join("")}</div>${rows.length ? rows.map(row => `<div class="chat-change-table-row" role="row">${[row?.change ?? row?.index ?? "-", row?.field ?? "-", row?.before ?? "EM BRANCO", row?.after ?? "EM BRANCO"].map((value, index) => `<span class="chat-change-table-cell${index === 2 ? " is-before" : index === 3 ? " is-after" : ""}" role="cell">${escapeHtml(value)}</span>`).join("")}</div>`).join("") : `<div class="chat-change-table-empty">Nenhuma alteração identificada.</div>`}</div>`;
}

function changeTableQuestion(message, table) {
  const question = String(message?.question || message?.prompt || message?.text || "");
  if (!table) return question;
  return question.replace(/\nMUDANÇA\s*\|[\s\S]*$/i, "").trim();
}

function presenceSummaryQuestion(question, table) {
  if (!isPresenceSummaryTable(table)) return question;
  const lines = String(question).split(/\r?\n/);
  const heading = lines[0].trim();
  if (!/CONFIRMA A ATUALIZAÇÃO DESTAS PRESENÇAS\?/i.test(heading)) return question;
  const rows = Array.isArray(table) ? table : table.rows;
  const normalizeValue = value => String(value ?? "-").replace(/\s+/g, " ").trim();
  const representedRows = new Set(rows
    .filter(row => Array.isArray(row) && row.length >= 4 && row.every(cell =>
      cell && typeof cell === "object"
      && (cell.value == null || ["string", "number"].includes(typeof cell.value))))
    .flatMap(row => [
      JSON.stringify(row.map(cell => normalizeValue(cell.value))),
      JSON.stringify(row.map(cell => normalizeValue(`${cell.label}: ${cell.value ?? "-"}`))),
    ]));
  const extraLines = lines.slice(1).filter(line =>
    !representedRows.has(JSON.stringify(line.split("|").map(normalizeValue))));
  return [ /^✅/.test(heading) ? heading : `✅ ${heading}`, ...extraLines ].join("\n").trim();
}

function isSignedDocumentMessage(message) {
  if (message?.type !== "document") return false;
  const label = normalizedDateText(message?.caption || message?.fileName || message?.text);
  return /\bdocumento\s+assinado\b/.test(label)
    || /\bassinado\s+e\s+enviado\b/.test(label)
    || /\bassinatura\s+aplicada\b/.test(label);
}

function isAutomaticMainMenuMessage(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  return /qual\s+area\s+voce\s+deseja\s+acessar/.test(question);
}

function isSuppliesLaunchMenu(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  return /suprimentos/.test(question) && /qual\s+fluxo\s+voce\s+deseja\s+iniciar/.test(question);
}

function isSuppliesRegistrationMenu(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  return /efetuar\s+cadastros/.test(question);
}

function isAuditDocumentsMenu(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  return /auditoria\s+e\s+documentos/.test(question)
    && /qual\s+fluxo\s+voce\s+deseja\s+iniciar/.test(question);
}

function documentsGalleryOption() {
  return { id: "action_documents_gallery", reply: "action_documents_gallery", label: "📄 GALERIA DOCUMENTOS" };
}

const REGISTRATION_GALLERIES = Object.freeze([
  ["group", "grupo", "action_group_gallery", "GALERIA GRUPO"],
  ["family", "familia", "action_family_gallery", "GALERIA FAMÍLIA"],
  ["subfamily", "subfamilia", "action_subfamily_gallery", "GALERIA SUBFAMÍLIA"],
  ["product", "produto", "action_product_gallery", "GALERIA PRODUTO"],
  ["supplier", "fornecedor", "action_supplier_gallery", "GALERIA FORNECEDOR"],
  ["account", "conta", "action_account_gallery", "GALERIA CONTA"],
  ["material_type", "tipo(?: de)? material", "action_material_type_gallery", "GALERIA TIPO DE MATERIAL"],
  ["measurement_unit", "unidade(?: de)? medida", "action_unit_of_measure_gallery", "GALERIA UNIDADE DE MEDIDA"],
].map(([action, name, id, label]) => ({
  action: "action_register_supply_" + action, id, reply: id, label,
  match: new RegExp("\\bcadastr\\w*\\s+(?:(?:de|um|uma)\\s+)?" + name + "\\s*$"),
})));

function registrationGalleryForOption(option) {
  const label = normalizedDateText(option?.label || option?.title).replace(/\s+/g, " ");
  const reply = draftReplyId(option).trim().toLowerCase();
  return REGISTRATION_GALLERIES.find(gallery => gallery.action === reply)
    || REGISTRATION_GALLERIES.find(gallery => gallery.match.test(label));
}

function registrationOptionOrder(option) {
  const gallery = registrationGalleryForOption(option);
  return gallery ? REGISTRATION_GALLERIES.indexOf(gallery) : REGISTRATION_GALLERIES.length;
}

function isDemandsTaskMenu(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  return /demandas/.test(question) && /qual\s+fluxo\s+voce\s+deseja\s+iniciar/.test(question);
}

const HUMAN_RESOURCES_ACTIONS = new Set([
  "action_create_supplier_attendance",
  "action_register_hr_activity",
  "action_hr_registrations",
  "action_validate_attendance",
  "action_hr_registration",
  "action_construction_contracts",
]);

const RETIRED_HR_ACTIONS = new Set([
  "action_link_attendance_payment",
  "action_hr_reports",
  "action_hr_report",
  "action_attendance_reports_by_date",
  "action_attendance_supplier_report",
  "action_attendance_single_day_report",
  "action_attendance_period_report",
]);

function isHumanResourcesMenu(message) {
  if (message?.type !== "poll") return false;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  if (!/recursos\s+humanos/.test(question)) return false;
  return (message.options || []).some(option => HUMAN_RESOURCES_ACTIONS.has(draftReplyId(option).trim().toLowerCase()));
}

function humanResourcesReportInsertion(message, options) {
  if (message?.type !== "poll") return null;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  if (!/recursos\s+humanos/.test(question)) return null;
  if (options.some(option => draftReplyId(option).trim().toLowerCase() === "action_rhid_attendance_report")) return null;
  const actionIds = new Set(options.map(option => draftReplyId(option).trim().toLowerCase()));
  if (![...HUMAN_RESOURCES_ACTIONS].some(id => actionIds.has(id))) return null;
  const contractIndex = options.findIndex(option => /contrato/.test(normalizedDateText(option?.label || option?.title || ""))
    || /contrat/.test(draftReplyId(option)));
  if (contractIndex < 0) return null;
  return {
    index: contractIndex + 1,
    option: {
      id: "action_rhid_attendance_report",
      reply: "action_rhid_attendance_report",
      label: "📊 RELATÓRIO DE PRESENÇAS RHID",
    },
  };
}

function isWorksiteVisitOption(option) {
  if (draftReplyId(option).trim().toLowerCase() === "action_construction_visit") return true;
  const label = normalizedDateText(option?.label || option?.title || "");
  return /\bapontar\s+visita\s+em\s+obra\b/.test(label);
}

function isLaunchFlowOption(option) {
  const replyId = draftReplyId(option).trim().toLocaleLowerCase("pt-BR");
  return replyId === "new_document" || replyId === "action_supply_launches"
    || /\blancamentos\b/.test(normalizedDateText(option?.label || option?.title || ""));
}

function isSupplyPaymentOption(option) {
  const replyId = draftReplyId(option).trim().toLocaleLowerCase("pt-BR");
  return replyId === "payment"
    || /\bprovisao\b/.test(normalizedDateText(option?.label || option?.title || ""));
}

function isSupplyQuoteOption(option) {
  return draftReplyId(option).trim().toLowerCase() === "action_new_quotation"
    || /^nova\s+cotacao$/.test(normalizedDateText(option?.label || option?.title || "").replace(/[^\p{L}\p{N}\s]/gu, "").trim());
}

function isSupplyAssetOption(option) {
  return draftReplyId(option).trim().toLowerCase() === "action_supply_fixed_assets"
    || /^imobilizados?$/.test(normalizedDateText(option?.label || option?.title || "").replace(/[^\p{L}\p{N}\s]/gu, "").trim());
}

function quoteGalleryOption() {
  return { id: "action_quote_gallery", reply: "action_quote_gallery", label: "GALERIA DE COTAÇÕES" };
}

function assetGalleryOption() {
  return { id: "action_asset_hub", reply: "action_asset_hub", label: "IMOBILIZADOS" };
}

function isSupplyRegistrationOption(option) {
  if (['action_supply_registrations', 'registrations'].includes(draftReplyId(option).trim().toLowerCase())) return true;
  const label = normalizedDateText(option?.label || option?.title || "").replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return /^(?:efetuar\s+)?cadastros$/.test(label);
}

function registrationGalleryHubOption() {
  return { id: "action_registration_hub", reply: "action_registration_hub", label: "GALERIA DE CADASTROS" };
}

function suppliesOptionVisual(option) {
  const label = normalizedDateText(option?.label || option?.title || "");
  if (isLaunchFlowOption(option)) return { displayIcon: "🧾", displayLabel: "LANÇAMENTOS" };
  if (isSupplyPaymentOption(option)) return { displayIcon: "📅", displayLabel: "PGTO PROVISÃO E RECORRENTES" };
  if (/\bcadastros?\b/.test(label)) return { displayIcon: "🗂️", displayLabel: "EFETUAR CADASTROS" };
  if (/\bobter\s+dados\b/.test(label)) return { displayIcon: "📊", displayLabel: "OBTER DADOS" };
  if (/\bcotacao\b/.test(label)) return { displayIcon: "📝", displayLabel: "NOVA COTAÇÃO" };
  if (/\bimobilizados?\b/.test(label)) return { displayIcon: "🏷️", displayLabel: "IMOBILIZADOS" };
  return {};
}

function suppliesMenuChoices(options, galleries, busy) {
  const launches = options.find(isLaunchFlowOption);
  const payment = options.find(isSupplyPaymentOption);
  const others = options.filter(option => option !== launches && option !== payment);
  const registration = others.find(option => ['action_supply_registrations', 'registrations'].includes(draftReplyId(option).trim().toLowerCase()))
    || others.find(isSupplyRegistrationOption);
  const primary = option => option ? pollButton(option, busy, { suppliesButton: true, ...suppliesOptionVisual(option) }) : "";
  const gallery = (option, label) => option ? pollButton(option, busy, { galleryButton: true, displayLabel: label }) : "";
  const pair = (option, firstGallery, firstLabel, secondGallery, secondLabel, thirdGallery, thirdLabel, fourthGallery, fourthLabel) => `<div class="chat-supplies-pair${fourthGallery ? " chat-supplies-pair--four-galleries" : thirdGallery ? " chat-supplies-pair--three-galleries" : ""}">
    <div class="chat-supplies-pair__primary">${primary(option)}</div>
    <div class="chat-gallery-actions">${gallery(firstGallery, firstLabel)}${gallery(secondGallery, secondLabel)}${gallery(thirdGallery, thirdLabel)}${gallery(fourthGallery, fourthLabel)}</div>
  </div>`;
  return `<div class="chat-choice-columns chat-choice-columns--launch-menu">
    ${pair(launches, galleries.orders, "PEDIDOS", galleries.launches, "LANÇAMENTOS", galleries.notasSefaz, "NOTAS FISCAIS SEFAZ")}
    ${pair(payment, galleries.payments, "PGTOS PREVISTOS", galleries.provisionDescription, "DESCRITIVO PROVISÃO", galleries.recurring, "DESPESAS RECORRENTES", galleries.dda, "GALERIA DDA")}
    <div class="chat-supplies-extras">${others.map(option => {
      const sideGallery = isSupplyQuoteOption(option)
        ? gallery(galleries.quotes, "GALERIA DE COTAÇÕES")
        : isSupplyAssetOption(option) ? gallery(galleries.assets, "IMOBILIZADOS")
          : option === registration ? gallery(galleries.registrations, "GALERIA DE CADASTROS") : "";
      return `<div class="chat-supplies-extra-pair"><div class="chat-supplies-extras__primary">${primary(option)}</div>${sideGallery ? `<div class="chat-gallery-actions">${sideGallery}</div>` : ""}</div>`;
    }).join("")}</div>
  </div>`;
}

function pairedGalleryMenuChoices(options, descriptor, busy) {
  const galleries = new Map(options.map(option => [draftReplyId(option).trim().toLowerCase(), option]));
  return `<div class="chat-choice-columns chat-choice-columns--paired-menu">${options.filter(option => !descriptor.pairs.some(pair => pair.id === draftReplyId(option).trim().toLowerCase())).map(option => {
    const pair = galleryPairForOption(option, descriptor.pairs);
    return `<div class="chat-menu-gallery-pair"><div class="chat-menu-gallery-pair__primary">${pollButton(option, busy)}</div>${pair ? `<div class="chat-gallery-actions">${pollButton(galleries.get(pair.id), busy, { galleryButton: true })}</div>` : ""}</div>`;
  }).join("")}</div>`;
}

function launchGalleryOption() {
  return { id: "action_launch_gallery", reply: "action_launch_gallery", label: "GAL. LANÇAMENTOS" };
}

function ordersGalleryOption() {
  return { id: "action_orders_gallery", reply: "action_orders_gallery", label: "GALERIA PEDIDOS" };
}

function tasksGalleryOption() {
  return { id: "action_tasks_gallery", reply: "action_tasks_gallery", label: "GALERIA TAREFAS" };
}

function paymentProgrammingGalleryOption() {
  return { id: "action_payment_programming_gallery", reply: "action_payment_programming_gallery", label: "GAL. PGTOS PREVISTOS" };
}

function recurringExpensesGalleryOption() {
  return { id: "action_recurring_expenses_gallery", reply: "action_recurring_expenses_gallery", label: "GAL. DESPESAS RECORRENTES" };
}

function ddaGalleryOption() { return { id: "action_dda_gallery", reply: "action_dda_gallery", label: "GALERIA DDA" }; }

function notasSefazGalleryOption() { return { id: "action_notas_fiscais_sefaz_gallery", reply: "action_notas_fiscais_sefaz_gallery", label: "GALERIA NOTAS FISCAIS SEFAZ" }; }

function provisionDescriptionGalleryOption() {
  return { id: "action_provision_description_gallery", reply: "action_provision_description_gallery", label: "GAL. DESCRITIVO PROVISÃO" };
}

function menuOptionsWithoutApps(message, options) {
  const suppliesMenu = isSuppliesLaunchMenu(message);
  const registrationsMenu = isSuppliesRegistrationMenu(message);
  const pairedMenu = pairedGalleryMenu(message);
  const filtered = options.filter(option => {
    const replyId = draftReplyId(option).trim().toLowerCase();
    return !/(?:^|:)pending_delegated_tasks$/.test(replyId)
      && (!suppliesMenu || !isWorksiteVisitOption(option))
      && (!suppliesMenu || (replyId !== "action_launch_report" && !/\bobter\s+dados\b/.test(normalizedDateText(option?.label || option?.title || "")) && replyId !== "action_quote_gallery" && !['action_asset_gallery', 'action_asset_hub'].includes(replyId)))
      && (!pairedMenu || !pairedMenu.pairs.some(pair => pair.id === replyId))
      && !REGISTRATION_GALLERIES.some(gallery => gallery.id === replyId)
      && replyId !== "action_registration_hub"
      && replyId !== "action_apps" && replyId !== "action_launch_gallery" && replyId !== "action_orders_gallery"
      && replyId !== "action_tasks_gallery" && replyId !== "action_payment_programming_gallery"
      && replyId !== "action_recurring_expenses_gallery" && replyId !== "action_dda_gallery" && replyId !== "action_notas_fiscais_sefaz_gallery" && replyId !== "action_provision_description_gallery";
  });
  if (suppliesMenu) return [...filtered, ordersGalleryOption(), launchGalleryOption(), notasSefazGalleryOption(), paymentProgrammingGalleryOption(), provisionDescriptionGalleryOption(), recurringExpensesGalleryOption(), ddaGalleryOption(), ...(filtered.some(isSupplyQuoteOption) ? [quoteGalleryOption()] : []), ...(filtered.some(isSupplyAssetOption) ? [assetGalleryOption()] : []), ...(filtered.some(isSupplyRegistrationOption) ? [registrationGalleryHubOption()] : [])];
  if (pairedMenu) return [...filtered, ...pairedMenu.pairs.filter(pair => filtered.some(option => galleryPairForOption(option, pairedMenu.pairs) === pair)).map(pair => ({ id: pair.id, reply: pair.id, label: pair.label }))];
  if (registrationsMenu) return [...filtered, ...new Set(filtered.map(registrationGalleryForOption).filter(Boolean))];
  if (isAuditDocumentsMenu(message)) {
    return [...filtered.filter(option => draftReplyId(option).trim().toLowerCase() !== "action_documents_gallery"), documentsGalleryOption()];
  }
  return isDemandsTaskMenu(message) ? [...filtered, tasksGalleryOption()] : filtered;
}

function isAddTaskOption(option) {
  const label = normalizedDateText(option?.label || option?.title || "");
  return /adicionar\s+(?:uma\s+)?nova\s+tarefa/.test(label);
}

function presenceSummaryField(row, labels) {
  const cell = row.find(cell => labels.includes(normalizedDateText(cell?.label).replace(/[^a-z]/g, "")));
  return typeof cell?.value === "string" || typeof cell?.value === "number" ? String(cell.value).trim() : "";
}

function isPresenceSummaryTable(table) {
  if (table?.kind && table.kind !== "presence") return false;
  const rows = Array.isArray(table) ? table : table?.rows;
  if (!Array.isArray(rows)) return false;
  const title = normalizedDateText(table?.title);
  if (/dados da presenca\b/.test(title)) return false;
  const selectedSummary = /resumo das presencas selecionadas/.test(title);
  return rows.some(row => Array.isArray(row)
    && presenceSummaryField(row, ["fornecedor"])
    && (selectedSummary || row.some(cell => ["iddescritivo", "iddescritivoetapa", "atividadeexecutada"]
      .includes(normalizedDateText(cell?.label).replace(/[^a-z]/g, ""))))
    // Older confirmations omit kind; recognize their attendance fields instead.
    && (table?.kind === "presence" || row.some(cell =>
      normalizedDateText(cell?.label).replace(/[^a-z]/g, "") === "presenca")));
}

function presenceSummaryGroupKey(row, rowIndex) {
  const descriptor = presenceSummaryField(row, ["iddescritivo", "iddescritivoetapa", "iddescritivoatividadeexecutada", "iddescritivoetapaatividadeexecutada"]);
  const descriptorId = descriptor.match(/^(0*[1-9]\d*)(?:\s*[-–—][\s\S]*)?$/)?.[1];
  const activity = presenceSummaryField(row, ["atividadeexecutada"]);
  if (!descriptorId || !activity || ["-", "em branco", "nao informado"].includes(normalizedDateText(activity))) {
    return JSON.stringify(["incomplete", rowIndex]);
  }
  return JSON.stringify([BigInt(descriptorId).toString(), activity]);
}

function presenceSummaryGroupFill(groupIndex) {
  const fills = ["#e4f6ea", "#e6f1fc", "#fff0db", "#f1e7fa", "#fde7ed", "#ddf4f2"];
  if (fills[groupIndex]) return fills[groupIndex];
  // A bijection of the 32³ pastel RGB values avoids rounded-HSL collisions.
  // These channels stay below 240, so they never duplicate the six fills above.
  const packed = ((groupIndex - fills.length) * 17749) % 32768;
  return `rgb(${208 + (packed & 31)}, ${208 + ((packed >> 5) & 31)}, ${208 + ((packed >> 10) & 31)})`;
}

function presenceSummaryEditor(cell, row, { messageId, busy, current }) {
  const field = normalizedDateText(cell.label).replace(/[^a-z]/g, "");
  const descriptor = field === "iddescritivoetapaatividadeexecutada";
  if ((!descriptor && field !== "atividadeexecutada") || !Array.isArray(cell.editor?.options)) return "";
  const options = cell.editor.options.filter(option => typeof option?.value === "string"
    && option.value.startsWith("attendance_inline:") && typeof option.label === "string");
  if (!options.length) return "";
  const value = String(cell.editor.value || "");
  const selected = options.find(option => option.value === value);
  const placeholder = descriptor ? "Selecione o IDDESCRITIVO" : "Selecione a atividade";
  const supplier = presenceSummaryField(row, ["fornecedor"]);
  return `<b class="chat-presence-editor">${escapeHtml(selected ? cell.value : placeholder)}<select data-action="attendance-inline-select" data-message-id="${escapeHtml(messageId)}" aria-label="${descriptor ? "IDDESCRITIVO" : "ATIVIDADE EXECUTADA"} de ${escapeHtml(supplier)}"${busy || !current ? " disabled" : ""}>${selected ? "" : `<option value="" disabled selected>${placeholder}</option>`}${options.map(option => `<option value="${escapeHtml(option.value)}"${option.value === value ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select></b>`;
}

function attendanceCopyOfferMarkup(table, messageId, current, busy) {
  const offer = table?.copy_offer;
  if (!current || busy || !/^[a-f0-9]{12,64}$/.test(String(offer?.token || '')) || !Array.isArray(offer.targets) || !offer.targets.length) return '';
  const targets = offer.targets.filter(item => /^\d+$/.test(String(item?.id || '')) && item?.name);
  if (!targets.length) return '';
  return `<div class="attendance-copy-backdrop" data-attendance-copy-token="${escapeHtml(offer.token)}" data-attendance-copy-message="${escapeHtml(messageId)}"><section class="attendance-copy-dialog" role="dialog" aria-modal="true" aria-label="Aplicar padrão a outros fornecedores"><div data-attendance-copy-question><h2>Aplicar o mesmo padrão a outros fornecedores?</h2>${offer.error ? `<p role="alert">${escapeHtml(offer.error)}</p>` : ""}<div class="attendance-copy-actions"><button type="button" data-action="attendance-copy-yes">SIM</button><button type="button" data-action="attendance-copy-no">NÃO</button></div></div><div data-attendance-copy-list hidden><h2>Selecione os fornecedores</h2><div class="attendance-copy-list">${targets.map(item => `<label><input type="checkbox" data-attendance-copy-id="${escapeHtml(item.id)}"><span>${escapeHtml(item.name)}${item.branch ? `<small>${escapeHtml(item.branch)}</small>` : ''}</span></label>`).join('')}</div><p data-attendance-copy-warning hidden>Selecione ao menos um fornecedor.</p><div class="attendance-copy-actions"><button type="button" data-action="attendance-copy-submit">SUBMETER</button><button type="button" data-action="attendance-copy-no">CANCELAR</button></div></div></section></div>`;
}

function presenceDetailTableMarkup(table, context = {}) {
  if (!table) return "";
  const rows = Array.isArray(table) ? table : table.rows;
  if (!Array.isArray(rows) || !rows.length) return "";
  const cells = rows
    .filter(row => Array.isArray(row) && row.length)
    .flatMap(row => row)
    .filter(cell => cell && typeof cell === "object");
  if (!cells.length) return "";
  const title = Array.isArray(table) ? "📋 DADOS DA PRESENÇA" : (table.title || "📋 DADOS DA PRESENÇA");
  const validRows = rows.filter(row => Array.isArray(row) && row.length);
  const batch = isPresenceSummaryTable(table);
  const groups = new Map();
  if (batch) validRows.forEach((row, rowIndex) => {
    const key = presenceSummaryGroupKey(row, rowIndex);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  const displayRows = batch
    ? [...groups.values()].flatMap((groupRows, groupIndex) => groupRows.map((row, index) => ({ row, groupIndex, groupStart: groupIndex > 0 && index === 0 })))
    : validRows.map(row => ({ row }));
  const summaryTitle = batch && !/^\s*📋/u.test(title) ? `📋 ${title}` : title;
  return `<div class="chat-presence-table${batch ? " chat-presence-table--batch" : ""}" role="table" aria-label="Dados da presença do fornecedor"><strong>${formatChatText(summaryTitle)}</strong>${displayRows.map(({ row, groupIndex, groupStart }) => {
    const groupAttributes = batch
      ? ` style="background-color: ${presenceSummaryGroupFill(groupIndex)}" aria-label="Grupo de atividade ${groupIndex + 1}"`
      : "";
    const visibleCells = batch ? [
      ["DATA", ["data"]],
      ["FORNECEDOR", ["fornecedor"]],
      ["IDDESCRITIVOETAPA-ATIVIDADEEXECUTADA", ["iddescritivoetapaatividadeexecutada", "iddescritivoatividadeexecutada", "iddescritivoetapa", "iddescritivo"]],
      ["ATIVIDADEEXECUTADA", ["atividadeexecutada"]],
      ["PRESENCA", ["presenca"]],
    ].map(([label, aliases]) => ({
      ...row.find(cell => aliases.includes(normalizedDateText(cell?.label).replace(/[^a-z]/g, ""))),
      label,
    })) : row;
    if (batch) {
      const motivation = row.find(cell => ["motivacao", "motivo"].includes(normalizedDateText(cell?.label).replace(/[^a-z]/g, "")));
      if (normalizedDateText(motivation?.value).trim() === "feriado") {
        visibleCells.push({ ...motivation, label: "MOTIVAÇÃO", holiday: true });
      }
    }
    return `<div class="chat-presence-table-row${groupStart ? " chat-presence-table-row--group-start" : ""}" role="row"${groupAttributes}>${visibleCells.map(cell => {
      const field = normalizedDateText(cell.label).replace(/[^a-z]/g, "");
      const emoji = batch ? ({ data: "📅", fornecedor: "👤", iddescritivoetapaatividadeexecutada: "🏷️", atividadeexecutada: "⚙️", presenca: "👥", motivacao: "🎯" }[field] || "📌") : "";
      const label = batch
        ? `<span class="chat-presence-table-cell__label"><span class="chat-presence-table-cell__emoji" aria-hidden="true">${emoji}</span><span>${escapeHtml(cell.label || "Campo")}</span></span>`
        : `<span>${escapeHtml(cell.label || "Campo")}</span>`;
      const value = batch ? presenceSummaryEditor(cell, row, context) : "";
      return `<div class="chat-presence-table-cell${cell.muted ? " is-muted" : ""}${cell.tone === "present" || cell.tone === "absent" ? ` chat-presence-table-cell--${cell.tone}` : ""}${cell.holiday ? " chat-presence-table-cell--holiday" : ""}" role="cell">${label}${value || `<b>${escapeHtml(cell.value ?? "-")}</b>`}</div>`;
    }).join("")}</div>`;
  }).join("")}</div>`;
}

function rhidReportDateLabel(date) {
  return isValidRhidReportDate(date) ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : "";
}

function rhidAttendanceTableMarkup(table, messageId, rhidRefresh = null, activeFlow = null, mascotMode = "", validationDisabled = false) {
  const mascot = Boolean(mascotMode);
  const monthlyInconsistencies = mascotMode === 'inconsistencies';
  if (table?.kind !== "rhid_attendance" || !Array.isArray(table.headers) || !Array.isArray(table.rows)) return "";
  const headers = table.headers;
  const rows = table.rows.filter(Array.isArray);
  const refreshButton = `<button class="chat-rhid-attendance-table__refresh${rhidRefresh?.busy ? " chat-rhid-attendance-table__refresh--busy" : ""}" type="button" data-action="rhid-refresh" aria-label="Atualizar RHID e SharePoint" title="Consultar dados já transmitidos ao RHID e atualizar o SharePoint"${rhidRefresh?.busy ? " disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5"/></svg></button>`;
  const shareButton = rows.length && isValidRhidReportDate(table.reportDate) && messageId
    ? `<button class="chat-rhid-attendance-table__share" type="button" data-action="share-rhid-attendance-report" data-message-id="${escapeHtml(messageId)}" aria-label="Compartilhar relatório RHID em PDF">↗ Compartilhar PDF</button>`
    : "";
  const date = String(table.reportDate || "");
  const dateLabel = rhidReportDateLabel(date);
  const summary = summarizeRhidAttendance(rows);
  if (mascot) {
    summary.withPunches = table.people.filter(person => person.rawPunches.length).length;
    summary.withoutPunches = summary.collaborators - summary.withPunches;
  }
  const updateLabel = String(table.updateLabel || "").trim();
  const updateTime = updateLabel.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/)?.[0] || "—";
  const updateHeading = /DADOS ATUALIZADOS NO RELÓGIO DE PONTO/i.test(updateLabel)
    ? "DADOS ATUALIZADOS NO RELÓGIO DE PONTO" : "ÚLTIMA COLETA DO RHID";
  const pairCount = Math.max(1, Math.floor((headers.length - 2) / 2));
  const navigation = !mascot && dateLabel && messageId
    ? `<nav class="chat-rhid-date-navigation" aria-label="Navegação por data do relatório RHID">
      <button class="chat-rhid-date-navigation__button" type="button" data-action="rhid-attendance-report-navigate" data-message-id="${escapeHtml(messageId)}" data-value="-1" aria-label="Dia anterior" title="Dia anterior"${table.navigationBusy === true ? " disabled" : ""}>←</button>
      <button class="chat-rhid-date-navigation__date" type="button" data-action="open-rhid-attendance-report" data-message-id="${escapeHtml(messageId)}" aria-label="Escolher data do relatório RHID" title="Abrir calendário"${table.navigationBusy === true ? " disabled" : ""}><time datetime="${escapeHtml(date)}">${dateLabel}</time></button>
      <button class="chat-rhid-date-navigation__button" type="button" data-action="rhid-attendance-report-navigate" data-message-id="${escapeHtml(messageId)}" data-value="1" aria-label="Próximo dia" title="Próximo dia"${table.navigationBusy === true ? " disabled" : ""}>→</button>
    </nav>${table.navigationBusy === true ? loadingIndicatorMarkup("Atualizando dados do RHID…", { compact: true }) : ""}${table.navigationError ? `<p class="chat-rhid-attendance-table__error" role="alert">${escapeHtml(table.navigationError)}</p>` : ""}`
    : "";
  if (table.adjustmentRefreshRequired === true) return `<section class="chat-rhid-attendance-table chat-rhid-attendance-report" aria-label="Relatório de presenças RHID">
    ${navigation}<p role="status">Registro excluído. Consulte novamente os horários atualizados antes de compartilhar o relatório.</p>
    <button type="button" data-action="rhid-attendance-report-navigate" data-message-id="${escapeHtml(messageId)}" data-value="reload"${table.navigationBusy === true ? ' disabled' : ''}>Consultar novamente</button>
  </section>`;
  return `<section class="chat-rhid-attendance-table chat-rhid-attendance-report" aria-label="Relatório de presenças RHID">
    ${navigation}
    ${mascot ? (mascotMode !== "day" ? `<h2 class="chat-rhid-mascot__date"><time datetime="${escapeHtml(date)}">${dateLabel}</time></h2>` : "") : `<header class="chat-rhid-attendance-report__header">
      <div class="chat-rhid-attendance-report__identity">${Number.isSafeInteger(table.pendingValidationCount) && table.pendingValidationCount > 0 && dateLabel && messageId
        ? '<button class="chat-rhid-attendance-report__validate" type="button" data-action="rhid-day-validation-open" data-message-id="' + escapeHtml(messageId) + '" aria-label="Validar presenças pendentes de ' + escapeHtml(dateLabel) + '"' + (table.navigationBusy === true ? " disabled" : "") + '>VALIDAR PRESENÇAS</button>'
        : '<span class="chat-rhid-attendance-report__kicker">RELATÓRIO DIÁRIO</span><h2>Presenças RHID</h2>'}</div>
      <div class="chat-rhid-attendance-report__header-actions">${refreshButton}${shareButton}</div>
      <div class="chat-rhid-attendance-report__updated" title="${escapeHtml(updateLabel)}"><span>${escapeHtml(updateHeading)}</span><strong>${escapeHtml(updateTime)}</strong></div>
      <div class="chat-rhid-attendance-report__date"><span>DATA DO RELATÓRIO</span><time datetime="${escapeHtml(date)}">${escapeHtml(dateLabel || "—")}</time></div>
    </header>
    ${updateLabel ? `<p class="chat-rhid-attendance-report__updated-detail">${escapeHtml(updateLabel)}</p>` : ""}`}
    ${monthlyInconsistencies ? "" : `<div class="chat-rhid-attendance-report__summary" aria-label="Resumo do relatório RHID">
      <div><strong class="chat-rhid-attendance-report__summary-value">${String(summary.collaborators).padStart(2, "0")}</strong><span>COLABORADORES</span></div>
      <div><strong class="chat-rhid-attendance-report__summary-value">${String(summary.withPunches).padStart(2, "0")}</strong><span>COM MARCAÇÃO</span></div>
      <div><strong class="chat-rhid-attendance-report__summary-value chat-rhid-attendance-report__summary-value--missing">${String(summary.withoutPunches).padStart(2, "0")}</strong><span>SEM MARCAÇÃO</span></div>
    </div>
    <div class="chat-rhid-attendance-report__toolbar"><strong>📋 ${mascot ? 'PRESENÇAS E AUSÊNCIAS' : 'PRESENÇAS'}</strong></div>`}
    ${rows.length ? `<div class="chat-rhid-attendance-report__cards" role="list" aria-label="Cartões de presenças RHID">
      ${rows.map((row, rowIndex) => {
        const person = table.people?.[rowIndex];
        const noPunches = isRhidAttendanceRowWithoutPunches(row);
        const discrepant = isRhidAttendanceRowDiscrepant(row, table.reportDate);
        const comparison = mascot ? person.presenceComparison : null;
        let rowClass = '';
        if (comparison?.mismatch) rowClass = 'chat-rhid-attendance-card--presence-mismatch';
        else if (comparison?.pending) rowClass = 'chat-rhid-attendance-card--presence-pending';
        else if (!mascot && noPunches) rowClass = 'chat-rhid-attendance-card--no-punches';
        else if (!noPunches && (discrepant || person?.issues?.length)) rowClass = 'chat-rhid-attendance-card--discrepant';
        const missingLabel = mascot
          ? person.emptyPunchSource ? 'SEM BATIDA NO RELÓGIO' : 'DADOS DO RELÓGIO INCOMPLETOS'
          : 'SEM MARCAÇÃO';
        const name = row[0] ?? "—";
        const registration = mascot
          ? [person.profession, [person.branch, person.property].filter(Boolean).join('/')].filter(Boolean).join(' - ')
          : '';
        const heading = registration ? `${name} (${registration})` : name;
        const total = row[row.length - 1] ?? "—";
        const slots = Array.from({ length: pairCount }, (_, index) => {
          const entryLabel = String(headers[1 + index * 2] ?? `Entrada ${index + 1}`);
          const exitLabel = String(headers[2 + index * 2] ?? `Saída ${index + 1}`);
          const entry = String(row[1 + index * 2] ?? "—");
          const exit = String(row[2 + index * 2] ?? "—");
          const entryIsTime = /^\d{1,2}:\d{2}$/.test(entry.trim());
          const exitIsTime = /^\d{1,2}:\d{2}$/.test(exit.trim());
          const entryClass = entryIsTime ? "chat-rhid-attendance-card__entry" : "";
          const exitClass = exitIsTime ? "chat-rhid-attendance-card__exit" : "";
          const editable = person?.personKey && messageId && isRhidAttendanceDayFinalized(table.reportDate)
            && (discrepant || person.issues?.length || Object.values(person.slots || {}).some(item => !item.effective || item.adjustment));
          const cluster = (slot, label, value, valueClass, isTime) => {
            const slotDetail = person?.slots?.[slot];
            const source = slotDetail?.source;
            const provisional = isTime && slotDetail?.outOfRange === true && !slotDetail.adjustment;
            const warning = "Batida fora das faixas, usada provisoriamente até correção";
            const marker = provisional ? `<sup class="chat-rhid-attendance-card__out-of-range" title="${warning}" aria-label="${warning}">*</sup>` : "";
            const tone = source === "added" ? "added" : source === "corrected" ? "corrected" : isTime ? slot.startsWith("entry") ? "entry" : "exit" : "empty";
            const className = `chat-rhid-attendance-card__cluster chat-rhid-attendance-card__cluster--${tone}`;
            const content = `<span>${escapeHtml(label)}</span><strong class="${valueClass}">${escapeHtml(value)}${marker}</strong>`;
            const canEdit = mascot
              ? rhidMascotPunchMode(person, slot, date, monthlyInconsistencies)
              : editable;
            return canEdit
              ? `<button class="${className}" type="button" data-action="rhid-attendance-adjust-open" data-message-id="${escapeHtml(messageId)}" data-person-key="${escapeHtml(person.personKey)}" data-slot="${slot}" aria-label="Editar ${escapeHtml(label)} de ${escapeHtml(name)}: ${escapeHtml(value)}${provisional ? ` (${warning})` : ""}">${content}</button>`
              : `<div class="${className}">${content}</div>`;
          };
          return `<div class="chat-rhid-attendance-card__slot">${cluster(`entry${index + 1}`, entryLabel, entry, entryClass, entryIsTime)}${cluster(`exit${index + 1}`, exitLabel, exit, exitClass, exitIsTime)}</div>`;
        }).join("");
        const totalText = String(total);
        const isPartial = /\(parcial\)/i.test(totalText);
        const displayTotal = totalText.replace(/\s*\(parcial\)/i, "").trim() || "—";
        const pendingId = person?.pendingPresenceIds?.find(id => /^[1-9]\d*$/.test(String(id)));
        const validateButton = !mascot && pendingId && person?.personKey && messageId && isValidRhidReportDate(table.reportDate)
          ? `<button class="chat-rhid-attendance-card__validate" type="button" data-action="rhid-presence-validate-open" data-message-id="${escapeHtml(messageId)}" data-person-key="${escapeHtml(person.personKey)}" data-value="${escapeHtml(pendingId)}" aria-label="Validar presença de ${escapeHtml(name)} em ${escapeHtml(dateLabel)}" title="ID de presença ${escapeHtml(pendingId)}"${activeFlow?.id === "attendance_validation" ? " disabled" : ""}>VALIDAR PRESENÇA</button>`
          : "";
        return `<article class="chat-rhid-attendance-card ${rowClass}${comparison?.matched ? ' chat-rhid-attendance-card--presence-match' : ''}" role="listitem">
          <div class="chat-rhid-attendance-card__main"><div class="chat-rhid-attendance-card__person"><h3>${escapeHtml(heading)}</h3>${validateButton}${(mascot ? !person.rawPunches.length : noPunches) ? `<span class="chat-rhid-attendance-card__missing">${missingLabel}</span>` : ""}</div>
          ${monthlyInconsistencies && !noPunches && discrepant && !isPartial && !person.issues.length ? '<p class="chat-rhid-mascot__comparison">Total de horas abaixo da jornada prevista.</p>' : ''}
          ${comparison ? `<p class="chat-rhid-mascot__comparison">${escapeHtml(comparison.label)}${comparison.mismatch && comparison.pending ? ' <span>Pendente também no Descritivo</span>' : ''}</p>` : ''}
          <div class="chat-rhid-attendance-card__details"><div class="chat-rhid-attendance-card__slots">${slots}</div><div class="chat-rhid-attendance-card__total"><span>TOTAL DE HORAS/DIA</span><strong>${escapeHtml(displayTotal)}</strong>${isPartial ? `<small>PARCIAL</small>` : ""}</div></div></div>
          ${person?.issues?.length ? `<ul class="chat-rhid-attendance-card__issues" aria-label="Inconsistências">${person.issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join("")}</ul>` : ""}
          ${monthlyInconsistencies && table.validationKey ? `<button class="chat-confirmation__confirm chat-rhid-mascot__validate" type="button" data-action="rhid-inconsistency-validate" data-value="${escapeHtml(table.validationKey)}" aria-label="Validar inconsistência de ${dateLabel}"${validationDisabled ? ' disabled' : ''}>Validar inconsistência</button>` : ''}
        </article>`;
      }).join("")}
    </div>` : `<p class="chat-rhid-attendance-table__empty" role="status">Nenhuma presença foi encontrada para esta data.</p>`}
  </section>`;
}

function rhidMascotReportMarkup(report) {
  const { days, options } = filterRhidMascotDays(report.days, report.directory, report.filters);
  const period = report.mode === 'period';
  const monthly = report.monthlySupplier;
  const page = report.page || 0;
  const pageCount = Math.ceil(days.length / rhidMascotPageSize);
  const visibleDays = days.slice(page * rhidMascotPageSize, (page + 1) * rhidMascotPageSize);
  return `<div class="chat-confirmation-backdrop chat-rhid-mascot-backdrop" data-report-action="open-rhid-mascot-report" data-popup-backdrop="true" data-popup-close-action="close-rhid-mascot-report">
  <section class="chat-rhid-mascot" data-rhid-mascot-report role="dialog" aria-modal="true" aria-labelledby="rhid-mascot-title" tabindex="-1">
    <div class="chat-rhid-mascot__top">
      <div class="report-close-bar">
        <header class="chat-rhid-mascot__header report-close-tools">
          <button type="button" data-action="rhid-mascot-reload" aria-label="Atualizar relatório" title="Atualizar relatório"${report.busy ? ' disabled' : ''}>↻</button>
          <h2 id="rhid-mascot-title">${monthly ? 'Inconsistências RHID' : 'Relatório de presenças RHID'}</h2>
        </header>
        <button class="report-close-control" type="button" data-action="close-rhid-mascot-report" aria-label="Fechar relatório RHID" title="Fechar relatório RHID">❌</button>
      </div>
      ${monthly ? `<div class="chat-rhid-mascot__supplier">
        <strong>${escapeHtml(monthly.name)}</strong>
        <span>${rhidReportDateLabel(report.start)} a ${rhidReportDateLabel(report.end)}</span>
      </div>` : ''}
      ${period ? '' : `<nav class="chat-rhid-date-navigation" aria-label="Navegação por data do relatório RHID">
        <button class="chat-rhid-date-navigation__button" type="button" data-action="rhid-mascot-day" data-value="-1" aria-label="Dia anterior" title="Dia anterior">←</button>
        <time datetime="${escapeHtml(report.start)}" aria-live="polite">${rhidReportDateLabel(report.start)}</time>
        <button class="chat-rhid-date-navigation__button" type="button" data-action="rhid-mascot-day" data-value="1" aria-label="Próximo dia" title="Próximo dia">→</button>
      </nav>`}
    </div>
    <div class="chat-rhid-mascot__body" data-page="${page}" role="region" aria-label="Presenças e filtros RHID" tabindex="0">
    ${monthly ? "" : `<div class="chat-rhid-mascot__filters">
      <div class="chat-rhid-mascot__modes">
        <button type="button" data-action="rhid-mascot-today" aria-pressed="${!period && report.start === report.today}">Hoje</button>
        <button type="button" data-action="rhid-mascot-period" aria-pressed="${period}">Diversas datas</button>
      </div>
      ${period ? `<div class="chat-rhid-mascot__dates">
        <label>De<input type="date" name="rhid-start" value="${escapeHtml(report.start)}" max="${report.today}"></label>
        <label>Até<input type="date" name="rhid-end" value="${escapeHtml(report.end)}" max="${report.today}"></label>
        <button type="button" data-action="rhid-mascot-apply">Aplicar período</button>
      </div>` : ''}
      <div class="chat-rhid-mascot__selects">${Object.entries(rhidMascotFilters).map(([field, label]) => {
        const selected = report.filters[field] || '';
        const choices = options[field];
        return `<label>${label}<select name="rhid-${field}" data-rhid-filter="${field}"${report.busy || (!selected && !choices.length) ? ' disabled' : ''}>
          <option value="">Todos</option>
          ${selected && !choices.some(([key]) => key === selected) ? `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>` : ''}
          ${choices.map(([key, value]) => `<option value="${escapeHtml(key)}"${key === selected ? ' selected' : ''}>${escapeHtml(value)}</option>`).join('')}
        </select></label>`;
      }).join('')}</div>
      ${report.directoryBusy ? '<p role="status">Carregando filtros do cadastro…</p>'
        : report.directoryError ? '<p role="status">Cadastro indisponível. O filtro por nome continua disponível.</p>'
          : period ? '<p>Profissão, filial e imóvel seguem o cadastro atual.</p>' : ''}
    </div>`}
    ${report.comparisonError ? '<p class="error-banner" role="status">Descritivo Presença indisponível. As batidas do RHID estão visíveis sem comparação.</p>' : ''}
    ${monthly && report.validationsUnavailable && !report.busy ? '<p class="error-banner" role="status">Não foi possível consultar as validações RHID. Atualize o relatório para tentar novamente.</p>' : ''}
    ${report.comparisonAuthorizationRequired ? `<div class="chat-rhid-mascot__filters">
      <button type="button" data-action="rhid-mascot-authorize"${report.authorizing ? ' disabled' : ''}>Autorizar leitura do Descritivo Presença</button>
    </div>` : ''}
    ${report.busy ? loadingIndicatorMarkup('Consultando presenças RHID…', { compact: true }) : report.error
      ? `<p class="error-banner" role="alert">${escapeHtml(report.error)}</p>`
      : report.monthlyIdentityError ? '<p class="error-banner" role="alert">Há mais de uma pessoa com este nome no RHID. Confira o cadastro do fornecedor.</p>'
        : visibleDays.length ? visibleDays.map(table => rhidAttendanceTableMarkup(table, `rhid-mascot:${table.reportDate}`,
          null, null, monthly ? 'inconsistencies' : period ? 'period' : 'day',
          report.saving || report.validationsUnavailable || report.comparisonError)).join('')
          : `<p class="chat-rhid-attendance-table__empty" role="status">${monthly ? report.comparisonError
            ? 'Nenhuma inconsistência de batida encontrada. A comparação com o Descritivo está indisponível.'
            : 'Nenhuma inconsistência encontrada no período.' : 'Nenhuma presença encontrada com estes filtros.'}</p>`}
    ${!report.busy && !report.error && pageCount > 1 ? `<nav class="chat-rhid-mascot__header" aria-label="Páginas do período RHID">
      <button type="button" data-action="rhid-mascot-page" data-value="-1" aria-label="Página anterior"${page === 0 ? ' disabled' : ''}>←</button>
      <span class="chat-rhid-mascot__page">Página ${page + 1} de ${pageCount}</span>
      <button type="button" data-action="rhid-mascot-page" data-value="1" aria-label="Próxima página"${page + 1 === pageCount ? ' disabled' : ''}>→</button>
    </nav>` : ''}
    </div>
    ${monthly || report.saving ? '' : reportNavigationMarkup('open-rhid-mascot-report')}
  </section></div>`;
}

function rhidInconsistencyConfirmationMarkup(report) {
  const validation = report?.validation;
  if (!validation) return '';
  const disabled = report.saving ? ' disabled' : '';
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="rhid-inconsistency-cancel" data-rhid-inconsistency-confirmation>
    <section class="chat-confirmation" role="dialog" aria-modal="true" aria-labelledby="rhid-inconsistency-question" aria-describedby="rhid-inconsistency-date" tabindex="-1">
      <h2 id="rhid-inconsistency-question">Tem certeza que deseja validar a inconsistência?</h2>
      <p id="rhid-inconsistency-date">${escapeHtml(validation.name)} · ${rhidReportDateLabel(validation.date)}</p>
      ${report.saving ? '<p role="status">Validando inconsistência…</p>'
        : validation.error ? `<p class="chat-attendance-irregularity__error" role="alert">${escapeHtml(validation.error)}</p>` : ''}
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="rhid-inconsistency-cancel"${disabled}>Não</button>
        <button class="chat-confirmation__confirm" type="button" data-action="rhid-inconsistency-confirm"${disabled}>Sim</button>
      </div>
    </section>
  </div>`;
}

function paymentAuditValue(row, keys, fallback = "-") {
  if (!row || typeof row !== "object") return fallback;
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== "") return row[key];
  }
  return fallback;
}

function paymentAuditTableMarkup(table) {
  if (!table || typeof table !== "object") return "";
  const rows = Array.isArray(table.rows) ? table.rows : [];
  if (!rows.length) return "";
  const headers = Array.isArray(table.headers) && table.headers.length
    ? table.headers.slice(0, 3)
    : ["ID", "VALOR DIÁRIO", "VALOR DO LANÇAMENTO"];
  const normalizedRows = rows.map(row => Array.isArray(row)
    ? [row[0] ?? "-", row[1] ?? "-", row[2] ?? "-"]
    : [
      paymentAuditValue(row, ["id", "ID", "identifier", "identificador"]),
      paymentAuditValue(row, ["dailyValue", "daily_value", "valorDiario", "valor_diario", "VLORDIARIO", "valor diário"]),
      paymentAuditValue(row, ["launchValue", "launch_value", "valorLancamento", "valor_lancamento", "valor do lançamento", "valor do lancamento"]),
    ]);
  const totals = table.totals || table.total || {};
  const totalDaily = Array.isArray(totals) ? totals[1] : paymentAuditValue(totals, ["dailyValue", "daily_value", "valorDiario", "valor_diario", "VLORDIARIO", "valor diário"]);
  const totalLaunch = Array.isArray(totals) ? totals[2] : paymentAuditValue(totals, ["launchValue", "launch_value", "valorLancamento", "valor_lancamento", "valor do lançamento", "valor do lancamento"]);
  const title = table.title || "📊 COMPARAÇÃO DOS VALORES";
  return `<div class="chat-payment-audit-table" role="table" aria-label="Comparação dos valores da auditoria de pagamento"><strong>${formatChatText(title)}</strong><div class="chat-payment-audit-table__row chat-payment-audit-table__row--header" role="row">${headers.map(header => `<span role="columnheader">${escapeHtml(header)}</span>`).join("")}</div>${normalizedRows.map(row => `<div class="chat-payment-audit-table__row" role="row">${row.map(value => `<span role="cell">${escapeHtml(value)}</span>`).join("")}</div>`).join("")}<div class="chat-payment-audit-table__row chat-payment-audit-table__row--total" role="row"><strong role="cell">TOTAL</strong><strong role="cell">${escapeHtml(totalDaily)}</strong><strong role="cell">${escapeHtml(totalLaunch)}</strong></div></div>`;
}

function paymentAmountCents(value) {
  const raw = String(value ?? "").trim().replace(/R\$\s*/gi, "").replace(/\s/g, "");
  if (!raw) return null;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const match = normalized.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const fraction = match[3] || "";
  let cents = BigInt(match[2]) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2) || "0");
  if (fraction[2] && fraction[2] >= "5") cents += 1n;
  return match[1] ? -cents : cents;
}

function paymentAmountDisplay(cents) {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const integer = String(absolute / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const fraction = String(absolute % 100n).padStart(2, "0");
  return `R$ ${negative ? "-" : ""}${integer},${fraction}`;
}

function launchPresencePaymentSummary(message, activeFlow) {
  if (String(activeFlow?.id || "").trim().toLocaleLowerCase("pt-BR") !== "launch" || message?.type !== "poll") return null;
  const question = normalizedDateText(message.question || message.prompt || message.text).replace(/\s+/g, " ");
  if (!/foram encontrados descri\w* de presenca.*status pendente pgto/.test(question)) return null;
  const idsMatch = question.match(/\bids?\s*:\s*([\d,\s]+)(?=\.?\s*soma\s+vlordiario\b)/);
  const dailyMatch = question.match(/soma\s+vlordiario\s*:\s*(r\$\s*[\d.]+(?:,\d{1,2})?)/);
  const paymentIdMatch = question.match(/submeter\s+o\s+id\s+do\s+lancamento\s+(\d+)\s+como\s+idpgto\b/);
  const presenceIds = idsMatch?.[1]?.split(",").map(id => id.trim()).filter(Boolean) || [];
  const dailyCents = paymentAmountCents(dailyMatch?.[1]);
  const launches = activeFlow?.launches;
  const lineTotals = Array.isArray(launches?.lines) ? launches.lines.map(line => paymentAmountCents(line?.total)) : [];
  const launchCents = paymentAmountCents(launches?.totalDisplay)
    ?? paymentAmountCents(launches?.total)
    ?? (lineTotals.length && lineTotals.every(total => total !== null)
      ? lineTotals.reduce((total, line) => total + line, 0n)
      : null);
  if (!presenceIds.length || dailyCents === null || launchCents === null || !paymentIdMatch) return null;
  const suppliers = [...new Set((Array.isArray(launches?.lines) ? launches.lines : [])
    .map(line => String(line?.details?.supplier || "").trim())
    .filter(name => name && !/^em branco$/i.test(name)))];
  if (!suppliers.length) {
    suppliers.push(...(Array.isArray(activeFlow?.rows) ? activeFlow.rows : [])
      .filter(row => normalizedDateText(row?.label).trim() === "fornecedor")
      .map(row => String(row?.value || "").trim())
      .filter(Boolean));
  }
  return {
    supplier: [...new Set(suppliers)].join(", ") || "Fornecedor não informado",
    supplierWarning: suppliers.length > 1
      ? "Há mais de um fornecedor no lançamento. Confira qual será vinculado aos IDs de presença."
      : suppliers.length === 0 ? "O fornecedor do lançamento não foi identificado. Confira antes de vincular." : "",
    multipleSuppliers: suppliers.length > 1,
    presenceIds,
    launchTotal: paymentAmountDisplay(launchCents),
    dailyTotal: paymentAmountDisplay(dailyCents),
    difference: paymentAmountDisplay(launchCents - dailyCents),
    comparison: launchCents === dailyCents ? "Valores iguais" : launchCents > dailyCents ? "acima de VLRDIARIO" : "abaixo de VLRDIARIO",
    paymentId: paymentIdMatch[1],
  };
}

function launchPresencePaymentSummaryMarkup(summary) {
  if (!summary) return "";
  const matches = summary.comparison === "Valores iguais";
  const amountStatus = matches ? "Os valores conferem." : `Os valores não conferem. Diferença: ${summary.difference}.`;
  const status = summary.supplierWarning ? `${summary.supplierWarning} ${amountStatus}` : amountStatus;
  const safeToMatch = matches && !summary.supplierWarning;
  return `<section class="chat-launch-payment-confirmation" aria-label="Confirmação do vínculo dos pagamentos de presença">
    <div class="chat-launch-payment-confirmation__intro"><span aria-hidden="true">📄</span><div><strong>DESCRITIVO DE <em>PRESENÇA PENDENTE</em></strong><p>Confirme os dados do fornecedor antes de submeter o ID do lançamento.</p></div></div>
    <div class="chat-launch-payment-confirmation__supplier"><span>${summary.multipleSuppliers ? "FORNECEDORES DO LANÇAMENTO" : "FORNECEDOR"}</span><strong>${escapeHtml(summary.supplier)}</strong></div>
    <div class="chat-launch-payment-confirmation__presence"><strong>IDs DESCRITIVO DE PRESENÇA PENDENTES</strong><div class="chat-launch-payment-confirmation__ids">${summary.presenceIds.map(id => `<span>${escapeHtml(id)}</span>`).join("")}</div></div>
    <div class="chat-launch-payment-confirmation__amounts"><div><span>VALOR TOTAL DO LANÇAMENTO</span><strong>${escapeHtml(summary.launchTotal)}</strong></div><div><span>SOMA VLRDIARIO</span><strong>${escapeHtml(summary.dailyTotal)}</strong></div></div>
    <div class="chat-launch-payment-confirmation__status${safeToMatch ? " is-matching" : " is-different"}" role="status"><strong>${safeToMatch ? "✅" : "⚠️"} ${escapeHtml(status)}</strong><span>Deseja submeter o ID do lançamento ${escapeHtml(summary.paymentId)} como IDPGTO e atualizar o status para pago?</span></div>
  </section>`;
}

function launchPaymentChoiceRank(option) {
  const replyId = normalizedDateText(draftReplyId(option));
  if (/(?:^|[:_-])(?:no|nao|cancel)(?:$|[:_-])/.test(replyId)) return 0;
  if (/(?:^|[:_-])(?:yes|sim|confirm)(?:$|[:_-])/.test(replyId)) return 1;
  const label = normalizedDateText(option?.label || option?.title);
  if (/\b(?:nao|cancelar)\b/.test(label)) return 0;
  if (/\b(?:sim|confirmar)\b/.test(label)) return 1;
  return 2;
}

function presenceDateSummaryMarkup(summary) {
  if (!summary || typeof summary !== "object") return "";
  const rawDate = String(summary.date || "").trim();
  const match = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = match ? `${match[3]}/${match[2]}/${match[1]}` : rawDate || "a data selecionada";
  const count = Math.max(0, Number(summary.count) || 0);
  return `<div class="chat-presence-date-summary" role="status"><strong>📅 ${escapeHtml(date)}</strong><span>${count} presença(s) pendente(s) para esta data.</span><small>Use a opção de outra data para consultar outros dias.</small></div>`;
}

function singleLaunchConfirmationMarkup(message, activeFlow) {
  const question = String(message?.question || message?.prompt || "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR");
  if (activeFlow?.id !== "launch" || !/CONFIRMA A CRIACAO DESTE LANCAMENTO\b/.test(question)) return "";
  const launches = activeFlow.launches;
  if (launches?.count !== 1 || !Array.isArray(launches.lines) || launches.lines.length !== 1) return "";
  const line = launches.lines[0];
  if (!line) return "";
  const parse = value => {
    const numeric = String(value ?? "").trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
    if (!/^-?[\d.,]+$/.test(numeric)) return null;
    const normalized = numeric.includes(",") ? numeric.replace(/\./g, "").replace(",", ".") : numeric;
    try { return new Decimal(normalized); } catch { return null; }
  };
  const money = (value, preservePrecision = false) => {
    if (value == null) return "—";
    const [whole, fraction] = value.toFixed(preservePrecision ? Math.max(2, value.decimalPlaces()) : 2).split(".");
    return `R$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction}`;
  };
  const unitNumber = parse(line.unitPrice);
  const quantityNumber = parse(line.quantity);
  const freightNumber = parse(line.freight);
  const totalNumber = parse(line.total);
  // The snapshot can omit a line still being edited; the confirmation total must agree with its sole captured line.
  const summaryTotal = (Array.isArray(activeFlow.rows) ? activeFlow.rows : []).find(row =>
    ["VALOR TOTAL DO PEDIDO", "VALOR TOTAL", "TOTAL"].includes(String(row?.label || "").normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase("pt-BR").replace(/[^A-Z0-9]+/g, " ").trim()))?.value;
  if (!unitNumber || !quantityNumber || !freightNumber || !totalNumber || !parse(summaryTotal)?.eq(totalNumber)) return "";
  const cells = [
    ["VLOR UN.", money(unitNumber, true)],
    ["QTD", quantityNumber ? quantityNumber.toString().replace(".", ",") : "—"],
    ["FRETE", money(freightNumber)],
    ["TOTAL", money(totalNumber?.toDecimalPlaces(2, Decimal.ROUND_HALF_UP))],
  ];
  return `<dl class="chat-single-launch-confirmation" aria-label="Conferência do lançamento único">${cells.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;
}

function isEpiProductPoll(message, activeFlow) {
  if (String(activeFlow?.id || "").trim().toLocaleLowerCase("pt-BR") !== "document_signing") return false;
  if (String(message?.databaseFilterKey || "").trim().toLocaleLowerCase("pt-BR") === "document_signing_epi_product") return true;
  const question = normalizedDateText(message?.question || message?.prompt || message?.text);
  return /\bqual\b.*\bproduto\b.*\bepi\b.*\bfoi\s+entregue\b/i.test(question);
}

function renderEpiProductSelection(options, busy, current, selectedIds = []) {
  const selected = new Set(selectedIds.map(String));
  const finalizeId = "document_line_finalize";
  const finalizeOption = options.find(option => draftReplyId(option) === finalizeId);
  const products = options.filter(option => draftReplyId(option) !== finalizeId);
  const rows = products.map(option => {
    const id = String(option?.id || option?.reply || "");
    const label = String(option?.label || option?.title || id);
    return "<div class=\"chat-epi-product-row\"><input class=\"chat-epi-product-row__select\" type=\"checkbox\" data-action=\"epi-product-select-toggle\" data-product-id=\"" + escapeHtml(id) + "\" aria-label=\"Selecionar " + escapeHtml(label) + "\"" + (selected.has(id) ? " checked" : "") + (busy || !current ? " disabled" : "") + ">" + pollButton(option, busy || !current) + "</div>";
  }).join("");
  const finalize = selected.size || finalizeOption
    ? pollButton({
      ...finalizeOption,
      id: finalizeOption?.id || finalizeId,
      reply: finalizeOption?.reply || finalizeId,
      label: finalizeOption?.label || finalizeOption?.title || "✅ FINALIZAR",
      tone: undefined,
    }, busy || !current)
    : "";
  const allSelected = products.length > 0 && products.every(option => selected.has(String(option?.id || option?.reply || "")));
  const selectAll = products.length
    ? `<label class="chat-select-all"><input type="checkbox" data-action="epi-product-select-all" aria-label="Selecionar todos os produtos EPI"${allSelected ? " checked" : ""}${busy || !current ? " disabled" : ""}><span>SELECIONAR TODOS</span></label>`
    : "";
  return "<div class=\"chat-epi-product-select chat-choice-list\">" + rows + selectAll + finalize + "</div>";
}

function attendanceSelectionId(option) {
  return String(draftReplyId(option)).match(/^(?:choice:registro_presenca_pendente:|pending_attendance_record:|(?:choice:sincronizar_atividade_fornecedor_presenca:)?supplier_sync_target:)?(\d+)$/)?.[1] || "";
}

function attendanceHolidayOptions(poll) {
  if (!poll || isAttendanceSupplierSyncPoll(poll)) return [];
  return (poll.options || []).flatMap(option => {
    const id = attendanceSelectionId(option);
    if (!id || option.disabled) return [];
    return [{ id, label: String(option.label || option.title || `ID ${id}`) }];
  });
}

function isAttendanceSupplierSyncPoll(message) {
  return message?.presentation === "attendance_supplier_sync"
    || (message?.options || []).some(option =>
      /^(?:choice:sincronizar_atividade_fornecedor_presenca:)?supplier_sync_target:\d+$/.test(String(draftReplyId(option))));
}

function isAttendanceSelectionPoll(message) {
  return isAttendanceSupplierSyncPoll(message)
    || message?.presentation === "attendance_multi_select"
    || (message?.presentation === "accordion" && (message.options || []).some(option =>
      /^pending_attendance_record:\d+$/.test(String(draftReplyId(option)))));
}

function attendanceDayQuestionMarkup(message) {
  if (!isAttendanceSelectionPoll(message) || isAttendanceSupplierSyncPoll(message)) return null;
  // Derive the heading from this poll's records, not the clock or an older message.
  const date = attendanceValidationDate(message);
  if (!isValidRhidReportDate(date)) return "QUAL PRESENÇA DESEJA VALIDAR?";
  const weekday = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"][new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `QUAL PRESENÇA DESEJA VALIDAR DO DIA <strong class="chat-question-field">${date.split("-").reverse().join("/")}</strong> (${weekday})?`;
}

function attendanceRhidBadgeMarkup(badge, { message, option, editable = false, account, selectionAttributes = "" } = {}) {
  const tones = {
    present: "present",
    absent: "absent",
    inconsistent: "inconsistent",
    unregistered: "unregistered",
    loading: "neutral",
    unavailable: "neutral",
  };
  if (!badge || !Object.hasOwn(tones, badge.status) || !badge.label) return "";
  const description = escapeHtml(badge.description || badge.label);
  const punches = [
    ["entry1", "E1", "Entrada 1", "entry"], ["exit1", "S1", "Saída 1", "exit"],
    ["entry2", "E2", "Entrada 2", "entry"], ["exit2", "S2", "Saída 2", "exit"],
  ].map(([slot, short, label, tone]) => {
    const raw = badge.punches?.[slot];
    const time = typeof raw === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : "";
    const source = badge.correction?.slots?.[slot]?.source;
    const adjustmentTone = source === "corrected" ? " chat-attendance-rhid-punch--corrected" : source === "added" ? " chat-attendance-rhid-punch--added" : "";
    const deletion = editable && attendanceDeletablePunchContext(option, message, slot, account);
    const target = deletion || (editable && attendanceEditablePunchContext(option, message, slot));
    if (target) {
      const actionLabel = deletion ? "Deletar" : target.originalTime ? "Editar" : "Preencher";
      const timeLabel = deletion ? `: ${time}` : target.originalTime ? `: ${target.originalTime}, fora da faixa esperada` : "";
      return `<button type="button" class="chat-attendance-rhid-punch chat-attendance-rhid-punch--${tone} chat-attendance-rhid-punch--editable${adjustmentTone}${target.originalTime ? " chat-attendance-rhid-punch--suspect" : ""}" data-action="attendance-rhid-adjust-open" data-message-id="${escapeHtml(message.id)}" data-reply-id="${escapeHtml(attendanceSelectionId(option))}" data-slot="${slot}" data-rhid-slot="${slot}" aria-label="${actionLabel} ${label} de ${escapeHtml(target.personName)}${timeLabel}">${short}- ${time || "—"}</button>`;
    }
    return `<span class="chat-attendance-rhid-punch chat-attendance-rhid-punch--${tone}${adjustmentTone}" data-rhid-slot="${slot}" aria-label="${label}: ${time || "sem batida"}">${short}- ${time || "—"}</span>`;
  }).join("");
  return `<span class="chat-attendance-rhid-summary"${selectionAttributes}>${punches}<span class="chat-attendance-rhid-badge chat-attendance-rhid-badge--${tones[badge.status]}" data-rhid-date="${escapeHtml(badge.date || "")}" title="${description}" role="img" aria-label="${description}">${escapeHtml(badge.label)}</span></span>`;
}

function renderPoll(message, busy, draft = "", databaseFilterMessage = null, activeFlow = null, attendanceSelectedIds = [], currentPoll = false, rhidRefresh = null, launchPayrollSelectedIds = [], launchPayrollCurrent = false, attendanceExpandedIds = [], attendanceIrregularityChecking = false, weeklyRechargeReminders = {}, canDeleteAttendance = false, account = null, rhidMonthlySigning = null, weeklyPayslipPendingCount = null, rhidMonthlyPreview = '', openTaskCount) {
  if (message.options?.some(option => /^portal_transfer_/.test(String(option.reply || option.id || "")))) {
    message = { ...message, question: "RETORNAR AO MENU PRINCIPAL",
      options: [{ id: "navigation_main_menu", label: "IR PARA O MENU" }] };
  }

  const rawChangeTable = message.change_table || message.changeTable;
  const documentChanges = rawChangeTable?.kind === "document_default_changes" && Array.isArray(rawChangeTable.rows)
    ? rawChangeTable.rows : [];
  const editedDocumentReplies = new Set(documentChanges.map(row => `choice:edit_field:${row?.optionId}`));
  const filteredOptions = databaseFilteredOptions(
    message,
    expiredTemporaryAttachmentOptions(message, menuOptionsWithoutApps(message, draftMenuOptions(message))),
    draft,
    databaseFilterMessage === message,
  );
  let allOptions = orderProvisionPaymentMethodOptions(
    message, orderMeasurementUnitOptions(message, orderWorksiteVisitBranchOptions(message, filteredOptions)), activeFlow,
  );
  if (!currentPoll) {
    allOptions = allOptions.map(option => draftReplyId(option).startsWith("launch_payroll_split")
      ? { ...option, disabled: true } : option);
  }
  if (isDiaryActivitiesQuestion(message, activeFlow)) {
    allOptions = allOptions.filter(option => draftReplyId(option) !== "abandon_construction_diary");
  }
  let finishOption = null;
  if (isDiaryAttachmentPrompt(message, activeFlow)
    || (isDocumentAttachmentPrompt(message, activeFlow) && attachmentFinishOption(message))) {
    const serverFinishOption = attachmentFinishOption(message);
    const serverFinishReplyId = serverFinishOption ? draftReplyId(serverFinishOption) : null;
    finishOption = serverFinishOption || { id: "local_attachment_finish", label: "✅ FINALIZAR" };
    let inserted = false;
    allOptions = allOptions.flatMap(option => {
      if (draftReplyId(option) === "abandon_construction_diary" || draftReplyId(option) === serverFinishReplyId) {
        if (inserted) return [];
        inserted = true;
        return [finishOption];
      }
      return [option];
    });
    if (!inserted) allOptions.push(finishOption);
  }
  const auditRows = allOptions.map(auditLogRow).filter(Boolean);
  // Navigation is rendered in the fixed flow bar so forms keep only the
  // choices for their current question.
  const options = orderEffectivePaymentDateOptions(
    message,
    paymentProvisionProductOptions(message,
      allOptions.filter(option => !auditLogRow(option) && !navigationOptionKind(option)), activeFlow, currentPoll),
  ).filter(option => !RETIRED_HR_ACTIONS.has(draftReplyId(option).trim().toLowerCase()));
  if (currentPoll && !activeFlow && isInitialAreaSelectionMenu(message)) {
    const cameras = options.findIndex(option => draftReplyId(option) === 'action_cameras');
    const diary = options.findIndex(option => mainMenuDiaryRank(option) > 0);
    const index = cameras >= 0 ? cameras + 1 : diary >= 0 ? diary : options.length;
    if (!options.some(option => draftReplyId(option) === 'action_codex'))
      options.splice(index, 0, { id: 'action_codex', reply: 'action_codex', label: 'CODEX' });
    const reminders = [
      { id: 'action_hr_trancid_reminder', provider: 'Trancid', label: '🚌 TRANCID', tone: 'danger' },
      { id: 'action_hr_swile_reminder', provider: 'Swile', label: '🍽️ SWILE', tone: 'danger' },
    ].filter(({ provider }) => weeklyRechargeReminders[provider] === true);
    const attendanceIndex = options.findIndex(option =>
      draftReplyId(option).trim().toLowerCase() === 'start_today_pending_attendance');
    if (showsWeeklyPayslipsInMenu(message, weeklyRechargeReminders.Swile, options)) {
      if (Number.isSafeInteger(weeklyPayslipPendingCount) && weeklyPayslipPendingCount > 0)
        reminders.push({ id: 'action_hr_weekly_payslips', label: `📄 HOLERITES SEMANAIS (${weeklyPayslipPendingCount})`, tone: 'danger' });
      if (Date.now() >= ACCOUNTING_PAYSLIPS_FIRST_OPENING)
        reminders.push({ id: 'action_hr_accounting_payslips', label: 'HOLERITE CONTABILIDADE', tone: 'danger' });
    }
    options.splice(attendanceIndex < 0 ? options.length : attendanceIndex + 1, 0, ...reminders);
    if (rhidMonthlySigning?.month && rhidMonthlySigning?.mode) {
      const index=options.findIndex(option=>draftReplyId(option).trim().toLowerCase()==='start_today_pending_attendance');
      options.splice(index<0?options.length:index+1,0,{id:'action_rhid_monthly_signing',reply:'action_rhid_monthly_signing',
        label:`📄 RHID${rhidMonthlySigning.pending?` (${rhidMonthlySigning.pending})`:''}`,tone:'danger',
        month:rhidMonthlySigning.month});
    }
  }
  const isHrGalleryMenu = isHrPayrollGalleryMenu(message);
  const galleryOptions = isHrGalleryMenu ? hrPayrollGalleryOptions(options) : [];
  const hrReport = humanResourcesReportInsertion(message, options);
  if (hrReport) options.splice(hrReport.index, 0, hrReport.option);
  const hrBenefitOptions = isHrGalleryMenu ? [
    { id: 'action_hr_swile', label: 'Swile' },
    { id: 'action_hr_swile_gallery', label: 'GALERIA SWILE', galleryButton: true },
    { id: 'action_hr_trancid', label: 'TRANCID' },
    { id: 'action_hr_trancid_gallery', label: 'GALERIA TRANCID', galleryButton: true },
    { id: 'action_hr_tax_guides_gallery', label: 'GALERIA INSS E FGTS', galleryButton: true },
  ].map(option => ({ ...option, reply: option.id })) : [];
  if (isHrGalleryMenu && currentPoll && rhidMonthlyPreview) {
    hrBenefitOptions.push({ id: 'action_rhid_monthly_preview', reply: 'action_rhid_monthly_preview', label: '📄 PRÉVIA RHID DE DEZEMBRO', galleryButton: true });
  }
  const payslipOption = isHrGalleryMenu ? { id: 'action_hr_gallery_holerite', reply: 'action_hr_gallery_holerite', label: '📄 GALERIA HOLERITES' } : null;
  for (const localOption of hrBenefitOptions) {
    const existing = options.findIndex(option => draftReplyId(option) === localOption.id);
    if (existing >= 0) options.splice(existing, 1);
  }
  if (currentPoll && isSupplierPayrollMenu(message, activeFlow)
    && !options.some(option => draftReplyId(option) === PAYROLL_LAUNCH_REPLY_ID)) {
    const multiple = options.findIndex(option => draftReplyId(option) === "choice:tipo_lancamento:2");
    options.splice(multiple + 1, 0, {
      id: PAYROLL_LAUNCH_REPLY_ID,
      reply: PAYROLL_LAUNCH_REPLY_ID,
      label: "💰 EFETUAR FOLHA DE PAGAMENTO",
    });
  }
  if (currentPoll && isSupplierPayrollMenu(message, activeFlow)
    && !options.some(option => draftReplyId(option) === MEAL_VOUCHER_REPLY_ID)) {
    const payroll = options.findIndex(option => draftReplyId(option) === PAYROLL_LAUNCH_REPLY_ID);
    options.splice(payroll + 1, 0, {
      id: MEAL_VOUCHER_REPLY_ID,
      reply: MEAL_VOUCHER_REPLY_ID,
      label: '🥗 EFETUAR LANÇAMENTO VALE ALIMENTAÇÃO',
    });
  }
  if (currentPoll && isSupplierPayrollMenu(message, activeFlow)
    && !options.some(option => draftReplyId(option) === TRANSPORT_VOUCHER_REPLY_ID)) {
    const mealVoucher = options.findIndex(option => draftReplyId(option) === MEAL_VOUCHER_REPLY_ID);
    options.splice(mealVoucher + 1, 0, {
      id: TRANSPORT_VOUCHER_REPLY_ID,
      reply: TRANSPORT_VOUCHER_REPLY_ID,
      label: '🚌 EFETUAR LANÇAMENTO VALE TRANSPORTE',
    });
  }
  if (currentPoll && isSupplierPayrollMenu(message, activeFlow)
    && !options.some(option => draftReplyId(option) === PAYROLL_PROVISION_REPLY_ID)) {
    const transport = options.findIndex(option => draftReplyId(option) === TRANSPORT_VOUCHER_REPLY_ID);
    options.splice(transport + 1, 0, {
      id: PAYROLL_PROVISION_REPLY_ID,
      reply: PAYROLL_PROVISION_REPLY_ID,
      label: 'CRIAR PROVISÃO FOLHA',
    });
  }
  if (currentPoll && isPayrollBreakdownMenu(message)
    && !options.some(option => draftReplyId(option) === PAYROLL_BREAKDOWN_REPLY_ID)) {
    options.push({ id: PAYROLL_BREAKDOWN_REPLY_ID, reply: PAYROLL_BREAKDOWN_REPLY_ID, label: '🗓️ DESDOBRAR FOLHA DE PGTO' });
  }
  const paymentAuditTable = message.payment_audit_table || message.paymentAuditTable
    || (message.detail_table?.kind === "payment_audit" ? message.detail_table : null)
    || (message.detailTable?.kind === "payment_audit" ? message.detailTable : null);
  const displayOptions = options;
  const compressionPreview = compressionPreviewData(message);
  const hasCompressionPreview = Boolean(compressionPreview?.original && compressionPreview?.compressed);
  const compressionOptionIds = new Set([
    "attachment_compression_use", "attachment_compression_keep",
    "attachment_compression_use_compressed", "attachment_compression_use_original",
  ]);
  const isLaunchMenu = isSuppliesLaunchMenu(message);
  const pairedMenu = pairedGalleryMenu(message);
  const isRegistrationMenu = isSuppliesRegistrationMenu(message);
  const isAuditMenu = isAuditDocumentsMenu(message);
  const isTaskMenu = isDemandsTaskMenu(message);
  const taskCreateOption = isTaskMenu ? displayOptions.find(isAddTaskOption) : null;
  const taskGallery = isTaskMenu ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_tasks_gallery") : null;
  const regularOptions = displayOptions.filter(option => {
    const replyId = draftReplyId(option).trim().toLowerCase();
    const groupedTaskAction = taskCreateOption && option === taskCreateOption;
    return !(hasCompressionPreview && compressionOptionIds.has(replyId))
      && (!isLaunchMenu || (replyId !== "action_launch_gallery" && replyId !== "action_orders_gallery" && replyId !== "action_payment_programming_gallery" && replyId !== "action_recurring_expenses_gallery" && replyId !== "action_dda_gallery" && replyId !== "action_notas_fiscais_sefaz_gallery" && replyId !== "action_provision_description_gallery" && replyId !== "action_quote_gallery" && !['action_asset_gallery', 'action_asset_hub', 'action_registration_hub'].includes(replyId)))
      && (!pairedMenu || !pairedMenu.pairs.some(pair => pair.id === replyId))
      && (!isRegistrationMenu || !REGISTRATION_GALLERIES.some(gallery => gallery.id === replyId))
      && (!isAuditMenu || replyId !== "action_documents_gallery")
      && (!isHrGalleryMenu || !hrGalleryAction(option))
      && (!isTaskMenu || (replyId !== "action_tasks_gallery" && !groupedTaskAction));
  });
  const choiceOptions = taskCreateOption ? [taskCreateOption, ...regularOptions]
    : isRegistrationMenu ? [...regularOptions].sort((left, right) => registrationOptionOrder(left) - registrationOptionOrder(right))
      : regularOptions;
  const launchPaymentSummary = launchPresencePaymentSummary(message, activeFlow);
  const orderedChoiceOptions = launchPaymentSummary
    ? [...choiceOptions].sort((left, right) => launchPaymentChoiceRank(left) - launchPaymentChoiceRank(right))
    : choiceOptions;
  const initialAreaMenu = isInitialAreaSelectionMenu(message);
  const showOpenTaskCount = initialAreaMenu && currentPoll && !activeFlow
    && Number.isSafeInteger(openTaskCount) && openTaskCount >= 0;
  const isDraftMenu = !initialAreaMenu && /RASCUNHOS?/i.test(String(message.question || message.prompt || ""));
  const deleteByDraft = new Map(regularOptions
    .map(option => [draftReplyId(option), option])
    .filter(([replyId]) => replyId.startsWith("draft_delete:"))
    .map(([replyId, option]) => [replyId.slice("draft_delete:".length), option]));
  const seenDrafts = new Set();
  const selectedDiaryType = selectedDiaryTypeVisitId(message, activeFlow);
  const hasDiaryTypeOptions = orderedChoiceOptions.some(isInLocoDiaryOption);
  const choices = orderedChoiceOptions.flatMap(option => {
    const replyId = draftReplyId(option);
    if (isDraftMenu && replyId.startsWith("draft_delete:")) return [];
    if (isDraftMenu && replyId.startsWith("draft_resume:")) {
      const draftId = replyId.slice("draft_resume:".length);
      if (seenDrafts.has(draftId)) return [];
      seenDrafts.add(draftId);
      const deleteOption = deleteByDraft.get(draftId);
      return [`<div class="chat-draft-option">${pollButton(option, busy)}${deleteOption ? pollButton(deleteOption, busy, { deleteButton: true }) : ""}</div>`];
    }
    const pendingDocumentDelete = documentDeleteAction(option, message);
    if (pendingDocumentDelete) {
      const deleteAction = {
        ...pendingDocumentDelete,
        deleteFor: "document",
        deleteTitle: draftTitle(option),
      };
      return [`<div class="chat-document-option">${pollButton(deleteAction, busy, { deleteButton: true, deleteClass: "chat-document-option__delete" })}${pollButton(option, busy)}</div>`];
    }
    const taskLabel = showOpenTaskCount && isDemandsAreaOption(option)
      ? `${String(option.label || option.title || option.id).replace(/\s*\(\d+\)\s*$/, "")} (${openTaskCount})`
      : null;
    const button = pollButton(option, busy, {
      edited: editedDocumentReplies.has(replyId),
      diaryVisit: currentPoll && activeFlow?.id === 'construction_diary_fill' && !hasDiaryTypeOptions && option.diaryFieldVisit === true,
      inLocoVisit: currentPoll && Boolean(selectedDiaryType) && option.diaryFieldVisit === true && isInLocoDiaryOption(option),
      finishAttachments: option === finishOption,
      launchMenuButton: isLaunchMenu && isLaunchFlowOption(option),
      displayLabel: taskLabel || option.worksiteVisitBranchLabel || (option?.recommendedDate === true
        ? `⭐ ${String(option.label || option.title || option.id || "")}`
        : option.menuDisplayLabel || null),
    });
    if (!isRegistrationMenu) return [button];
    const gallery = registrationGalleryForOption(option);
    const shortcut = gallery ? pollButton(gallery, busy, { galleryButton: true }) : "";
    return [`<div class="chat-registration-pair"><div class="chat-choice-list chat-registration-pair__primary">${button}</div>${shortcut}</div>`];
  }).join("");
  const questionText = String(message.question || message.prompt || "");
  const changeTable = rawChangeTable
    && rawChangeTable.kind !== 'provision_variation_changes'
    && rawChangeTable.kind !== 'document_default_changes'
    && Array.isArray(rawChangeTable.rows)
    && rawChangeTable.rows.length
    && /fornecedor/i.test(questionText)
    ? rawChangeTable
    : null;
  const presenceTable = message.detail_table || message.detailTable;
  const payrollAssignment = payrollAssignmentTableMarkup(presenceTable);
  const payrollFallbackParts = payrollAssignment ? questionText.split('\n\nID | FORNECEDOR | VALOR TOTAL') : [];
  const payrollQuestion = payrollAssignment && payrollFallbackParts.length === 2
    ? [payrollFallbackParts[0], payrollFallbackParts[1].split('\n').slice(presenceTable.rows.length + 1).join('\n').trim()].filter(Boolean).join('\n\n')
    : questionText;
  const supplierDefaultsComparison = supplierDefaultsComparisonMarkup(presenceTable);
  const provisionReview = provisionSettlementReviewMarkup(presenceTable, { busy, current: currentPoll }) || provisionSettlementLaunchSummaryMarkup(message);
  const rhidAttendanceReport = presenceTable?.kind === "rhid_attendance";
  const calendarPicker = isDateQuestion(message, options);
  const isPendingAttendanceList = message?.presentation === "accordion";
  const isAttendanceMultiSelect = isAttendanceSelectionPoll(message);
  const isLaunchPayrollMultiSelect = message?.presentation === "launch_payroll_multi_select";
  const isEpiProductSelection = isEpiProductPoll(message, activeFlow);
  const choiceListClass = choiceOptions.length === 1
    || choiceOptions.some(option => draftReplyId(option) === LAUNCH_ATTACHMENT_CONTINUE_ID)
    ? "chat-choice-list chat-choice-list--single"
    : "chat-choice-list";
  const compressionChoices = displayOptions.filter(option => compressionOptionIds.has(draftReplyId(option).trim().toLowerCase()));
  const compressionMarkup = compressionPreviewMarkup(compressionPreview, compressionChoices, busy);
  const galleryOption = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_launch_gallery")
    : null;
  const ordersGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_orders_gallery")
    : null;
  const paymentProgrammingGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_payment_programming_gallery")
    : null;
  const recurringExpensesGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_recurring_expenses_gallery")
    : null;
  const ddaGallery = isLaunchMenu ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_dda_gallery") : null;
  const notasSefazGallery = isLaunchMenu ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_notas_fiscais_sefaz_gallery") : null;
  const provisionDescriptionGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_provision_description_gallery")
    : null;
  const quoteGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_quote_gallery")
    : null;
  const assetGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_asset_hub")
    : null;
  const registrationGallery = isLaunchMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_registration_hub")
    : null;
  const documentsGallery = isAuditMenu
    ? displayOptions.find(option => draftReplyId(option).trim().toLowerCase() === "action_documents_gallery")
    : null;
  const rhidReportIndex = isHrGalleryMenu ? orderedChoiceOptions.findIndex(option =>
    draftReplyId(option).trim().toLowerCase() === 'action_rhid_attendance_report') : -1;
  const hrGalleryCount = galleryOptions.length + Number(rhidReportIndex >= 0);
  const hrChoices = isHrGalleryMenu ? Array.from({ length: Math.max(orderedChoiceOptions.length, hrGalleryCount) }, (_, index) => {
    const option = orderedChoiceOptions[index];
    const gallery = index === rhidReportIndex
      ? { id: RHID_SIGNED_GALLERY_ID, reply: RHID_SIGNED_GALLERY_ID, label: '📄 GALERIA RHID ASSINADOS' }
      : galleryOptions[index - Number(rhidReportIndex >= 0 && index > rhidReportIndex)];
    return `<div class="chat-hr-menu-row"><div class="chat-choice-columns__flow"><div class="chat-choice-list">${option ? pollButton(option, busy) : ""}</div></div><aside class="chat-choice-columns__galleries" aria-label="Galerias de RH">${gallery ? pollButton(gallery, busy, { galleryButton: true }) : ""}</aside></div>`;
  }).join("") : "";
  const payrollAmount = currentPoll && activeFlow?.id === "launch"
    ? choiceOptions.map(option => /^launch_payroll_split:([a-f0-9]{12}):amount:(\d{1,16})$/.exec(draftReplyId(option))).find(Boolean)
    : null;
  const payrollAmountMarkup = payrollAmount ? (() => {
    const cents = payrollAmount[2].padStart(3, "0");
    const value = Number(cents) ? `${cents.slice(0, -2)},${cents.slice(-2)}` : "";
    const disabled = busy ? " disabled" : "";
    return `<form class="chat-payroll-amount" data-payroll-amount="${payrollAmount[1]}">
      <label>Valor em reais<input name="amount" aria-label="Valor em reais" inputmode="decimal" type="text" autocomplete="off" maxlength="24" value="${value}" required${disabled}></label>
      <div class="chat-choice-list"><button type="submit" class="chat-choice-button"${disabled}>CONFIRMAR VALOR</button></div>
    </form><div class="chat-choice-list">${choiceOptions.filter(option => draftReplyId(option) !== payrollAmount[0]).map(option => pollButton(option, busy)).join("")}</div>`;
  })() : "";
  const choicesMarkup = payrollAmountMarkup || (choices
    ? isHrGalleryMenu
      ? `<div class="chat-choice-columns chat-choice-columns--hr-galleries">${hrChoices}</div><div class="chat-choice-list swile-menu-entry">${hrBenefitOptions.map(option => pollButton(option, busy, { galleryButton: option.galleryButton })).join('')}${pollButton(payslipOption, busy)}</div>`
      : isLaunchMenu
      ? suppliesMenuChoices(regularOptions, { orders: ordersGallery, launches: galleryOption, notasSefaz: notasSefazGallery, payments: paymentProgrammingGallery, provisionDescription: provisionDescriptionGallery, recurring: recurringExpensesGallery, dda: ddaGallery, quotes: quoteGallery, assets: assetGallery, registrations: registrationGallery }, busy)
      : pairedMenu
        ? pairedGalleryMenuChoices(displayOptions, pairedMenu, busy)
      : isRegistrationMenu
        ? `<div class="chat-choice-columns chat-choice-columns--registration-menu">${choices}</div>`
      : isAuditMenu
        ? `<div class="chat-choice-columns chat-choice-columns--audit-menu"><div class="chat-choice-columns__primary"><div class="${choiceListClass}">${choices}</div></div><div class="chat-choice-columns__secondary"><div class="chat-gallery-actions">${pollButton(documentsGallery, busy, { galleryButton: true })}</div></div></div>`
      : taskCreateOption
        ? `<div class="chat-choice-columns chat-choice-columns--task-menu"><div class="chat-choice-columns__primary"><div class="${choiceListClass}">${choices}</div></div><div class="chat-choice-columns__secondary"><div class="chat-gallery-actions">${pollButton(taskGallery, busy, { galleryButton: true })}</div></div></div>`
      : `<div class="${choiceListClass}${launchPaymentSummary ? " chat-choice-list--launch-payment" : ""}">${choices}</div>`
    : "");
  const recentDiaryActivitiesMarkup = currentPoll && isDiaryActivitiesQuestion(message, activeFlow)
    ? `<div class="chat-diary-recent-activities" aria-label="Atividades dos últimos cinco diários concluídos anteriores a este diário">
        ${Array.isArray(message.recentDiaryActivities) && message.recentDiaryActivities.length
          ? `<p>Atividades dos últimos 5 diários concluídos anteriores a este diário — toque para adicionar:</p><div class="chat-choice-list">${message.recentDiaryActivities.map(activity => `<button type="button" data-action="append-diary-activity" data-value="${escapeHtml(activity)}"${busy ? " disabled" : ""}${diaryActivityInDraft(draft, activity) ? " hidden" : ""}>${escapeHtml(activity)}</button>`).join("")}</div>`
          : message.recentDiaryActivitiesLoading ? `<p>Consultando os últimos 5 diários concluídos anteriores a este diário…</p>`
          : message.recentDiaryActivitiesError ? `<p>Não foi possível carregar as sugestões. Você pode digitar as atividades.</p>`
          : `<p>Nenhuma atividade registrada nos últimos 5 diários concluídos anteriores a este diário. Digite as atividades.</p>`}
      </div>` : "";
  const epiMarkup = isEpiProductSelection
    ? renderEpiProductSelection(choiceOptions, busy, currentPoll, currentPoll ? message.epiSelectedProductIds || [] : [])
    : "";
  const attendanceMarkup = isAttendanceMultiSelect ? (() => {
    const supplierSync = isAttendanceSupplierSyncPoll(message);
    const selected = new Set((supplierSync && !currentPoll ? [] : attendanceSelectedIds).map(String));
    const records = [];
    const visibleIds = [];
    const bulkIds = [];
    const controls = [];
    for (const option of choiceOptions) {
      const replyId = draftReplyId(option);
      if (supplierSync && /(?:^|:)finish_supplier_sync$/.test(replyId)) continue;
      const id = attendanceSelectionId(option);
      if (!id) {
        controls.push(pollButton(option, busy || !currentPoll));
        continue;
      }
      const optionUnavailable = option.disabled || (!supplierSync && option.rhidBadge?.status === 'loading');
      if (!optionUnavailable) visibleIds.push(id);
      if (!optionUnavailable && (supplierSync || attendanceBulkEligible(option, message))) bulkIds.push(id);
      const label = String(option.label || option.title || `${id} - FORNECEDOR`);
      const nameMarkup = formatChatText(label);
      const correctable = !supplierSync && !busy && currentPoll && !optionUnavailable && !attendanceIrregularityChecking
        && ["entry1", "exit1", "entry2", "exit2"].some(slot => attendanceEditablePunchContext(option, message, slot)
          || attendanceDeletablePunchContext(option, message, slot, account));
      const selectionAttributes = ` data-action="select-reply" data-reply-id="${escapeHtml(replyId)}" data-label="${escapeHtml(label)}"`;
      const rhidBadge = attendanceRhidBadgeMarkup(option.rhidBadge, { message, option, editable: correctable, account,
        selectionAttributes: correctable ? selectionAttributes : "" });
      const recordMarkup = rhidBadge
        ? `<span class="chat-attendance-select__content"><span class="chat-attendance-select__name">${nameMarkup}</span>${rhidBadge}</span>`
        : nameMarkup;
      const checkbox = `<input type="checkbox" data-action="attendance-select-toggle" data-reply-id="${escapeHtml(id)}" aria-label="Selecionar ${escapeHtml(label)}"${selected.has(id) ? " checked" : ""}${busy || !currentPoll || optionUnavailable || attendanceIrregularityChecking ? " disabled" : ""}>`;
      const deleteTarget = canDeleteAttendance && pendingAttendanceDeletionContext(option, message);
      const deleteButton = deleteTarget
        ? `<button class="chat-attendance-select__delete" type="button" data-action="open-attendance-delete" data-reply-id="${escapeHtml(id)}" aria-label="Deletar presença de ${escapeHtml(deleteTarget.name)}, ID ${escapeHtml(id)}"${busy || attendanceIrregularityChecking ? ' disabled' : ''}><span aria-hidden="true">×</span></button>`
        : "";
      const detailTable = option.detail_table || option.detailTable;
      const detailRows = Array.isArray(detailTable) ? detailTable : detailTable?.rows;
      const cells = Array.isArray(detailRows) ? detailRows.flat().filter(cell => cell && typeof cell === "object") : [];
      const detailValue = (...names) => {
        const cell = cells.find(item => names.includes(String(item.label || "").toUpperCase()));
        return escapeHtml(String(cell?.value ?? "—"));
      };
      const hasDetails = !supplierSync && cells.some(cell => ["DATA", "IDDESCRITIVOETAPA", "IDDESCRITIVO-ATIVIDADEEXECUTADA", "ATIVIDADE", "ATIVIDADEEXECUTADA"].includes(String(cell.label || "").toUpperCase()));
      const expanded = attendanceExpandedIds.includes(id);
      const detailMarkup = hasDetails
        ? `<button class="chat-attendance-select__arrow" type="button" data-action="attendance-detail-toggle" data-reply-id="${escapeHtml(id)}" aria-label="${expanded ? "Ocultar" : "Mostrar"} detalhes de ${escapeHtml(label)}" aria-expanded="${expanded}"${busy || !currentPoll || attendanceIrregularityChecking ? " disabled" : ""}><span aria-hidden="true">${expanded ? "⌃" : "⌄"}</span></button><dl class="chat-attendance-select__detail"${expanded ? "" : " hidden"}><div><dt>DATA</dt><dd>${detailValue("DATA")}</dd></div><div><dt>IDDESCRITIVO-ATIVIDADEEXECUTADA</dt><dd>${detailValue("IDDESCRITIVO-ATIVIDADEEXECUTADA", "IDDESCRITIVOETAPA")}</dd></div><div><dt>ATIVIDADEEXECUTADA</dt><dd>${detailValue("ATIVIDADEEXECUTADA", "ATIVIDADE")}</dd></div></dl>`
        : "";
      const detailedRecordMarkup = rhidBadge ? recordMarkup : `<span class="chat-attendance-select__name">${nameMarkup}</span>`;
      if (correctable) {
        // Separate real buttons: a missing-slot control must never be nested
        // inside the existing supplier button (HTML reparents nested buttons).
        records.push(`<div class="chat-attendance-select__row">${checkbox}<div class="chat-attendance-select__card"><div class="chat-attendance-select__record chat-attendance-select__record--correctable"><span class="chat-attendance-select__content"><button type="button" class="chat-attendance-select__name chat-attendance-select__identity"${selectionAttributes}>${nameMarkup}</button>${rhidBadge}</span></div>${detailMarkup}</div>${deleteButton}</div>`);
        continue;
      }
      records.push(supplierSync
        ? `<label class="chat-attendance-select__row">${checkbox}<span class="chat-attendance-select__label">${recordMarkup}</span></label>`
        : hasDetails
          ? `<div class="chat-attendance-select__row">${checkbox}<div class="chat-attendance-select__card"><button class="chat-attendance-select__record" type="button" data-action="select-reply" data-reply-id="${escapeHtml(replyId)}" data-label="${escapeHtml(label)}"${busy || !currentPoll || optionUnavailable || attendanceIrregularityChecking ? " disabled" : ""}>${detailedRecordMarkup}</button>${detailMarkup}</div>${deleteButton}</div>`
          : `<div class="chat-attendance-select__row">${checkbox}<button type="button" data-action="select-reply" data-reply-id="${escapeHtml(replyId)}" data-label="${escapeHtml(label)}"${busy || !currentPoll || optionUnavailable || attendanceIrregularityChecking ? " disabled" : ""}>${recordMarkup}</button>${deleteButton}</div>`);
    }
    const selectAll = visibleIds.length
      ? `<label class="chat-select-all"><input type="checkbox" data-action="attendance-select-all" aria-label="Selecionar todas as presenças"${bulkIds.length && bulkIds.every(id => selected.has(id)) ? " checked" : ""}${busy || !currentPoll || attendanceIrregularityChecking ? " disabled" : ""}><span>SELECIONAR TODOS</span></label>`
      : "";
    const submitLabel = supplierSync ? "SUBMETER" : "PROSSEGUIR";
    return `<div class="chat-attendance-select"${supplierSync ? ' data-supplier-sync="true"' : ""}>${records.join("")}${selectAll}<p class="chat-attendance-select__warning" role="alert" hidden>Para editar separadamente as presenças, todos os checkbox devem estar desmarcados.</p><button class="chat-attendance-select__proceed" type="button" data-action="attendance-select-proceed"${busy || !currentPoll || attendanceIrregularityChecking || !selected.size ? " disabled" : ""}>${submitLabel}${selected.size ? ` (${selected.size})` : ""}</button>${controls.join("")}</div>`;
  })() : "";
  const launchPayrollMarkup = isLaunchPayrollMultiSelect ? (() => {
    const selected = new Set(launchPayrollSelectedIds.map(String));
    const records = [];
    let eligibleCount = 0;
    let unavailableIdCount = 0;
    let nonContractorCount = 0;
    for (const option of choiceOptions) {
      const id = launchPayrollEntryId(option);
      const label = String(option.label || option.title || (id ? `Lançamento ${id}` : "Lançamento indisponível"));
      if (!id || option.disabled) {
        if (id) nonContractorCount += 1;
        else unavailableIdCount += 1;
        const normalizedLabel = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase();
        const reason = id ? "FORNECEDOR NÃO É EMPREITEIRO" : "ID INDISPONÍVEL";
        const normalizedReason = reason.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleUpperCase();
        const suffix = normalizedLabel.includes(normalizedReason) ? "" : ` — ${reason}`;
        records.push(`<label class="chat-launch-payroll-select__row chat-launch-payroll-select__row--unavailable"><input type="checkbox"${id ? ` data-reply-id="${escapeHtml(id)}"` : ""} aria-label="${escapeHtml(label + suffix)}" disabled><span>${formatChatText(label)}${escapeHtml(suffix)}</span></label>`);
        continue;
      }
      eligibleCount += 1;
      records.push(`<label class="chat-launch-payroll-select__row"><input type="checkbox" data-action="launch-payroll-select-toggle" data-reply-id="${escapeHtml(id)}" aria-label="Selecionar ${escapeHtml(label)}"${selected.has(id) ? " checked" : ""}${busy || !launchPayrollCurrent ? " disabled" : ""}><span>${formatChatText(label)}</span></label>`);
    }
    const unavailableWarning = unavailableIdCount || nonContractorCount
      ? `<p class="chat-launch-payroll-select__warning" role="alert">${[
        unavailableIdCount ? `${unavailableIdCount} lançamento(s) sem ID válido não poderá(ão) ser enviado(s)` : "",
        nonContractorCount ? `${nonContractorCount} lançamento(s) de fornecedor não empreiteiro não poderá(ão) ser enviado(s)` : "",
      ].filter(Boolean).join(". ")} para a folha.</p>`
      : "";
    const proceedLabel = selected.size
      ? `PROSSEGUIR COM ${selected.size} SELECIONADO${selected.size === 1 ? "" : "S"}`
      : "PROSSEGUIR SEM FOLHA";
    const selectAll = `<button class="chat-select-all chat-launch-payroll-select__select-all" type="button" data-action="launch-payroll-select-all"${busy || !launchPayrollCurrent || !eligibleCount ? " disabled" : ""}>Selecionar todas as opções</button>`;
    return `<div class="chat-launch-payroll-select">${selectAll}${records.join("")}${unavailableWarning}<button class="chat-launch-payroll-select__proceed" type="button" data-action="launch-payroll-select-proceed"${busy || !launchPayrollCurrent ? " disabled" : ""}>${proceedLabel}</button></div>`;
  })() : "";
  const displayedQuestion = changeTableQuestion(message, changeTable);
  return `<div class="chat-choice-card${isPendingAttendanceList ? " chat-choice-card--pending-attendance" : ""}${isHrGalleryMenu ? " chat-choice-card--hr-galleries" : ""}">
    ${launchPaymentSummary || rhidAttendanceReport || initialAreaMenu || isLaunchMenu || isHrGalleryMenu || provisionReview ? "" : `<p>${payrollAssignment ? formatQuestionText(payrollQuestion) : supplierDefaultsComparison ? formatQuestionText(questionText.split(/\r?\n/)[0]) : attendanceDayQuestionMarkup(message) ?? formatQuestionText(presenceSummaryQuestion(displayedQuestion, presenceTable) || "Escolha uma opção")}</p>`}
    ${currentPoll ? singleLaunchConfirmationMarkup(message, activeFlow) : ""}
    ${changeTableMarkup(changeTable)}
    ${provisionVariationChangesMarkup(rawChangeTable, questionText)}
    ${fieldChangesMarkup(documentChanges, "Alterações no novo documento", "Coluna")}
    ${supplierDefaultsComparison}
    ${payrollAssignment}
    ${provisionReview || presenceDetailTableMarkup(presenceTable, { messageId: message.id, busy, current: currentPoll })}
    ${attendanceCopyOfferMarkup(presenceTable, message.id, currentPoll, busy)}
    ${rhidAttendanceTableMarkup(presenceTable, message.id, rhidRefresh, activeFlow)}
    ${paymentAuditTableMarkup(paymentAuditTable)}
    ${launchPresencePaymentSummaryMarkup(launchPaymentSummary)}
    ${presenceDateSummaryMarkup(message.presenceDateSummary)}
    ${renderAuditLogTable(auditRows, busy)}
    ${calendarPicker ? datePickerTriggerMarkup(busy) : ""}
    ${compressionMarkup}
    ${renderLaunchDiscountSelection(message, { current: currentPoll, busy }) ?? (isAttendanceMultiSelect ? attendanceMarkup : isLaunchPayrollMultiSelect ? launchPayrollMarkup : isEpiProductSelection ? epiMarkup : choicesMarkup)}
    ${recentDiaryActivitiesMarkup}
    ${currentPoll && activeFlow?.id === 'construction_diary_fill' && message.diaryFieldVisitsError ? '<p class="chat-diary-visits-status" role="status">Não foi possível consultar as visitas em campo.</p>' : ''}
    ${currentPoll && activeFlow?.id === 'construction_diary_fill' && message.diaryFieldVisitsLoading ? '<p class="chat-diary-visits-status" role="status">Consultando visitas em campo…</p>' : ''}
  </div>`;
}

function flowNavigation(messages) {
  const result = { back: false, home: false };
  const latestPoll = [...(Array.isArray(messages) ? messages : [])]
    .reverse()
    .find(message => message?.role !== "user" && message?.type === "poll");
  if (!Array.isArray(latestPoll?.options)) return result;
  for (const option of latestPoll.options) {
    const kind = navigationOptionKind(option);
    if (kind === "back") result.back = true;
    if (kind === "home") result.home = true;
  }
  return result;
}

function isRhidAttendanceReportMessage(message) {
  if (message?.type !== "poll") return false;
  const table = message?.detail_table || message?.detailTable;
  if (table?.kind === "rhid_attendance") return true;
  if (table?.kind !== "presence") return false;
  const heading = normalizedDateText([
    message?.question,
    message?.prompt,
    message?.text,
  ].filter(Boolean).join(" "));
  return heading.includes("relatorio de presencas rhid");
}

function latestPollTitle(messages) {
  const latestPoll = [...(Array.isArray(messages) ? messages : [])]
    .reverse()
    .find(message => message?.role !== "user" && message?.type === "poll");
  return String(latestPoll?.question || latestPoll?.prompt || latestPoll?.text || "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(Boolean)
    || "Fluxo em andamento";
}

function asksToFinishFlow(messages) {
  const latestAssistantMessage = [...(Array.isArray(messages) ? messages : [])]
    .reverse()
    .find(message => message?.role !== "user"
      && (message?.type === "text" || message?.type === "poll"));
  const prompt = latestAssistantMessage?.type === "poll"
    ? latestAssistantMessage.question || latestAssistantMessage.prompt || latestAssistantMessage.text
    : latestAssistantMessage?.text || latestAssistantMessage?.question || latestAssistantMessage?.prompt;
  const promptText = String(prompt || "");
  const hasAttachmentContinuation = Array.isArray(latestAssistantMessage?.options)
    && latestAssistantMessage.options.some(option => draftReplyId(option).trim().toLowerCase() === "attachment_upload_continue");
  if (hasAttachmentContinuation) return true;
  if (/\b(?:responda|digite|envie)\s*(?:[:\-]\s*)?["“”']?\s*finalizar\b/i.test(promptText)) return true;
  return /envie\s+o\s+primeiro\s+anexo/i.test(promptText)
    && /(?:adicionar\s+mais\s+anexos|cada\s+envio)/i.test(promptText)
    && /\bfinalizar\b/i.test(promptText);
}

function flowStatusMarkup(state, messages, busy, fallbackTitle = "", { homeOnly = false, rhidRefresh = null } = {}) {
  // An active flow always has navigation, including text-only/confirmation
  // screens whose latest message is not a poll. The root menu has no
  // activeFlow, so it remains the only screen without this green bar.
  const title = String(state.activeFlow?.title || state.completionNavigation?.title || fallbackTitle || "Fluxo em andamento");
  const back = homeOnly ? "" : `<button class="chat-flow-nav-button" type="button" data-action="select-reply" data-reply-id="navigation_back" data-label="↩️ RETORNAR À PERGUNTA ANTERIOR" aria-label="Retornar à pergunta anterior" title="Retornar à pergunta anterior"${busy ? " disabled" : ""}>↩️</button>`;
  const home = `<button class="chat-flow-nav-button" type="button" data-action="select-reply" data-reply-id="navigation_main_menu" data-label="🏠 RETORNAR AO MENU INICIAL" aria-label="Retornar ao menu inicial" title="Retornar ao menu inicial"${busy ? " disabled" : ""}>🏠</button>`;
  const latestAssistantMessage = [...messages].reverse().find(message => message?.role !== "user");
  const finishDisabled = busy || attachmentFinishOption(latestAssistantMessage)?.disabled === true;
  const finish = !homeOnly && (asksToFinishFlow(messages) || isDiaryAttachmentPrompt(latestAssistantMessage, state.activeFlow)
    || (isDocumentAttachmentPrompt(latestAssistantMessage, state.activeFlow) && attachmentFinishOption(latestAssistantMessage)))
    ? `<button class="chat-flow-finish" type="button" data-action="finish-flow" aria-label="Finalizar anexos" title="Finalizar anexos"${finishDisabled ? " disabled" : ""}>FINALIZAR</button>`
    : "";
  const quickRhid = isHumanResourcesMenu(latestAssistantMessage);
  const attendanceTable = latestAssistantMessage?.detail_table || latestAssistantMessage?.detailTable;
  const canChangeRhidReportDate = latestAssistantMessage?.type === "poll"
    && attendanceTable?.kind === "rhid_attendance"
    && Boolean(String(latestAssistantMessage?.id || "").trim())
    && isValidRhidReportDate(attendanceTable.reportDate);
  const actions = homeOnly
    ? ""
    : `${finish}${quickRhid
      ? `<button class="chat-flow-rhid-refresh${rhidRefresh?.busy ? " chat-flow-rhid-refresh--busy" : ""}" type="button" data-action="rhid-refresh" aria-label="Atualizar RHID e SharePoint" title="Consultar dados já transmitidos ao RHID e atualizar o SharePoint"${busy || rhidRefresh?.busy ? " disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5"/></svg></button><button class="chat-flow-summary" type="button" data-action="rhid-attendance-report-today" aria-label="Abrir relatório RHID de hoje"${busy || rhidRefresh?.busy ? " disabled" : ""}><span aria-hidden="true">📊</span> RHID</button>`
      : canChangeRhidReportDate
        ? `<button class="chat-flow-rhid-refresh${rhidRefresh?.busy ? " chat-flow-rhid-refresh--busy" : ""}" type="button" data-action="rhid-refresh" aria-label="Atualizar RHID e SharePoint" title="Consultar dados já transmitidos ao RHID e atualizar o SharePoint"${busy || rhidRefresh?.busy ? " disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5"/></svg></button><button class="chat-flow-summary chat-flow-summary--calendar" type="button" data-action="open-rhid-attendance-report" data-message-id="${escapeHtml(latestAssistantMessage.id)}" data-value="${escapeHtml(attendanceTable.reportDate)}" aria-label="Alterar data do relatório RHID" title="Alterar data do relatório RHID"${busy || rhidRefresh?.busy ? " disabled" : ""}><span aria-hidden="true">📅</span></button>`
        : `<button class="chat-flow-summary" type="button" data-action="show-summary"${busy ? " disabled" : ""}>Ver resumo</button>`}`;
  const monthlyEntry = !homeOnly && canChangeRhidReportDate;
  const heading = monthlyEntry
    ? `<button class="chat-flow-rhid-monthly" type="button" data-action="open-rhid-monthly-report" data-value="${escapeHtml(attendanceTable.reportDate.slice(0, 7))}"${busy || rhidRefresh?.busy || attendanceTable.navigationBusy === true ? " disabled" : ""}>GERAR RELATÓRIO MENSAL RHID</button>`
    : `<strong class="chat-flow-title" title="${escapeHtml(title)}">${escapeHtml(title)}</strong>`;
  return `<div class="chat-flow-status${monthlyEntry ? " chat-flow-status--rhid" : ""}">
    <div class="chat-flow-navigation" aria-label="Navegação do fluxo">${back}${home}</div>
    ${heading}
    <div class="chat-flow-actions">${actions}</div>
  </div>${(quickRhid || canChangeRhidReportDate) && rhidRefresh?.message ? `<div class="chat-rhid-refresh-status${rhidRefresh.error ? " chat-rhid-refresh-status--error" : ""}" role="status">${escapeHtml(rhidRefresh.message)}</div>` : ""}`;
}

function presenceConfirmationMarkup(value = {}) {
  const id = String(value.id || "-");
  const supplier = String(value.supplier || "FORNECEDOR NÃO INFORMADO");
  const presence = String(value.presence || "").trim().toUpperCase() === "AUSENTE"
    ? "AUSENTE"
    : "PRESENTE";
  const tone = presence === "AUSENTE" ? "absent" : "present";
  return `<div class="chat-presence-confirmation"><span>ID ${escapeHtml(id)}: PRESENÇA DE ${escapeHtml(supplier)} APONTADA COMO</span> <strong class="chat-presence-confirmation__status chat-presence-confirmation__status--${tone}">${presence}</strong></div>`;
}

function compactAttendanceBatchCompletionText(value) {
  const text = String(value ?? "");
  if (/(?:⚠|❌|\b(?:falha|erro|pendente|incompleto)\b)/i.test(text)) return text;
  const firstLine = text.split(/\r?\n/, 1)[0];
  const normalized = normalizedDateText(firstLine);
  return /^\s*✅/.test(firstLine)
    && /\d/.test(normalized)
    && /presenc|cadastr/.test(normalized)
    && /alterad|atualizad/.test(normalized)
    && /registros confirmados/.test(normalizedDateText(text))
    ? firstLine : text;
}

function renderMessage(message, account, busy, { finalSignedDocument = false, draft = "", databaseFilterMessage = null, activeFlow = null, attendanceSelectedIds = [], attendanceExpandedIds = [], attendanceIrregularityChecking = false, currentPoll = false, attendanceHoursCurrent = false, rhidRefresh = null, rhidMonthlySigning = null, launchPayrollSelectedIds = [], launchPayrollCurrent = false, pendingProvisionMenuAlert = false, ddaMenuAlert = false, sicoobMenuAlert = false, taxGuidesMenuAlert = false, contractorMenuAlert = false, weeklyRechargeReminders = {}, weeklyPayslipPendingCount = null, rhidMonthlyPreview = '', openTaskCount, demo = false } = {}) {
  if (message.type === "poll") {
    // Saved conversations can still contain the retired inline gallery.
    // Keep the history intact, but never restore its completion controls.
    if (message.presentation === "delegated_tasks"
        || (message.options || []).some(option => /(?:^|:)(?:delegated_task:(?:complete:)?|delegated_task_complete:)\d+$/i.test(String(draftReplyId(option) || "").trim()))) return "";
    const launchMenu = isSuppliesLaunchMenu(message);
    const pairedMenu = pairedGalleryMenu(message);
    const registrationMenu = isSuppliesRegistrationMenu(message);
    const auditMenu = isAuditDocumentsMenu(message);
    const taskMenu = isDemandsTaskMenu(message);
    const hrGalleryMenu = isHrPayrollGalleryMenu(message);
    const rhidReport = (message.detail_table || message.detailTable)?.kind === "rhid_attendance";
    const supplierComparison = Boolean(supplierDefaultsComparisonMarkup(message.detail_table || message.detailTable));
    const attendanceHeader = currentPoll && attendanceHoursCurrent && attendanceValidationDate(message)
      ? `<div class="chat-attendance-heading"><strong>Energético</strong><span class="chat-attendance-heading__actions">${isAttendanceSelectionPoll(message) && !isAttendanceSupplierSyncPoll(message) ? `<button class="chat-flow-summary chat-attendance-holiday-button" type="button" data-action="attendance-holiday-open" data-message-id="${escapeHtml(message.id)}"${busy ? " disabled" : ""}>FERIADO</button>` : ''}<button class="chat-flow-summary" type="button" data-action="attendance-validation-hours" data-message-id="${escapeHtml(message.id)}"${busy ? " disabled" : ""}>HORÁRIO</button></span></div>`
      : "<strong>Energético</strong>";
    const initialAreaMenu = isInitialAreaSelectionMenu(message);
    const launchPayment = Boolean(launchPresencePaymentSummary(message, activeFlow));
    const provisionOption = initialAreaMenu && currentPoll && !activeFlow
      ? (message.options || []).find(option => draftReplyId(option).trim().toLowerCase() === "group_pending") : null;
    const cargosShortcut = initialAreaMenu && currentPoll && !activeFlow ? `<button class="chat-main-cargos-shortcut" type="button" data-action="open-cargos-table" aria-label="Abrir tabela de cargos" title="Tabela de cargos"${busy ? ' disabled' : ''}><img src="${CARGOS_MASCOT_URL}" alt="Mascote da tabela de cargos"></button>` : '';
    const taxGuidesShortcut = cargosShortcut ? `<button class="chat-main-tax-guides-shortcut" type="button" data-action="open-tax-guides-report" aria-haspopup="dialog"${taxGuidesMenuAlert
      ? ' data-tax-guides-alert aria-label="Abrir relatório INSS e FGTS (há guias pendentes)" title="Guias INSS e FGTS pendentes"'
      : ' aria-label="Abrir relatório INSS e FGTS" title="Relatório INSS e FGTS"'}${busy ? ' disabled' : ''}><img src="${HOLERITE_MASCOT_URL}" alt=""><span>INSS</span></button>` : '';
    const rhidShortcut = cargosShortcut ? `${taxGuidesShortcut}<button class="chat-main-rhid-shortcut" type="button" data-action="open-rhid-mascot-report" aria-label="Abrir relatório de presenças RHID" title="Relatório de presenças RHID"${busy ? ' disabled' : ''}><span class="chat-main-rhid-shortcut__art"><img src="${ATTENDANCE_SUMMARY_MASCOT_URL}" alt=""><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 5v5l3 2"/></svg></span><span>RHID</span></button>` : '';
    const attendanceShortcut = cargosShortcut ? `<button class="chat-main-attendance-summary-shortcut" type="button" data-action="open-attendance-summary" aria-label="Abrir resumo de presenças e ausências" title="Resumo de presenças e ausências"${busy ? ' disabled' : ''}><img src="${ATTENDANCE_SUMMARY_MASCOT_URL}" alt="Mascote do resumo de presenças"></button><button class="chat-main-stage-progress-shortcut" type="button" data-action="open-stage-progress" aria-label="Abrir relatório de etapas e atividades" title="Etapas e atividades da obra"${busy ? ' disabled' : ''}><img src="${STAGE_PROGRESS_MASCOT_URL}" alt="Mascote do relatório de etapas"></button><button class="chat-main-supplier-payroll-report-shortcut" type="button" data-action="open-supplier-payroll-report" aria-label="Abrir folhas de pagamento por fornecedor" title="Folhas de pagamento por fornecedor"${busy ? ' disabled' : ''}><img src="${SUPPLIER_PAYROLL_REPORT_MASCOT_URL}" alt="Energético com folha de pagamento"></button><button class="chat-main-trancid-report-shortcut" type="button" data-action="open-trancid-report" aria-label="Abrir relatório de recargas Trancid" title="Cartões Trancid"${busy ? ' disabled' : ''}><img src="${TRANCID_REPORT_MASCOT_URL}" alt="Energético com ônibus e cartão de transporte"></button><button class="chat-main-contractor-control-shortcut" type="button" data-action="open-contractor-control-report"${contractorMenuAlert ? ' data-contractor-alert aria-label="Abrir controle de empreiteiros (há medições pendentes)" title="Contratos com medições pendentes"' : ' aria-label="Abrir controle de empreiteiros" title="Controle de empreiteiros"'}${busy ? ' disabled' : ''}><img src="${CONTRACTOR_CONTROL_REPORT_MASCOT_URL}" alt=""><span aria-hidden="true">CONTRATO</span></button>` : '';
    const payslipShortcut = cargosShortcut ? `<button class="chat-main-holerite-shortcut" type="button" data-action="open-holerite-report" aria-label="Abrir relatório de holerites" aria-haspopup="dialog" title="Relatório de Holerites"${busy ? ' disabled' : ''}><img src="${HOLERITE_MASCOT_URL}" alt=""><span>Holerite</span></button>` : '';
    const ganttShortcut = payslipShortcut ? `<button class="chat-main-gantt-shortcut" type="button" data-action="open-stage-gantt" aria-label="Abrir gráfico de GANTT" aria-haspopup="dialog"${busy ? ' disabled' : ''}><img src="${STAGE_PROGRESS_MASCOT_URL}" alt=""><span>GANTT</span></button>` : '';
    const topProvisionShortcut = provisionOption ? `<button class="chat-main-provisions-shortcut" type="button" data-action="open-pending-provisions"${pendingProvisionMenuAlert
      ? ' data-provision-alert aria-label="Abrir provisões de pagamento pendentes (há provisões vencidas)" title="Há provisões de pagamento vencidas"'
      : ' aria-label="Abrir provisões de pagamento pendentes" title="Provisões de pagamento pendentes"'}${busy || provisionOption.disabled ? " disabled" : ""}><img src="${PENDING_PROVISIONS_MASCOT_URL}" alt="Mascote Energético"></button>` : "";
    const commercialShortcut = cargosShortcut ? `<nav class="chat-main-commercial-shortcuts" aria-label="Relatórios comerciais"><button class="chat-main-commercial-receipts-shortcut" type="button" data-action="open-commercial-receipts" aria-label="Abrir relatório comercial de contratos e pagamentos" title="Contratos e pagamentos"${busy ? ' disabled' : ''}><img src="${COMMERCIAL_RECEIPTS_MASCOT_URL}" alt="Mascote do relatório comercial"></button><button class="chat-main-commercial-milestones-shortcut" type="button" data-action="open-commercial-milestones" aria-label="Abrir andamento comercial dos imóveis" title="Andamento comercial dos imóveis"${busy ? ' disabled' : ''}><img src="${COMMERCIAL_MILESTONES_MASCOT_URL}" alt="Mascote do andamento comercial"></button><button class="chat-main-commercial-documents-shortcut" type="button" data-action="open-commercial-documents" aria-label="Abrir pendências documentais dos imóveis" title="Pendências documentais dos imóveis"${busy ? ' disabled' : ''}><img src="${COMMERCIAL_DOCUMENTS_MASCOT_URL}" alt="Mascote das pendências documentais"></button><button class="chat-main-sac-pathologies-shortcut" type="button" data-action="open-sac-pathologies" aria-label="Abrir acompanhamento de patologias" title="Acompanhamento de patologias"${busy ? ' disabled' : ''}><img src="${SAC_PATHOLOGIES_MASCOT_URL}" alt="Mascote do acompanhamento de patologias"></button></nav>` : '';
    const sicoobShortcut = `<button class="chat-main-payment-ledger-shortcut chat-main-sicoob-shortcut" type="button" data-action="open-sicoob-transaction-report"${sicoobMenuAlert ? ' data-sicoob-alert aria-label="Abrir relatório Sicoob (há transações sem vinculação)" title="Transações Sicoob sem vinculação"' : ' aria-label="Abrir relatório de transações Sicoob" title="Relatório de transações Sicoob"'}${busy ? " disabled" : ""}><img src="${PENDING_PROVISIONS_MASCOT_URL}" alt=""><span class="chat-main-dda-label" aria-hidden="true">SICOOB</span></button>`;
    const provisionShortcut = provisionOption ? `${sicoobShortcut}<button class="chat-main-payment-ledger-shortcut chat-main-nfe-shortcut" type="button" data-action="open-nfe-report" aria-label="Abrir relatório de notas fiscais" title="Relatório de notas fiscais"${busy ? " disabled" : ""}><img src="${PENDING_PROVISIONS_MASCOT_URL}" alt=""><span class="chat-main-dda-label" aria-hidden="true">NFE</span></button><button class="chat-main-payment-ledger-shortcut chat-main-dda-shortcut" type="button" data-action="open-dda-report"${ddaMenuAlert ? ' data-dda-alert aria-label="Abrir relatório DDA (há boletos em aberto que precisam de atenção)" title="DDAs em aberto que precisam de atenção"' : ' aria-label="Abrir relatório DDA" title="Relatório DDA"'}${busy ? " disabled" : ""}><img src="${PENDING_PROVISIONS_MASCOT_URL}" alt="Mascote do relatório DDA"><span class="chat-main-dda-label" aria-hidden="true">DDA</span></button><button class="chat-main-payment-ledger-shortcut chat-main-provision-report-shortcut" type="button" data-action="open-provision-report" aria-label="Abrir relatório de provisões e despesas recorrentes" title="Relatório de provisões e despesas recorrentes"${busy ? " disabled" : ""}><img src="${PROVISION_REPORT_MASCOT_URL}" alt="Mascote do relatório de provisões"></button><button class="chat-main-payment-ledger-shortcut" type="button" data-action="open-payment-ledger" aria-label="Abrir relatório de pagamentos" title="Relatório de pagamentos"${busy ? " disabled" : ""}><img src="${PAYMENT_LEDGER_MASCOT_URL}" alt="Mascote do relatório de pagamentos"></button><button class="chat-main-payment-ledger-shortcut chat-main-management-shortcut" type="button" data-action="open-management-report" aria-label="Abrir resumo gerencial de gastos" title="Resumo gerencial de gastos"${busy ? " disabled" : ""}><img src="${MANAGEMENT_REPORT_MASCOT_URL}" alt="Mascote do resumo gerencial de gastos"></button><button class="chat-main-payment-ledger-shortcut chat-main-order-validation-shortcut" type="button" data-action="open-order-validation-report" aria-label="Abrir validação de notas pendentes e pedidos para baixa" title="Validação de notas pendentes e pedidos para baixa"${busy ? " disabled" : ""}><img src="${ORDER_VALIDATION_MASCOT_URL}" alt="Mascote da validação de notas"></button><button class="chat-main-payment-ledger-shortcut chat-main-depreciation-shortcut" type="button" data-action="open-depreciation-report" aria-label="Abrir controle de depreciação do imobilizado" title="Controle de depreciação do imobilizado"${busy ? " disabled" : ""}><img src="${DEPRECIATION_REPORT_MASCOT_URL}" alt="Mascote do controle de depreciação"></button><button class="chat-main-payment-ledger-shortcut chat-main-document-control-shortcut" type="button" data-action="open-document-control-report" aria-label="Abrir controle de documentos" title="Controle de documentos"${busy ? " disabled" : ""}><img src="${DOCUMENT_CONTROL_REPORT_MASCOT_URL}" alt="Mascote do controle de documentos"></button><button class="chat-main-payment-ledger-shortcut chat-main-task-association-shortcut" type="button" data-action="open-task-association-report" aria-label="Abrir atividades por associação" title="Atividades por associação"${busy ? " disabled" : ""}><img src="${TASK_ASSOCIATION_REPORT_MASCOT_URL}" alt="Mascote das atividades por associação"></button>` : "";
    return `<article class="chat-message chat-message--assistant${initialAreaMenu ? " chat-message--initial-area-menu" : ""}${provisionShortcut ? " chat-message--external-provisions" : ""}${cargosShortcut ? " chat-message--external-cargos" : ""}${commercialShortcut ? " chat-message--commercial-top" : ""}${launchMenu ? " chat-message--launch-menu" : ""}${pairedMenu ? ` chat-message--${pairedMenu.kind}-menu` : ""}${registrationMenu ? " chat-message--registration-menu" : ""}${auditMenu ? " chat-message--audit-menu" : ""}${taskMenu ? " chat-message--demand-menu" : ""}${hrGalleryMenu ? " chat-message--hr-gallery-menu" : ""}${rhidReport ? " chat-message--rhid-report" : ""}${supplierComparison ? " chat-message--supplier-comparison" : ""}${launchPayment ? " chat-message--launch-payment" : ""}">${initialAreaMenu || launchMenu || pairedMenu || registrationMenu || auditMenu || taskMenu || hrGalleryMenu || rhidReport || launchPayment || supplierComparison ? "" : assistantAvatar()}${topProvisionShortcut}${commercialShortcut}${provisionShortcut}<div class="chat-bubble">${rhidReport || initialAreaMenu || launchMenu || hrGalleryMenu ? "" : attendanceHeader}${renderPoll(message, busy, draft, databaseFilterMessage, activeFlow, attendanceSelectedIds, currentPoll, rhidRefresh, launchPayrollSelectedIds, launchPayrollCurrent, attendanceExpandedIds, attendanceIrregularityChecking, demo ? {} : weeklyRechargeReminders, currentPoll && attendanceHoursCurrent && !demo, attendanceHoursCurrent && !demo ? account : null, rhidMonthlySigning, weeklyPayslipPendingCount, demo ? '' : rhidMonthlyPreview, demo ? undefined : openTaskCount)}</div>${rhidShortcut}${cargosShortcut}${attendanceShortcut}${payslipShortcut}${ganttShortcut}</article>`;
  }
  if (message.type === "image" || message.type === "document") {
    const label = message.caption || message.fileName || "Arquivo gerado";
    const signatureEdit = message.signatureEdit || message.signature_edit;
    const signatureEditAvailable = message.signatureEditAvailable === true
      || message.signature_edit_available === true;
    const canEditSignature = message.type === "document"
      && (isSignedDocumentMessage(message)
        || (signatureEdit?.document?.mediaUrl && signatureEdit?.signature?.mediaUrl)
        || signatureEditAvailable);
    const preview = message.previewUrl
      ? `<img class="chat-media-preview__image" src="${escapeHtml(message.previewUrl)}" alt="Prévia de ${escapeHtml(label)}">`
      : `<span class="chat-media-preview__icon" aria-hidden="true">${message.type === "image" ? "🖼️" : "📄"}</span>`;
    const signatureEditAction = canEditSignature
      ? `<button class="signature-edit-generated" type="button" data-action="resize-signature" data-message-id="${escapeHtml(message.id)}" aria-label="Redimensionar ou reposicionar assinatura"${busy ? " disabled" : ""}>✍️ REDIMENSIONAR ASSINATURA / MUDAR DE LUGAR</button>`
      : "";
    const returnMenuAction = finalSignedDocument
      ? `<button class="signature-return-menu" type="button" data-action="select-reply" data-reply-id="navigation_main_menu" data-label="🏠 RETORNAR AO MENU INICIAL" aria-label="Retornar ao menu inicial"${busy ? " disabled" : ""}>🏠 RETORNAR AO MENU INICIAL</button>`
      : "";
    const signatureActions = signatureEditAction || returnMenuAction
      ? `<div class="signature-final-actions">${signatureEditAction}${returnMenuAction}</div>`
      : "";
    return `<article class="chat-message chat-message--assistant">${assistantAvatar()}<div class="chat-bubble"><strong>Energético</strong><p>${message.caption ? formatChatText(label) : escapeHtml(label)}</p><button class="chat-media-preview chat-media-preview--${message.type}" type="button" data-action="open-media" data-message-id="${escapeHtml(message.id)}" aria-label="Abrir ${escapeHtml(label)}">${preview}<span class="chat-media-preview__caption"><b>${message.caption ? formatChatText(label) : escapeHtml(label)}</b><small>Toque para abrir o arquivo completo</small></span></button>${signatureActions}</div></article>`;
  }

  const isUser = message.role === "user";
  const name = isUser ? account?.name || "Você" : "Energético";
  const avatar = isUser ? userAvatar(account) : assistantAvatar();
  const completion = !isUser && postingCompletion(message);
  if (completion) {
    const brandedReceipt = completion.kind === 'provision-settlement' || completion.kind === 'order-attachments' || completion.kind === 'provision-attachments' || completion.kind === 'diary' || completion.kind === 'diary-creation' || completion.kind === 'construction-visit' || completion.kind === 'diary-images';
    const sender = brandedReceipt ? { name, mascotUrl: MASCOT_URL } : null;
    return `<article class="chat-message chat-message--assistant chat-message--launch-completion">${brandedReceipt ? '' : avatar}<div class="chat-bubble">${brandedReceipt ? '' : `<div class="launch-completion-sender"><strong>${escapeHtml(name)}</strong>${completion.time ? `<time>${escapeHtml(completion.time)}</time>` : ''}</div>`}${postingCompletionMarkup(completion, completion.notes.length ? `<p>${formatChatText(completion.notes.join('\n'))}</p>` : '', sender)}</div></article>`;
  }
  const presenceConfirmation = message.presence_confirmation || message.presenceConfirmation;
  const paymentAuditTable = message.payment_audit_table || message.paymentAuditTable
    || (message.detail_table?.kind === "payment_audit" ? message.detail_table : null)
    || (message.detailTable?.kind === "payment_audit" ? message.detailTable : null);
  const body = !isUser && presenceConfirmation
    ? presenceConfirmationMarkup(presenceConfirmation)
    : `${isUser ? `<p>${escapeHtml(message.text || "")}</p>` : `<p>${formatQuestionText(compactAttendanceBatchCompletionText(message.text))}</p>${paymentAuditTableMarkup(paymentAuditTable)}${presenceDateSummaryMarkup(message.presenceDateSummary)}`}`;
  const datePicker = !isUser && isDateQuestion(message) ? datePickerTriggerMarkup(busy) : "";
  return `<article class="chat-message chat-message--${isUser ? "user" : "assistant"}">${avatar}<div class="chat-bubble"><strong>${escapeHtml(name)}</strong>${body}${datePicker}</div></article>`;
}

const shareAttachmentIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V2m0 0 4 4m-4-4L8 6M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/></svg>`;

function renderPendingFile(item) {
  const fileName = item.file?.name || "arquivo";
  const statusLabel = item.status === "sending"
    ? "Enviando"
    : item.status === "failed" ? "Falhou" : "Pronto para enviar";
  const retry = item.status === "failed"
    ? `<button type="button" data-action="retry-file" data-file-id="${escapeHtml(item.id)}">Tentar novamente</button>`
    : "";
  return `<li class="pending-file pending-file--${escapeHtml(item.status)}">
    <span class="pending-file__icon" aria-hidden="true">📎</span>
    <span class="pending-file__details"><strong>${escapeHtml(fileName)}</strong><small>${escapeHtml(formatBytes(item.file?.size))} · ${statusLabel}</small>${item.error ? `<em>${escapeHtml(item.error)}</em>` : ""}</span>
    <span class="pending-file__actions"><button class="pending-file__share chat-attachment-share" type="button" data-action="share-attachment" data-file-id="${escapeHtml(item.id)}" aria-label="Encaminhar ${escapeHtml(fileName)}" title="Encaminhar anexo">${shareAttachmentIcon}</button><button type="button" data-action="open-file" data-file-id="${escapeHtml(item.id)}" aria-label="Visualizar ${escapeHtml(fileName)}">Visualizar</button>${retry}<button type="button" data-action="remove-file" data-file-id="${escapeHtml(item.id)}" aria-label="Remover ${escapeHtml(fileName)}">Remover</button></span>
  </li>`;
}

function renderAttachments(attachments, busy = false, canBulkDelete = false, canSignExisting = false) {
  if (!attachments.length) return "";
  const hasNewAttachment = attachments.some(item => !(item.existing === true || item.readOnly === true || item.origin === "existing"));
  const bulkDelete = canBulkDelete && hasNewAttachment
    ? `<span class="chat-attachments-danger-cluster"><button class="chat-attachments-delete-all" type="button" data-action="delete-all-attachments" aria-label="Eliminar todos os anexos" title="Eliminar todos os anexos"${busy ? " disabled" : ""}>ELIMINAR</button></span>`
    : "";
  return `<details class="chat-attachments"><summary><span>📎 Anexos (${attachments.length})</span><span class="chat-attachments-summary-actions">${bulkDelete}</span></summary>
    <ul>${attachments.map(item => {
      // Existing attachments are read-only snapshots loaded from SharePoint.
      // Treat readOnly as existing as a defensive fallback for older API
      // responses that did not include the explicit `existing` flag.
      const existing = item.existing === true || item.readOnly === true || item.origin === "existing";
      const label = existing ? "JÁ EXISTIA" : "NOVO";
      const share = `<button class="chat-attachment-share" type="button" data-action="share-attachment" data-file-id="${escapeHtml(item.id)}" aria-label="Encaminhar ${escapeHtml(item.fileName)}" title="Encaminhar anexo">${shareAttachmentIcon}</button>`;
      const isPdf = String(item.mimeType || "").toLowerCase() === "application/pdf" || /\.pdf$/i.test(item.fileName || "");
      const sign = (!existing || (canSignExisting && isPdf))
        ? `<button class="chat-attachment-sign" type="button" data-action="open-signature-pad" data-file-id="${escapeHtml(item.id)}" aria-label="Assinar documento: ${escapeHtml(item.fileName)}" title="Assinar documento"${busy ? " disabled" : ""}>✍️</button>`
        : "";
      const editActions = `${sign}${existing ? "" : `<button class="chat-attachment-compress" type="button" data-action="compress-attachment" data-file-id="${escapeHtml(item.id)}" aria-label="Comprimir anexo: ${escapeHtml(item.fileName)}" title="Comprimir anexo"${busy ? " disabled" : ""}>🗜️</button><button class="chat-attachment-delete" type="button" data-action="remove-attachment" data-file-id="${escapeHtml(item.id)}" aria-label="Excluir anexo: ${escapeHtml(item.fileName)}" title="Excluir anexo"${busy ? " disabled" : ""}>🗑️</button>`}`;
      const actions = `<span class="chat-attachment-actions">${share}${editActions}</span>`;
      const origin = existing ? "existing" : "new";
      const badge = `<span class="chat-attachment-badge chat-attachment-badge--${origin}">${label}</span>`;
      const description = existing ? "não será reenviado" : "será enviado ao concluir";
      return `<li class="chat-attachment-cluster" data-attachment-origin="${origin}"><button class="chat-attachment-open" type="button" data-action="open-file" data-file-id="${escapeHtml(item.id)}" aria-label="Visualizar ${escapeHtml(item.fileName)}">${item.previewUrl ? `<img class="chat-attachment-preview" src="${escapeHtml(item.previewUrl)}" alt="">` : `<span class="chat-attachment-icon" aria-hidden="true">${String(item.mimeType).toLowerCase() === "application/pdf" || item.fileName.toLowerCase().endsWith(".pdf") ? "📄" : "🖼️"}</span>`}<span><strong>${escapeHtml(item.fileName)}</strong><small>${escapeHtml(formatBytes(item.size))} · ${description} · Toque para visualizar</small>${badge}</span></button>${actions}</li>`;
    }).join("")}</ul>
  </details>`;
}

function settingsButton(extraClass = "") {
  return `<button class="header-action header-settings ${extraClass}" type="button" data-action="open-settings" aria-label="Instalar e configurar compartilhamento" title="Instalar e configurar compartilhamento"><span aria-hidden="true">⚙️</span></button>`;
}

function signOutConfirmationMarkup() {
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-sign-out" data-sign-out-dialog>
    <div class="chat-confirmation" role="dialog" aria-modal="true" aria-labelledby="sign-out-title">
      <h2 id="sign-out-title">Tem certeza que deseja sair?</h2>
      <p>Sua sessão será encerrada e você voltará para a tela de entrada.</p>
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="cancel-sign-out">Não</button>
        <button class="chat-confirmation__confirm" type="button" data-action="confirm-sign-out">Sim</button>
      </div>
    </div>
  </div>`;
}

function pendingDocumentDeleteMarkup() {
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-pending-document-delete" data-pending-document-delete-dialog>
    <div class="chat-confirmation" role="dialog" aria-modal="true" aria-labelledby="pending-document-delete-title">
      <h2 id="pending-document-delete-title">TEM CERTEZA QUE DESEJA DELETAR O ITEM?</h2>
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="cancel-pending-document-delete">Não</button>
        <button class="chat-confirmation__confirm" type="button" data-action="confirm-pending-document-delete">Sim</button>
      </div>
    </div>
  </div>`;
}

function attendanceCompletionMarkup(count) {
  if (!Number.isSafeInteger(count) || count < 1) return "";
  const title = count === 1 ? "1 PRESENÇA SUBMETIDA" : `${count} PRESENÇAS SUBMETIDAS`;
  return `<div class="chat-confirmation-backdrop" data-attendance-completion-dialog>
    <section class="chat-confirmation chat-attendance-completion" role="dialog" aria-modal="true" aria-labelledby="attendance-completion-title" aria-describedby="attendance-completion-description" tabindex="-1">
      <h2 id="attendance-completion-title"><span aria-hidden="true">✅</span> ${title}</h2>
      <p id="attendance-completion-description">NÃO HÁ MAIS PRESENÇAS PENDENTES EM NENHUMA DATA.</p>
    </section>
  </div>`;
}

function attendanceDeletionMarkup(dialog) {
  if (!dialog) return '';
  const date = dialog.date.split('-').reverse().join('/');
  const disabled = dialog.busy ? ' disabled' : '';
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-attendance-delete" data-attendance-delete-dialog>
    <div class="chat-confirmation" role="dialog" aria-modal="true" aria-labelledby="attendance-delete-title" tabindex="-1">
      <h2 id="attendance-delete-title">Tem certeza que deseja deletar o ID ${escapeHtml(dialog.id)} da presença do FORNECEDOR ${escapeHtml(dialog.name)} na DATA ${escapeHtml(date)}?</h2>
      ${dialog.error ? `<p class="chat-attendance-irregularity__error" role="alert">${escapeHtml(dialog.error)}</p>` : ''}
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="cancel-attendance-delete"${disabled}>Não</button>
        <button class="chat-confirmation__confirm chat-attendance-delete__confirm" type="button" data-action="confirm-attendance-delete"${disabled}>${dialog.busy ? 'Deletando…' : 'Sim'}</button>
      </div>
    </div>
  </div>`;
}

function attendanceIrregularityBatchMarkup(dialog) {
  const batch = dialog.batch;
  const date = dialog.date.split('-').reverse().join('/');
  const retry = batch.previewFailed || batch.error || batch.remaining.length;
  const title = batch.count ? 'Aplicar a mesma justificativa a todos?' : 'Conferir as demais presenças';
  const disabled = dialog.busy ? ' disabled' : '';
  const status = dialog.busy ? (batch.count ? 'Gravando justificativas…' : 'Conferindo as presenças da data…') : '';
  const summary = batch.count === 1 ? `1 outro fornecedor precisa de justificativa em ${date}.`
    : `${batch.count} outros fornecedores precisam de justificativa em ${date}.`;
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="attendance-irregularity-batch-decline" data-attendance-irregularity-dialog>
    <div class="chat-confirmation chat-attendance-irregularity-batch" role="dialog" aria-modal="true" aria-labelledby="attendance-irregularity-title" tabindex="-1">
      <h2 id="attendance-irregularity-title">${title}</h2>
      ${batch.count ? `<p>${summary}</p><p class="chat-attendance-irregularity-batch__reason"><strong>${escapeHtml(batch.reason)}</strong></p>` : ''}
      ${batch.count && isAttendanceHolidayReason(batch.reason) ? '<p>Aplicar FERIADO também marca essas presenças como AUSENTE.</p>' : ''}
      ${status ? `<p role="status">${status}</p>` : ''}
      ${batch.savedCount || batch.skippedCount ? `<p role="status">Justificativas copiadas: ${batch.savedCount}. Presenças atualizadas por outra ação ou sem irregularidade: ${batch.skippedCount}.</p>` : ''}
      ${batch.error ? `<p class="chat-attendance-irregularity__error" role="alert">${escapeHtml(batch.error)}</p>` : ''}
      ${batch.remaining.length ? `<p class="chat-attendance-irregularity__error" role="alert">Ainda falta gravar para ${escapeHtml(batch.remaining.join(', '))}.</p>` : ''}
      <div class="chat-confirmation__actions">
        <button type="button" class="chat-confirmation__cancel" data-action="attendance-irregularity-batch-decline"${disabled}>${retry || batch.finished ? 'Continuar' : 'Não'}</button>
        ${batch.finished ? '' : `<button type="button" class="chat-confirmation__confirm" data-action="${batch.previewFailed ? 'attendance-irregularity-batch-retry' : 'attendance-irregularity-batch-apply'}"${disabled}>${retry ? 'Tentar novamente' : 'Sim'}</button>`}
      </div>
    </div>
  </div>`;
}

function attendanceIrregularityMarkup(dialog) {
  if (!dialog) return '';
  if (dialog.batch) return attendanceIrregularityBatchMarkup(dialog);
  if (dialog.readFailed) return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="attendance-irregularity-cancel" data-attendance-irregularity-dialog>
    <div class="chat-confirmation chat-attendance-irregularity" role="dialog" aria-modal="true" aria-labelledby="attendance-irregularity-title">
      <h2 id="attendance-irregularity-title">Verificar justificativa</h2>
      <p>${escapeHtml(dialog.label)}</p>
      <p class="chat-attendance-irregularity__error" role="alert">${escapeHtml(dialog.error)}</p>
      <div class="chat-confirmation__actions"><button class="chat-confirmation__cancel" type="button" data-action="attendance-irregularity-cancel">Cancelar</button><button class="chat-confirmation__confirm" type="button" data-action="attendance-irregularity-retry">Tentar novamente</button></div>
    </div>
  </div>`;
  const date = dialog.date.split('-').reverse().join('/');
  const { missingPunches, duration, limit, direction, completePunches } = dialog.irregularity;
  const detail = missingPunches
    ? `Horários não preenchidos: ${missingPunches.join(', ')} em ${date}. Justifique antes de selecionar.`
    : `${duration} em ${date}. Jornada esperada: ${limit}.`;
  const diagnosis = missingPunches
    ? missingPunches.map(slot => `<strong class="chat-attendance-irregularity__missing">HORÁRIO ${escapeHtml(slot)} NÃO APONTADO</strong>`).join('')
    : `<strong>HORÁRIO A ${direction === 'above' ? 'MAIOR' : 'MENOR'} QUE O APONTADO</strong>`;
  const disabled = dialog.busy ? ' disabled' : '';
  const reason = dialog.nothingToReport ? ATTENDANCE_NOTHING_TO_REPORT : dialog.reason;
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="attendance-irregularity-cancel" data-attendance-irregularity-dialog>
    <div class="chat-confirmation chat-attendance-irregularity" role="dialog" aria-modal="true" aria-labelledby="attendance-irregularity-title">
      <h2 id="attendance-irregularity-title">Por que ocorreu essa irregularidade?</h2>
      <p class="chat-attendance-irregularity__summary">${escapeHtml(dialog.label)} — ${escapeHtml(detail)}</p>
      <p class="chat-attendance-irregularity__diagnosis">${diagnosis}</p>
      ${completePunches ? `<label class="chat-attendance-irregularity__preset"><input type="checkbox" data-role="attendance-irregularity-preset"${dialog.nothingToReport ? ' checked' : ''}${disabled}>${ATTENDANCE_NOTHING_TO_REPORT}</label>` : ''}
      <label for="attendance-irregularity-reason">Justificativa</label>
      <textarea id="attendance-irregularity-reason" data-role="attendance-irregularity-reason" maxlength="4000" rows="4" placeholder="Descreva o motivo da jornada irregular"${dialog.nothingToReport ? ' readonly' : ''}${disabled}>${escapeHtml(reason || '')}</textarea>
      ${dialog.error ? `<p class="chat-attendance-irregularity__error" role="alert">${escapeHtml(dialog.error)}</p>` : ''}
      <div class="chat-confirmation__actions"><button class="chat-confirmation__cancel" type="button" data-action="attendance-irregularity-cancel"${dialog.busy ? ' disabled' : ''}>Cancelar</button><button class="chat-confirmation__confirm" type="button" data-action="attendance-irregularity-submit"${dialog.busy ? ' disabled' : ''}>${dialog.busy ? 'Salvando…' : 'Submeter'}</button></div>
    </div>
  </div>`;
}

function attendanceHolidayMarkup(dialog) {
  if (!dialog) return '';
  const date = dialog.date.split('-').reverse().join('/');
  const allSelected = dialog.options.length > 0 && dialog.options.every(option => dialog.selectedIds.has(option.id));
  const disabled = dialog.busy ? ' disabled' : '';
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="attendance-holiday-cancel" data-attendance-holiday-dialog>
    <div class="chat-confirmation chat-attendance-holiday" role="dialog" aria-modal="true" aria-labelledby="attendance-holiday-title" tabindex="-1">
      <h2 id="attendance-holiday-title">A quais colaboradores aplicar o feriado?</h2>
      <p>${escapeHtml(date)} — selecione quem terá a presença registrada como AUSENTE, com justificativa FERIADO.</p>
      <button class="chat-attendance-holiday__select-all" type="button" data-action="attendance-holiday-select-all"${disabled}>${allSelected ? 'DESMARCAR TODOS' : 'SELECIONAR TODOS'}</button>
      <div class="chat-attendance-holiday__list">${dialog.options.map(option => `<label><input type="checkbox" data-action="attendance-holiday-toggle" data-reply-id="${escapeHtml(option.id)}"${dialog.selectedIds.has(option.id) ? ' checked' : ''}${disabled}><span>${escapeHtml(option.label)}</span></label>`).join('')}</div>
      ${dialog.error ? `<p class="chat-attendance-irregularity__error" role="alert">${escapeHtml(dialog.error)}</p>` : ''}
      <div class="chat-confirmation__actions"><button class="chat-confirmation__cancel" type="button" data-action="attendance-holiday-cancel"${disabled}>Cancelar</button><button class="chat-confirmation__confirm" type="button" data-action="attendance-holiday-submit"${disabled || !dialog.selectedIds.size ? ' disabled' : ''}>${dialog.busy ? 'Salvando…' : `Aplicar feriado${dialog.selectedIds.size ? ` (${dialog.selectedIds.size})` : ''}`}</button></div>
    </div>
  </div>`;
}

function pendingProvisionValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "—";
  return raw;
}

function pendingProvisionProductsMarkup(row, grouped) {
  const value = pendingProvisionValue(row.productDisplay ?? row.product);
  const products = [];
  let depth = 0, start = 0;
  // The snapshot separates products with " / "; observations can contain that text too.
  if (grouped && Number(row.childCount) !== 1) {
    for (let index = 0; index < value.length; index++) {
      if (value[index] === '(') depth++;
      else if (value[index] === ')') depth = Math.max(0, depth - 1);
      else if (!depth && value.slice(index, index + 3) === ' / ') {
        products.push(value.slice(start, index).trim());
        start = index + 3;
        index += 2;
      }
    }
  }
  products.push(value.slice(start).trim());
  const items = products.filter(Boolean);
  if (items.length < 2) return `<strong>${escapeHtml(value)}</strong>`;
  return `<ol class="chat-pending-provision__products">${items.map((product, index) =>
    `<li><strong>${index + 1}. ${escapeHtml(product)}</strong></li>`).join('')}</ol>`;
}

function pendingProvisionLocation(row) {
  const branch = pendingProvisionValue(row.branch);
  const property = String(row.property ?? '').trim();
  return property ? `${branch} (${property})` : branch;
}

function pendingProvisionIcon(name) {
  const paths = {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2"/>',
    product: '<path d="m3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5m-9 5v10"/>',
    branch: '<path d="M12 22s8-9 8-14a8 8 0 0 0-16 0c0 5 8 14 8 14Z"/><circle cx="12" cy="8" r="2"/>',
    property: '<path d="m2 11 10-9 10 9M5 9v12h5v-7h4v7h5V9"/>',
  };
  return `<span class="chat-pending-provision__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg></span>`;
}

function pendingProvisionAmount(value) {
  const amount = provisionNumericValue(value);
  return Number.isFinite(amount) ? amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—";
}

function pendingProvisionDateInputValue(value) {
  const key = provisionDateKey(value);
  return key ? `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}` : "";
}

function pendingConstructionDiariesMarkup(snapshot, fillingId = "", error = "", busy = false) {
  const disabled = fillingId || busy ? "disabled" : "";
  const rows = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
  if (!rows.length) return "";
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="dismiss-pending-construction-diaries" data-pending-construction-diaries-dialog>
    <div class="chat-confirmation chat-pending-provisions chat-pending-provisions--payments chat-pending-construction-diaries" role="dialog" aria-modal="true" aria-labelledby="pending-construction-diaries-title">
      <div class="chat-date-picker__header chat-pending-provisions__header">
        <button class="chat-date-picker__close" type="button" data-action="dismiss-pending-construction-diaries" data-immediate-action="true" aria-label="Fechar lembrete de diários pendentes" ${disabled}>×</button>
        <div class="chat-pending-provisions__title"><h2 id="pending-construction-diaries-title">Diários de obra pendentes</h2><p>${rows.length === 1 ? "Há 1 diário aguardando preenchimento." : `Há ${rows.length} diários aguardando preenchimento.`}</p></div>
      </div>
      <div class="chat-pending-provisions__list" role="list" aria-label="Diários de obra com status pendente">
        ${rows.map(row => {
          const date = provisionDateKey(row.date);
          const dateLabel = date ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : "Data não informada";
          return `<article class="chat-pending-construction-diary" role="listitem">
            <div class="chat-pending-provision__field"><span>Data · ID ${escapeHtml(row.id || "—")}</span><strong>${escapeHtml(dateLabel)}</strong></div>
            <div class="chat-pending-provision__field"><span>Filial</span><strong>${escapeHtml(row.branch || "Filial não informada")}</strong></div>
            <div class="chat-pending-provision__field"><span>Responsável técnico</span><strong>${escapeHtml(row.responsible || "Responsável não informado")}</strong></div>
            <div class="chat-pending-construction-diary__actions"><span class="chat-pending-construction-diary__status">PENDENTE</span>
              <button class="chat-pending-construction-diary__fill" type="button" data-action="fill-pending-construction-diary" data-diary-id="${escapeHtml(row.id)}" aria-label="Preencher diário de obra de ID ${escapeHtml(row.id)}" ${disabled}>
                <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 5 5-12 12-6 1 1-6L16 3Z"/><path d="m13 6 5 5"/></svg><span>${String(row.id) === fillingId ? "Abrindo…" : "Preencher"}</span>
              </button>
            </div>
          </article>`;
        }).join("")}
      </div>
      ${error ? `<p class="chat-pending-construction-diary__error" role="alert">${escapeHtml(error)}</p>` : ""}
      <div class="chat-confirmation__actions"><button class="chat-confirmation__confirm" type="button" data-action="dismiss-pending-construction-diaries" ${disabled}>Fechar</button></div>
    </div>
  </div>`;
}

function pendingNotesMarkup(snapshot, launchingOrderId = "", error = "") {
  const rows = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
  if (!rows.length) return "";
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="dismiss-pending-notes" data-pending-notes-dialog>
    <div class="chat-confirmation chat-pending-provisions" role="dialog" aria-modal="true" aria-labelledby="pending-notes-title">
      <div class="chat-date-picker__header chat-pending-provisions__header">
        <button class="chat-date-picker__close" type="button" data-action="dismiss-pending-notes" data-immediate-action="true" aria-label="Fechar notas pendentes">×</button>
        <h2 id="pending-notes-title">🧾 Notas pendentes de submissão</h2>
      </div>
      <p>Pedidos sem lançamento relacionado (${rows.length}).</p>
      ${error ? `<p class="chat-pending-provision__error" role="alert">${escapeHtml(error)}</p>` : ""}
      <div class="chat-pending-provisions__list" role="list" aria-label="Notas sem lançamento">
        ${rows.map(row => { const id = String(row.id ?? "").trim(); return `<article class="chat-pending-provision" role="listitem"><div class="chat-pending-provision__heading"><div class="chat-pending-provision__summary"><strong>${escapeHtml(String(row.label || `${id || "—"} - ${row.supplier || "Fornecedor não informado"}`))}</strong></div><div class="chat-pending-provision__actions"><button class="chat-pending-provision__edit" type="button" data-action="launch-pending-note" data-order-id="${escapeHtml(id)}" aria-label="Efetuar lançamento do pedido ${escapeHtml(id)}" title="Efetuar lançamento deste pedido"${!/^\d+$/.test(id) || Boolean(launchingOrderId) ? " disabled" : ""}>✎</button></div></div></article>`; }).join("")}
      </div>
    </div>
  </div>`;
}

function pendingProvisionLinkMarkup(link) {
  if (!link) return '';
  const busy = ['loading', 'saving'].includes(link.status);
  const launch = link.preview?.launch;
  const children = link.preview?.children || [];
  const formatDate = date => date?.split('-').reverse().join('/') || '—';
  const formatTotal = value => typeof value === 'number'
    ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value) : '—';
  const disabled = busy ? ' disabled' : '';
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="close-pending-provision-link" data-pending-provision-link-dialog>
    <section class="chat-confirmation chat-pending-provision-link" role="dialog" aria-modal="true" aria-labelledby="pending-provision-link-title">
      <h2 id="pending-provision-link-title">Vincular lançamento</h2>
      <p><strong>Descritivo ${escapeHtml(link.id)}</strong> · ${escapeHtml(link.supplier || 'Fornecedor não informado')}</p>
      ${link.status === 'success' ? `<p role="status"><strong>Lançamento ${escapeHtml(link.launchId)} vinculado.</strong> Pagamento efetivo em ${escapeHtml(formatDate(link.result.paidDate))}.</p>
        <p>${link.result.parentPaid ? 'O descritivo foi baixado.' : 'O descritivo continua pendente pelos outros itens.'}</p>` : `
        <label for="pending-provision-launch-id">ID do lançamento</label>
        <input id="pending-provision-launch-id" class="chat-date-picker__input" inputmode="numeric" maxlength="15" value="${escapeHtml(link.launchId)}"${disabled}${link.recovery ? ' readonly' : ''}>
        <button class="chat-confirmation__cancel" type="button" data-action="lookup-pending-provision-launch"${disabled}>${link.status === 'loading' ? 'Consultando…' : 'Consultar lançamento'}</button>
        ${launch ? `<div class="chat-pending-provision-link__preview">
          <strong>Lançamento ${escapeHtml(launch.id)} · ${escapeHtml(launch.supplier)}</strong>
          <span>${escapeHtml(launch.branch)}</span>
          <span>Valor ${escapeHtml(formatTotal(launch.total))} · Pago em ${escapeHtml(formatDate(launch.paidDate))}</span>
          <label for="pending-provision-link-child">Provisão a baixar</label>
          <select id="pending-provision-link-child" class="chat-date-picker__input"${disabled}${link.recovery || link.status === 'error' && link.childId ? ' disabled' : ''}>
            ${children.length > 1 ? '<option value="">Selecione a provisão</option>' : ''}
            ${children.map(child => `<option value="${escapeHtml(child.id)}"${link.childId === child.id ? ' selected' : ''}>${escapeHtml([child.id, child.product, formatTotal(child.total)].filter(Boolean).join(' · '))}</option>`).join('')}
          </select>
        </div>` : ''}
        ${link.error ? `<p class="chat-pending-provision__error" role="alert">${escapeHtml(link.error)}</p>` : ''}
        <p data-provision-link-validation class="chat-pending-provision__error" role="status" hidden>Selecione a provisão a baixar.</p>`}
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="close-pending-provision-link"${link.status === 'saving' ? ' disabled' : ''}>${link.status === 'success' ? 'Voltar' : 'Cancelar'}</button>
        ${launch && link.status !== 'success' ? `<button class="chat-confirmation__confirm" type="button" data-action="confirm-pending-provision-link"${disabled}>${link.status === 'saving' ? 'Vinculando…' : 'Confirmar vínculo e baixa'}</button>` : ''}
      </div>
    </section>
  </div>`;
}

function pendingProvisionsMarkup(
  snapshot,
  reminderOpen = false,
  reminderError = "",
  attachmentsByPayment = {},
  expandedPaymentId = "",
  settlingPaymentId = "",
  dateEditPaymentId = "",
  dateEditValue = "",
  dateEditError = "",
  dateEditBusy = false,
  deletion = null,
  uploadsByPayment = {},
  linkOpen = false,
  recoveries = [],
  sync = null,
) {
  if (!snapshot || !snapshot.due) return "";
  if (reminderOpen) {
    return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-pending-provisions-reminder" data-pending-provisions-dialog>
      <div class="chat-confirmation chat-pending-provisions-reminder" role="dialog" aria-modal="true" aria-labelledby="pending-provisions-reminder-title">
        <div class="chat-date-picker__header chat-pending-provisions__header">
          <h2 id="pending-provisions-reminder-title">Deseja voltar a ser lembrado em quantas horas?</h2>
        </div>
        <p>Escolha uma opção ou informe o intervalo em horas.</p>
        <div class="chat-confirmation__stack">
          <button class="chat-confirmation__confirm" type="button" data-action="pending-provisions-reminder-choice" data-value="always">Lembrar sempre que abrir</button>
          <button class="chat-confirmation__confirm" type="button" data-action="pending-provisions-reminder-choice" data-value="2h">Lembrar em 2 horas</button>
          <button class="chat-confirmation__cancel" type="button" data-action="pending-provisions-reminder-choice" data-value="today">Não voltar a lembrar hoje</button>
          <label class="chat-pending-provisions__hours">Lembrar em
            <input type="number" min="0.1" max="8760" step="0.1" data-role="pending-provisions-hours" inputmode="decimal" placeholder="horas" aria-label="Quantidade de horas">
            horas
          </label>
          <button class="chat-confirmation__confirm" type="button" data-action="pending-provisions-reminder-custom">Aplicar intervalo digitado</button>
          <button class="chat-confirmation__cancel" type="button" data-action="cancel-pending-provisions-reminder">Cancelar</button>
          ${reminderError ? `<p class="chat-signature-pad__error" role="alert">${escapeHtml(reminderError)}</p>` : ""}
        </div>
      </div>
    </div>`;
  }
  const syncing = sync?.busy === true;
  const uploadsBusy = syncing || Object.values(uploadsByPayment || {}).some(item => item?.busy);
  const hasQueuedUploads = Object.values(uploadsByPayment || {}).some(item => item?.picking || item?.items?.length);
  const rows = Array.isArray(snapshot.rows) ? snapshot.rows : [];
  if (deletion?.paymentId) {
    const id = String(deletion.paymentId), busy = deletion.status === 'deleting';
    const loaded = deletion.canConfirm === true || busy;
    return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-pending-provision-deletion" data-pending-provisions-dialog>
      <div class="chat-confirmation chat-pending-provisions chat-pending-provision-delete" role="dialog" aria-modal="true" aria-labelledby="pending-provision-delete-title" data-pending-provision-delete-dialog>
        <h2 id="pending-provision-delete-title">Excluir descritivo ${escapeHtml(id)}</h2>
        <p>Tem certeza que deseja deletar o descritivo ${escapeHtml(id)} de provisão de pgtos?</p>
        ${loaded && deletion.scheduledPayrollWarning ? `<p role="alert"><strong>${escapeHtml(deletion.scheduledPayrollWarning)}</strong></p>` : ''}
        <p><strong>${escapeHtml(deletion.supplier || '')}</strong></p>
        ${deletion.status === 'loading' ? '<p role="status">Consultando todas as provisões vinculadas…</p>' : ''}
        ${loaded ? `${(deletion.children || []).length ? `<p>Todas as provisões do descritivo provisão ${escapeHtml(id)} estão sendo deletadas e, nesse caso, ele também será deletado ao confirmar</p>` : ''}
          ${(deletion.children || []).length ? `<ul class="chat-pending-provision-delete__items">${deletion.children.map(child => `<li data-deletion-child-id="${escapeHtml(child.id)}"><strong>Provisão ${escapeHtml(child.id)}</strong>${child.product ? ` — ${escapeHtml(child.product)}` : ''}${child.supplier ? ` — ${escapeHtml(child.supplier)}` : ''}${child.status ? `<small>${escapeHtml(child.status)}</small>` : ''}</li>`).join('')}</ul>` : '<p>Nenhuma provisão vinculada. Apenas o descritivo será excluído.</p>'}` : ''}
        ${deletion.error ? `<p class="chat-pending-provision__error" role="alert">${escapeHtml(deletion.error)}</p>` : ''}
        ${deletion.status === 'error' && !deletion.canConfirm ? `<button type="button" class="chat-confirmation__cancel" data-action="request-pending-provision-deletion" data-payment-id="${escapeHtml(id)}">Atualizar confirmação</button>` : ''}
        <div class="chat-confirmation__actions">
          <button type="button" class="chat-confirmation__cancel" data-action="cancel-pending-provision-deletion"${busy ? ' disabled' : ''}>Não</button>
          <button type="button" class="chat-confirmation__confirm chat-pending-provision-delete__confirm" data-action="confirm-pending-provision-deletion" data-payment-id="${escapeHtml(id)}"${busy || !deletion.canConfirm ? ' disabled' : ''}>${busy ? 'Excluindo…' : deletion.status === 'error' && deletion.canConfirm ? 'Sim, concluir exclusão' : 'Sim, excluir'}</button>
        </div>
      </div>
    </div>`;
  }
  if (dateEditPaymentId) {
    const row = rows.find(item => String(item?.id ?? "").trim() === String(dateEditPaymentId));
    if (!row) return "";
    const paymentId = String(row.id);
    const grouped = snapshot.sourceKind === "provision-description" || row.sourceKind === "provision-description";
    return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-pending-provision-date-edit" data-pending-provisions-dialog>
      <div class="chat-confirmation chat-pending-provision-date-edit" role="dialog" aria-modal="true" aria-labelledby="pending-provision-date-edit-title">
        <div class="chat-date-picker__header chat-pending-provisions__header">
          <button class="chat-date-picker__close" type="button" data-action="cancel-pending-provision-date-edit" data-immediate-action="true" aria-label="Voltar às provisões pendentes" title="Voltar às provisões pendentes">‹</button>
          <h2 id="pending-provision-date-edit-title">Editar vencimento da provisão</h2>
        </div>
        <p><strong>${escapeHtml(pendingProvisionValue(row.supplier || "Fornecedor não informado"))}</strong> · ${grouped ? "Descritivo" : "ID"} ${escapeHtml(paymentId)}</p>
        <label class="chat-pending-provision-date-edit__label" for="pending-provision-due-date">Nova data de vencimento</label>
        <input id="pending-provision-due-date" class="chat-date-picker__input" type="date" data-role="pending-provision-due-date" aria-label="Nova data de vencimento" value="${escapeHtml(provisionDateKey(dateEditValue || row.dueDate))}"${dateEditBusy ? " disabled" : ""}>
        ${dateEditError ? `<p class="chat-pending-provision__error" role="alert">${escapeHtml(dateEditError)}</p>` : ""}
        <div class="chat-confirmation__actions">
          <button class="chat-confirmation__cancel" type="button" data-action="cancel-pending-provision-date-edit"${dateEditBusy ? " disabled" : ""}>Cancelar</button>
          <button class="chat-confirmation__confirm" type="button" data-action="save-pending-provision-due-date" data-payment-id="${escapeHtml(paymentId)}"${dateEditBusy ? " disabled" : ""}>${dateEditBusy ? "⏳ Salvando…" : "Salvar vencimento"}</button>
        </div>
      </div>
    </div>`;
  }
  const dueWindow = snapshot.openedManually ? "vencidas ou com vencimento em até 2 dias" : "vencidas, vencendo hoje ou amanhã";
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="dismiss-pending-provisions" data-pending-provisions-dialog${linkOpen ? ' inert' : ''}>
    <div class="chat-confirmation chat-pending-provisions chat-pending-provisions--payments" role="dialog" aria-modal="true" aria-labelledby="pending-provisions-title">
      ${reportNavigationMarkup('open-pending-provisions')}
      <div class="chat-date-picker__header chat-pending-provisions__header">
        ${pendingReportPrintMarkup()}
        <button class="chat-date-picker__close" type="button" data-action="dismiss-pending-provisions" ${uploadsBusy ? "disabled" : ""} data-immediate-action="true" aria-label="Fechar avisos de provisões pendentes" title="Fechar avisos">×</button>
        <button class="chat-pending-provisions__settings" type="button" data-action="close-pending-provisions" ${uploadsBusy ? "disabled" : ""} data-immediate-action="true" aria-label="Configurar lembrete das provisões" title="Configurar quando lembrar novamente">⚙️</button>
        <button class="chat-pending-provisions__sync" type="button" data-action="sync-pending-provisions" data-immediate-action="true" aria-label="Sincronizar provisões de pagamento e descritivos" title="Sincronizar provisões de pagamento e descritivos" aria-busy="${syncing}"${uploadsBusy || hasQueuedUploads || settlingPaymentId || linkOpen ? ' disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5"/></svg></button>
        <div class="chat-pending-provisions__title"><h2 id="pending-provisions-title">Provisões de pagamento pendentes</h2><p>Provisões ${dueWindow} (${rows.length}).</p></div>
      </div>
      ${syncing ? '<p class="chat-pending-provisions__sync-status" role="status" data-report-screen-only>Sincronizando provisões e descritivos…</p>' : sync?.error ? `<p class="chat-pending-provision__error" role="alert" data-report-screen-only>${escapeHtml(sync.error)}</p>` : ''}
      ${!rows.length ? '<p class="chat-pending-provisions__empty" role="status">Nenhuma provisão pendente no período.</p>' : ""}
      ${(recoveries || []).map(({id, launchId}) => `<button type="button" class="chat-pending-provision__retry" data-action="resume-pending-provision-link" data-payment-id="${escapeHtml(id)}" data-value="${escapeHtml(launchId)}"${syncing ? ' disabled' : ''}>Retomar vínculo do descritivo ${escapeHtml(id)} com o lançamento ${escapeHtml(launchId)}</button>`).join('')}
      ${snapshot.upcomingUnavailable || snapshot.totalsUnavailable ? `<p class="chat-pending-provision__error" role="status">${snapshot.sourceKind === "provision-description" && !snapshot.upcomingUnavailable
        ? "Há descritivos com valores não conferidos. Valores desconhecidos aparecem como —."
        : "Não foi possível conferir todos os valores e vencimentos. Valores não conferidos aparecem como —."}</p>` : ""}
      <div class="chat-pending-provisions__list" role="list" aria-label="Provisões ${dueWindow}" aria-busy="${syncing}"${syncing ? ' inert' : ''}>
        ${rows.map(row => {
          const paymentId = String(row.id ?? "").trim();
          const grouped = snapshot.sourceKind === "provision-description" || row.sourceKind === "provision-description";
          const groupDetails = grouped ? `<div class="chat-pending-provision__field" data-field="descriptionId"><span>Descritivo</span><strong>${escapeHtml(paymentId)}</strong></div><div class="chat-pending-provision__field" data-field="childCount"><span>Itens vinculados</span><strong>${escapeHtml(row.childCount)} ${row.childCount === 1 ? "item" : "itens"}</strong></div>` : "";
          const timing = provisionDueState(row.dueDate);
          const splitAmount = grouped && Object.hasOwn(row, "amountDueDisplay");
          const totalDisplay = grouped ? row.totalDisplay || "—" : pendingProvisionAmount(row.total);
          const amountDisplay = splitAmount ? `${row.amountDueDisplay ?? "—"} / ${totalDisplay}` : totalDisplay;
          const paidAmount = grouped && row.amountPaidDisplay
            ? ` <span class="chat-pending-provision__paid-amount">(${escapeHtml(row.amountPaidDisplay)} PAGOS)</span>` : "";
          const attachmentState = attachmentsByPayment?.[paymentId] || { status: "loading", items: [] };
          const attachmentItems = (Array.isArray(attachmentState.items) ? attachmentState.items : [])
            .filter(item => typeof item?.fileName === 'string' && item.fileName.trim());
          const hasAttachments = Boolean(paymentId) && attachmentState.status === 'available' && attachmentItems.length > 0;
          const canExpand = Boolean(paymentId) && ['available', 'empty'].includes(attachmentState.status);
          const expanded = canExpand && expandedPaymentId === paymentId;
          const listId = `pending-provision-attachments-${paymentId}`;
          const edit = `<button class="chat-pending-provision__edit chat-pending-provision__edit--due-date" type="button" data-action="edit-pending-provision-due-date" data-payment-id="${escapeHtml(paymentId)}" aria-label="Editar vencimento de ${escapeHtml(row.supplier || paymentId)}" title="Editar data de vencimento"${!paymentId || (Boolean(settlingPaymentId) || uploadsBusy) || reminderOpen ? " disabled" : ""}>✏️</button>`;
          const check = `<button class="chat-pending-provision__settle" type="button" data-action="settle-pending-provision" data-payment-id="${escapeHtml(paymentId)}" aria-label="Iniciar baixa do ${grouped ? "descritivo" : "pagamento"} ${escapeHtml(row.supplier || paymentId)}${paymentId ? ` (ID ${escapeHtml(paymentId)})` : ""}" title="Iniciar baixa ${grouped ? "deste descritivo" : "deste pagamento"}"${!paymentId || row.settlementBlocked === true || (Boolean(settlingPaymentId) || uploadsBusy) || reminderOpen ? " disabled" : ""}>✅</button>`;
          const link = grouped ? `<button class="chat-pending-provision__link" type="button" data-action="open-pending-provision-link" data-payment-id="${escapeHtml(paymentId)}" aria-label="Vincular lançamento ao descritivo ${escapeHtml(paymentId)}"${!paymentId || settlingPaymentId || uploadsBusy ? ' disabled' : ''}>Vincular</button>` : '';
          const remove = grouped ? `<button class="chat-pending-provision__delete" type="button" data-action="request-pending-provision-deletion" data-payment-id="${escapeHtml(paymentId)}" aria-label="Excluir descritivo ${escapeHtml(paymentId)} e provisões vinculadas" title="Excluir descritivo e provisões vinculadas"${!paymentId || (Boolean(settlingPaymentId) || uploadsBusy) || reminderOpen ? ' disabled' : ''}>×</button>` : '';
          const arrowState = hasAttachments ? 'available' : ['loading', 'error'].includes(attachmentState.status) ? attachmentState.status : 'empty';
          const arrowLabel = hasAttachments ? `${expanded ? 'Recolher' : 'Mostrar'} anexos do pagamento ${paymentId}`
            : `${arrowState === 'loading' ? 'Consultando anexos' : arrowState === 'error' ? 'Consulta de anexos indisponível' : 'Sem anexos — adicionar arquivos'} do pagamento ${paymentId}`;
          const arrow = `<button class="chat-pending-provision__arrow chat-pending-provision__arrow--${arrowState}" type="button" data-action="toggle-pending-provision-attachments" data-payment-id="${escapeHtml(paymentId)}"${canExpand ? ` aria-controls="${escapeHtml(listId)}"` : ''} aria-expanded="${expanded}" aria-label="${escapeHtml(arrowLabel)}" title="${escapeHtml(arrowLabel)}"${!canExpand || (Boolean(settlingPaymentId) || uploadsBusy) || reminderOpen ? " disabled" : ""}>${arrowState === 'loading' ? '⏳' : expanded ? '▴' : '▾'}</button>`;
          const attachmentList = hasAttachments
            ? `<ul class="chat-pending-provision__attachments" aria-label="Anexos do pagamento ${escapeHtml(paymentId)}"${expanded ? "" : " hidden"}>${attachmentItems.map(item => {
              const fileName = String(item.fileName || "anexo");
              const isPdf = String(item.mimeType || "").toLowerCase() === "application/pdf" || /\.pdf$/i.test(fileName);
              return `<li class="chat-pending-provision-attachment"><button class="chat-pending-provision-attachment__open" type="button" data-action="open-pending-provision-attachment" data-payment-id="${escapeHtml(paymentId)}" data-file-name="${escapeHtml(fileName)}" aria-label="Abrir ${escapeHtml(fileName)}"><span class="chat-pending-provision-attachment__type" aria-hidden="true">${isPdf ? "📄" : "📎"}</span><span class="chat-pending-provision-attachment__details"><strong>${escapeHtml(fileName)}</strong><small>${escapeHtml(formatBytes(item.size))} · Toque para abrir</small></span></button><button class="chat-pending-provision-attachment__share" type="button" data-action="share-pending-provision-attachment" data-payment-id="${escapeHtml(paymentId)}" data-file-name="${escapeHtml(fileName)}" aria-label="Encaminhar ${escapeHtml(fileName)}" title="Encaminhar anexo">${shareAttachmentIcon}</button></li>`;
            }).join("")}</ul>`
            : "";
          return `<article class="chat-pending-provision chat-pending-provision--payment chat-pending-provision--${timing.kind}" role="listitem" data-payment-id="${escapeHtml(paymentId)}">
            <div class="chat-pending-provision__amounts">
              <strong class="chat-pending-provision__supplier-name" data-field="supplier">${escapeHtml(row.supplier || "Fornecedor não informado")}${paidAmount}</strong>
              <div class="chat-pending-provision__due" data-field="dueDate">${pendingProvisionIcon("calendar")}<div><span>Vencimento</span><strong>${escapeHtml(timing.date)}</strong><small class="chat-pending-provision__timing">${escapeHtml(timing.label)}</small></div></div>
              <div class="chat-pending-provision__total${splitAmount ? " chat-pending-provision__total--split" : ""}" data-field="total"><span>Valor</span><strong>${escapeHtml(amountDisplay)}</strong></div>
            </div>
            <div class="chat-pending-provision__supplier" data-field="summary"><div class="chat-pending-provision__supplier-info">${groupDetails}<div class="chat-pending-provision__field" data-field="product"><span>Produto</span>${pendingProvisionProductsMarkup(row, grouped)}</div><div class="chat-pending-provision__field" data-field="branch"><span>FILIAL</span><strong>${escapeHtml(pendingProvisionLocation(row))}</strong></div></div><div class="chat-pending-provision__actions">${edit}${check}${link}${remove}${arrow}</div></div>
            ${grouped && row.amountError ? `<p class="chat-pending-provision__error" data-field="amountError" role="status">Baixa bloqueada: ${escapeHtml(row.amountError)}</p>` : ""}
            ${attachmentState.error ? `<small class="chat-pending-provision__error" role="status">${escapeHtml(attachmentState.error)}</small>` : ""}${attachmentState.status === 'error' ? `<button class="chat-pending-provision__retry" type="button" data-action="retry-pending-provision-attachments" data-payment-id="${escapeHtml(paymentId)}" aria-label="Tentar consultar anexos do pagamento ${escapeHtml(paymentId)}"${!paymentId || (Boolean(settlingPaymentId) || uploadsBusy) || reminderOpen ? ' disabled' : ''}>Tentar novamente</button>` : ''}${attachmentState.actionError ? `<small class="chat-pending-provision__error" role="alert">${escapeHtml(attachmentState.actionError)}</small>` : ""}${canExpand ? `<div id="${escapeHtml(listId)}"${expanded ? '' : ' hidden'}>${attachmentList}${expanded ? pendingProvisionAttachmentTray(paymentId, uploadsByPayment[paymentId], (Boolean(settlingPaymentId) || uploadsBusy)) : ''}</div>` : ''}</article>`;
        }).join("")}
      </div>
    </div>
  </div>`;
}

function attachmentSourceMarkup(paymentId = "") {
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-attachment-source" data-attachment-source-dialog>
    <div class="chat-confirmation chat-attachment-source" role="dialog" aria-modal="true" aria-labelledby="attachment-source-title">
      <h2 id="attachment-source-title">Adicionar anexo</h2>
      <p>${paymentId ? "Escolha como adicionar os anexos." : "Escolha se deseja selecionar uma foto ou um arquivo."}</p>
      <div class="chat-confirmation__stack">
        ${paymentId ? [["photos", "🖼️ Fotos da galeria"], ["files", "📎 Arquivos"], ["scan", "📷 Escanear"]].map(([value, label]) => `<button class="chat-confirmation__confirm" type="button" data-action="pick-pending-provision-attachments" data-payment-id="${escapeHtml(paymentId)}" data-value="${value}">${label}</button>`).join("") : `<button class="chat-confirmation__confirm" type="button" data-action="pick-photos">🖼️ Foto</button><button class="chat-confirmation__confirm" type="button" data-action="pick-document-files">📎 Arquivo</button>`}
        <button class="chat-confirmation__cancel" type="button" data-action="cancel-attachment-source">Cancelar</button>
      </div>
    </div>
  </div>`;
}

function datePickerMarkup(value = "") {
  const selectedValue = value || localDateIso();
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-date-picker" data-date-picker-dialog>
    <div class="chat-confirmation chat-date-picker" role="dialog" aria-modal="true" aria-labelledby="date-picker-title">
      <div class="chat-date-picker__header">
        <button class="chat-date-picker__close" type="button" data-action="cancel-date-picker" aria-label="Fechar calendário" title="Fechar calendário">×</button>
        <h2 id="date-picker-title">Selecionar data</h2>
      </div>
      <p>Escolha a data e toque em OK para enviar.</p>
      <input class="chat-date-picker__input" type="date" data-role="date-picker" value="${escapeHtml(selectedValue)}" aria-label="Data">
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="cancel-date-picker">Cancelar</button>
        <button class="chat-confirmation__confirm" type="button" data-action="confirm-date-picker">OK</button>
      </div>
    </div>
  </div>`;
}

function rhidCalendarMarkup(month, selectedDate, presentDates = [], knownMonth = false, irregularCounts = {}, outOfRangeCounts = {}) {
  const [year, monthNumber] = month.split("-").map(Number);
  const monthStart = new Date(Date.UTC(year, monthNumber - 1, 1));
  const monthName = new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(monthStart);
  const monthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(monthStart);
  const firstWeekday = monthStart.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const today = saoPauloDateIso();
  const known = new Set(presentDates);
  const weekdays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  const days = Array.from({ length: firstWeekday }, () => '<span aria-hidden="true"></span>');
  for (let day = 1; day <= daysInMonth; day += 1) {
    const iso = `${month}-${String(day).padStart(2, "0")}`;
    const status = knownMonth && iso <= today ? (known.has(iso) ? "present" : "absent") : "unknown";
    const count = knownMonth && iso <= today && Number.isSafeInteger(irregularCounts?.[iso]) && irregularCounts[iso] > 0 ? irregularCounts[iso] : 0;
    const suspect = knownMonth && iso <= today && Number.isSafeInteger(outOfRangeCounts?.[iso]) && outOfRangeCounts[iso] > 0 ? outOfRangeCounts[iso] : 0;
    const warning = count ? `${count} irreg.` : "";
    days.push(`<button type="button" class="chat-rhid-calendar__day chat-rhid-calendar__day--${status}${suspect ? " chat-rhid-calendar__day--suspect" : ""}${iso === selectedDate ? " chat-rhid-calendar__day--selected" : ""}" data-action="rhid-calendar-select-day" data-role="rhid-calendar-day" data-value="${iso}" aria-label="${day} de ${monthName}${status === "present" ? ", com presença" : status === "absent" ? ", sem presença" : ""}${suspect ? `, ${suspect} pessoa(s) com batida fora da faixa esperada` : ""}${count ? `, ${count} ${count === 1 ? "apuração irregular" : "apurações irregulares"} após ajustes do administrador` : ""}" aria-pressed="${iso === selectedDate}"><span>${day}</span>${count ? `<small class="chat-rhid-calendar__irregular">${warning}</small>` : ""}${suspect ? `<small class="chat-rhid-calendar__suspect">${suspect} fora</small>` : ""}</button>`);
  }
  return `<div class="chat-rhid-calendar" aria-label="Calendário de presenças RHID">
    <div class="chat-rhid-calendar__heading"><button type="button" data-action="rhid-calendar-change-month" data-value="-1" aria-label="Mês anterior">←</button><strong>${escapeHtml(monthLabel)}</strong><button type="button" data-action="rhid-calendar-change-month" data-value="1" aria-label="Próximo mês">→</button></div>
    <div class="chat-rhid-calendar__grid">${weekdays.map(label => `<span class="chat-rhid-calendar__weekday">${label}</span>`).join("")}${days.join("")}</div>
    <p class="chat-rhid-calendar__legend"><span class="chat-rhid-calendar__legend-present">Com presença</span><span class="chat-rhid-calendar__legend-absent">Sem presença</span><span class="chat-rhid-calendar__legend-suspect">Conferir batida</span></p>
  </div>`;
}

function rhidAttendanceReportMarkup({ open = false, date = "", messageId = "", busy = false, error = "", directToday = false, month = "", monthLoading = false, monthKnown = false, monthPresentDates = [], monthIrregularCounts = {}, monthOutOfRangeCounts = {} } = {}) {
  if (!open || busy) return "";
  const changingExistingReport = Boolean(messageId);
  return `<section class="chat-confirmation chat-date-picker chat-rhid-report-page" data-rhid-attendance-report-dialog role="dialog" aria-modal="false" aria-labelledby="rhid-attendance-report-title" tabindex="-1">
      <div class="chat-date-picker__header">
        <button class="chat-date-picker__close" type="button" data-action="cancel-rhid-attendance-report" aria-label="Fechar relatório RHID" title="Fechar relatório RHID">❌</button>
        <h2 id="rhid-attendance-report-title">${changingExistingReport ? "📅 Alterar data do relatório RHID" : "📊 Relatório de presenças RHID"}</h2>
      </div>
      ${directToday ? `<p>Presenças de: <strong>${escapeHtml(`${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`)}</strong></p>` : `<button class="chat-confirmation__confirm chat-rhid-monthly-entry" type="button" data-action="open-rhid-monthly-report" data-value="${escapeHtml(month || date.slice(0, 7))}">GERAR RELATÓRIO MENSAL</button>`}
      ${directToday ? "" : rhidCalendarMarkup(month || (date || saoPauloDateIso()).slice(0, 7), date || saoPauloDateIso(), monthPresentDates, monthKnown, monthIrregularCounts, monthOutOfRangeCounts)}
      ${monthLoading ? loadingIndicatorMarkup("Consultando presenças deste mês…", { compact: true }) : ""}
      ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}
      <div class="chat-confirmation__actions">
        <button class="chat-confirmation__confirm" type="button" data-action="generate-rhid-attendance-report" data-value="${escapeHtml(date)}"${busy ? " disabled" : ""}>${busy ? "⏳ Atualizando…" : directToday ? "Tentar novamente" : changingExistingReport ? "Atualizar relatório" : "Gerar relatório"}</button>
      </div>
  </section>`;
}

function rhidAttendanceReportLoadingMarkup(date = "", progress) {
  return `<section class="chat-confirmation chat-rhid-report-page chat-rhid-report-loading" role="status" aria-live="polite">
    <h2>Relatório RHID</h2>
    <p>Data selecionada: <strong>${escapeHtml(isValidRhidReportDate(date) ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : date)}</strong></p>
    ${loadingIndicatorMarkup("Consultando relatório RHID…", { progress: progress?.percent, progressLabel: progress?.progressLabel })}
  </section>`;
}

function rhidAttendanceAdjustmentMarkup(adjustment) {
  if (!adjustment) return "";
  const { personName, label, rhid, effective, currentEffective, previous, reason, busy, deleting, canDelete, error, deleteDate } = adjustment;
  const deleteButton = canDelete ? `<button class="chat-rhid-adjustment__delete" type="button" data-action="rhid-attendance-adjust-delete"${busy ? ' disabled' : ''}>${busy && deleting ? 'Deletando…' : 'Deletar registro'}</button>` : '';
  const mascotPunch = adjustment.reportDate ? ` data-message-id="${escapeHtml(adjustment.messageId)}" data-person-key="${escapeHtml(adjustment.personKey)}" data-slot="${escapeHtml(adjustment.slot)}"` : '';
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="rhid-attendance-adjust-cancel" data-rhid-adjustment-dialog${mascotPunch}>
    <div class="chat-confirmation chat-rhid-adjustment" role="dialog" aria-modal="true" aria-labelledby="rhid-adjustment-title" tabindex="-1">
      <h2 id="rhid-adjustment-title">${deleteDate ? 'Deletar' : adjustment.reportDate ? 'Preencher' : 'Corrigir'} ${escapeHtml(label)} — ${escapeHtml(personName)}</h2>
      ${deleteDate ? `<p>Batida de <strong>${escapeHtml(previous.time)}</strong> em <time datetime="${escapeHtml(deleteDate)}">${escapeHtml(deleteDate.split('-').reverse().join('/'))}</time></p>` : `
      ${adjustment.reportDate ? `<p>Data <time datetime="${escapeHtml(adjustment.reportDate)}">${escapeHtml(adjustment.reportDate.split('-').reverse().join('/'))}</time></p>` : ''}
      <div class="chat-rhid-adjustment__history"><p>RHID: <strong>${escapeHtml(rhid || "não registrado")}</strong></p><p>Ajustado: <strong>${escapeHtml(currentEffective || "não informado")}</strong></p>
      ${previous ? `<p>Último ajuste: ${escapeHtml(previous.reason || "—")} · ${escapeHtml(previous.actorName || "administrador")}</p>` : ""}</div>
      <label for="rhid-adjustment-time">Horário corrigido</label><input id="rhid-adjustment-time" type="time" data-role="rhid-adjustment-time" value="${escapeHtml(effective || "")}"${busy ? " disabled" : ""}>
      <label for="rhid-adjustment-reason">Justificativa obrigatória</label><textarea id="rhid-adjustment-reason" data-role="rhid-adjustment-reason" rows="3" maxlength="500" placeholder="Explique por que este horário foi incluído ou alterado"${busy ? " disabled" : ""}>${escapeHtml(reason || "")}</textarea>`}
      ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}
      <div class="chat-confirmation__actions${canDelete && !deleteDate ? ' chat-rhid-adjustment__actions--editing' : ''}"><button class="chat-confirmation__cancel" type="button" data-action="rhid-attendance-adjust-cancel"${busy ? " disabled" : ""}>Cancelar</button>${deleteButton}${deleteDate ? "" : `<button class="chat-confirmation__confirm" type="button" data-action="rhid-attendance-adjust-save"${busy ? " disabled" : ""}>${busy && !deleting ? "Salvando…" : previous?.time ? "Salvar edição" : "Salvar horário"}</button>`}</div>
    </div>
  </div>`;
}

function isSignaturePrompt(state = {}) {
  if (String(state.activeFlow?.id || "").trim().toLowerCase() !== "document_signing") return false;
  const messages = Array.isArray(state.messages) ? state.messages : [];
  const latest = [...messages].reverse().find(message => message?.role !== "user");
  const text = normalizedDateText(latest?.text || latest?.question || latest?.prompt);
  return /assinatura/.test(text) && /(?:envie|foto|imagem|aplicada)/.test(text);
}

function isGeneratedDocumentSignatureChoice(state = {}) {
  if (String(state.activeFlow?.id || "").trim().toLowerCase() !== "document_signing") return false;
  const messages = Array.isArray(state.messages) ? state.messages : [];
  const latest = [...messages].reverse().find(message => message?.role !== "user");
  if (!Array.isArray(latest?.options)) return false;
  const replyIds = new Set(latest.options.map(option => draftReplyId(option).trim().toLowerCase()));
  return replyIds.has("document_signing_draw_signature")
    && (replyIds.has("document_signing_sign_later") || replyIds.size === 1);
}

function signaturePadTriggerMarkup(busy) {
  return `<div class="chat-signature-trigger-wrap"><button class="chat-signature-trigger" type="button" data-action="open-signature-pad" aria-label="Assinar na tela" title="Desenhar assinatura na tela"${busy ? " disabled" : ""}>✍️ ASSINAR NA TELA</button></div>`;
}

function signaturePadMarkup(error = "") {
  return `<div class="chat-confirmation-backdrop" data-popup-backdrop="true" data-popup-close-action="cancel-signature-pad" data-signature-pad-dialog>
    <div class="chat-confirmation chat-signature-pad" role="dialog" aria-modal="true" aria-labelledby="signature-pad-title">
      <div class="chat-date-picker__header chat-signature-pad__header">
        <button class="chat-date-picker__close" type="button" data-action="cancel-signature-pad" aria-label="Fechar assinatura" title="Fechar assinatura">×</button>
        <h2 id="signature-pad-title">Assinar documento</h2>
      </div>
      <div class="chat-signature-pad__surface">
        <canvas data-role="signature-pad" width="900" height="360" aria-label="Área para desenhar a assinatura"></canvas>
        <span class="chat-signature-pad__guide" aria-hidden="true">Desenhe aqui</span>
      </div>
      <p class="chat-signature-pad__error" data-signature-error role="alert"${error ? "" : " hidden"}>${escapeHtml(error)}</p>
      <div class="chat-signature-pad__actions">
        <button class="chat-confirmation__cancel" type="button" data-action="clear-signature-pad">Limpar</button>
        <button class="chat-confirmation__cancel" type="button" data-action="cancel-signature-pad">Cancelar</button>
        <button class="chat-confirmation__confirm" type="button" data-action="confirm-signature-pad">Usar assinatura</button>
      </div>
    </div>
  </div>`;
}

function signaturePlacementReopenMarkup() {
  return `<div class="signature-placement-reopen"><button type="button" data-action="open-signature-placement">📄 POSICIONAR ASSINATURA</button></div>`;
}

function signaturePlacementMarkup(placement, busy, stampApplied = false) {
  const hasStamp = stampApplied || placement?.stampApplied === true;
  const documentFileName = placement?.document?.fileName;
  const signatureDocumentLayout = documentSignatureLayout(documentFileName);
  const selected = placement?.selection && Number.isFinite(Number(placement.selection.x))
    && Number.isFinite(Number(placement.selection.y));
  if (placement?.status === "loading") {
    return `<div class="signature-placement-backdrop" data-popup-backdrop="true" data-popup-close-action="close-signature-placement" data-signature-placement-dialog><div class="signature-placement-dialog" role="dialog" aria-modal="true" aria-labelledby="signature-placement-title"><header class="signature-placement-header"><button class="signature-placement-close" type="button" data-action="close-signature-placement" aria-label="Fechar posicionamento">×</button><h2 id="signature-placement-title">Posicionar assinatura</h2></header>${loadingIndicatorMarkup("Carregando o documento para você escolher o local da assinatura…")}</div></div>`;
  }
  if (placement?.status === "signing") {
    return `<div class="signature-placement-backdrop" data-signature-placement-dialog><div class="signature-placement-dialog" role="dialog" aria-modal="true" aria-labelledby="signature-placement-title"><header class="signature-placement-header"><h2 id="signature-placement-title">Gerando PDF assinado</h2></header>${loadingIndicatorMarkup("Gerando PDF assinado… O original continuará preservado até o envio terminar.")}</div></div>`;
  }
  if (placement?.status === "error") {
    return `<div class="signature-placement-backdrop" data-popup-backdrop="true" data-popup-close-action="close-signature-placement" data-signature-placement-dialog><div class="signature-placement-dialog" role="dialog" aria-modal="true" aria-labelledby="signature-placement-title"><header class="signature-placement-header"><button class="signature-placement-close" type="button" data-action="close-signature-placement" aria-label="Fechar posicionamento">×</button><h2 id="signature-placement-title">Posicionar assinatura</h2></header><p class="signature-placement-instructions" role="alert">${escapeHtml(placement.error || "Não foi possível carregar o documento.")}</p></div></div>`;
  }
  return `<div class="signature-placement-backdrop" data-popup-backdrop="true" data-popup-close-action="close-signature-placement" data-signature-placement-dialog>
    <div class="signature-placement-dialog" role="dialog" aria-modal="true" aria-labelledby="signature-placement-title">
      <header class="signature-placement-header">
        <button class="signature-placement-close" type="button" data-action="close-signature-placement" aria-label="Fechar posicionamento" title="Fechar posicionamento">×</button>
        <h2 id="signature-placement-title">Posicionar assinatura no PDF</h2>
        ${placement.singleSignature ? "" : `<div class="signature-placement-header-actions">
          <button class="signature-placement-stamp" type="button" data-action="signature-placement-add-stamp"${busy || hasStamp ? " disabled" : ""}>${hasStamp ? "✅ ASSINATURA ADICIONADA" : "✍️ ADICIONAR ASSINATURA DE BERNARDO"}</button>
        </div>`}
      </header>
      <p class="signature-placement-stamp-status" data-role="signature-placement-stamp-status" role="status" aria-live="polite"></p>
      ${placement?.error ? `<p class="signature-placement-instructions" role="alert">${escapeHtml(placement.error)}</p>` : ""}
      <div class="signature-placement-document" data-role="signature-placement-document"${signatureDocumentLayout ? ` data-signature-document-layout="${signatureDocumentLayout}"` : ""}></div>
      <div class="signature-placement-size" aria-label="Tamanho da assinatura selecionada">
        <span>Tamanho</span>
        <button type="button" data-action="signature-placement-shrink" aria-label="Reduzir assinatura"${busy ? " disabled" : ""}>−</button>
        <strong data-role="signature-placement-scale">${Math.round(Math.max(0.2, Math.min(2, Number(placement?.selection?.scale) || 0.5)) * 100)}%</strong>
        <button type="button" data-action="signature-placement-grow" aria-label="Aumentar assinatura"${busy ? " disabled" : ""}>＋</button>
      </div>
      <div class="signature-placement-actions">
        <button class="signature-placement-edit" type="button" data-action="signature-placement-edit"${busy ? " disabled" : ""}>✍️ Editar assinatura</button>
        <button class="signature-placement-confirm" type="button" data-action="signature-placement-confirm"${busy || !selected ? " disabled" : ""}>✅ ${hasStamp ? "SUBSTITUIR PDF" : "Continuar"}</button>
      </div>
    </div>
  </div>`;
}

// SIGNATURE_GESTURE_LOCK_START: signature-pad-coordinates
/**
 * Convert a pointer/touch event into coordinates relative to the visible
 * canvas. The canvas is rendered with a responsive CSS size, so using the
 * bitmap dimensions directly makes strokes land in the wrong place on a
 * scaled phone screen. Some WebViews also expose coordinates only on the
 * touch list; keeping all fallbacks here prevents NaN points from silently
 * dropping a part of the signature.
 */
export function signaturePointFromEvent(canvas, event = {}, preferredTouchIdentifier = null) {
  const rect = canvas?.getBoundingClientRect?.() || {
    left: 0,
    top: 0,
    width: canvas?.clientWidth || canvas?.width || 1,
    height: canvas?.clientHeight || canvas?.height || 1,
  };
  const width = Math.max(1, Number(rect.width) || Number(canvas?.clientWidth) || Number(canvas?.width) || 1);
  const height = Math.max(1, Number(rect.height) || Number(canvas?.clientHeight) || Number(canvas?.height) || 1);
  const touchCandidates = [
    ...Array.from(event?.changedTouches || []),
    ...Array.from(event?.touches || []),
  ];
  const touch = preferredTouchIdentifier != null
    ? touchCandidates.find(candidate => candidate?.identifier === preferredTouchIdentifier) || null
    : touchCandidates[0] || null;
  const source = touch || event;
  const view = canvas?.ownerDocument?.defaultView;
  const scrollX = Number(view?.scrollX) || 0;
  const scrollY = Number(view?.scrollY) || 0;
  const clientX = Number(source?.clientX);
  const clientY = Number(source?.clientY);
  const pageX = Number(source?.pageX);
  const pageY = Number(source?.pageY);
  const offsetX = Number(source?.offsetX);
  const offsetY = Number(source?.offsetY);
  let localX;
  let localY;
  if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
    localX = clientX - Number(rect.left || 0);
    localY = clientY - Number(rect.top || 0);
  } else if (Number.isFinite(pageX) && Number.isFinite(pageY)) {
    localX = pageX - scrollX - Number(rect.left || 0);
    localY = pageY - scrollY - Number(rect.top || 0);
  } else if (Number.isFinite(offsetX) && Number.isFinite(offsetY)) {
    localX = offsetX;
    localY = offsetY;
  } else {
    // A few Android WebViews emit a move event without coordinates while the
    // touch stream is being handed between pointer and touch events. Using the
    // canvas center here creates artificial rays from the original point.
    return null;
  }
  return {
    x: Math.max(0, Math.min(1, localX / width)),
    y: Math.max(0, Math.min(1, localY / height)),
  };
}
// SIGNATURE_GESTURE_LOCK_END: signature-pad-coordinates

// SIGNATURE_GESTURE_LOCK_START: signature-pad-canvas-sizing
export function resizeSignatureCanvasToDisplay(canvas, pixelRatio = null) {
  const rect = canvas?.getBoundingClientRect?.();
  const cssWidth = Number(rect?.width);
  const cssHeight = Number(rect?.height);
  if (!canvas || !Number.isFinite(cssWidth) || !Number.isFinite(cssHeight) || cssWidth <= 0 || cssHeight <= 0) return false;
  const viewRatio = Number(canvas.ownerDocument?.defaultView?.devicePixelRatio);
  const ratio = Math.min(2, Math.max(1, Number(pixelRatio) || viewRatio || 1));
  const width = Math.max(1, Math.round(cssWidth * ratio));
  const height = Math.max(1, Math.round(cssHeight * ratio));
  if (canvas.width === width && canvas.height === height) return false;
  canvas.width = width;
  canvas.height = height;
  return true;
}
// SIGNATURE_GESTURE_LOCK_END: signature-pad-canvas-sizing

function renderLaunches(launches, busy) {
  if (!launches) return "";
  const formatLaunchNumber = (value, digits, currency = false) => {
    const raw = String(value ?? "").trim();
    const compact = raw.replace(/R\$\s*/gi, "").replace(/\s/g, "");
    if (!compact) return raw;
    const normalized = compact.includes(",") ? compact.replace(/\./g, "").replace(",", ".") : compact;
    const sign = normalized.startsWith("-") ? "-" : "";
    const unsigned = sign ? normalized.slice(1) : normalized;
    const [integerPart, fractionPart = ""] = unsigned.split(".");
    if (!/^\d+$/.test(integerPart) || !/^\d*$/.test(fractionPart)) return raw;
    const scale = 10n ** BigInt(digits);
    const keptFraction = fractionPart.padEnd(digits, "0").slice(0, digits);
    let scaled = BigInt(integerPart) * scale + BigInt(keptFraction || "0");
    if (fractionPart[digits] && fractionPart[digits] >= "5") scaled += 1n;
    const integer = scaled / scale;
    const fraction = digits ? String(scaled % scale).padStart(digits, "0") : "";
    const integerDisplay = String(integer).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    const formatted = `${sign}${integerDisplay}${digits ? `,${fraction}` : ""}`;
    return currency ? `R$ ${formatted}` : formatted;
  };
  const currency = (value, digits = 2) => formatLaunchNumber(value, digits, true);
  return `<details class="chat-launches" data-batch-id="${escapeHtml(launches.id)}">
    <summary>Total: ${escapeHtml(currency(launches.totalDisplay, 2))}</summary>
    ${launches.lines.length ? `<div class="chat-launch-table" role="table" aria-label="Linhas de lançamento; valores em reais"><div class="chat-launch-row chat-launch-row--header" role="row"><span>Fornecedor</span><span>Unit.</span><span>Qtd.</span><span>Frete</span><span>Total R$</span><span>Ações</span></div>${launches.lines.map(line => `<div class="chat-launch-entry" data-line-index="${line.index}"><div class="chat-launch-row" role="row"><strong title="${escapeHtml(line.details?.supplier || "Em branco")}">${line.index}. ${escapeHtml(line.details?.supplier || "Em branco")}</strong><span class="chat-launch-amount" title="${escapeHtml(currency(line.unitPriceDisplay, 1))}">${escapeHtml(formatLaunchNumber(line.unitPrice, 1))}</span><span class="chat-launch-amount">${escapeHtml(formatLaunchNumber(line.quantity, 1))}</span><span class="chat-launch-amount" title="${escapeHtml(currency(line.freightDisplay, 1))}">${escapeHtml(formatLaunchNumber(line.freight, 1))}</span><strong class="chat-launch-total" title="${escapeHtml(currency(line.totalDisplay, 2))}">${escapeHtml(formatLaunchNumber(line.totalDisplay, 2))}</strong><span class="chat-launch-actions"><button type="button" data-action="edit-launch-line" data-reply-id="${escapeHtml(line.editReply || "")}" data-label="Editar linha ${line.index}: ${escapeHtml(line.product)}" aria-label="Editar linha ${line.index}"${busy || !line.editReply ? " disabled" : ""}>✏️</button><button type="button" data-action="delete-launch-line" data-reply-id="${escapeHtml(line.deleteReply || "")}" data-label="Excluir linha ${line.index}: ${escapeHtml(line.product)}" aria-label="Excluir linha ${line.index}"${busy || !line.deleteReply ? " disabled" : ""}>🗑️</button><button type="button" data-action="toggle-launch-details" aria-label="Detalhes da linha ${line.index}" aria-expanded="false">▾</button></span></div><div class="chat-launch-details" hidden><strong>${line.index}. ${escapeHtml(line.product)}</strong><dl>${[["Fornecedor", "supplier"], ["Etapa", "stage"], ["Filial", "branch"], ["Conta", "account"]].map(([label, key]) => `<div><dt>${label}</dt><dd>${escapeHtml(line.details?.[key] || "Em branco")}</dd></div>`).join("")}<div><dt>Total</dt><dd>${escapeHtml(currency(line.totalDisplay, 2))}</dd></div></dl></div></div>`).join("")}</div>`
      : `<p>Nenhuma linha adicionada.</p>`}
  </details>`;
}

function renderMeasurementLines(measurements, busy) {
  if (!measurements) return "";
  const lines = Array.isArray(measurements.lines) ? measurements.lines : [];
  const value = item => escapeHtml(String(item ?? "Em branco"));
  const number = item => {
    const raw = String(item ?? "").trim();
    if (!raw || /^em branco$/i.test(raw)) return "-";
    const compact = raw.replace(/R\$\s*/gi, "").replace(/\s/g, "");
    const normalized = compact.includes(",") ? compact.replace(/\./g, "").replace(",", ".") : compact;
    if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return raw;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return raw;
    return parsed.toLocaleString("pt-BR", { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  return `<details class="chat-measurements" data-batch-id="${escapeHtml(measurements.id)}">
    <summary>Total acumulado: ${value(measurements.totalDisplay)} · ${lines.length} linha(s)</summary>
    ${lines.length ? `<div class="chat-measurement-table" role="table" aria-label="Linhas de medição"><div class="chat-measurement-row chat-measurement-row--header" role="row"><span>Atividade</span><span>Qtd.</span><span>H</span><span>L</span><span>VLOR UN.</span><span>Total</span><span>Ações</span></div>${lines.map(line => `<div class="chat-measurement-entry" data-line-index="${line.index}"><div class="chat-measurement-row" role="row"><strong title="${value(line.activity)}">${line.index}. ${value(line.activity)}</strong><span class="chat-measurement-number">${number(line.quantity)}</span><span class="chat-measurement-number">${number(line.height)}</span><span class="chat-measurement-number">${number(line.width)}</span><span class="chat-measurement-number" title="${value(line.unitPriceDisplay)}">${number(line.unitPriceDisplay)}</span><strong class="chat-measurement-number" title="${value(line.totalDisplay)}">${number(line.totalDisplay)}</strong><span class="chat-measurement-actions"><button type="button" data-action="select-reply" data-reply-id="${value(line.editReply || "")}" data-label="Editar linha ${line.index}" aria-label="Editar linha ${line.index}"${busy || !line.editReply ? " disabled" : ""}>✏️</button><button type="button" data-action="select-reply" data-reply-id="${value(line.deleteReply || "")}" data-label="Excluir linha ${line.index}" aria-label="Excluir linha ${line.index}"${busy || !line.deleteReply ? " disabled" : ""}>🗑️</button><button type="button" data-action="toggle-measurement-details" aria-label="Detalhes da linha ${line.index}" aria-expanded="false">▾</button></span></div><div class="chat-measurement-details" hidden><strong>${line.index}. ${value(line.activity)}</strong><dl>${[["ID contrato", "contract"], ["Filial", "branch"], ["Descrição", "description"], ["Unidade", "unit"], ["Tipo de linha", "lineType"]].map(([label, key]) => `<div><dt>${label}</dt><dd>${value(line.details?.[key])}</dd></div>`).join("")}<div><dt>Anexos desta linha</dt><dd>${value(line.attachmentCount || 0)}</dd></div></dl></div></div>`).join("")}</div>` : `<p>Nenhuma linha de medição adicionada.</p>`}
  </details>`;
}

function renderProvisionLines(provisions) {
  if (!provisions) return "";
  const value = item => escapeHtml(item || "Em branco");
  return `<details class="chat-provisions" data-batch-id="${escapeHtml(provisions.id)}">
    <summary>Total da provisão: ${escapeHtml(provisions.totalDisplay)} · ${provisions.count} ${provisions.count === 1 ? "linha" : "linhas"}</summary>
    ${provisions.lines.length ? `<div class="chat-provision-list" aria-label="Linhas da provisão">${provisions.lines.map(line => `<article class="chat-provision-entry" data-line-index="${line.index}">
      <h3>${line.index}. ${value(line.product)}</h3>
      <dl>${[
        ["Fornecedor", line.details.supplier], ["Quantidade", line.quantity.replace(".", ",")],
        ["Valor unitário", line.unitPriceDisplay], ["Frete", line.freightDisplay], ["Total da linha", line.totalDisplay],
        ["Filial", line.details.branch], ["Imóvel", line.details.property],
        ["Forma de pagamento", line.details.paymentMethod], ["Vencimento", line.details.dueDate],
        ["Observação", line.details.observation],
      ].map(([label, text]) => `<div><dt>${label}</dt><dd>${value(text)}</dd></div>`).join("")}</dl>
    </article>`).join("")}</div>` : "<p>Nenhuma linha de provisão adicionada.</p>"}
  </details>`;
}

export function renderPublicLinks() {
  return `<nav aria-label="Privacidade e suporte"><a href="https://www.energeticabr.com/energetico-privacidade.html" target="_blank" rel="noopener noreferrer">Privacidade</a> · <a href="https://www.energeticabr.com/energetico-suporte.html" target="_blank" rel="noopener noreferrer">Suporte</a></nav>`;
}

function renderSignedOut(status, error, showSettings, allowDemo) {
  const isLoading = status === "initializing";
  return `<section class="auth-screen">
    <div class="auth-card">
      ${isLoading ? loadingIndicatorMarkup("Entrando com a Microsoft…", { compact: true }) : `<img class="auth-mascot" src="${MASCOT_URL}" alt="Mascote Energético">`}
      <p class="eyebrow">ENERGÉTICA</p>
      <h1>Energético</h1>
      <p>Seu assistente administrativo em uma conversa segura.</p>
      ${error ? `<p class="error-banner" role="alert">${escapeHtml(error)}</p>` : ""}
      <button class="primary-button" type="button" data-action="sign-in"${isLoading ? " disabled" : ""}>${isLoading ? "Entrando com a Microsoft…" : "Entrar com a Microsoft"}</button>
      ${allowDemo ? `<button type="button" data-action="demo-access"${isLoading ? " disabled" : ""}>Acesso de demonstração</button>` : ""}
      ${showSettings ? settingsButton("auth-settings") : ""}
      ${renderPublicLinks()}
    </div>
  </section>`;
}

function chatInteractionBusy(state, rhidReportBusy = false) {
  return Boolean(state.pendingProvisionSettlementPaymentId || state.activeText || state.attachmentUploadProgress || state.resuming || state.recoveryBlocked || state.recoveryUncertain || state.responseTransitionPending)
    || (state.pendingFiles || []).some(item => item.status === "sending")
    || rhidReportBusy === true || state.pendingProvisionOpening === true;
}

export function renderChatMarkup(state = {}, { showSettings = false, allowDemo = false, demo = false, signOutConfirm = false, pendingDocumentDelete = false, attachmentSource = false, datePicker = false, datePickerValue = "", signaturePad = false, signaturePadError = "", signaturePlacement = null, signaturePlacementStampApplied = false, attendanceSelectedIds = [], attendanceExpandedIds = [], attendanceDeletionDialog = null, attendanceIrregularityDialog = null, attendanceHolidayDialog = null, attendanceIrregularityChecking = false, launchPayrollSelectedIds = [], rhidAttendanceReport = null, rhidAttendanceAdjustment = null, rhidRefresh = null } = {}) {
  if (state.sessionStatus !== "authenticated") {
    return renderSignedOut(state.sessionStatus, state.error, showSettings, allowDemo);
  }

  const sourceMessages = Array.isArray(state.messages) ? state.messages : [];
  const messages = withLaunchAttachmentPrompt(
    withDocumentAttachmentPrompt(sourceMessages, state.activeFlow, state.attachments),
    state.activeFlow, state.attachments,
  );
  const provisionLines = normalizeProvisionSnapshotForFlow(state.activeFlow);
  let finalSignedIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (isSignedDocumentMessage(messages[index])) {
      finalSignedIndex = index;
      break;
    }
  }
  const trailingMessages = finalSignedIndex >= 0 ? messages.slice(finalSignedIndex + 1) : [];
  const replaceSignedDocumentMenu = !state.activeFlow
    && finalSignedIndex >= 0
    && trailingMessages.length > 0
    && trailingMessages.every(isAutomaticMainMenuMessage);
  const visibleMessages = replaceSignedDocumentMenu
    ? messages.filter((message, index) => index <= finalSignedIndex || !isAutomaticMainMenuMessage(message))
    : messages;
  const latestPoll = [...visibleMessages]
    .reverse()
    .find(message => message?.role !== "user" && message?.type === "poll");
  const latestAttendanceMessage = [...visibleMessages].reverse().find(message => message?.role !== "user");
  const databaseFilter = databaseFilterForView(visibleMessages);
  const dateInput = !databaseFilter
    && !state.activeText
    && !state.resuming
    && !state.responseTransitionPending
    && isActiveDateQuestion(visibleMessages);
  const documentIdInput = !databaseFilter && !dateInput
    && !state.activeText && !state.resuming && !state.responseTransitionPending
    && isActiveDocumentIdQuestion(visibleMessages);
  const navigation = flowNavigation(visibleMessages);
  const inferredIntermediateFlow = !state.activeFlow
    && !isAutomaticMainMenuMessage(latestPoll)
    && (navigation.back || navigation.home);
  const latestAssistantMessage = [...visibleMessages].reverse()
    .find(message => message?.role !== "user" && (message?.type === "poll" || message?.type === "text"));
  const rhidAttendanceReportPage = isRhidAttendanceReportMessage(latestAssistantMessage);
  const currentHomeMenu = !state.activeFlow && isInitialAreaSelectionMenu(latestPoll);
  const transcriptMessages = rhidAttendanceReportPage
    ? visibleMessages.slice(visibleMessages.lastIndexOf(latestAssistantMessage))
    : currentHomeMenu
      ? visibleMessages.filter(message => message === latestPoll || !isInitialAreaSelectionMenu(message))
      : visibleMessages;
  const showPendingReminders = !state.rhidMascot && !rhidAttendanceReport?.open && !rhidAttendanceReportPage;
  const completedCreation = state.completionNavigation?.homeOnly === true;
  const showFlowStatus = !state.rhidMascot && Boolean(state.activeFlow || inferredIntermediateFlow || completedCreation || rhidAttendanceReportPage);
  // Falhas são notificadas no banner de erro; não devem permanecer na barra
  // suspensa como se ainda estivessem aguardando envio.
  const pendingFiles = (Array.isArray(state.pendingFiles) ? state.pendingFiles : [])
    .filter(item => item?.status !== "failed");
  const attachments = Array.isArray(state.attachments) ? state.attachments : [];
  const openingSettlement = Boolean(state.pendingProvisionSettlementPaymentId);
  const loadingProgress = (rhidAttendanceReport?.busy ? rhidAttendanceReport.progress : null)
    || ((state.activeText || state.resuming) ? state.diaryAttachmentProgress : state.attachmentUploadProgress) || state.operationProgress;
  const busy = chatInteractionBusy(state, rhidAttendanceReport?.busy);
  const loading = openingSettlement || Boolean(state.activeText || state.attachmentUploadProgress || state.resuming || state.responseTransitionPending || state.operationProgress)
    || pendingFiles.some(item => item.status === "sending") || rhidAttendanceReport?.busy === true || state.pendingProvisionOpening === true;
  const needsRecovery = state.recoveryBlocked || state.recoveryUncertain;
  const pendingAttachment = pendingFiles.length > 0;
  const firstName = String(state.account?.name || "Você").split(/\s+/)[0];
  const signaturePrompt = isSignaturePrompt(state);
  const generatedSignatureChoice = isGeneratedDocumentSignatureChoice(state);
  const placement = signaturePlacement || state.signaturePlacement || null;
  const voiceInputVisible = shouldShowVoiceInput(state, latestAssistantMessage, visibleMessages, databaseFilter, generatedSignatureChoice);
  const diaryActivitiesInput = isDiaryNumberedTextPrompt(state);
  const draftValue = diaryActivitiesInput ? numberDiaryActivityDraft(state.draft).value : state.draft || "";
  const headerReportDisabled = busy || rhidRefresh?.busy || signOutConfirm || Boolean(state.rhidMascot);
  const headerReportAttributes = `type="button" data-action="open-rhid-attendance-today" aria-label="Abrir relatório de presenças RHID de hoje" title="Relatório de presenças RHID de hoje"${headerReportDisabled ? " disabled" : ""}`;

  return `<section class="chat-shell">
    <header class="chat-header">
      <button class="chat-header-avatar-shortcut" ${headerReportAttributes}>${assistantAvatar()}</button>
      <span><button class="chat-header-name-shortcut" ${headerReportAttributes}><strong>Energético</strong></button><small>${demo ? `<span data-demo-banner role="status">Demonstração — dados fictícios</span>` : `${escapeHtml(firstName)}, conectado à VM`}</small></span>
      ${showSettings ? settingsButton() : ""}
      <button class="chat-header-general-summary-shortcut" type="button" data-action="open-general-summary-report" aria-label="Abrir resumo geral" title="Resumo geral"${headerReportDisabled || state.activeFlow ? " disabled" : ""}><img src="${STAGE_PROGRESS_MASCOT_URL}" alt="Energético com placa da construtora"></button>
      <button class="header-action" type="button" data-action="sign-out">Sair</button>
    </header>
    ${showFlowStatus ? flowStatusMarkup(state, visibleMessages, busy, rhidAttendanceReportPage ? "📊 RELATÓRIO DE PRESENÇAS RHID" : latestPollTitle(visibleMessages), { homeOnly: completedCreation, rhidRefresh }) : ""}
    ${state.error && !needsRecovery ? `<div class="error-banner" role="alert"><span>${escapeHtml(state.error)}</span><button type="button" data-action="retry-session"${state.resuming || state.activeText ? " disabled" : ""}>Retomar conversa</button></div>` : ""}
    <div class="chat-transcript" role="log" aria-live="polite" aria-relevant="additions text">
      ${state.recoveryWarning ? `<p class="error-banner" role="alert">${escapeHtml(state.recoveryWarning)}</p>` : ""}
      ${rhidAttendanceReport?.open
        ? rhidAttendanceReport.busy
          ? rhidAttendanceReportLoadingMarkup(rhidAttendanceReport.date, rhidAttendanceReport.progress)
          : rhidAttendanceReportMarkup(rhidAttendanceReport)
        : transcriptMessages.length ? transcriptMessages.map((message, index) => renderMessage(message, state.account, busy, { finalSignedDocument: index === finalSignedIndex && isSignedDocumentMessage(message), draft: state.draft, databaseFilterMessage: databaseFilter?.message, activeFlow: state.activeFlow, attendanceSelectedIds, attendanceExpandedIds: message === latestPoll ? attendanceExpandedIds : [], attendanceIrregularityChecking: message === latestPoll && attendanceIrregularityChecking, currentPoll: message === latestPoll, attendanceHoursCurrent: message === latestAttendanceMessage, rhidRefresh, rhidMonthlySigning: state.rhidMonthlySigning, rhidMonthlyPreview: state.rhidMonthlyPreview, launchPayrollSelectedIds, launchPayrollCurrent: message === latestPoll, pendingProvisionMenuAlert: state.pendingProvisionMenuAlert, ddaMenuAlert: state.ddaMenuAlert, sicoobMenuAlert: state.sicoobMenuAlert, taxGuidesMenuAlert: state.taxGuidesMenuAlert, contractorMenuAlert: state.contractorMenuAlert, weeklyRechargeReminders: state.weeklyRechargeReminders, weeklyPayslipPendingCount: state.weeklyPayslipPendingCount, openTaskCount: state.openTaskCount, demo })).join("") : state.recoveryPreview ? "" : `<article class="chat-message chat-message--assistant">${assistantAvatar()}<div class="chat-bubble"><strong>Energético</strong><p>Olá, ${escapeHtml(firstName)}. O que vamos fazer?</p></div></article>`}
    </div>
    ${needsRecovery && !loading ? `<div class="error-banner chat-resume-banner">
      <span role="alert">${escapeHtml(state.error || "Aguardando sincronização com a VM.")}</span>
      <button type="button" data-action="retry-session">Retomar conversa</button>
    </div>` : ""}
    ${openingSettlement ? `<div class="chat-progress chat-progress--settlement">${loadingIndicatorMarkup("Carregando detalhamento da baixa…", { compact: true, progress: state.pendingProvisionSettlementProgress?.percent ?? 0, progressLabel: state.pendingProvisionSettlementProgress?.progressLabel })}</div>` : loading ? `<div class="chat-progress${rhidAttendanceReport?.busy ? " sr-only" : ""}">${loadingIndicatorMarkup(loadingProgress?.label || (rhidAttendanceReport?.busy ? "Consultando relatório RHID…" : state.pendingProvisionOpening ? "Consultando provisões de pagamento…" : state.recoveryUncertain ? "Aguardando sincronização com a VM…" : state.responseTransitionPending ? "Atualizando a próxima pergunta…" : state.resuming ? "Retomando conversa…" : state.activeText ? "Processando sua resposta…" : state.recoveryBlocked ? "Aguardando conexão com a VM…" : "Enviando anexo…"), { compact: true, progress: loadingProgress?.percent, progressLabel: loadingProgress?.progressLabel || (loadingProgress ? (state.activeText ? 'Finalização dos anexos' : 'Envio do anexo') : 'Progresso do carregamento') })}</div>` : ""}
    ${!generatedSignatureChoice && (attachments.length || pendingFiles.length || state.activeFlow?.launches || state.activeFlow?.measurementLines || provisionLines) ? `<div class="chat-file-tray">${renderAttachments(attachments, busy, state.activeFlow?.allowBulkAttachmentDelete === true, state.activeFlow?.id === "pending_document_attachment")}${pendingFiles.length ? `<ul class="pending-files" aria-label="Anexos pendentes">${pendingFiles.map(renderPendingFile).join("")}</ul>` : ""}${renderLaunches(state.activeFlow?.launches, busy)}${renderMeasurementLines(state.activeFlow?.measurementLines, busy)}${renderProvisionLines(provisionLines)}</div>` : ""}
    ${signaturePrompt ? signaturePadTriggerMarkup(busy) : ""}
    <form class="chat-composer" data-chat-form>
      ${generatedSignatureChoice ? "" : `<div class="attachment-actions" aria-label="Adicionar anexo">
        <button type="button" data-action="pick-files" aria-label="Escolher fotos ou documentos"${busy ? " disabled" : ""}>📎</button>
        <button type="button" data-action="capture-photo" aria-label="Tirar foto"${busy ? " disabled" : ""}>📷</button>
      </div>`}
      <label class="sr-only" for="chatDraft">Mensagem</label>
      <textarea id="chatDraft" data-role="draft"${diaryActivitiesInput ? ' data-diary-activities-input="true"' : ""}${state.recoveryUncertain ? " disabled" : ""}${databaseFilter?.key ? ` data-database-filter-key="${escapeHtml(databaseFilter.key)}"` : ""}${dateInput ? ' data-date-input="true" inputmode="numeric" maxlength="10"' : documentIdInput ? ' data-document-id-input="true" inputmode="numeric" maxlength="18"' : ""} rows="3" autocomplete="off" placeholder="${databaseFilter ? (databaseFilter.message?.acceptsCustomText === true ? "Filtre ou digite sua descrição…" : "Digite para filtrar…") : dateInput ? "DD/MM/AAAA" : documentIdInput ? "Digite o CPF ou CNPJ" : "Digite uma mensagem"}">${escapeHtml(draftValue)}</textarea>
      <section class="voice-recording-panel" data-role="voice-recording-panel" aria-label="Gravação de voz" hidden>
        <div class="voice-recording-panel__heading"><span class="voice-recording-live-dot" aria-hidden="true"></span><strong data-role="voice-recording-status" aria-live="polite">Preparando microfone…</strong><time data-role="voice-recording-time">00:00</time></div>
        <div class="voice-waveform" data-role="voice-waveform" role="img" aria-label="Nível de áudio recebido">${Array.from({ length: 20 }, () => '<i aria-hidden="true"></i>').join("")}</div>
        <audio class="voice-recording-preview" data-role="voice-recording-preview" controls preload="metadata" aria-label="Pré-escuta da gravação" hidden></audio>
        <div class="voice-recording-panel__actions">
          <button type="button" data-action="voice-pause" aria-label="Pausar gravação">Ⅱ Pausar</button>
          <button type="button" data-action="voice-resume" aria-label="Retomar gravação" hidden>▶ Retomar</button>
          <button type="button" data-action="voice-discard" aria-label="Descartar gravação">🗑️ Descartar</button>
          <button type="button" data-action="voice-finish" aria-label="Transcrever gravação">✓ Transcrever</button>
        </div>
      </section>
      <div class="composer-submit-actions">
        <button class="voice-input-button" type="button" data-role="voice-input"${voiceInputVisible ? "" : " hidden"} aria-label="Segurar para transcrever áudio" title="Segure para falar; deslize para cima para travar" aria-pressed="false"><span aria-hidden="true">🎙️</span><span class="sr-only">Segurar para transcrever áudio</span></button>
        <span class="voice-input-status" data-role="voice-input-status" aria-live="polite" hidden></span>
        <button class="send-button" type="submit" data-action="send-text" aria-label="Enviar mensagem"${busy || pendingAttachment || !(diaryActivitiesInput ? diaryActivitiesForSubmission(state.draft) : String(state.draft || "").trim()) ? " disabled" : ""}>Enviar</button>
      </div>
    </form>
    ${signOutConfirm ? signOutConfirmationMarkup() : ""}
    ${pendingDocumentDelete ? pendingDocumentDeleteMarkup() : ""}
    ${attendanceIrregularityMarkup(attendanceIrregularityDialog)}
    ${attendanceHolidayMarkup(attendanceHolidayDialog)}
    ${attendanceDeletionMarkup(attendanceDeletionDialog)}
    ${datePicker && !rhidAttendanceReport?.open ? datePickerMarkup(datePickerValue) : ""}
    ${signaturePad ? signaturePadMarkup(signaturePadError) : ""}
    ${placement?.status === "ready" && placement.open === false ? signaturePlacementReopenMarkup() : ""}
    ${placement && placement.open !== false ? signaturePlacementMarkup(placement, busy, signaturePlacementStampApplied) : ""}
    ${showPendingReminders ? pendingProvisionsMarkup(state.pendingProvisions, state.pendingProvisionReminderOpen, state.pendingProvisionReminderError, state.pendingProvisionAttachments, state.pendingProvisionExpandedPaymentId, state.pendingProvisionSettlementPaymentId, state.pendingProvisionDateEditPaymentId, state.pendingProvisionDateEditValue, state.pendingProvisionDateEditError, state.pendingProvisionDateEditBusy, state.pendingProvisionDeletion, state.pendingProvisionUploads, Boolean(state.pendingProvisionLink), state.pendingProvisionLinkRecoveries, state.pendingProvisionSync) : ""}
    ${showPendingReminders ? pendingProvisionLinkMarkup(state.pendingProvisionLink) : ""}
    ${showPendingReminders && !state.pendingProvisions ? pendingConstructionDiariesMarkup(state.pendingConstructionDiaries, state.pendingConstructionDiaryFillingId, state.pendingConstructionDiaryError, state.busy) : ""}
    ${showPendingReminders && !state.pendingProvisions && !state.pendingConstructionDiaries ? pendingNotesMarkup(state.pendingNotes, state.pendingNoteLaunchOrderId, state.pendingNoteLaunchFailed ? state.error : "") : ""}
    ${attachmentSource ? attachmentSourceMarkup(typeof attachmentSource === "string" ? attachmentSource : "") : ""}
    ${state.rhidMascot ? rhidMascotReportMarkup(state.rhidMascot) : ""}
    ${rhidInconsistencyConfirmationMarkup(state.rhidMascot)}
    ${rhidAttendanceAdjustmentMarkup(rhidAttendanceAdjustment)}
    ${attendanceCompletionMarkup(state.attendanceCompletionCount)}
  </section>`;
}

export function commandFromTarget(target) {
  const actionTarget = target?.closest?.("[data-action]");
  if (!actionTarget) return null;
  if (actionTarget.disabled || actionTarget.closest?.('[aria-disabled="true"]')) return null;
  return {
    type: actionTarget.dataset.action,
    ...(actionTarget.dataset.action === 'navigate-mascot-report' ? { from: actionTarget.dataset.from, direction: actionTarget.dataset.direction } : {}),
    ...(actionTarget.dataset.replyId ? { replyId: actionTarget.dataset.replyId } : {}),
    ...(actionTarget.dataset.label ? { label: actionTarget.dataset.label } : {}),
    ...(actionTarget.dataset.fileId ? { fileId: actionTarget.dataset.fileId } : {}),
    ...(actionTarget.dataset.messageId ? { messageId: actionTarget.dataset.messageId } : {}),
    ...(actionTarget.dataset.personKey ? { personKey: actionTarget.dataset.personKey } : {}),
    ...(actionTarget.dataset.slot ? { slot: actionTarget.dataset.slot } : {}),
    ...(actionTarget.dataset.taskId ? { taskId: actionTarget.dataset.taskId } : {}),
    ...(actionTarget.dataset.paymentId ? { paymentId: actionTarget.dataset.paymentId } : {}),
    ...(actionTarget.dataset.orderId ? { orderId: actionTarget.dataset.orderId } : {}),
    ...(actionTarget.dataset.diaryId ? { diaryId: actionTarget.dataset.diaryId } : {}),
    ...(actionTarget.dataset.uploadId ? { uploadId: actionTarget.dataset.uploadId } : {}),
    ...(actionTarget.dataset.fileName ? { fileName: actionTarget.dataset.fileName } : {}),
    ...(actionTarget.dataset.value ? { value: actionTarget.dataset.value } : {}),
  };
}

export function createChatView(root, { onOpenSettings, onDemoAccess, onSignOut, ensureMicrophonePermission, transcribeAudio, getSignatureLocation = captureSignatureLocation, demo = false } = {}) {
  let attendancePickers = [];
  function clearAttendancePickers() {
    for (const picker of attendancePickers) picker.destroy();
    attendancePickers = [];
  }
  let customEditReview = null;
  function clearCustomEditReview() {
    const current = customEditReview;
    customEditReview = null;
    if (!current) return null;
    const snapshot = { key: current.key, baseline: current.baseline, fields: current.readFields() };
    current.abort.abort();
    cancelEditReview(current.form);
    current.form.removeEventListener('input', current.highlight);
    current.form.removeEventListener('change', current.highlight);
    return snapshot;
  }
  // These editors use dialog containers rather than HTML forms. Keep their
  // original callbacks and compare only their actual persisted field inputs.
  function bindCustomEditReview(state, previous) {
    let key, form, columns, baseline, busy;
    const dueId = String(state.pendingProvisionDateEditPaymentId || '');
    if (dueId && (form = root.querySelector('.chat-pending-provision-date-edit'))) {
      const row = state.pendingProvisions?.rows?.find(row => String(row.id) === dueId);
      if (!row) return;
      key = `due:${row.sourceKind ?? state.pendingProvisions?.sourceKind ?? ''}:${dueId}`;
      columns = [{ name: 'pending-provision-due-date', label: 'Vencimento', control: 'date' }];
      baseline = { 'pending-provision-due-date': provisionDateKey(row.dueDate) };
      busy = state.pendingProvisionDateEditBusy;
    } else if (attendanceIrregularityDialog && !attendanceIrregularityDialog.readFailed && !attendanceIrregularityDialog.batch
      && (form = root.querySelector('.chat-attendance-irregularity'))) {
      key = `irregularity:${attendanceIrregularityDialog.pollKey}:${attendanceIrregularityDialog.id}`;
      columns = [{ name: 'attendance-irregularity-reason', label: 'Justificativa', control: 'textarea', isMessage: true }];
      // A saved justification skips this dialog; the verified persisted value here is empty.
      baseline = { 'attendance-irregularity-reason': '' };
      busy = attendanceIrregularityDialog.busy;
    } else if (rhidAttendanceAdjustment?.previous && !rhidAttendanceAdjustment.deleteDate
      && (form = root.querySelector('.chat-rhid-adjustment'))) {
      const adjustment = rhidAttendanceAdjustment;
      key = `rhid:${adjustment.messageId}:${adjustment.personKey}:${adjustment.slot}:${adjustment.previous.id}`;
      columns = [{ name: 'rhid-adjustment-time', label: 'Horário corrigido', control: 'time' },
        { name: 'rhid-adjustment-reason', label: 'Justificativa', control: 'textarea', isMessage: true }];
      baseline = { 'rhid-adjustment-time': adjustment.previous.time || '', 'rhid-adjustment-reason': adjustment.previous.reason || '' };
      busy = adjustment.busy;
    } else return;
    key = JSON.stringify([state.sessionStatus, state.account?.homeAccountId ?? state.account?.username ?? state.account?.id ?? null, key]);
    ensureEditReviewStyles(root.ownerDocument);
    if (previous?.key === key) {
      baseline = previous.baseline;
      if (!busy) for (const column of columns) {
        form.querySelector(`[data-role="${column.name}"]`).value = previous.fields[column.name] ?? '';
      }
    }
    const readFields = () => Object.fromEntries(columns.map(column => [column.name,
      String(form.querySelector(`[data-role="${column.name}"]`)?.value || '').trim()]));
    const current = { key, form, columns, baseline, readFields, abort: new AbortController(), reviewing: false, submitted: false };
    current.highlight = () => {
      const changed = new Set(buildEditChanges(columns, baseline, readFields()).map(change => change.name));
      for (const column of columns) form.querySelector(`[data-role="${column.name}"]`)
        ?.toggleAttribute('data-edit-changed', changed.has(column.name));
    };
    form.addEventListener('input', current.highlight);
    form.addEventListener('change', current.highlight);
    customEditReview = current;
    current.highlight();
  }
  async function reviewCustomEdit(title, additionalChanges = []) {
    const current = customEditReview;
    if (!current || current.reviewing || current.submitted) return false;
    const fields = current.readFields();
    const changes = [...buildEditChanges(current.columns, current.baseline, fields), ...additionalChanges];
    if (!changes.length) return false;
    current.highlight();
    current.reviewing = true;
    try {
      const accepted = await confirmEditChanges({ form: current.form, changes, title, signal: current.abort.signal });
      if (!accepted || customEditReview !== current || !current.form.isConnected
        || JSON.stringify(fields) !== JSON.stringify(current.readFields())) return false;
      current.submitted = true;
      return true;
    } finally { current.reviewing = false; }
  }
  const signatureTrace = observeSignatureTrace(root);
  if (!root?.addEventListener) throw new TypeError("A tela do Energético requer um elemento raiz.");
  const cameraChooser = createCameraChooser(root.ownerDocument);
  const handlers = new Map();
  const provisionSelection = createProvisionSettlementSelection(root, emit);
  const launchDiscountSelection = createLaunchDiscountSelection(root, emit);
  let messageKey = "";
  let lastState = null;
  const accountingOpeningDelay = ACCOUNTING_PAYSLIPS_FIRST_OPENING - Date.now();
  const accountingOpeningTimer = accountingOpeningDelay > 0 && accountingOpeningDelay <= 2 ** 31 - 1
    ? setTimeout(() => {
      const poll = [...(lastState?.messages || [])].reverse().find(message => message?.role !== 'user' && message?.type === 'poll');
      if (lastState?.sessionStatus !== 'authenticated' || lastState.activeFlow || chatInteractionBusy(lastState)
          || !showsWeeklyPayslipsInMenu(poll, lastState.weeklyRechargeReminders?.Swile)) return;
      const state = lastState;
      lastState = null;
      render(state);
    }, accountingOpeningDelay) : undefined;
  accountingOpeningTimer?.unref?.();
  let attendanceInlineScroll = null;
  let pendingProvisionRenderDay = "";
  let powerBiDashboard = null;
  const cameras = createCamerasView(root.ownerDocument);
  const attendanceSelectedIds = new Set();
  const attendanceExpandedIds = new Set();
  const attendanceIrregularityBatchAsked = new Set();
  let attendanceSelectionPollKey = "";
  let attendanceOptions = new Map();
  let attendanceSelectionPoll = null;
  let attendanceIrregularityDialog = null;
  let attendanceHolidayDialog = null;
  let attendanceDeletionDialog = null;
  let attendanceIrregularityPending = null;
  let attendanceIrregularityQueue = [];
  let attendanceReportSelection = null;
  const launchPayrollSelectedIds = new Set();
  let launchPayrollSelectionPollKey = "";
  let launchPayrollEligibleIds = new Set();
  let composerControls = { shell: null, composer: null, draft: null, voiceInput: null, voiceStatus: null, voicePanel: null, voiceRecordingStatus: null, voiceRecordingTime: null, voiceWaveform: null, voicePreview: null };
  let composerBusy = false;
  let composing = false;
  let voiceInput = null;
  let voiceInputHeld = false;
  let voiceInputTapMode = false;
  let voiceInputLocked = false;
  let voiceInputGestureOrigin = null;
  let voiceInputNormalizeAfterStop = false;
  let voiceInputPointerId = null;
  let voiceInputSuppressClickUntil = 0;
  let voiceInputIgnorePairedTouchUntil = 0;
  let voiceInputIgnoredTouchContact = false;
  let voicePreviewObjectUrl = "";
  let voicePreviewPending = false;
  let signOutConfirmOpen = false;
  let pendingDocumentDelete = null;
  let attachmentSourceOpen = false;
  let datePickerOpen = false;
  let datePickerValue = "";
  let rhidAttendanceReportOpen = false;
  let rhidAttendanceReportDate = "";
  let rhidAttendanceReportMessageId = "";
  let rhidAttendanceReportBusy = false;
  let rhidAttendanceReportProgress = null;
  let rhidAttendanceReportDirectToday = false;
  let rhidAttendanceReportError = "";
  let rhidAttendanceMonthError = "";
  let rhidAttendanceMonth = "";
  let rhidAttendanceMonthLoading = false;
  let rhidAttendanceMonthKnown = false;
  let rhidAttendanceMonthPresentDates = [];
  let rhidAttendanceMonthIrregularCounts = {};
  let rhidAttendanceMonthOutOfRangeCounts = {};
  let rhidAttendanceAdjustment = null;
  let rhidAttendanceAdjustmentSequence = 0;
  let rhidRefresh = { busy: false, message: "", error: false };
  let pendingDateSeparatorDeletion = null;
  let pendingDocumentSeparatorDeletion = null;
  let signaturePadOpen = false;
  let signaturePadTargetFileId = "";
  let signaturePadError = "";
  let signaturePadCommit = null;
  let signaturePadOrientation = null;
  // SIGNATURE_GESTURE_LOCK_START: signature-pad-gesture-state
  let signaturePadStrokes = [];
  let signaturePadCurrentStroke = null;
  let signaturePadPointerId = null;
  let signaturePadPointerType = null;
  let signaturePadTouchIdentifier = null;
  let signaturePadAnchorPoint = null;
  let signaturePadMoveFamily = null;
  let signaturePadListenersTarget = null;
  let signaturePadListenersCleanup = null;
  // SIGNATURE_GESTURE_LOCK_END: signature-pad-gesture-state
  let signaturePlacementRuntime = null;
  let signaturePlacementRuntimeKey = "";
  let signaturePlacementSelection = null;
  let signaturePlacementScale = 0.5;
  let signaturePlacementStampBlob = null;
  let signaturePlacementStampPoint = null;
  let signaturePlacementStampKey = "";
  let signaturePlacementClosedKey = "";
  let fileDragDepth = 0;
  let fileDropZone = null;

  function voiceInputEnabled(state = lastState) {
    const messages = Array.isArray(state?.messages) ? state.messages : [];
    const visibleMessages = messages;
    const latestAssistantMessage = [...visibleMessages].reverse()
      .find(message => message?.role !== "user" && (message?.type === "poll" || message?.type === "text"));
    return state?.sessionStatus === "authenticated"
      && shouldShowVoiceInput(state, latestAssistantMessage, visibleMessages, databaseFilterForView(visibleMessages), isGeneratedDocumentSignatureChoice(state));
  }

  function normalizeVoiceDraft() {
    if (!voiceInputEnabled()) return;
    const draft = composerControls.draft?.value || "";
    const technicalText = normalizeConstructionDiaryText(draft);
    if (technicalText && technicalText !== draft) {
      composerControls.draft.value = technicalText;
      resizeDraft(composerControls.draft);
      syncComposerInset();
      emit({ type: "draft-changed", value: technicalText });
    }
  }

  function formatVoiceDuration(elapsedMs) {
    const totalSeconds = Math.max(0, Math.floor(Number(elapsedMs || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return hours ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function clearVoicePreview() {
    const audio = composerControls.voicePreview;
    const wasVisible = Boolean(audio && !audio.hidden);
    if (audio) {
      if (voicePreviewObjectUrl || audio.getAttribute("src")) {
        try { audio.pause?.(); } catch { /* noop */ }
      }
      audio.removeAttribute("src");
      audio.hidden = true;
    }
    if (voicePreviewObjectUrl) {
      const URLApi = root.ownerDocument?.defaultView?.URL || globalThis.URL;
      try { URLApi?.revokeObjectURL?.(voicePreviewObjectUrl); } catch { /* best effort */ }
      voicePreviewObjectUrl = "";
    }
    voicePreviewPending = false;
    if (wasVisible) syncComposerInset();
  }

  function prepareVoicePreview(paused, audioCapture) {
    const audio = composerControls.voicePreview;
    if (!paused || !audioCapture) {
      if (voicePreviewObjectUrl || voicePreviewPending) clearVoicePreview();
      return;
    }
    if (!audio || voicePreviewObjectUrl || voicePreviewPending || typeof voiceInput?.getPreviewBlob !== "function") return;
    voicePreviewPending = true;
    voiceInput.getPreviewBlob().then(blob => {
      voicePreviewPending = false;
      if (!voiceInput?.isPaused() || !blob?.size) return;
      const URLApi = root.ownerDocument?.defaultView?.URL || globalThis.URL;
      if (typeof URLApi?.createObjectURL !== "function") return;
      voicePreviewObjectUrl = URLApi.createObjectURL(blob);
      audio.src = voicePreviewObjectUrl;
      audio.hidden = false;
      audio.load?.();
      syncComposerInset();
    }).catch(() => { voicePreviewPending = false; });
  }

  function setVoiceInputButtonState({
    active = false,
    pending = false,
    error = "",
    enabled = voiceInputEnabled(),
    audioCapture = false,
    recording = false,
    paused = false,
    elapsedMs = 0,
    level = 0,
    meterAvailable = false,
  } = {}) {
    const button = composerControls.voiceInput;
    const status = composerControls.voiceStatus;
    if (!button) return;
    const panel = composerControls.voicePanel;
    const panelWasHidden = Boolean(panel?.hidden);
    button.hidden = !enabled;
    button.disabled = composerBusy || !enabled;
    button.classList.toggle("voice-input-button--active", Boolean(active || paused));
    button.setAttribute("aria-pressed", String(Boolean(active)));
    const buttonLabel = pending ? "Cancelar operação do microfone" : voiceInputLocked ? "Gravação travada; use os controles de áudio" : active ? (voiceInputTapMode ? "Toque novamente para parar a transcrição" : "Soltar para parar a transcrição") : paused ? "Gravação pausada; use os controles de áudio" : "Segurar para transcrever áudio";
    button.setAttribute("aria-label", buttonLabel);
    button.title = pending ? "Toque para cancelar ou use Descartar" : voiceInputLocked ? "Gravação travada — você pode soltar o botão" : active ? (voiceInputTapMode ? "Toque novamente para parar a transcrição" : "Solte para parar; deslize para cima para travar") : paused ? "Use os controles para retomar ou transcrever" : "Segure para falar; deslize para cima para travar";
    const icon = button.querySelector("[aria-hidden=\"true\"]");
    if (icon) icon.textContent = active || paused ? "🔴" : "🎙️";
    const showPanel = Boolean(audioCapture && (recording || paused || pending));
    if (panel) panel.hidden = !showPanel;
    if (status) {
      status.hidden = !error && (!active || audioCapture) && (!pending || audioCapture);
      status.textContent = error || (pending ? "Preparando ou transcrevendo o áudio… toque no microfone para cancelar." : active ? (voiceInputLocked ? "Gravação travada — você pode soltar o botão." : voiceInputTapMode ? "Ouvindo… toque novamente para parar." : "Ouvindo… solte para parar ou deslize para cima para travar.") : "");
    }
    if (showPanel) {
      const recordingStatus = composerControls.voiceRecordingStatus;
      const time = composerControls.voiceRecordingTime;
      const pauseButton = composerControls.composer?.querySelector('[data-action="voice-pause"]');
      const resumeButton = composerControls.composer?.querySelector('[data-action="voice-resume"]');
      const finishButton = composerControls.composer?.querySelector('[data-action="voice-finish"]');
      const discardButton = composerControls.composer?.querySelector('[data-action="voice-discard"]');
      if (recordingStatus) recordingStatus.textContent = pending && !recording && !paused
        ? "Transcrevendo áudio…"
        : paused ? "Pausada — pré-escute ou retome" : voiceInputLocked ? "Gravação travada — mãos livres" : "Fale; deslize ↑ para travar ou ← para cancelar";
      if (time) time.textContent = formatVoiceDuration(elapsedMs);
      if (pauseButton) pauseButton.hidden = !recording;
      if (resumeButton) resumeButton.hidden = !paused;
      if (finishButton) finishButton.hidden = !(recording || paused);
      if (discardButton) discardButton.hidden = !(recording || paused || pending);
      const waveform = composerControls.voiceWaveform;
      if (waveform) {
        waveform.setAttribute("aria-label", meterAvailable ? `Nível de áudio recebido: ${Math.round(Math.max(0, Math.min(1, level)) * 100)} por cento` : "Gravação de áudio em andamento");
        const bars = [...waveform.children];
        bars.forEach((bar, index) => {
          const profile = 0.2 + ((index * 7) % 11) / 14;
          const amplitude = meterAvailable ? Math.min(1, Math.max(0.06, Number(level) * profile * 2.2)) : 0.12;
          bar.style.height = `${5 + amplitude * 28}px`;
          bar.classList.toggle("voice-waveform__bar--live", Boolean(recording && meterAvailable && level > 0.05));
        });
      }
    }
    prepareVoicePreview(paused, audioCapture);
    if (panel && panelWasHidden !== panel.hidden) syncComposerInset();
  }

  function setupVoiceInput(state) {
    const enabled = voiceInputEnabled(state);
    if (!enabled) {
      voiceInput?.destroy();
      voiceInput = null;
      clearVoicePreview();
      voiceInputHeld = false;
      voiceInputTapMode = false;
      voiceInputLocked = false;
      voiceInputGestureOrigin = null;
      voiceInputNormalizeAfterStop = false;
      voiceInputPointerId = null;
      setVoiceInputButtonState({ enabled: false });
      return;
    }
    if (!voiceInput) {
      const windowRef = root.ownerDocument?.defaultView || globalThis;
      const navigatorRef = windowRef?.navigator;
      voiceInput = createVoiceInputController({
        getDraft: () => composerControls.draft?.value || "",
        setDraft: value => {
          const draft = composerControls.draft;
          if (draft?.dataset?.diaryActivitiesInput === "true") value = numberDiaryActivityDraft(value).value;
          if (!draft || draft.value === value) return;
          draft.value = value;
          resizeDraft(draft);
          syncComposerInset();
          emit({ type: "draft-changed", value });
        },
        getRecognition: () => windowRef?.SpeechRecognition || windowRef?.webkitSpeechRecognition || null,
        getRecorder: () => windowRef?.MediaRecorder || null,
        getAudioStream: () => windowRef?.navigator?.mediaDevices?.getUserMedia?.call(windowRef.navigator.mediaDevices, { audio: true }),
        getAudioContext: () => windowRef?.AudioContext || windowRef?.webkitAudioContext || null,
        transcribeAudio,
        ensureAudioPermission: ensureMicrophonePermission,
        preferRecorder: typeof transcribeAudio === "function"
          && typeof navigatorRef?.mediaDevices?.getUserMedia === "function",
        onStateChange: stateChange => setVoiceInputButtonState(stateChange),
        onError: error => {
          voiceInputHeld = false;
          voiceInputTapMode = false;
          voiceInputLocked = false;
          voiceInputGestureOrigin = null;
          voiceInputPointerId = null;
          clearVoicePreview();
          const isIOS = isIOSDevice(windowRef?.navigator);
          const permissionDenied = /permiss[aã]o|permission|not.allowed|denied|microfone.*bloqueado/i.test(String(error || ""));
          const message = isIOS && permissionDenied
            ? "O iOS não autorizou o Energético a usar o microfone. No iPhone ou iPad, abra Ajustes > Apps > Energético > Microfone e permita o acesso; depois toque novamente no microfone."
            : error;
          setVoiceInputButtonState({ error: message });
        },
        onSessionEnd: () => {
          voiceInputHeld = false;
          voiceInputTapMode = false;
          voiceInputLocked = false;
          voiceInputGestureOrigin = null;
          voiceInputPointerId = null;
          if (voiceInput) setVoiceInputButtonState({ ...voiceInput.getState() });
          if (!voiceInputNormalizeAfterStop) return;
          voiceInputNormalizeAfterStop = false;
          normalizeVoiceDraft();
        },
      });
    }
    setVoiceInputButtonState({ ...voiceInput.getState(), enabled });
  }

  function voiceInputButtonAt(event) {
    return event?.target?.closest?.('[data-role="voice-input"]') || null;
  }

  function cancelPendingVoiceInput(event) {
    if (!voiceInput?.isPending()) return false;
    event?.preventDefault?.();
    voiceInputHeld = false;
    voiceInputTapMode = false;
    voiceInputLocked = false;
    voiceInputGestureOrigin = null;
    voiceInputNormalizeAfterStop = false;
    voiceInputPointerId = null;
    voiceInputSuppressClickUntil = event?.type === "click" ? 0 : Date.now() + 750;
    clearVoicePreview();
    voiceInput.cancel();
    return true;
  }

  function startVoiceInput(event) {
    const button = voiceInputButtonAt(event);
    if (!button || button.disabled || !voiceInputEnabled()) return false;
    if (voiceInputHeld) return false;
    if (voiceInputLocked) return false;
    if (cancelPendingVoiceInput(event)) return true;
    event.preventDefault?.();
    voiceInputNormalizeAfterStop = false;
    if (!voiceInput?.isActive()) voiceInputTapMode = false;
    voiceInputHeld = true;
    voiceInputPointerId = event.pointerId ?? null;
    const point = voiceInputEventPoint(event);
    voiceInputGestureOrigin = point;
    voiceInputLocked = false;
    try { button.setPointerCapture?.(event.pointerId); } catch { /* opcional no WebView */ }
    voiceInput?.start();
    return true;
  }

  function voiceInputEventPoint(event) {
    const touch = /^touch/i.test(String(event?.type || ""))
      ? event?.changedTouches?.[0] || event?.touches?.[0]
      : null;
    const source = touch || event;
    const x = Number(source?.clientX);
    const y = Number(source?.clientY);
    return Number.isFinite(y) ? { x: Number.isFinite(x) ? x : 0, y } : null;
  }

  function finishVoiceInput(event) {
    if (!voiceInput || (!voiceInput.isActive() && !voiceInput.isPaused() && !voiceInput.isPending())) return false;
    event?.preventDefault?.();
    voiceInputHeld = false;
    voiceInputLocked = false;
    voiceInputGestureOrigin = null;
    voiceInputPointerId = null;
    voiceInputTapMode = false;
    voiceInputNormalizeAfterStop = true;
    const stopped = voiceInput.stop();
    if (stopped && typeof stopped.then === "function") {
      stopped.then(() => {
        if (!voiceInputNormalizeAfterStop) return;
        voiceInputNormalizeAfterStop = false;
        normalizeVoiceDraft();
      }).catch(() => { voiceInputNormalizeAfterStop = false; });
    } else if (!stopped && !voiceInput.isPending()) {
      voiceInputNormalizeAfterStop = false;
    }
    return true;
  }

  function discardVoiceInput(event) {
    if (!voiceInput) return false;
    event?.preventDefault?.();
    voiceInputHeld = false;
    voiceInputLocked = false;
    voiceInputGestureOrigin = null;
    voiceInputNormalizeAfterStop = false;
    voiceInputTapMode = false;
    voiceInputPointerId = null;
    clearVoicePreview();
    const discarded = voiceInput.cancel();
    setVoiceInputButtonState({ ...voiceInput.getState() });
    return discarded;
  }

  function stopVoiceInput(event) {
    if (!voiceInputHeld) return false;
    if (voiceInputPointerId != null && event?.pointerId != null && voiceInputPointerId !== event.pointerId) return false;
    event?.preventDefault?.();
    voiceInputHeld = false;
    voiceInputPointerId = null;
    voiceInputGestureOrigin = null;
    if (voiceInputLocked) {
      setVoiceInputButtonState({ ...voiceInput.getState() });
      return true;
    }
    // Permission prompts and getUserMedia can outlive a quick tap. Keep the
    // session alive and switch to explicit tap-to-stop mode once capture starts.
    if (!voiceInput?.isActive() && voiceInput?.isPending()) {
      voiceInputTapMode = true;
      setVoiceInputButtonState({ ...voiceInput.getState() });
      return true;
    }
    return finishVoiceInput(event);
  }

  function voicePointerMove(event) {
    if (!voiceInputHeld || voiceInputLocked || !voiceInputGestureOrigin) return;
    if (voiceInputPointerId != null && event?.pointerId != null && voiceInputPointerId !== event.pointerId) return;
    const point = voiceInputEventPoint(event);
    if (!point) return;
    const deltaX = point.x - voiceInputGestureOrigin.x;
    const deltaY = point.y - voiceInputGestureOrigin.y;
    if (deltaX <= -80 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
      event.preventDefault?.();
      cancelVoiceInputFromGesture();
      return;
    }
    if (deltaY <= -64 && Math.abs(deltaY) > Math.abs(deltaX) * 1.15) {
      event.preventDefault?.();
      voiceInputLocked = true;
      voiceInputTapMode = false;
      setVoiceInputButtonState({ ...voiceInput.getState() });
    }
  }

  function voiceTouchMove(event) {
    if (!voiceInputHeld) return;
    voicePointerMove(event);
  }

  function toggleVoiceInputPause(event) {
    event?.preventDefault?.();
    if (voiceInput?.isPaused()) {
      voiceInput.resume();
      return;
    }
    voiceInput?.pause();
  }

  function cancelVoiceInputFromGesture() {
    if (!voiceInputHeld) return;
    voiceInputHeld = false;
    voiceInputLocked = false;
    voiceInputGestureOrigin = null;
    voiceInputNormalizeAfterStop = false;
    voiceInputPointerId = null;
    voiceInputSuppressClickUntil = Date.now() + 750;
    clearVoicePreview();
    voiceInput?.cancel();
  }

  function voicePointerDown(event) {
    if (event?.type === "touchstart" && Date.now() <= voiceInputIgnorePairedTouchUntil) {
      voiceInputIgnoredTouchContact = true;
      return;
    }
    if (event?.type === "pointerdown" && voiceInputButtonAt(event)) {
      // iOS may emit both pointer and touch events for one physical contact.
      voiceInputIgnorePairedTouchUntil = Date.now() + 150;
    }
    if (voiceInputButtonAt(event)) voiceInputSuppressClickUntil = 0;
    startVoiceInput(event);
  }

  function voicePointerUp(event) {
    if (event?.type === "touchend" && voiceInputIgnoredTouchContact) {
      voiceInputIgnoredTouchContact = false;
      if (voiceInputHeld) stopVoiceInput(event);
      return;
    }
    if (voiceInputHeld && voiceInputButtonAt(event)) {
      voiceInputSuppressClickUntil = Date.now() + 750;
    }
    stopVoiceInput(event);
  }

  function voicePointerCancel(event) {
    if (event?.type === "touchcancel" && voiceInputIgnoredTouchContact) {
      voiceInputIgnoredTouchContact = false;
      if (!voiceInputHeld) return;
    }
    if (!voiceInputHeld) return;
    if (voiceInputPointerId != null && event?.pointerId != null && voiceInputPointerId !== event.pointerId) return;
    event?.preventDefault?.();
    voiceInputHeld = false;
    voiceInputTapMode = false;
    voiceInputLocked = false;
    voiceInputGestureOrigin = null;
    voiceInputNormalizeAfterStop = false;
    voiceInputPointerId = null;
    voiceInputSuppressClickUntil = Date.now() + 750;
    voiceInput?.cancel();
  }

  function voiceKeyDown(event) {
    const button = voiceInputButtonAt(event);
    if (!button || button.disabled || (event.key !== " " && event.key !== "Enter") || event.repeat) return;
    event.preventDefault?.();
    voiceInputSuppressClickUntil = 0;
    startVoiceInput(event);
  }

  function voiceKeyUp(event) {
    const button = voiceInputButtonAt(event);
    if (!button || (event.key !== " " && event.key !== "Enter")) return;
    if (voiceInputHeld) voiceInputSuppressClickUntil = Date.now() + 750;
    stopVoiceInput(event);
  }

  function isFileDrag(event) {
    return Array.from(event?.dataTransfer?.types || [])
      .some(type => String(type).toLowerCase() === "files");
  }

  function droppedFiles(dataTransfer) {
    const items = Array.from(dataTransfer?.items || []).filter(item => item?.kind === "file");
    if (items.length) {
      const files = [];
      let inspectedItem = false;
      for (const item of items) {
        const entry = item.webkitGetAsEntry?.();
        if (entry?.isDirectory) {
          inspectedItem = true;
          continue;
        }
        const file = item.getAsFile?.();
        if (file?.name) {
          inspectedItem = true;
          files.push(file);
        }
      }
      if (inspectedItem) return files;
    }
    return Array.from(dataTransfer?.files || []).filter(file => file?.name);
  }

  function hideFileDropZone() {
    fileDropZone?.remove?.();
    fileDropZone = null;
  }

  function showFileDropZone() {
    if (lastState?.sessionStatus !== "authenticated") return;
    if (fileDropZone?.isConnected) return;
    const shell = composerControls.shell || root.querySelector?.(".chat-shell");
    if (!shell) return;
    const zone = root.ownerDocument.createElement("div");
    zone.className = "chat-file-drop-zone";
    zone.dataset.fileDropZone = "";
    zone.setAttribute("role", "status");
    zone.setAttribute("aria-live", "polite");
    zone.innerHTML = `
      <div class="chat-file-drop-zone__content">
        <span class="chat-file-drop-zone__icon" aria-hidden="true">📎</span>
        <strong>Solte os arquivos aqui para anexar</strong>
        <small>Você pode soltar vários arquivos de uma vez.</small>
      </div>`;
    shell.append(zone);
    fileDropZone = zone;
  }

  function fileDragEnter(event) {
    if (!isFileDrag(event) || lastState?.sessionStatus !== "authenticated") return;
    event.preventDefault?.();
    fileDragDepth += 1;
    showFileDropZone();
  }

  function fileDragOver(event) {
    if (!isFileDrag(event) || lastState?.sessionStatus !== "authenticated") return;
    event.preventDefault?.();
    try {
      event.dataTransfer.dropEffect = "copy";
    } catch {}
    showFileDropZone();
  }

  function fileDragLeave(event) {
    if (!fileDragDepth) return;
    event.preventDefault?.();
    fileDragDepth = Math.max(0, fileDragDepth - 1);
    if (!fileDragDepth) hideFileDropZone();
  }

  function fileDrop(event) {
    if (!isFileDrag(event) || lastState?.sessionStatus !== "authenticated") return;
    event.preventDefault?.();
    fileDragDepth = 0;
    hideFileDropZone();
    const files = droppedFiles(event.dataTransfer);
    if (files.length) emit({ type: "files-dropped", files });
  }

  function pastedImages(event) {
    const draft = event?.target?.closest?.('[data-role="draft"]');
    if (!draft || lastState?.sessionStatus !== "authenticated") return;
    const clipboard = event.clipboardData;
    if (!clipboard) return;

    const items = Array.from(clipboard.items || []);
    const filesFromItems = items
      .filter(item => item?.kind === "file" && String(item.type || "").toLowerCase().startsWith("image/"))
      .map(item => item.getAsFile?.())
      .filter(file => file && String(file.type || "").toLowerCase().startsWith("image/"));
    const files = filesFromItems.length
      ? filesFromItems
      : Array.from(clipboard.files || []).filter(file => String(file?.type || "").toLowerCase().startsWith("image/"));
    if (!files.length) return;

    event.preventDefault?.();
    const FileConstructor = root.ownerDocument?.defaultView?.File || globalThis.File;
    const namedFiles = files.map((file, index) => {
      if (String(file.name || "").trim()) return file;
      const mime = String(file.type || "").toLowerCase();
      const extension = mime === "image/jpeg" ? "jpg" : mime.split("/")[1]?.replace("+xml", "") || "png";
      return typeof FileConstructor === "function"
        ? new FileConstructor([file], `imagem-colada-${Date.now()}-${index + 1}.${extension}`, {
          type: file.type || "image/png",
          lastModified: file.lastModified || Date.now(),
        })
        : file;
    });
    emit({ type: "files-dropped", files: namedFiles });
  }

  // SIGNATURE_GESTURE_LOCK_START: signature-pad-rendering
  function drawSignatureStrokes(canvas) {
    const context = canvas?.getContext?.("2d");
    if (!context) return null;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (signaturePadStrokes.length) canvas.dataset.ink = "true";
    else delete canvas.dataset.ink;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#102f3b";
    context.fillStyle = "#102f3b";
    context.lineWidth = Math.max(5, canvas.width / 125);
    for (const stroke of signaturePadStrokes) {
      if (!stroke?.length) continue;
      if (stroke.length === 1) {
        context.beginPath();
        context.arc(stroke[0].x * canvas.width, stroke[0].y * canvas.height, context.lineWidth / 2, 0, Math.PI * 2);
        context.fill();
        continue;
      }
      context.beginPath();
      context.moveTo(stroke[0].x * canvas.width, stroke[0].y * canvas.height);
      for (const point of stroke.slice(1)) context.lineTo(point.x * canvas.width, point.y * canvas.height);
      context.stroke();
    }
    return context;
  }
  // SIGNATURE_GESTURE_LOCK_END: signature-pad-rendering

  // SIGNATURE_GESTURE_LOCK_START: signature-pad-event-arbitration
  function setupSignaturePad() {
    const canvas = root.querySelector?.('[data-role="signature-pad"]');
    if (!canvas) return;
    resizeSignatureCanvasToDisplay(canvas);
    const context = drawSignatureStrokes(canvas);
    if (!context || canvas.dataset.bound === "true") return;
    canvas.dataset.bound = "true";

    // Pointer capture keeps receiving movement when the finger briefly goes
    // outside the canvas. A touch pointerleave must not finish the stroke:
    // iOS can emit it with buttons=0 while a touch is still down, which used
    // to leave gaps in signatures drawn across the middle or near the edges.
    const pointerKey = event => {
      if (event?.pointerId != null) return `pointer:${event.pointerId}`;
      if (String(event?.type || "").startsWith("touch")) {
        const touch = event.changedTouches?.[0] || event.touches?.[0];
        if (touch?.identifier != null) return `touch:${touch.identifier}`;
        return "touch";
      }
      return "mouse";
    };
    const pointerType = event => {
      if (event?.pointerType) return String(event.pointerType).toLowerCase();
      if (/^touch/i.test(String(event?.type || ""))) return "touch";
      return "mouse";
    };
    const touchIdentifier = event => {
      const touch = event?.changedTouches?.[0] || event?.touches?.[0];
      return touch?.identifier != null ? touch.identifier : null;
    };
    const eventTouches = (event, property) => Array.from(event?.[property] || []);
    const nearestTouch = (touches, anchor) => {
      if (!touches.length) return null;
      if (!anchor || !Number.isFinite(anchor.clientX) || !Number.isFinite(anchor.clientY)) {
        return touches.length === 1 ? touches[0] : null;
      }
      return touches.reduce((nearest, touch) => {
        const distance = ((Number(touch?.clientX) || 0) - anchor.clientX) ** 2
          + ((Number(touch?.clientY) || 0) - anchor.clientY) ** 2;
        return !nearest || distance < nearest.distance ? { touch, distance } : nearest;
      }, null)?.touch || null;
    };
    const contactWasReleased = event => {
      // WebKit on iPhone may report buttons=0 for an active touch pointer.
      // That flag is reliable for mouse/pen, but not for finger contact.
      if (event?.pointerId != null
        && pointerType(event) !== "touch"
        && event?.buttons === 0) return true;
      const touchCount = Number(event?.touches?.length);
      return /^touchmove$/i.test(String(event?.type || ""))
        && Number.isFinite(touchCount)
        && touchCount === 0;
    };
    const matchesPointer = event => {
      if (signaturePadPointerId == null || pointerKey(event) === signaturePadPointerId) return true;
      // iOS WebViews can dispatch pointerdown and then deliver the rest of a
      // vertical stroke as touchmove/touchend — or do the reverse and start
      // with touchstart before continuing with pointermove. Both event
      // families represent the same primary finger in WKWebView.
      if (signaturePadPointerType !== "touch" || pointerType(event) !== "touch") return false;
      if (event?.pointerId != null) return event?.isPrimary !== false;
      const activeTouches = eventTouches(event, "touches");
      const changedTouches = eventTouches(event, "changedTouches");
      if (signaturePadTouchIdentifier == null) {
        const eventType = String(event?.type || "");
        const changedIds = new Set(changedTouches.map(touch => touch?.identifier));
        const existingTouches = /^touchstart$/i.test(eventType)
          ? activeTouches.filter(touch => !changedIds.has(touch?.identifier))
          : activeTouches;
        const candidates = /^touch(?:end|cancel)$/i.test(eventType)
          ? [...changedTouches, ...activeTouches]
          : existingTouches;
        const candidate = nearestTouch(candidates, signaturePadAnchorPoint)
          || (activeTouches.length === 0 && changedTouches.length === 1 ? changedTouches[0] : null);
        if (candidate?.identifier != null) signaturePadTouchIdentifier = candidate.identifier;
      }
      if (signaturePadTouchIdentifier == null) return false;
      if (changedTouches.length) {
        return changedTouches.some(touch => touch?.identifier === signaturePadTouchIdentifier);
      }
      return activeTouches.some(touch => touch?.identifier === signaturePadTouchIdentifier);
    };
    const removeDocumentListeners = () => {
      const target = signaturePadListenersTarget;
      if (!target) return;
      target.removeEventListener?.("pointermove", move);
      target.removeEventListener?.("pointerup", stop);
      target.removeEventListener?.("pointercancel", stop);
      target.removeEventListener?.("touchmove", move);
      target.removeEventListener?.("touchend", stop);
      target.removeEventListener?.("touchcancel", stop);
      target.removeEventListener?.("mousemove", move);
      target.removeEventListener?.("mouseup", stop);
      signaturePadListenersTarget = null;
      if (signaturePadListenersCleanup === removeDocumentListeners) signaturePadListenersCleanup = null;
    };
    const addDocumentListeners = () => {
      const target = canvas.ownerDocument;
      if (!target?.addEventListener || signaturePadListenersTarget === target) return;
      removeDocumentListeners();
      target.addEventListener("pointermove", move, { passive: false });
      target.addEventListener("pointerup", stop);
      target.addEventListener("pointercancel", stop);
      target.addEventListener("touchmove", move, { passive: false });
      target.addEventListener("touchend", stop, { passive: false });
      target.addEventListener("touchcancel", stop, { passive: false });
      target.addEventListener("mousemove", move, { passive: false });
      target.addEventListener("mouseup", stop);
      signaturePadListenersTarget = target;
      signaturePadListenersCleanup = removeDocumentListeners;
    };
    const stop = event => {
      const samePointer = matchesPointer(event);
      if (signaturePadCurrentStroke && samePointer) {
        if (event?.pointerId != null) {
          try { canvas.releasePointerCapture?.(event.pointerId); } catch { /* optional */ }
        }
        signaturePadCurrentStroke = null;
        signaturePadPointerId = null;
        signaturePadPointerType = null;
        signaturePadTouchIdentifier = null;
        signaturePadAnchorPoint = null;
        signaturePadMoveFamily = null;
        removeDocumentListeners();
      }
    };
    const begin = event => {
      const type = pointerType(event);
      const identifier = touchIdentifier(event);
      // Ignore secondary fingers/pointers so a second touch cannot replace
      // the active stroke halfway through a signature.
      if (event?.isPrimary === false) return;
      if (signaturePadCurrentStroke) {
        // Bind the fallback touch only when it is the sole active finger.
        // matchesPointer intentionally rejects a secondary touchstart.
        matchesPointer(event);
        return;
      }
      const isMouse = event?.pointerType === "mouse" || (!event?.pointerType && event?.button != null);
      if (isMouse && event.button !== 0) return;
      event.preventDefault?.();
      const startPoint = signaturePointFromEvent(canvas, event);
      if (!startPoint) return;
      signaturePadPointerId = pointerKey(event);
      signaturePadPointerType = type;
      signaturePadTouchIdentifier = type === "touch" ? identifier : null;
      const source = event?.changedTouches?.[0] || event?.touches?.[0] || event;
      signaturePadAnchorPoint = {
        clientX: Number(source?.clientX),
        clientY: Number(source?.clientY),
      };
      signaturePadMoveFamily = null;
      signaturePadCurrentStroke = [startPoint];
      signaturePadStrokes.push(signaturePadCurrentStroke);
      canvas.dataset.ink = "true";
      if (event?.pointerId != null) {
        try { canvas.setPointerCapture?.(event.pointerId); } catch { /* optional */ }
      }
      addDocumentListeners();
      // Draw a dot immediately. A short tap or a first move that iOS
      // coalesces still produces visible ink and remains part of the export.
      drawSignatureStrokes(canvas);
    };
    const move = event => {
      if (!signaturePadCurrentStroke || !matchesPointer(event)) return;
      if (contactWasReleased(event)) {
        stop(event);
        return;
      }
      event.preventDefault?.();
      const nextPoint = signaturePointFromEvent(canvas, event, signaturePadTouchIdentifier);
      // A troca pointer -> touch do WKWebView pode começar com um pointermove
      // sem coordenadas. Ele não pode escolher a família do traço porque o
      // touchmove válido seguinte é justamente o que carrega o movimento.
      if (!nextPoint) return;
      const previousPoint = signaturePadCurrentStroke.at(-1);
      const rect = canvas.getBoundingClientRect?.() || {};
      const movedPixels = previousPoint
        ? Math.hypot(
          (nextPoint.x - previousPoint.x) * (Number(rect.width) || 1),
          (nextPoint.y - previousPoint.y) * (Number(rect.height) || 1),
        )
        : Infinity;
      if (movedPixels < 0.5) return;

      /*
       * CODEX: NÃO EDITE NEM "SIMPLIFIQUE" NOVAMENTE ESTE BLOCO DE GESTOS.
       * O próprio Codex já fez uma correção incorreta aqui: travou a família
       * antes de existir um ponto válido e voltou a quebrar traços iniciados
       * para cima no iPhone. A família só pode ser fixada após movimento real;
       * isso também impede que eventos duplicados recriem os feixes aleatórios.
       */
      // Some iOS WebViews emit both PointerEvent and TouchEvent updates for
      // the same finger. Lock the stroke to whichever family produces the
      // first real move so duplicate coordinates cannot fan out into rays.
      const eventType = String(event?.type || "").toLowerCase();
      const moveFamily = eventType.startsWith("touch")
        ? "touch"
        : eventType.startsWith("pointer") ? "pointer" : "mouse";
      if (signaturePadMoveFamily && signaturePadMoveFamily !== moveFamily) return;
      signaturePadMoveFamily ||= moveFamily;
      signaturePadCurrentStroke.push(nextPoint);
      drawSignatureStrokes(canvas);
    };
    const view = canvas.ownerDocument?.defaultView;
    const supportsPointerEvents = Boolean(view?.PointerEvent || globalThis.PointerEvent);
    if (supportsPointerEvents) {
      canvas.addEventListener("pointerdown", begin, { passive: false });
      canvas.addEventListener("lostpointercapture", event => {
        // WebKit may report a lost capture while a finger is still pressed,
        // especially when the stroke travels upward. Keep the stroke active
        // and let pointerup/touchend finish it; mouse capture loss is safe to
        // finish only after its button is released.
        const touchPointer = event?.pointerType === "touch"
          || String(signaturePadPointerId || "").startsWith("touch:");
        if (!touchPointer && event?.buttons === 0) stop(event);
      });
      canvas.addEventListener("pointerleave", event => {
        // Mouse pointers do not have capture on every older WebView. Touch
        // pointers intentionally stay active here; pointerleave is not a
        // reliable end-of-contact signal on iOS.
        if (event.pointerType === "mouse" && event.buttons === 0) stop(event);
      });
    }
    // Keep only the start fallbacks on the canvas. Once a stroke starts, all
    // movement/end events are handled by the document listeners above. If
    // they were also attached to the canvas, a normal bubbling event would be
    // processed twice; after a re-render that could combine with an old
    // document listener and create the phantom rays seen on tablets.
    canvas.addEventListener("touchstart", begin, { passive: false });
    canvas.addEventListener("mousedown", begin);
    // A foreground refresh can replace the canvas while a finger is still
    // down. Rebind the active stroke to the new canvas after its old document
    // listeners were removed by updateShell.
    if (signaturePadCurrentStroke) addDocumentListeners();
  }
  // SIGNATURE_GESTURE_LOCK_END: signature-pad-event-arbitration

  // SIGNATURE_GESTURE_LOCK_START: signature-pad-lifecycle
  function clearSignaturePad() {
    signaturePadListenersCleanup?.();
    signaturePadStrokes = [];
    signaturePadCurrentStroke = null;
    signaturePadPointerId = null;
    signaturePadPointerType = null;
    signaturePadTouchIdentifier = null;
    signaturePadAnchorPoint = null;
    signaturePadMoveFamily = null;
    signaturePadError = "";
    const canvas = root.querySelector?.('[data-role="signature-pad"]');
    if (canvas) {
      delete canvas.dataset.ink;
      drawSignatureStrokes(canvas);
    }
  }

  function pauseSignaturePad() {
    signaturePadListenersCleanup?.();
    signaturePadCurrentStroke = null;
    signaturePadPointerId = null;
    signaturePadPointerType = null;
    signaturePadTouchIdentifier = null;
    signaturePadAnchorPoint = null;
    signaturePadMoveFamily = null;
  }
  function openSignaturePad(fileId = "") {
    if (signaturePadOpen) return false;
    signaturePadOpen = true;
    signaturePadTargetFileId = String(fileId || "").trim();
    signaturePadError = "";
    signaturePadStrokes = [];
    signaturePadCurrentStroke = null;
    signaturePadPointerId = null;
    signaturePadPointerType = null;
    signaturePadTouchIdentifier = null;
    signaturePadAnchorPoint = null;
    signaturePadMoveFamily = null;
    if (lastState) {
      const state = lastState;
      lastState = null;
      render(state);
    }
    globalThis.setTimeout?.(() => {
      setupSignaturePad();
      root.querySelector('[data-role="signature-pad"]')?.focus?.();
    }, 0);
    return true;
  }
  // SIGNATURE_GESTURE_LOCK_END: signature-pad-lifecycle

  // SIGNATURE_GESTURE_LOCK_START: signature-placement-mount
  function closeSignaturePlacement(eventType = "signature-placement-close") {
    const placement = lastState?.signaturePlacement;
    if (!placement?.key) return;
    signaturePlacementClosedKey = placement.key;
    signaturePlacementRuntime?.destroy();
    signaturePlacementRuntime = null;
    // Keep the key while the VM finishes loading the PDF. Clearing it here
    // makes the next render treat the same placement as a new one and opens
    // the viewer again instead of returning to the previous chat screen.
    signaturePlacementRuntimeKey = placement.key;
    if (lastState) {
      const state = lastState;
      lastState = null;
      render(state);
    }
    emit({ type: eventType });
  }

  function openSignaturePlacement() {
    signaturePlacementClosedKey = "";
    if (lastState) {
      const state = lastState;
      lastState = null;
      render(state);
    }
  }

  function setupSignaturePlacement(placement) {
    const container = root.querySelector?.('[data-role="signature-placement-document"]');
    if (!container || placement?.status !== "ready" || placement.open === false) return;
    if (signaturePlacementRuntimeKey === placement.key && signaturePlacementRuntime) {
      // The chat shell can be rebuilt by an unrelated VM update while the
      // same document remains active. In that case the old runtime points to
      // a detached container and the new one would stay empty forever.
      if (container.querySelector?.('[data-role="signature-placement-pdf"]')
        || container.querySelector?.('.signature-placement-pdf')) return;
      signaturePlacementRuntime.destroy?.();
      signaturePlacementRuntime = null;
      signaturePlacementRuntimeKey = "";
    }
    signaturePlacementRuntime?.destroy();
    signaturePlacementRuntime = null;
    const nextPlacementKey = placement.key || "";
    try {
      signaturePlacementRuntime = createSignaturePlacement({
        documentBlob: placement.document?.blob,
        signatureBlob: placement.signature?.blob,
        container,
        documentRef: root.ownerDocument,
        selection: signaturePlacementSelection,
        signerName: placement.signerName,
        signedAt: placement.signedAt,
        onPoint: point => {
          signaturePlacementSelection = {
            ...point,
            scale: signaturePlacementScale,
          };
          // Keep the mounted PDF viewer in place while the user taps or
          // drags. Re-rendering the whole chat here detaches the canvas and
          // made the document disappear immediately after a click.
          const confirm = root.querySelector?.('[data-action="signature-placement-confirm"]');
          if (confirm) confirm.disabled = composerBusy || !point;
        },
        onScale: scale => {
          signaturePlacementScale = scale;
          if (signaturePlacementSelection) signaturePlacementSelection = { ...signaturePlacementSelection, scale };
          const label = root.querySelector?.('[data-role="signature-placement-scale"]');
          if (label) label.textContent = `${Math.round(scale * 100)}%`;
        },
      });
      signaturePlacementRuntimeKey = nextPlacementKey;
      signaturePlacementRuntime.ready.catch(() => {});
    } catch {
      // Do not mark a failed mount as complete. A transient PDF.js/canvas
      // failure can then be retried by the next render without requiring the
      // user to close and reopen the viewer.
      signaturePlacementRuntimeKey = "";
      // The controller has already validated the blobs; a browser without
      // canvas/PDF support simply leaves the explanatory panel in place.
    }
  }
  // SIGNATURE_GESTURE_LOCK_END: signature-placement-mount

  function configureSignaturePlacementStamp(placement) {
    const runtime = signaturePlacementRuntime;
    if (!runtime || placement?.status !== "ready" || placement.open === false) return;
    const placementKey = placement.key || "";
    runtime.setStampListener?.({
      onStamp: ({ blob, point }) => {
        signaturePlacementStampBlob = blob;
        signaturePlacementStampPoint = point;
        signaturePlacementStampKey = placementKey;
        const button = root.querySelector?.('[data-action="signature-placement-add-stamp"]');
        if (button) {
          button.disabled = true;
          button.textContent = "✅ ASSINATURA ADICIONADA";
        }
        const confirm = root.querySelector?.('[data-action="signature-placement-confirm"]');
        if (confirm) confirm.textContent = "✅ SUBSTITUIR PDF";
        emit({ type: "signature-placement-stamp", stampBlob: blob, stampPoint: point });
      },
      onStampError: error => {
        const status = root.querySelector?.('[data-role="signature-placement-stamp-status"]');
        if (status) status.textContent = error?.message || "Não foi possível adicionar a assinatura de Bernardo.";
      },
    });
    if (signaturePlacementStampKey === placementKey
      && signaturePlacementStampBlob
      && !runtime.hasStamp?.()) {
      runtime.addBernardoStamp?.({
        blob: signaturePlacementStampBlob,
        point: signaturePlacementStampPoint,
        notify: false,
      }).catch?.(error => {
        const status = root.querySelector?.('[data-role="signature-placement-stamp-status"]');
        if (status) status.textContent = error?.message || "Não foi possível restaurar a assinatura de Bernardo.";
      });
    }
  }

  function signatureFile() {
    const canvas = root.querySelector?.('[data-role="signature-pad"]');
    if (!canvas || !signaturePadStrokes.length) return null;
    const context = canvas.getContext?.("2d");
    if (!context) return null;
    const pixels = context.getImageData?.(0, 0, canvas.width, canvas.height);
    if (!pixels?.data) return null;
    const bounds = normalizeSignaturePixels(pixels.data, canvas.width, canvas.height);
    if (!bounds) return null;
    const { left, top, right, bottom } = bounds;
    context.putImageData?.(pixels, 0, 0);
    const padding = Math.max(12, Math.round(Math.max(right - left, bottom - top) * 0.08));
    const sourceWidth = right - left + 1;
    const sourceHeight = bottom - top + 1;
    const paddedWidth = sourceWidth + padding * 2;
    const paddedHeight = sourceHeight + padding * 2;
    const exportSize = signatureOutputSize(paddedWidth, paddedHeight);
    const output = root.ownerDocument?.createElement?.("canvas") || document.createElement("canvas");
    output.width = exportSize.width;
    output.height = exportSize.height;
    const outputContext = output.getContext?.("2d");
    if (!outputContext) return null;
    outputContext.clearRect(0, 0, output.width, output.height);
    renderSignatureStrokes(outputContext, signaturePadStrokes, {
      sourceWidth: canvas.width,
      sourceHeight: canvas.height,
      scale: exportSize.scale,
      offsetX: left - padding,
      offsetY: top - padding,
      color: "#000000",
    });
    return output;
  }

  function syncSignaturePadOrientation() {
    const dialog = root.querySelector('[data-signature-pad-dialog]');
    if (signaturePadOrientation?.dialog === dialog) return;
    const previous = signaturePadOrientation;
    signaturePadOrientation = null;
    if (dialog) {
      const win = dialog.ownerDocument.defaultView;
      dialog.toggleAttribute("data-iphone", Boolean(win?.navigator.userAgent.includes("iPhone")));
      const native = globalThis.Capacitor?.isNativePlatform?.();
      const binding = reportOrientation.bind(dialog);
      const screenOrientation = win?.screen?.orientation;
      let active = true;
      let browserLocked = false;
      if (!native && screenOrientation?.lock) {
        void screenOrientation.lock("landscape").then(() => {
          if (active) browserLocked = true;
          else if (!signaturePadOrientation) screenOrientation.unlock();
        }).catch(() => {});
      }
      let timer;
      if (native && win?.matchMedia?.("(orientation: portrait)").matches) {
        dialog.dataset.signatureOrienting = "true";
        timer = win.setTimeout(() => delete dialog.dataset.signatureOrienting, 750);
      }
      signaturePadOrientation = { dialog, destroy() {
        active = false;
        if (browserLocked) screenOrientation.unlock();
        if (timer) win.clearTimeout(timer);
        binding.destroy();
      } };
    }
    previous?.destroy();
  }

  function updateSignaturePadStatus(error = "") {
    signaturePadError = error;
    const dialog = root.querySelector('[data-signature-pad-dialog]');
    if (!dialog) return;
    const message = dialog.querySelector('[data-signature-error]');
    message.textContent = error;
    message.hidden = !error;
    const pending = Boolean(signaturePadCommit);
    dialog.toggleAttribute("data-signature-saving", pending);
    dialog.querySelector('[data-action="clear-signature-pad"]').disabled = pending;
    const confirm = dialog.querySelector('[data-action="confirm-signature-pad"]');
    confirm.disabled = pending;
    confirm.textContent = pending ? "Obtendo localização…" : "Usar assinatura";
  }

  async function confirmSignaturePad() {
    if (signaturePadCommit) return;
    const capturedTrace = signatureTrace.snapshot();
    const output = signatureFile();
    if (!output) {
      updateSignaturePadStatus("Desenhe sua assinatura antes de continuar.");
      return;
    }
    const commit = {};
    signaturePadCommit = commit;
    pauseSignaturePad();
    updateSignaturePadStatus();
    let error = "Não foi possível obter a localização. Ative a localização, permita o acesso e tente novamente.";
    try {
      const metadata = await getSignatureLocation();
      if (signaturePadCommit !== commit) return;
      error = "Não foi possível preparar a assinatura. Tente novamente.";
      const blob = await new Promise(resolve => {
        if (typeof output.toBlob === "function") output.toBlob(resolve, "image/png");
        else resolve(null);
      });
      if (signaturePadCommit !== commit) return;
      if (!blob) throw new Error(error);
      const FileCtor = globalThis.File;
      const lastModified = Date.parse(metadata.capturedAt);
      const file = typeof FileCtor === "function"
        ? new FileCtor([blob], locatedSignatureFileName, { type: "image/png", lastModified })
        : Object.assign(blob, { name: locatedSignatureFileName, lastModified });
      const fileId = signaturePadTargetFileId;
      Object.defineProperty(file, "signatureTrace", { value: { ...capturedTrace, ...metadata, version: 2 }, configurable: true });
      signaturePadCommit = null;
      signaturePadListenersCleanup?.();
      signaturePadOpen = false;
      signaturePadTargetFileId = "";
      signaturePadError = "";
      signaturePadStrokes = [];
      signaturePadCurrentStroke = null;
      signaturePadPointerId = null;
      signaturePadPointerType = null;
      signaturePadTouchIdentifier = null;
      signaturePadAnchorPoint = null;
      signaturePadMoveFamily = null;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      emit({ type: "signature-captured", file, ...(fileId ? { fileId } : {}) });
    } catch {
      if (signaturePadCommit !== commit) return;
      signaturePadCommit = null;
      updateSignaturePadStatus(error);
    }
  }

  function onlyDraftChanged(state) {
    if (state.pendingProvisions && pendingProvisionRenderDay !== provisionDateKey()) return false;
    // Searchable polls use the draft as their local query. Rebuild their
    // options as the user types; otherwise only the composer changes.
    if (lastState
      && state.draft !== lastState.draft
      && databaseFilterForView(state.messages || [])) return false;
    return lastState && state.sessionStatus === "authenticated"
      && lastState.sessionStatus === state.sessionStatus
      && lastState.account?.name === state.account?.name
      && lastState.account?.username === state.account?.username
      && lastState.account?.homeAccountId === state.account?.homeAccountId
      && lastState.weeklyRechargeReminders?.Trancid === state.weeklyRechargeReminders?.Trancid
      && lastState.weeklyRechargeReminders?.Swile === state.weeklyRechargeReminders?.Swile
       && (!state.recoveryReference || Boolean(lastState.draft) === Boolean(state.draft))
       && [
         "messages", "attachments", "pendingFiles", "activeText", "activeFlow", "resuming", "diaryAttachmentProgress", "attachmentUploadProgress", "operationProgress", "rhidMascot",
         "responseTransitionPending", "error", "recoveryPreview", "recoveryReference",
         "pendingProvisionMenuAlert", "taxGuidesMenuAlert", "rhidMonthlySigning", "rhidMonthlyPreview", "weeklyPayslipPendingCount", "openTaskCount",
         "contractorMenuAlert",
         "recoveryReferenceCount", "recoveryWarning", "recoveryBlocked", "recoveryUncertain", "signaturePlacement",
         "pendingProvisions", "pendingProvisionOpening", "pendingProvisionSync", "pendingConstructionDiaries", "pendingConstructionDiaryFillingId", "pendingConstructionDiaryError", "pendingNotes", "pendingNoteLaunchOrderId", "pendingProvisionReminderOpen",
         "pendingProvisionReminderError", "pendingProvisionAttachmentRevision",
         "pendingProvisionExpandedPaymentId", "pendingProvisionSettlementPaymentId", "pendingProvisionSettlementProgress",
         "pendingProvisionDateEditPaymentId", "pendingProvisionDateEditValue",
         "pendingProvisionDateEditError", "pendingProvisionDateEditBusy", "pendingProvisionUploadsRevision",
         "pendingProvisionDeletion", "pendingProvisionLink",
       ].every(key => lastState[key] === state[key]);
  }

  function syncRecentDiaryActivities(draft) {
    const section = root.querySelector?.(".chat-diary-recent-activities");
    const buttons = [...(section?.querySelectorAll('[data-action="append-diary-activity"]') || [])];
    if (!buttons.length) return;
    for (const button of buttons) button.hidden = diaryActivityInDraft(draft, button.dataset.value);
    section.hidden = buttons.every(button => button.hidden);
  }

  function syncComposer(state, draftOnly = false) {
    const { draft } = composerControls;
    const diaryActivitiesInput = isDiaryNumberedTextPrompt(state);
    const draftValue = diaryActivitiesInput ? numberDiaryActivityDraft(state.draft).value : state.draft || "";
    if (!composing && draft && draft.value !== draftValue) draft.value = draftValue;
    if (diaryActivitiesInput) syncRecentDiaryActivities(draftValue);
    if (!composing && draft && diaryActivitiesInput && !state.draft) draft.setSelectionRange?.(draftValue.length, draftValue.length);
    if (draft) {
      if (diaryActivitiesInput) draft.dataset.diaryActivitiesInput = "true";
      else delete draft.dataset.diaryActivitiesInput;
      const databaseFilter = databaseFilterForView(state.messages || []);
      const dateInput = !databaseFilter
        && !state.activeText
        && !state.resuming
        && !state.responseTransitionPending
        && isActiveDateQuestion(state.messages || []);
      const documentIdInput = !databaseFilter && !dateInput
        && !state.activeText && !state.resuming && !state.responseTransitionPending
        && isActiveDocumentIdQuestion(state.messages || []);
      if (databaseFilter?.key) draft.dataset.databaseFilterKey = databaseFilter.key;
      else delete draft.dataset.databaseFilterKey;
      if (dateInput) {
        draft.dataset.dateInput = "true";
        draft.setAttribute("inputmode", "numeric");
        draft.setAttribute("maxlength", "10");
      } else if (documentIdInput) {
        delete draft.dataset.dateInput;
        draft.dataset.documentIdInput = "true";
        draft.setAttribute("inputmode", "numeric");
        draft.setAttribute("maxlength", "18");
      } else {
        delete draft.dataset.dateInput;
        delete draft.dataset.documentIdInput;
        draft.removeAttribute("inputmode");
        draft.removeAttribute("maxlength");
      }
      if (!documentIdInput) delete draft.dataset.documentIdInput;
      draft.placeholder = databaseFilter ? (databaseFilter.message?.acceptsCustomText === true ? "Filtre ou digite sua descrição…" : "Digite para filtrar…") : dateInput ? "DD/MM/AAAA" : documentIdInput ? "Digite o CPF ou CNPJ" : "Digite uma mensagem";
    }
    if (draft) draft.disabled = state.recoveryUncertain === true || Boolean(state.pendingProvisionSettlementPaymentId);
    if (!draftOnly) composerBusy = chatInteractionBusy(state, rhidAttendanceReportBusy);
    for (const action of draftOnly ? ["send-text"] : ["send-text", "capture-photo", "pick-files"]) {
      const button = composerControls[action];
      const disabled = composerBusy || (action === "send-text" && (
        (state.pendingFiles || []).length > 0 || !(diaryActivitiesInput ? diaryActivitiesForSubmission(state.draft) : String(state.draft || "").trim())
      ));
      if (button && button.disabled !== disabled) button.disabled = disabled;
    }
    setupVoiceInput(state);
  }

  function updateShell(markup, state, {
    preserveSignaturePad = false,
    preserveSignaturePlacement = false,
  } = {}) {
    clearAttendancePickers();
    const shell = root.querySelector('.chat-shell');
    const composer = shell?.querySelector('[data-chat-form]');
    const preservedOverlays = [];
    const settlementProgress = state.pendingProvisionSettlementPaymentId
      && state.pendingProvisionSettlementPaymentId === lastState?.pendingProvisionSettlementPaymentId
      ? shell?.querySelector('.chat-progress--settlement') : null;
    if (settlementProgress) {
      preservedOverlays.push(settlementProgress);
      if (state.pendingProvisionSettlementProgress !== lastState?.pendingProvisionSettlementProgress) {
        updateLoadingIndicator(settlementProgress.querySelector('.app-loading'), {
          progress: state.pendingProvisionSettlementProgress?.percent ?? 0,
          progressLabel: state.pendingProvisionSettlementProgress?.progressLabel,
        });
      }
    }
    if (preserveSignaturePad) {
      const dialog = shell?.querySelector('[data-signature-pad-dialog]');
      if (dialog) preservedOverlays.push(dialog);
    }
    if (preserveSignaturePlacement) {
      const dialog = shell?.querySelector('[data-signature-placement-dialog]');
      if (dialog) preservedOverlays.push(dialog);
    }
    // The signature UI can be replaced by either branch below during a
    // session update. Detach listeners only when that active UI is actually
    // being replaced; transient VM refreshes must keep its runtime mounted.
    if (signaturePadOpen && !preserveSignaturePad) signaturePadListenersCleanup?.();
    if (!composer || state.sessionStatus !== "authenticated") {
      root.innerHTML = markup;
      composing = false;
      const nextShell = root.querySelector('.chat-shell');
      const nextComposer = nextShell?.querySelector('[data-chat-form]');
      composerControls = {
        shell: nextShell,
        composer: nextComposer,
        draft: root.querySelector('[data-role="draft"]'),
        voiceInput: root.querySelector('[data-role="voice-input"]'),
        voiceStatus: root.querySelector('[data-role="voice-input-status"]'),
        voicePanel: root.querySelector('[data-role="voice-recording-panel"]'),
        voiceRecordingStatus: root.querySelector('[data-role="voice-recording-status"]'),
        voiceRecordingTime: root.querySelector('[data-role="voice-recording-time"]'),
        voiceWaveform: root.querySelector('[data-role="voice-waveform"]'),
        voicePreview: root.querySelector('[data-role="voice-recording-preview"]'),
      };
      for (const action of ["send-text", "capture-photo", "pick-files"]) {
        composerControls[action] = root.querySelector(`[data-action="${action}"]`);
      }
      return;
    }
    composerControls.shell = shell;
    composerControls.composer = composer;
    const template = root.ownerDocument.createElement('template');
    template.innerHTML = markup;
    const nextShell = template.content.querySelector('.chat-shell');
    // Never detach the composer: restoring focus on a new field resets the iOS keyboard.
    for (const child of [...shell.children]) {
      if (child !== composer && !preservedOverlays.includes(child)) child.remove();
    }
    for (const child of [...nextShell.children]) {
      if (child.matches('[data-chat-form]')) continue;
      if (settlementProgress && child.matches('.chat-progress--settlement')) continue;
      if (preserveSignaturePad && child.matches('[data-signature-pad-dialog]')) continue;
      if (preserveSignaturePlacement && child.matches('[data-signature-placement-dialog]')) continue;
      shell.insertBefore(child, composer);
    }
  }

  function emit(command) {
    if (command.type === 'send-text' || command.type === 'date-selected' || command.type === 'finish-flow'
      || (command.type === 'select-reply' && !/^attendance_(?:inline|copy|copy_skip):/.test(String(command.replyId || '')))) {
      attendanceInlineScroll = null;
    }
    handlers.get(command.type)?.forEach(handler => handler(command));
  }

  function rerenderAttendance() {
    if (!lastState) return;
    const state = lastState;
    lastState = null;
    render(state);
  }

  async function confirmAttendanceDeletion() {
    const dialog = attendanceDeletionDialog;
    if (!dialog || dialog.busy) return;
    dialog.busy = true;
    dialog.error = '';
    rerenderAttendance();
    try {
      const remove = [...(handlers.get('delete-attendance') || [])][0];
      if (!remove) throw new Error('A exclusão da presença está indisponível.');
      const { id, date, name, messageId } = dialog;
      await remove({ id, date, name, messageId });
      if (attendanceDeletionDialog !== dialog) return;
      attendanceDeletionDialog = null;
      rerenderAttendance();
      root.querySelector('[data-action="open-attendance-delete"]:enabled')?.focus({ preventScroll: true });
    } catch (error) {
      if (attendanceDeletionDialog !== dialog) return;
      dialog.busy = false;
      dialog.error = String(error?.message || 'Não foi possível deletar a presença. Tente novamente.');
      rerenderAttendance();
    }
  }

  function attendanceIrregularOption(id) {
    const option = attendanceOptions.get(id);
    if (!option || option.disabled) return null;
    const irregularity = attendanceIrregularity(option.rhidBadge);
    return irregularity ? { option, irregularity } : null;
  }

  function openAttendanceIrregularity(id, mode = 'checkbox') {
    const match = attendanceIrregularOption(id);
    if (!match || attendanceIrregularityDialog || attendanceIrregularityPending) return false;
    const pollKey = attendanceSelectionPollKey;
    const showDialog = (error = '') => {
      attendanceIrregularityDialog = {
        id, date: match.irregularity.date, irregularity: match.irregularity,
        label: String(match.option.label || match.option.title || id),
        replyId: draftReplyId(match.option), mode, reason: '', nothingToReport: false, error, readFailed: Boolean(error), busy: false, pollKey,
      };
      rerenderAttendance();
      const focusRole = match.irregularity.completePunches ? 'attendance-irregularity-preset' : 'attendance-irregularity-reason';
      root.querySelector(`[data-role="${focusRole}"]`)?.focus?.();
    };
    const read = [...(handlers.get('attendance-irregularity-read') || [])][0];
    if (!read) { showDialog(); return true; }
    const pending = { id, pollKey };
    attendanceIrregularityPending = pending;
    rerenderAttendance();
    Promise.resolve().then(() => read({ id, date: match.irregularity.date })).then(reason => {
      if (attendanceIrregularityPending !== pending || attendanceSelectionPollKey !== pollKey) return;
      attendanceIrregularityPending = null;
      if (!String(reason ?? '').trim()) { showDialog(); return; }
      if (mode === 'direct') {
        rerenderAttendance();
        emit({ type: 'select-reply', replyId: draftReplyId(match.option), label: String(match.option.label || match.option.title || id) });
      } else {
        attendanceSelectedIds.add(id);
        nextAttendanceIrregularity();
      }
    }).catch(error => {
      if (attendanceIrregularityPending !== pending || attendanceSelectionPollKey !== pollKey) return;
      attendanceIrregularityPending = null;
      showDialog(String(error?.message || 'Não foi possível conferir a justificativa gravada.'));
    });
    return true;
  }

  function nextAttendanceIrregularity() {
    while (attendanceIrregularityQueue.length) {
      const id = attendanceIrregularityQueue.shift();
      if (!attendanceSelectedIds.has(id) && openAttendanceIrregularity(id)) return;
    }
    rerenderAttendance();
  }

  function finishAttendanceIrregularity(dialog, saved) {
    attendanceIrregularityDialog = null;
    if (saved?.presence === 'AUSENTE') {
      attendanceSelectedIds.delete(dialog.id);
      nextAttendanceIrregularity();
    } else if (dialog.mode === 'direct') {
      rerenderAttendance();
      emit({ type: 'select-reply', replyId: dialog.replyId, label: dialog.label });
    } else {
      attendanceSelectedIds.add(dialog.id);
      nextAttendanceIrregularity();
    }
  }

  async function previewAttendanceIrregularityBatch(dialog) {
    const batch = dialog.batch;
    dialog.busy = true;
    batch.previewFailed = false;
    batch.error = '';
    rerenderAttendance();
    try {
      const preview = [...handlers.get('attendance-irregularity-batch-preview')][0];
      batch.count = await preview({ id: dialog.id, date: dialog.date });
      if (attendanceIrregularityDialog !== dialog) return;
      if (!batch.count) {
        finishAttendanceIrregularity(dialog, batch.saved);
        return;
      }
      attendanceIrregularityBatchAsked.add(dialog.date);
    } catch (error) {
      batch.previewFailed = true;
      batch.error = String(error?.message || 'Não foi possível conferir as demais presenças.');
    }
    if (attendanceIrregularityDialog !== dialog) return;
    dialog.busy = false;
    rerenderAttendance();
    root.querySelector('.chat-attendance-irregularity-batch')?.focus({ preventScroll: true });
  }

  async function applyAttendanceIrregularityBatch(dialog) {
    const batch = dialog.batch;
    dialog.busy = true;
    batch.error = '';
    rerenderAttendance();
    try {
      const apply = [...handlers.get('attendance-irregularity-batch-apply')][0];
      const result = await apply({ id: dialog.id, date: dialog.date });
      if (attendanceIrregularityDialog !== dialog) return;
      batch.savedCount += result.savedCount;
      batch.skippedCount += result.skippedCount;
      batch.remaining = result.remaining;
      batch.finished = !batch.remaining.length;
      if (batch.finished && !batch.skippedCount) {
        finishAttendanceIrregularity(dialog, batch.saved);
        return;
      }
    } catch (error) {
      batch.error = String(error?.message || 'Não foi possível aplicar a justificativa.');
    }
    if (attendanceIrregularityDialog !== dialog) return;
    dialog.busy = false;
    rerenderAttendance();
    root.querySelector('.chat-attendance-irregularity-batch')?.focus({ preventScroll: true });
  }

  async function submitAttendanceIrregularity() {
    const dialog = attendanceIrregularityDialog;
    if (!dialog || dialog.busy) return;
    const reason = String(root.querySelector('[data-role="attendance-irregularity-reason"]')?.value || '').trim();
    if (!reason) {
      dialog.error = 'Digite o motivo antes de submeter.';
      rerenderAttendance();
      return;
    }
    if (!dialog.nothingToReport) dialog.reason = reason;
    dialog.error = '';
    const holidayChanges = isAttendanceHolidayReason(reason)
      ? [{ name: 'PRESENCA', label: 'Presença', before: 'PENDENTE', after: 'AUSENTE' },
        { name: 'MOTIVACAO', label: 'Motivação', before: '—', after: 'FERIADO' }] : [];
    if (!await reviewCustomEdit(`Revisar justificativa — ${dialog.label}`, holidayChanges)
      || attendanceIrregularityDialog !== dialog || attendanceSelectionPollKey !== dialog.pollKey) return;
    dialog.busy = true;
    rerenderAttendance();
    try {
      const save = [...(handlers.get('attendance-irregularity-save') || [])][0];
      if (!save) throw new Error('O salvamento da justificativa não está disponível.');
      const offerBatch = !attendanceIrregularityBatchAsked.has(dialog.date)
        && handlers.has('attendance-irregularity-batch-preview') && handlers.has('attendance-irregularity-batch-apply');
      const saved = await save({ id: dialog.id, date: dialog.date, explanation: reason, ...(offerBatch ? { offerBatch } : {}) });
      if (attendanceIrregularityDialog !== dialog || attendanceSelectionPollKey !== dialog.pollKey) return;
      if (offerBatch && saved?.batchAvailable) {
        dialog.batch = { saved, reason, count: 0, savedCount: 0, skippedCount: 0, remaining: [] };
        void previewAttendanceIrregularityBatch(dialog);
        return;
      }
      finishAttendanceIrregularity(dialog, saved);
    } catch (error) {
      if (attendanceIrregularityDialog !== dialog) return;
      dialog.busy = false;
      dialog.error = String(error?.message || 'Não foi possível salvar. Tente novamente.');
      rerenderAttendance();
    }
  }

  async function submitAttendanceHoliday() {
    const dialog = attendanceHolidayDialog;
    if (!dialog || dialog.busy || !dialog.selectedIds.size) return;
    const poll = attendanceSelectionPoll;
    if (!poll || String(poll.id) !== dialog.messageId || attendanceSelectionPollKey !== dialog.pollKey
      || attendanceValidationDate(poll) !== dialog.date) {
      attendanceHolidayDialog = null;
      rerenderAttendance();
      return;
    }
    const save = [...(handlers.get('attendance-irregularity-save') || [])][0];
    if (!save) {
      dialog.error = 'O salvamento do feriado não está disponível.';
      rerenderAttendance();
      return;
    }
    const selected = dialog.options.filter(option => dialog.selectedIds.has(option.id));
    dialog.busy = true;
    dialog.error = '';
    rerenderAttendance();
    const failures = [];
    for (const option of selected) {
      if (attendanceHolidayDialog !== dialog || attendanceSelectionPollKey !== dialog.pollKey) return;
      const available = attendanceHolidayOptions(attendanceSelectionPoll).some(item => item.id === option.id);
      if (!available) {
        failures.push(`${option.label}: não está mais pendente na lista.`);
        continue;
      }
      try {
        const saved = await save({ id: option.id, date: dialog.date, explanation: 'FERIADO' });
        if (saved?.presence !== 'AUSENTE') throw new Error('o registro não confirmou AUSENTE');
        dialog.selectedIds.delete(option.id);
      } catch (error) {
        failures.push(`${option.label}: ${String(error?.message || 'não foi possível salvar')}`);
      }
    }
    if (attendanceHolidayDialog !== dialog) return;
    if (!failures.length) attendanceHolidayDialog = null;
    else {
      dialog.busy = false;
      dialog.error = `Feriado salvo para os demais selecionados. Confira e tente novamente: ${failures.join(' · ')}`;
    }
    rerenderAttendance();
  }

  function resizeDraft(draft) {
    if (!draft) return;
    draft.style.height = "auto";
    const minHeight = 76;
    const maxHeight = 176;
    const height = Math.min(Math.max(draft.scrollHeight || minHeight, minHeight), maxHeight);
    draft.style.height = `${height}px`;
    draft.style.overflowY = (draft.scrollHeight || 0) > maxHeight ? "auto" : "hidden";
  }

  function resetComposerLayout() {
    const draft = composerControls.draft;
    if (!draft) return;
    // A long previous answer must not leave the next prompt with an oversized
    // composer. It grows again only when the user types in the field.
    draft.style.height = "76px";
    draft.style.overflowY = "hidden";
  }

  function syncComposerInset() {
    const { shell, composer } = composerControls;
    if (!shell || !composer) return;
    const height = Number(composer.getBoundingClientRect?.().height || composer.offsetHeight || 0);
    if (height > 0) shell.style.setProperty('--chat-composer-height', `${Math.ceil(height)}px`);
  }

  function resetTranscriptPosition(transcript) {
    if (!transcript) return;
    const reset = () => {
      if (!transcript.isConnected) return;
      transcript.scrollTop = 0;
      transcript.scrollLeft = 0;
      transcript.scrollTo?.({ top: 0, left: 0, behavior: "auto" });
    };
    // Safari can restore the previous scroll anchor after the DOM update. Do
    // the reset now and again after layout/paint so the new question remains
    // visible even when the previous answer was a long option list.
    reset();
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      raf(reset);
      raf(() => raf(reset));
    } else {
      globalThis.setTimeout?.(reset, 0);
    }
  }

  function click(event) {
    const copyButton = event.target?.closest?.('[data-action^="attendance-copy-"]');
    if (copyButton) {
      event.preventDefault();
      const dialog = copyButton.closest('[data-attendance-copy-token]');
      if (!dialog || composerBusy) return;
      const action = copyButton.dataset.action;
      if (action === 'attendance-copy-yes') {
        dialog.querySelector('[data-attendance-copy-question]').hidden = true;
        dialog.querySelector('[data-attendance-copy-list]').hidden = false;
        dialog.querySelector('[data-attendance-copy-id]')?.focus();
        return;
      }
      const ids = [...dialog.querySelectorAll('[data-attendance-copy-id]:checked')].map(input => input.dataset.attendanceCopyId);
      if (action === 'attendance-copy-submit' && !ids.length) { dialog.querySelector('[data-attendance-copy-warning]').hidden = false; return; }
      const token = dialog.dataset.attendanceCopyToken;
      const replyId = action === 'attendance-copy-submit' ? `attendance_copy:${token}:${ids.join(',')}` : `attendance_copy_skip:${token}`;
      emit({type:'select-reply', messageId:dialog.dataset.attendanceCopyMessage, replyId, label: action === 'attendance-copy-submit' ? 'Aplicar padrão' : 'Não aplicar padrão'});
      return;
    }

    const voiceAction = event.target?.closest?.('[data-action^="voice-"]')?.getAttribute?.("data-action");
    if (voiceAction) {
      if (voiceAction === "voice-pause" || voiceAction === "voice-resume") toggleVoiceInputPause(event);
      else if (voiceAction === "voice-discard") discardVoiceInput(event);
      else if (voiceAction === "voice-finish") finishVoiceInput(event);
      return;
    }
    const voiceButton = event.target?.closest?.('[data-role="voice-input"]');
    if (voiceButton) {
      // Some iOS WebViews expose only click for a button inside the composer.
      // Keep a tap fallback while ignoring the synthetic click that follows
      // the real press/release path handled by pointer/touch events.
      if (voiceInputSuppressClickUntil >= Date.now()) {
        voiceInputSuppressClickUntil = 0;
        event.preventDefault?.();
        return;
      }
      event.preventDefault?.();
      if (voiceInputLocked) {
        finishVoiceInput(event);
        return;
      }
      if (cancelPendingVoiceInput(event)) return;
      if (!voiceInputHeld) {
        startVoiceInput(event);
        if (voiceInput?.isActive() || voiceInput?.isPending()) {
          voiceInputTapMode = true;
          setVoiceInputButtonState({ active: voiceInput.isActive(), pending: voiceInput.isPending() });
        }
      } else stopVoiceInput(event);
      return;
    }
    const pendingAttachmentClick = attachmentTrayClickSuppression;
    if (pendingAttachmentClick?.expiresAt < Date.now()) attachmentTrayClickSuppression = null;
    else if (pendingAttachmentClick && (Number(event?.detail) > 0 || event?.isTrusted === false)) {
      // A WebView can retarget the delayed click to a button in the newly
      // rendered tray. Consume it before resolving any action from that target.
      attachmentTrayClickSuppression = null;
      event.preventDefault?.();
      return;
    }
    // The synthetic click generated after a touch tap already carries the
    // action that was hit on pointerdown. Do not run that event through a
    // second coordinate hit-test: a WebView may report a stale viewport
    // point after a fixed composer or tray has been laid out.
    const releaseCommand = event?.[RELEASE_CLICK_COMMAND] || null;
    const clickedAction = releaseCommand
      ? event?.target?.closest?.("[data-action]") || null
      : actionTargetAtCurrentPoint(event);
    const blockedReleaseClick = releaseOnlyClickSuppression;
    if (blockedReleaseClick?.expiresAt < Date.now()) releaseOnlyClickSuppression = null;
    else if (blockedReleaseClick) {
      // A drag/cancel can make iOS retarget the synthetic click to another
      // control under the release point. It still belongs to the cancelled
      // contact, so consume it regardless of the target. A fresh pointerdown
      // clears this guard before the next deliberate tap.
      releaseOnlyClickSuppression = null;
      event.preventDefault?.();
      return;
    }
    const pendingImmediateClick = immediateClickSuppression;
    immediateClickSuppression = null;
    if (pendingImmediateClick && (pendingImmediateClick.expiresAt >= Date.now()
      || (pendingImmediateClick.command?.type === "dismiss-pending-notes" && Number(event?.detail) > 0))) {
      // The action fired on pointerdown may synchronously replace the whole
      // question. iOS then retargets the synthetic click to whichever new
      // button occupies the same coordinates. Consume that click regardless
      // of its new target; a real next contact clears this guard in
      // pointerDown before executing the user's next intent.
      event.preventDefault?.();
      return;
    }
    // Checkbox activation can be forwarded from its <label> with the label's
    // coordinates. Let the native change event commit the resulting state.
    if (event.target?.matches?.('input[data-action="attendance-select-toggle"], input[data-action="attendance-select-all"], input[data-action="attendance-holiday-toggle"], input[data-action="launch-payroll-select-toggle"], input[data-action="epi-product-select-toggle"], input[data-action="epi-product-select-all"], [data-launch-discount] input[name="line"]')) return;
    const attachmentSummary = event?.target?.closest?.(".chat-attachments > summary");
    if (attachmentSummary && !event.target.closest("[data-action]")) {
      // Toggle explicitly: the iOS WebView may suppress the native <summary>
      // activation after a touch in the scrollable attachment tray.
      if (event?.button != null && event.button !== 0) {
        event.preventDefault?.();
        return;
      }
      event.preventDefault?.();
      if (attachmentTrayClickSuppression?.expiresAt >= Date.now()) {
        const keyboardActivation = event?.isTrusted === true && Number(event?.detail) === 0;
        if (!keyboardActivation) {
          attachmentTrayClickSuppression = null;
          return;
        }
      }
      attachmentTrayClickSuppression = null;
      const attachments = attachmentSummary.parentElement;
      syncAttachmentTrayOpen(!attachments.open);
      return;
    }
    const backdrop = backdropAtCurrentPoint(event);
    const rawCommand = releaseCommand
      || commandFromTarget(clickedAction)
      || (backdrop?.dataset.popupCloseAction ? { type: backdrop.dataset.popupCloseAction } : null);
    const command = rawCommand?.type === "save-pending-provision-due-date"
      ? { ...rawCommand, value: pendingProvisionDateInputValue(root.querySelector('[data-role="pending-provision-due-date"]')?.value || "") }
      : rawCommand;
    if (!command) {
      const dueDate = event.target?.closest?.('[data-role="pending-provision-due-date"][type="date"]');
      if (dueDate && !dueDate.disabled) {
        // Open from the user's tap, not a timer: showPicker needs user activation.
        // Keep the default tap for WebViews whose native picker has no showPicker API.
        try { dueDate.showPicker?.(); } catch { /* native date input remains usable */ }
      }
      return;
    }
    if (command.type === "send-text") return;
    event.preventDefault?.();
    if (command.type === 'attendance-holiday-open') {
      const poll = attendanceSelectionPoll;
      const date = attendanceValidationDate(poll);
      if (!poll || !date || !command.messageId || String(poll.id) !== String(command.messageId)
        || attendanceHolidayDialog || attendanceIrregularityDialog || attendanceIrregularityPending) return;
      const options = attendanceHolidayOptions(poll);
      if (!options.length) return;
      attendanceHolidayDialog = { messageId: String(poll.id), pollKey: attendanceSelectionPollKey, date,
        options, selectedIds: new Set(), busy: false, error: '' };
      rerenderAttendance();
      root.querySelector('[data-attendance-holiday-dialog] [role="dialog"]')?.focus?.();
      return;
    }
    if (command.type === 'attendance-holiday-cancel') {
      if (!attendanceHolidayDialog || attendanceHolidayDialog.busy) return;
      const messageId = attendanceHolidayDialog.messageId;
      attendanceHolidayDialog = null;
      rerenderAttendance();
      root.querySelector(`[data-action="attendance-holiday-open"][data-message-id="${messageId}"]`)?.focus?.({ preventScroll: true });
      return;
    }
    if (command.type === 'attendance-holiday-select-all') {
      const dialog = attendanceHolidayDialog;
      if (!dialog || dialog.busy) return;
      if (dialog.options.every(option => dialog.selectedIds.has(option.id))) dialog.selectedIds.clear();
      else for (const option of dialog.options) dialog.selectedIds.add(option.id);
      dialog.error = '';
      rerenderAttendance();
      root.querySelector('[data-action="attendance-holiday-select-all"]')?.focus?.({ preventScroll: true });
      return;
    }
    if (command.type === 'attendance-holiday-submit') {
      void submitAttendanceHoliday();
      return;
    }
    if (command.type === 'lookup-pending-provision-launch') {
      emit({ ...command, value: root.querySelector('#pending-provision-launch-id')?.value || '' });
      return;
    }
    if (command.type === 'confirm-pending-provision-link') {
      const value = root.querySelector('#pending-provision-link-child')?.value || '';
      const launchInput = root.querySelector('#pending-provision-launch-id');
      if (launchInput?.value.trim() !== lastState?.pendingProvisionLink?.launchId) {
        emit({ type: 'lookup-pending-provision-launch', value: launchInput?.value || '' });
      } else if (value) {
        emit({ ...command, value });
      } else {
        const validation = root.querySelector('[data-provision-link-validation]');
        if (validation) validation.hidden = false;
        root.querySelector('#pending-provision-link-child')?.focus();
      }
      return;
    }
    if (command.type === 'rhid-mascot-apply') {
      emit({ type: command.type, start: root.querySelector('[name="rhid-start"]')?.value || '',
        end: root.querySelector('[name="rhid-end"]')?.value || '' });
      return;
    }
    if (command.type === 'save-pending-provision-due-date') {
      const field = root.querySelector('[data-role="pending-provision-due-date"]');
      if (!field?.value || !field.checkValidity() || lastState?.pendingProvisionDateEditBusy) return;
      void reviewCustomEdit(`Revisar vencimento — ${command.paymentId}`).then(accepted => { if (accepted) emit(command); });
      return;
    }
    if (provisionSelection.handleReply(command, clickedAction)) return;
    if (command.type === "append-diary-activity") {
      const activePoll = [...(lastState?.messages || [])].reverse()
        .find(item => item?.role !== "user" && item?.type === "poll");
      if (!isDiaryActivitiesQuestion(activePoll, lastState?.activeFlow) || composerBusy
        || !activePoll?.recentDiaryActivities?.includes(command.value)) return;
      const draft = root.querySelector('[data-role="draft"]');
      const value = appendRecentDiaryActivity(draft?.value ?? lastState?.draft, command.value);
      if (draft && value !== draft.value) {
        draft.value = value;
        draft.setSelectionRange?.(value.length, value.length);
        resizeDraft(draft);
        syncRecentDiaryActivities(value);
        emit({ type: "draft-changed", value });
      }
      return;
    }
    if (command.type === "attendance-detail-toggle") {
      const detail = clickedAction.closest(".chat-attendance-select__card")?.querySelector(".chat-attendance-select__detail");
      if (!detail) return;
      detail.hidden = !detail.hidden;
      clickedAction.setAttribute("aria-expanded", String(!detail.hidden));
      clickedAction.setAttribute("aria-label", `${detail.hidden ? "Mostrar" : "Ocultar"} detalhes de ${clickedAction.closest(".chat-attendance-select__row")?.querySelector(".chat-attendance-select__name")?.textContent || "fornecedor"}`);
      clickedAction.querySelector("span").textContent = detail.hidden ? "⌄" : "⌃";
      if (detail.hidden) attendanceExpandedIds.delete(command.replyId);
      else attendanceExpandedIds.add(command.replyId);
      return;
    }
    if (command.type === 'open-attendance-delete') {
      const record = pendingAttendanceDeletionContext(attendanceOptions.get(command.replyId), attendanceSelectionPoll);
      if (!record || composerBusy || attendanceDeletionDialog || attendanceIrregularityDialog
        || attendanceIrregularityPending || rhidAttendanceAdjustment) return;
      attendanceDeletionDialog = { ...record, messageId: attendanceSelectionPoll.id };
      rerenderAttendance();
      return;
    }
    if (command.type === 'cancel-attendance-delete') {
      if (!attendanceDeletionDialog || attendanceDeletionDialog.busy) return;
      const { id } = attendanceDeletionDialog;
      attendanceDeletionDialog = null;
      rerenderAttendance();
      root.querySelector(`[data-action="open-attendance-delete"][data-reply-id="${id}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (command.type === 'confirm-attendance-delete') {
      void confirmAttendanceDeletion();
      return;
    }
    if (command.type === 'attendance-irregularity-cancel') {
      if (attendanceIrregularityDialog?.busy || attendanceIrregularityDialog?.batch) return;
      attendanceIrregularityDialog = null;
      attendanceIrregularityQueue = [];
      rerenderAttendance();
      return;
    }
    if (command.type === 'attendance-irregularity-submit') {
      void submitAttendanceIrregularity();
      return;
    }
    if (['attendance-irregularity-batch-decline', 'attendance-irregularity-batch-retry',
      'attendance-irregularity-batch-apply'].includes(command.type)) {
      const dialog = attendanceIrregularityDialog;
      if (!dialog?.batch || dialog.busy) return;
      if (command.type === 'attendance-irregularity-batch-decline') {
        attendanceIrregularityBatchAsked.add(dialog.date);
        emit({ type: 'attendance-irregularity-batch-discard', id: dialog.id, date: dialog.date });
        finishAttendanceIrregularity(dialog, dialog.batch.saved);
      } else if (command.type === 'attendance-irregularity-batch-retry' && dialog.batch.previewFailed) {
        void previewAttendanceIrregularityBatch(dialog);
      } else if (dialog.batch.count && !dialog.batch.finished && !dialog.batch.previewFailed) {
        void applyAttendanceIrregularityBatch(dialog);
      }
      return;
    }
    if (command.type === 'attendance-irregularity-retry') {
      const dialog = attendanceIrregularityDialog;
      if (!dialog?.readFailed) return;
      attendanceIrregularityDialog = null;
      openAttendanceIrregularity(dialog.id, dialog.mode);
      return;
    }
    if (command.type === "attendance-select-proceed") {
      if (!attendanceSelectedIds.size || attendanceIrregularityDialog || attendanceIrregularityPending || attendanceIrregularityQueue.length) return;
      const supplierSync = clickedAction?.closest?.('.chat-attendance-select')?.dataset.supplierSync === "true";
      emit({ type: "select-reply", replyId: `${supplierSync ? "supplier_sync_batch" : "attendance_batch"}:${[...attendanceSelectedIds].join(",")}`, label: `${supplierSync ? "SUBMETER" : "PROSSEGUIR"} (${attendanceSelectedIds.size})` });
      return;
    }
    if (command.type === "launch-payroll-select-all") {
      // Select only the available rows in this card, preserving any selections
      // hidden by the current filter. Selection itself never submits the flow.
      for (const input of clickedAction.closest(".chat-launch-payroll-select").querySelectorAll('input[data-action="launch-payroll-select-toggle"]')) {
        const id = String(input.dataset.replyId || "");
        if (!input.disabled && launchPayrollEligibleIds.has(id)) launchPayrollSelectedIds.add(id);
      }
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
        root.querySelector('[data-action="launch-payroll-select-all"]:not(:disabled)')?.focus?.({ preventScroll: true });
      }
      return;
    }
    if (command.type === "launch-payroll-select-proceed") {
      const selectedIds = [...launchPayrollSelectedIds].filter(id => launchPayrollEligibleIds.has(id));
      emit({
        type: "select-reply",
        replyId: `launch_payroll_selected:${selectedIds.join(",")}`,
        label: selectedIds.length ? `PROSSEGUIR (${selectedIds.length})` : "PROSSEGUIR SEM FOLHA",
      });
      return;
    }
    if (command.type === "select-reply" && clickedAction?.closest?.(".chat-attendance-select__row") && attendanceSelectedIds.size) {
      const warning = clickedAction.closest(".chat-attendance-select")?.querySelector(".chat-attendance-select__warning");
      if (warning) warning.hidden = false;
      return;
    }
    if (command.type === 'select-reply' && clickedAction?.closest?.('.chat-attendance-select__row')
      && clickedAction.closest('.chat-attendance-select')?.dataset.supplierSync !== 'true') {
      const id = attendanceSelectionId({ reply: command.replyId });
      if (id && openAttendanceIrregularity(id, 'direct')) return;
    }
    if (command.type === "select-reply" && /^pending_document_delete:\d+$/i.test(String(command.replyId || ""))) {
      pendingDocumentDelete = { id: command.replyId.split(":")[1], label: command.label || "" };
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "cancel-pending-document-delete") {
      pendingDocumentDelete = null;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "confirm-pending-document-delete") {
      if (!pendingDocumentDelete) return;
      const selected = pendingDocumentDelete;
      pendingDocumentDelete = null;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      emit({ type: "select-reply", replyId: `pending_document_delete_confirmed:${selected.id}`, label: selected.label });
      return;
    }
    if (command.type === "select-reply"
      && String(command.replyId || "").trim().toLowerCase() === "attachment_upload_continue") {
      if (attachmentSourceOpen) return;
      attachmentSourceOpen = true;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (command.type === "toggle-launch-details") {
      const entry = clickedAction?.closest('.chat-launch-entry');
      const details = entry?.querySelector('.chat-launch-details');
      if (details) {
        details.hidden = !details.hidden;
        const button = entry.querySelector('[data-action="toggle-launch-details"]');
        button.setAttribute('aria-expanded', String(!details.hidden));
        button.textContent = details.hidden ? '▾' : '▴';
      }
      return;
    }
    if (command.type === "toggle-measurement-details") {
      const entry = clickedAction?.closest('.chat-measurement-entry');
      const details = entry?.querySelector('.chat-measurement-details');
      if (details) {
        details.hidden = !details.hidden;
        const button = entry.querySelector('[data-action="toggle-measurement-details"]');
        button.setAttribute('aria-expanded', String(!details.hidden));
        button.textContent = details.hidden ? '▾' : '▴';
      }
      return;
    }
    if (command.type === "sign-out") {
      if (signOutConfirmOpen) return;
      signOutConfirmOpen = true;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (command.type === "choose-pending-provision-attachment-source") {
      if (attachmentSourceOpen || !command.paymentId || lastState?.pendingProvisionExpandedPaymentId !== command.paymentId) return;
      attachmentSourceOpen = command.paymentId;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "pick-files") {
      if (attachmentSourceOpen) return;
      attachmentSourceOpen = true;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (command.type === "attendance-rhid-adjust-open") {
      const messages = [...(lastState?.messages || [])].reverse();
      const message = messages.find(item => item?.role !== "user" && item?.type === "poll");
      const option = message?.options?.find(item => attendanceSelectionId(item) === command.replyId);
      const deletion = !demo && message === messages.find(item => item?.role !== "user")
        && attendanceDeletablePunchContext(option, message, command.slot, lastState?.account);
      const target = deletion || attendanceEditablePunchContext(option, message, command.slot);
      if (composerBusy || attendanceIrregularityDialog || attendanceIrregularityPending || rhidAttendanceAdjustment
        || String(message?.id || "") !== String(command.messageId || "") || !target) return;
      const label = { entry1: "Entrada 1", exit1: "Saída 1", entry2: "Entrada 2", exit2: "Saída 2" }[command.slot];
      rhidAttendanceAdjustment = {
        adjustmentId: ++rhidAttendanceAdjustmentSequence,
        messageId: message.id, presenceId: target.presenceId, personKey: target.personKey, slot: command.slot,
        personName: target.personName, label, busy: false, error: "",
        ...(deletion ? { deleteDate: target.date, previous: target.adjustment, canDelete: true } : {
          rhid: target.originalTime, currentEffective: target.originalTime, originalTime: target.originalTime,
          effective: target.originalTime || suggestedRhidAdjustmentTime(command.slot, target.date, target.slots),
          reason: target.originalTime ? "" : "NÃO BATEU PONTO, APESAR DE ESTAR PRESENTE",
        }),
      };
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "rhid-attendance-adjust-open") {
      const message = lastState?.messages?.find(item => String(item?.id || "") === String(command.messageId || ""));
      const mascotDate = String(command.messageId || '').match(/^rhid-mascot:(\d{4}-\d{2}-\d{2})$/)?.[1];
      const table = mascotDate ? lastState?.rhidMascot?.days.find(day => day.reportDate === mascotDate)
        : message?.detail_table || message?.detailTable;
      const person = table?.people?.find(item => item.personKey === command.personKey);
      const slot = person?.slots?.[command.slot];
      const monthly = Boolean(mascotDate && lastState?.rhidMascot?.monthlySupplier);
      if (!person || !slot || (mascotDate ? !rhidMascotPunchMode(person, command.slot, mascotDate, monthly)
        : !isRhidAttendanceDayFinalized(table.reportDate))) return;
      const label = { entry1: "Entrada 1", exit1: "Saída 1", entry2: "Entrada 2", exit2: "Saída 2" }[command.slot];
      if (!label) return;
      const suggestTime = !mascotDate || command.slot === "exit1" || command.slot === "entry2";
      rhidAttendanceAdjustment = {
        messageId: command.messageId, personKey: command.personKey, slot: command.slot,
        personName: person.name, label, rhid: slot.rhidCandidates?.join(", ") || slot.rhid || "",
        effective: slot.effective || (suggestTime ? suggestedRhidAdjustmentTime(command.slot, table.reportDate, person.slots) : ""),
        currentEffective: slot.adjustment?.time || "", previous: slot.adjustment || null,
        reason: slot.adjustment?.reason ?? (!slot.rhid && !slot.rhidCandidates?.length ? "NÃO APONTADO" : ""), busy: false, error: "",
        canDelete: !monthly && canDeleteRhidAdjustment(slot.adjustment, lastState?.account),
        ...(mascotDate ? { reportDate: mascotDate } : {}),
      };
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "rhid-attendance-adjust-cancel") {
      if (rhidAttendanceAdjustment?.busy) return;
      rhidAttendanceAdjustment = null;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === 'rhid-attendance-adjust-delete') {
      if (!rhidAttendanceAdjustment || rhidAttendanceAdjustment.busy || !rhidAttendanceAdjustment.canDelete) return;
      const time = root.querySelector('[data-role="rhid-adjustment-time"]')?.value || '';
      const reason = root.querySelector('[data-role="rhid-adjustment-reason"]')?.value || '';
      rhidAttendanceAdjustment = { ...rhidAttendanceAdjustment, effective: time, reason, busy: true, deleting: true, error: '' };
      const { messageId, presenceId, personKey, slot, previous, adjustmentId } = rhidAttendanceAdjustment;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      emit({ type: 'rhid-attendance-adjust-delete', messageId, personKey, slot, revisionId: String(previous.id),
        ...(presenceId !== undefined ? { presenceId, adjustmentId } : {}) });
      return;
    }
    if (command.type === "rhid-attendance-adjust-save") {
      if (!rhidAttendanceAdjustment || rhidAttendanceAdjustment.busy || rhidAttendanceAdjustment.deleteDate) return;
      const time = String(root.querySelector('[data-role="rhid-adjustment-time"]')?.value || "").trim();
      const reason = String(root.querySelector('[data-role="rhid-adjustment-reason"]')?.value || "").trim();
      const error = !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? "Informe um horário válido."
        : !reason ? "Informe a justificativa para alterar o horário." : "";
      if (error) {
        const dialog = root.querySelector('[data-rhid-adjustment-dialog]');
        let banner = dialog?.querySelector('[role="alert"]');
        if (!banner && dialog) {
          banner = root.ownerDocument.createElement("p");
          banner.className = "error-banner";
          banner.setAttribute("role", "alert");
          dialog.querySelector('.chat-confirmation__actions')?.before(banner);
        }
        if (banner) banner.textContent = error;
        return;
      }
      const current = rhidAttendanceAdjustment;
      const save = () => {
        if (rhidAttendanceAdjustment !== current || current.busy) return;
        rhidAttendanceAdjustment = { ...current, effective: time, reason, busy: true, deleting: false, error: "" };
        const { messageId, presenceId, personKey, slot, adjustmentId, originalTime } = rhidAttendanceAdjustment;
        if (lastState) { const state = lastState; lastState = null; render(state); }
        emit({ type: "rhid-attendance-adjust-save", messageId, personKey, slot, time, reason,
          ...(presenceId === undefined ? {} : { presenceId, adjustmentId, originalTime }) });
      };
      if (current.previous) void reviewCustomEdit(`Revisar correção — ${current.personName}`).then(accepted => { if (accepted) save(); });
      else save();
      return;
    }
    if (command.type === "open-rhid-attendance-report") {
      if (rhidAttendanceReportOpen) return;
      datePickerOpen = false;
      datePickerValue = "";
      rhidAttendanceReportMessageId = String(command.messageId || "").trim();
      rhidAttendanceReportDirectToday = false;
      rhidAttendanceReportOpen = true;
      const currentMessage = rhidAttendanceReportMessageId
        ? lastState?.messages?.find(message => String(message?.id || "") === rhidAttendanceReportMessageId)
        : null;
      const currentTable = currentMessage?.detail_table || currentMessage?.detailTable;
      if (rhidAttendanceReportMessageId
        && (currentMessage?.type !== "poll" || currentTable?.kind !== "rhid_attendance" || !isValidRhidReportDate(currentTable.reportDate))) {
        rhidAttendanceReportOpen = false;
        rhidAttendanceReportMessageId = "";
        return;
      }
      rhidAttendanceReportDate = currentTable?.reportDate || saoPauloDateIso();
      rhidAttendanceMonth = rhidAttendanceReportDate.slice(0, 7);
      rhidAttendanceMonthLoading = true;
      rhidAttendanceMonthKnown = false;
      rhidAttendanceMonthPresentDates = [];
      rhidAttendanceMonthIrregularCounts = {};
      rhidAttendanceMonthOutOfRangeCounts = {};
      rhidAttendanceReportBusy = false;
    rhidAttendanceReportProgress = null;
      rhidAttendanceReportError = "";
      rhidAttendanceMonthError = "";
      if (lastState) { const state = lastState; lastState = null; render(state); }
      emit({ type: "rhid-attendance-month-load", value: rhidAttendanceMonth });
      return;
    }
    if (command.type === "rhid-calendar-change-month") {
      if (!rhidAttendanceReportOpen || rhidAttendanceReportBusy) return;
      const [year, month] = rhidAttendanceMonth.split("-").map(Number);
      const next = new Date(Date.UTC(year, month - 1 + Number(command.value), 1));
      rhidAttendanceMonth = next.toISOString().slice(0, 7);
      rhidAttendanceMonthLoading = true;
      rhidAttendanceMonthKnown = false;
      rhidAttendanceMonthPresentDates = [];
      rhidAttendanceMonthIrregularCounts = {};
      rhidAttendanceMonthOutOfRangeCounts = {};
      rhidAttendanceReportError = "";
      rhidAttendanceMonthError = "";
      if (lastState) { const state = lastState; lastState = null; render(state); }
      emit({ type: "rhid-attendance-month-load", value: rhidAttendanceMonth });
      return;
    }
    if (command.type === "rhid-calendar-select-day") {
      if (!rhidAttendanceReportOpen || rhidAttendanceReportBusy || !isValidRhidReportDate(command.value)) return;
      rhidAttendanceReportDate = command.value;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "attendance-validation-hours") {
      attendanceReportSelection = { key: attendanceSelectionPollKey, ids: [...attendanceSelectedIds] };
      emit(command);
      return;
    }
    if (command.type === "rhid-attendance-report-today") {
      emit({ type: "rhid-attendance-report-today", value: saoPauloDateIso() });
      return;
    }
    if (command.type === "rhid-refresh") {
      if (!rhidRefresh.busy) emit({ type: "rhid-refresh" });
      return;
    }
    if (command.type === "cancel-rhid-attendance-report") {
      if (rhidAttendanceReportBusy) return;
      attendanceReportSelection = null;
      rhidAttendanceReportOpen = false;
      rhidAttendanceReportDate = "";
      rhidAttendanceReportMessageId = "";
      rhidAttendanceReportError = "";
      rhidAttendanceMonthError = "";
      rhidAttendanceMonthLoading = false;
      rhidAttendanceReportDirectToday = false;
      if (lastState) { const state = lastState; lastState = null; render(state); }
      return;
    }
    if (command.type === "generate-rhid-attendance-report") {
      if (rhidAttendanceReportBusy) return;
      const selectedDate = String(command.value || "").trim();
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? new Date(`${selectedDate}T00:00:00Z`) : null;
      if (!parsedDate || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== selectedDate) {
        rhidAttendanceReportError = "Selecione uma data válida.";
        if (lastState) { const state = lastState; lastState = null; render(state); }
        return;
      }
      rhidAttendanceReportDate = selectedDate;
      rhidAttendanceReportBusy = true;
    rhidAttendanceReportProgress = null;
      rhidAttendanceReportError = "";
      if (lastState) { const state = lastState; lastState = null; render(state); }
      emit({
        type: "rhid-attendance-report-generate",
        value: selectedDate,
        ...(rhidAttendanceReportMessageId ? { messageId: rhidAttendanceReportMessageId } : {}),
      });
      return;
    }
    if (command.type === "open-date-picker") {
      if (datePickerOpen) return;
      datePickerOpen = true;
      datePickerValue = localDateIso();
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      globalThis.setTimeout?.(() => {
        const input = root.querySelector('[data-role="date-picker"]');
        input?.focus?.();
        try { input?.showPicker?.(); } catch { /* native picker is optional */ }
      }, 0);
      return;
    }
    if (command.type === "open-signature-pad") {
      openSignaturePad(command.fileId);
      return;
    }
    if (command.type === "clear-signature-pad") {
      if (signaturePadCommit) return;
      clearSignaturePad();
      updateSignaturePadStatus();
      return;
    }
    if (command.type === "cancel-signature-pad") {
      const cancelledFileId = signaturePadTargetFileId;
      signaturePadCommit = null;
      signaturePadListenersCleanup?.();
      signaturePadOpen = false;
      signaturePadTargetFileId = "";
      signaturePadError = "";
      signaturePadStrokes = [];
      signaturePadCurrentStroke = null;
      signaturePadPointerId = null;
      signaturePadPointerType = null;
      signaturePadTouchIdentifier = null;
      signaturePadAnchorPoint = null;
      signaturePadMoveFamily = null;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      emit({ type: "signature-cancelled", fileId: cancelledFileId });
      return;
    }
    if (command.type === "confirm-signature-pad") {
      void confirmSignaturePad();
      return;
    }
    if (command.type === "open-signature-placement") {
      openSignaturePlacement();
      return;
    }
    if (command.type === "close-signature-placement") {
      closeSignaturePlacement();
      return;
    }
    if (command.type === "signature-placement-edit") {
      closeSignaturePlacement("signature-placement-edit");
      return;
    }
    if (command.type === "signature-placement-add-stamp") {
      const runtime = signaturePlacementRuntime;
      const button = root.querySelector('[data-action="signature-placement-add-stamp"]');
      if (!runtime?.addBernardoStamp || button?.disabled) return;
      if (button) {
        button.disabled = true;
        button.textContent = "⏳ CARREGANDO ASSINATURA...";
      }
      Promise.resolve(runtime.addBernardoStamp()).catch(error => {
        if (button) {
          button.disabled = false;
          button.textContent = "✍️ ADICIONAR ASSINATURA DE BERNARDO";
        }
        const status = root.querySelector?.('[data-role="signature-placement-stamp-status"]');
        if (status) status.textContent = error?.message || "Não foi possível adicionar a assinatura de Bernardo.";
      });
      return;
    }
    if (command.type === "signature-placement-shrink" || command.type === "signature-placement-grow") {
      const runtime = signaturePlacementRuntime;
      const resize = runtime?.resizeSelected || runtime?.resizeSignature;
      if (!resize) return;
      const scale = resize(command.type === "signature-placement-grow" ? 0.1 : -0.1);
      const label = root.querySelector('[data-role="signature-placement-scale"]');
      if (label) label.textContent = `${Math.round(scale * 100)}%`;
      return;
    }
    if (command.type === "signature-placement-confirm") {
      if (signaturePlacementSelection) {
        const stamp = signaturePlacementRuntime?.getStamp?.();
        emit({
          type: "signature-placement-position",
          point: { ...signaturePlacementSelection },
          ...(stamp ? { stampBlob: stamp.blob, stampPoint: stamp.point } : {}),
        });
      }
      return;
    }
    if (command.type === "pending-provisions-reminder-custom") {
      emit({
        type: "pending-provisions-reminder-choice",
        value: String(root.querySelector('[data-role="pending-provisions-hours"]')?.value || "").trim(),
      });
      return;
    }
    if (command.type === "cancel-date-picker") {
      datePickerOpen = false;
      datePickerValue = "";
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (command.type === "confirm-date-picker") {
      const value = String(root.querySelector('[data-role="date-picker"]')?.value || datePickerValue || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        root.querySelector('[data-role="date-picker"]')?.focus?.();
        return;
      }
      datePickerOpen = false;
      datePickerValue = "";
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      emit({ type: "date-selected", value });
      return;
    }
    if (command.type === "cancel-attachment-source") {
      attachmentSourceOpen = false;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (command.type === "pick-photos" || command.type === "pick-document-files" || command.type === "pick-pending-provision-attachments") {
      attachmentSourceOpen = false;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      emit(command);
      return;
    }
    if (command.type === "cancel-sign-out") {
      signOutConfirmOpen = false;
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (command.type === "confirm-sign-out") {
      signOutConfirmOpen = false;
      if (onSignOut) return onSignOut();
      emit({ type: "sign-out" });
      return;
    }
    if (command.type === "open-settings") return onOpenSettings?.();
    if (command.type === "demo-access") return onDemoAccess?.();
    emit(command);
  }

  function beforeInput(event) {
    pendingDateSeparatorDeletion = null;
    pendingDocumentSeparatorDeletion = null;
    const draft = event.target;
    const inputType = String(event.inputType || "");
    if (draft?.dataset?.diaryActivitiesInput === "true" && /^delete/i.test(inputType)) {
      const value = String(draft.value || "");
      const start = draft.selectionStart, end = draft.selectionEnd;
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const prefix = value.slice(lineStart).match(/^\d+\.[\t ]*/)?.[0] || "";
      const prefixEnd = lineStart + prefix.length;
      if (prefix && start === end && inputType === "deleteContentBackward"
        && lineStart > 0 && start <= prefixEnd) {
        event.preventDefault?.();
        const previous = value.slice(0, lineStart - 1), following = value.slice(prefixEnd);
        const separator = previous && following && !/[\s]$/.test(previous) && !/^\s/.test(following) ? " " : "";
        const formatted = numberDiaryActivityDraft(previous + separator + following, previous.length + separator.length);
        draft.value = formatted.value;
        draft.setSelectionRange?.(formatted.selectionStart, formatted.selectionEnd);
        input(event);
        return;
      }
      const deletedPosition = inputType === "deleteContentBackward" ? start - 1 : start;
      if (prefix && (start === end
        ? deletedPosition >= lineStart && deletedPosition < prefixEnd
        : start >= lineStart && end <= prefixEnd)) {
        event.preventDefault?.();
        return;
      }
    }
    if (draft?.dataset?.documentIdInput === "true" && /^delete/i.test(inputType)) {
      const value = String(draft.value || "");
      const start = Number.isFinite(draft.selectionStart) ? draft.selectionStart : 0;
      const end = Number.isFinite(draft.selectionEnd) ? draft.selectionEnd : start;
      const separatorIndex = start === end
        ? inputType === "deleteContentBackward" ? start - 1 : start
        : end === start + 1 ? start : -1;
      if (/[.\/-]/.test(value[separatorIndex] || "")) {
        const digitsBefore = (value.slice(0, separatorIndex).match(/\d/g) || []).length;
        pendingDocumentSeparatorDeletion = {
          target: draft,
          removeDigitIndex: inputType === "deleteContentForward" ? digitsBefore : digitsBefore - 1,
          caret: separatorIndex,
        };
      }
    }
    if (draft?.dataset?.dateInput !== "true" || !/^delete/i.test(inputType)) return;
    const value = String(draft.value || "");
    const start = Number.isFinite(draft.selectionStart) ? draft.selectionStart : 0;
    const end = Number.isFinite(draft.selectionEnd) ? draft.selectionEnd : start;
    let separatorIndex = -1;
    if (start === end && inputType === "deleteContentBackward") separatorIndex = start - 1;
    else if (start === end && inputType === "deleteContentForward") separatorIndex = start;
    else if (end === start + 1 && value.slice(start, end) === "/") separatorIndex = start;
    if (value[separatorIndex] === "/") {
      pendingDateSeparatorDeletion = { target: draft, separatorIndex };
    }
  }

  function input(event) {
    if (rhidAttendanceAdjustment && !rhidAttendanceAdjustment.busy) {
      const role = event.target?.dataset?.role;
      if (role === "rhid-adjustment-time" || role === "rhid-adjustment-reason") {
        rhidAttendanceAdjustment[role === "rhid-adjustment-time" ? "effective" : "reason"] = event.target.value;
        return;
      }
    }
    if (event.target?.dataset?.role === 'attendance-irregularity-reason') {
      if (attendanceIrregularityDialog && !attendanceIrregularityDialog.nothingToReport) {
        attendanceIrregularityDialog.reason = event.target.value;
      }
      return;
    }
    if (event.target?.dataset?.role === "draft") {
      if (!composing && !event.isComposing && event.target.dataset.diaryActivitiesInput === "true") {
        const formatted = numberDiaryActivityDraft(event.target.value, event.target.selectionStart, event.target.selectionEnd, {
          terminatePreviousLine: event.inputType === "insertLineBreak" || event.inputType === "insertParagraph",
        });
        if (formatted.value !== event.target.value) {
          event.target.value = formatted.value;
          event.target.setSelectionRange?.(formatted.selectionStart, formatted.selectionEnd);
        }
      }
      if (event.target.dataset.dateInput === "true") {
        const separatorDeletion = pendingDateSeparatorDeletion?.target === event.target
          ? pendingDateSeparatorDeletion
          : null;
        pendingDateSeparatorDeletion = null;
        const rawValue = event.target.value;
        let formatted = formatDateDraft(rawValue, /^delete/i.test(event.inputType || ""));
        if (separatorDeletion && formatted[separatorDeletion.separatorIndex] === "/") {
          formatted = `${formatted.slice(0, separatorDeletion.separatorIndex)}${formatted.slice(separatorDeletion.separatorIndex + 1)}`;
        }
        const caret = dateDraftCaret(rawValue, event.target.selectionStart, formatted);
        if (formatted !== rawValue) {
          event.target.value = formatted;
          event.target.setSelectionRange?.(caret, caret);
        }
      }
      if (event.target.dataset.documentIdInput === "true") {
        const rawValue = event.target.value;
        const separatorDeletion = pendingDocumentSeparatorDeletion?.target === event.target
          ? pendingDocumentSeparatorDeletion : null;
        pendingDocumentSeparatorDeletion = null;
        const digits = rawValue.replace(/\D/g, "");
        const adjusted = separatorDeletion && separatorDeletion.removeDigitIndex >= 0
          ? `${digits.slice(0, separatorDeletion.removeDigitIndex)}${digits.slice(separatorDeletion.removeDigitIndex + 1)}`
          : rawValue;
        const formatted = formatDocumentIdDraft(adjusted);
        const caret = separatorDeletion
          ? Math.max(0, Math.min(formatted.length, separatorDeletion.caret - 1))
          : dateDraftCaret(rawValue, event.target.selectionStart, formatted);
        if (formatted !== rawValue) {
          event.target.value = formatted;
          event.target.setSelectionRange?.(caret, caret);
        }
      }
      resizeDraft(event.target);
      syncComposerInset();
      emit({ type: "draft-changed", value: event.target.value });
      if (event.target.dataset.databaseFilterKey) {
        emit({
          type: "database-filter-changed",
          value: event.target.value,
          filterKey: event.target.dataset.databaseFilterKey,
        });
      }
    } else if (event.target?.dataset?.role === "date-picker") {
      datePickerValue = event.target.value;
    }
  }

  let immediateClickSuppression = null;
  let releaseOnlyPointer = null;
  let releaseOnlyClickSuppression = null;
  let attachmentGestureSessionKey = null, attachmentSessionRevision = 0;
  let attachmentTrayOpen = null;
  let attachmentTrayGesture = null;
  let attachmentTrayClickSuppression = null;

  function attachmentSummaryTarget(target) {
    const summary = target?.closest?.(".chat-attachments > summary") || null;
    return summary && !target.closest?.("[data-action]") ? summary : null;
  }

  function attachmentTouchIdentifier(event) {
    const point = event?.changedTouches?.[0] || event?.touches?.[0];
    return point?.identifier == null ? null : point.identifier;
  }

  function attachmentGesturePoint(event, touchIdentifier = null) {
    const contacts = event?.touches?.length ? Array.from(event.touches) : Array.from(event?.changedTouches || []);
    const point = (touchIdentifier == null
      ? contacts[0]
      : contacts.find(contact => contact?.identifier === touchIdentifier)) || event;
    const clientX = Number(point?.clientX);
    const clientY = Number(point?.clientY);
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const screenX = Number(point?.screenX);
    const screenY = Number(point?.screenY);
    return {
      clientX,
      clientY,
      screenX: Number.isFinite(screenX) ? screenX : null,
      screenY: Number.isFinite(screenY) ? screenY : null,
    };
  }

  function attachmentGestureMatches(event, gesture = attachmentTrayGesture) {
    if (!gesture || event?.isPrimary === false) return false;
    if (/^touch/i.test(String(event?.type || ""))) {
      if (gesture.touchIdentifier == null) return true;
      const endedContact = /^touch(?:end|cancel)$/i.test(String(event.type || ""));
      const contacts = Array.from((endedContact ? event.changedTouches : event.touches?.length ? event.touches : event.changedTouches) || []);
      return !contacts.length || contacts.some(contact => contact?.identifier === gesture.touchIdentifier);
    }
    return gesture.pointerId == null || event?.pointerId == null || gesture.pointerId === event.pointerId;
  }

  function syncAttachmentTrayOpen(open) {
    attachmentTrayOpen = Boolean(open);
    const details = root.querySelector?.(".chat-attachments");
    if (details) details.open = attachmentTrayOpen;
  }

  function clearAttachmentTrayGestureListeners() {
    const documentRef = root.ownerDocument;
    documentRef?.removeEventListener?.("pointermove", attachmentGestureMove);
    documentRef?.removeEventListener?.("pointerup", attachmentGestureEnd);
    documentRef?.removeEventListener?.("pointercancel", attachmentGestureEnd);
    documentRef?.removeEventListener?.("touchmove", attachmentGestureMove);
    documentRef?.removeEventListener?.("touchend", attachmentGestureEnd);
    documentRef?.removeEventListener?.("touchcancel", attachmentGestureEnd);
  }

  function attachmentGestureMove(event) {
    const gesture = attachmentTrayGesture;
    if (!attachmentGestureMatches(event, gesture) || gesture.moved) return;
    const point = attachmentGesturePoint(event, gesture.touchIdentifier);
    if (!point) return;
    const hasStableScreenCoordinates = gesture.touchLike
      && Number.isFinite(gesture.startScreenX)
      && Number.isFinite(gesture.startScreenY)
      && Number.isFinite(point.screenX)
      && Number.isFinite(point.screenY);
    const distance = hasStableScreenCoordinates
      ? Math.hypot(point.screenX - gesture.startScreenX, point.screenY - gesture.startScreenY)
      : Math.hypot(point.clientX - gesture.startX, point.clientY - gesture.startY);
    if (distance < TAP_MOVE_TOLERANCE_PX) return;
    gesture.moved = true;
    syncAttachmentTrayOpen(gesture.initialOpen);
  }

  function attachmentGestureEnd(event) {
    const gesture = attachmentTrayGesture;
    if (!attachmentGestureMatches(event, gesture)) return;
    if (event?.type === "pointercancel" && gesture.touchLike) return;
    // iOS can report a shifted release point after cancelling its pointer
    // stream. Only pointermove/touchmove should classify a tap as a scroll.
    const cancelled = /cancel/i.test(String(event?.type || ""));
    attachmentTrayGesture = null;
    clearAttachmentTrayGestureListeners();
    if (root.querySelector?.(".chat-attachments")) {
      syncAttachmentTrayOpen(gesture.moved || cancelled ? gesture.initialOpen : gesture.desiredOpen);
    } else {
      // A refresh can remove the tray while a finger is still down. Keep the
      // document release listener until this point so its delayed click is
      // consumed even if the WebView retargets it to another screen action.
      attachmentTrayOpen = null;
    }
    // Commit at release so a render before the delayed WebView click preserves
    // the intent. Consume the synthetic click to prevent a second toggle.
    attachmentTrayClickSuppression = { expiresAt: Date.now() + 500 };
  }

  function beginAttachmentTrayGesture(event) {
    if (event?.isPrimary === false) return;
    if ((event?.pointerType === "mouse" || /^mouse(?:down|up)$/i.test(String(event?.type || "")))
      && event?.button != null && event.button !== 0) return;
    const summary = attachmentSummaryTarget(event?.target);
    if (!summary) return;
    const touchLike = isTouchLikePointer(event) || /^touchstart$/i.test(String(event?.type || ""));
    if (attachmentTrayGesture) {
      if (touchLike && attachmentTrayGesture.touchLike) {
        if (attachmentTrayGesture.touchIdentifier == null) {
          attachmentTrayGesture.touchIdentifier = attachmentTouchIdentifier(event);
        }
        if (attachmentTrayGesture.pointerId == null && event?.pointerId != null) {
          attachmentTrayGesture.pointerId = event.pointerId;
        }
      }
      return;
    }
    const details = summary.parentElement;
    const touchIdentifier = touchLike ? attachmentTouchIdentifier(event) : null;
    const point = attachmentGesturePoint(event, touchIdentifier);
    if (!details || !point) return;
    const initialOpen = Boolean(details.open);
    attachmentTrayGesture = {
      summary,
      pointerId: event?.pointerId ?? null,
      touchLike,
      touchIdentifier,
      startX: point.clientX,
      startY: point.clientY,
      startScreenX: point.screenX,
      startScreenY: point.screenY,
      initialOpen,
      desiredOpen: !initialOpen,
      moved: false,
    };
    const documentRef = root.ownerDocument;
    documentRef?.addEventListener?.("pointermove", attachmentGestureMove, { passive: true });
    documentRef?.addEventListener?.("pointerup", attachmentGestureEnd);
    documentRef?.addEventListener?.("pointercancel", attachmentGestureEnd);
    documentRef?.addEventListener?.("touchmove", attachmentGestureMove, { passive: true });
    documentRef?.addEventListener?.("touchend", attachmentGestureEnd);
    documentRef?.addEventListener?.("touchcancel", attachmentGestureEnd);
  }

  function isTouchLikePointer(event) {
    return ["touch", "pen"].includes(String(event?.pointerType || "").toLowerCase());
  }

  function targetContainsPoint(target, clientX, clientY, { acceptUnmeasured = true } = {}) {
    const rect = target?.getBoundingClientRect?.();
    if (!rect || !(Number(rect.width) > 0) || !(Number(rect.height) > 0)) return acceptUnmeasured;
    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number.isFinite(Number(rect.right)) ? Number(rect.right) : left + Number(rect.width);
    const bottom = Number.isFinite(Number(rect.bottom)) ? Number(rect.bottom) : top + Number(rect.height);
    return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
  }

  function activeModalDialog() {
    let active = null;
    let activeZIndex = Number.NEGATIVE_INFINITY;
    for (const dialog of root.querySelectorAll('[role="dialog"][aria-modal="true"]')) {
      if (dialog.hidden || dialog.getAttribute("aria-hidden") === "true") continue;
      const layer = dialog.closest('[data-popup-backdrop], .signature-placement-backdrop, .chat-confirmation-backdrop')
        || dialog.parentElement
        || dialog;
      const view = root.ownerDocument?.defaultView;
      const computedZIndex = Number.parseFloat(view?.getComputedStyle?.(layer)?.zIndex);
      const inlineZIndex = Number.parseFloat(layer.style?.zIndex);
      const zIndex = Number.isFinite(computedZIndex)
        ? computedZIndex
        : Number.isFinite(inlineZIndex) ? inlineZIndex : 0;
      // Equal stacking levels retain normal DOM paint order: the later modal
      // is visually above. A higher explicit z-index always wins.
      if (zIndex >= activeZIndex) {
        active = dialog;
        activeZIndex = zIndex;
      }
    }
    return active;
  }

  function attendanceDialogKeyDown(event) {
    if (!['Escape', 'Tab'].includes(event.key)
      || !root.querySelector('[data-rhid-mascot-report], [data-attendance-delete-dialog], .chat-attendance-irregularity-batch')) return;
    const dialog = activeModalDialog();
    const layer = dialog?.closest('[data-popup-close-action]');
    if (!layer || !dialog.contains(event.target)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      layer.querySelector(`button[data-action="${layer.dataset.popupCloseAction}"]`)?.click();
      return;
    }
    const controls = [...dialog.querySelectorAll('button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex="0"]')]
      .filter(control => !control.closest('[hidden]'));
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    if (!controls.length || event.target === boundary || (event.shiftKey && event.target === dialog)) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }

  function eventUsesCurrentPoint(event) {
    const clientX = Number(event?.clientX);
    const clientY = Number(event?.clientY);
    const pointerContact = /^pointer(?:down|up)$/i.test(String(event?.type || ""))
      && isTouchLikePointer(event);
    const positionedClick = event?.type === "click"
      && (Number(event?.detail) > 0 || clientX !== 0 || clientY !== 0);
    return (pointerContact || positionedClick)
      && Number.isFinite(clientX)
      && Number.isFinite(clientY);
  }

  function backdropAtCurrentPoint(event) {
    const original = event?.target?.matches?.("[data-popup-backdrop]") ? event.target : null;
    if (!eventUsesCurrentPoint(event)) return original;
    const clientX = Number(event.clientX);
    const clientY = Number(event.clientY);
    const dialog = activeModalDialog();
    if (dialog && targetContainsPoint(dialog, clientX, clientY, { acceptUnmeasured: false })) return null;
    const hit = root.ownerDocument?.elementFromPoint?.(clientX, clientY);
    return hit?.matches?.("[data-popup-backdrop]") && root.contains(hit) ? hit : null;
  }

  function actionTargetAtCurrentPoint(event) {
    const original = event?.target?.closest?.("[data-action]") || null;
    // A native <summary> owns its own open/close activation. On iOS the
    // reported coordinates can lag behind the visual layout, so consulting
    // elementFromPoint here may mistake a tap on the attachment header for a
    // button inside the tray and cancel the native details toggle.
    const attachmentSummary = event?.target?.closest?.(".chat-attachments > summary");
    if (attachmentSummary && !original) return null;
    const clientX = Number(event?.clientX);
    const clientY = Number(event?.clientY);
    if (!eventUsesCurrentPoint(event)) return original;

    const documentRef = root.ownerDocument;
    if (typeof documentRef?.elementFromPoint === "function") {
      const hit = documentRef.elementFromPoint(clientX, clientY);
      const current = hit?.closest?.("[data-action]") || null;
      // An empty area in a modal is authoritative. Never look through it for
      // a geometrically overlapping button from the covered chat underneath.
      if (!current) return null;
      const scope = activeModalDialog() || root;
      if (!scope.contains(current)) return null;
      if (current && root.contains(current) && targetContainsPoint(current, clientX, clientY)) return current;
      const positionedTargets = [...scope.querySelectorAll("[data-action]")]
        .filter(target => targetContainsPoint(target, clientX, clientY, { acceptUnmeasured: false }));
      if (positionedTargets.length === 1) return positionedTargets[0];
      return positionedTargets.includes(original) ? original : null;
    }

    return targetContainsPoint(original, clientX, clientY) ? original : null;
  }

  function rememberImmediateClick(target, command) {
    immediateClickSuppression = {
      target,
      command,
      expiresAt: Date.now() + 750,
    };
  }

  function updateReleaseOnlyMovement(release, event) {
    const point = event?.touches?.[0] || event?.changedTouches?.[0] || event;
    const currentX = Number(point?.clientX);
    const currentY = Number(point?.clientY);
    if (!release || !Number.isFinite(currentX) || !Number.isFinite(currentY)) return;
    const distanceX = Math.abs(currentX - release.startX);
    const distanceY = Math.abs(currentY - release.startY);
    if (Math.max(distanceX, distanceY) >= TAP_MOVE_TOLERANCE_PX) release.moved = true;
  }

  function pointerDown(event) {
    if (event.isPrimary !== false) {
      immediateClickSuppression = null;
      releaseOnlyClickSuppression = null;
      attachmentTrayClickSuppression = null;
    }
    beginAttachmentTrayGesture(event);
    const actionTarget = actionTargetAtCurrentPoint(event);
    const touchContact = isTouchLikePointer(event) || /^touchstart$/i.test(String(event?.type || ""));
    const releaseOnlyTarget = touchContact
      && actionTarget?.matches?.('button[data-action]:not([data-action="send-text"])')
      ? actionTarget
      : null;
    if (releaseOnlyTarget && event.isPrimary !== false) {
      releaseOnlyPointer = {
        target: releaseOnlyTarget,
        command: commandFromTarget(releaseOnlyTarget),
        attachmentSessionRevision,
        pointerId: event.pointerId,
        startX: Number(event.clientX) || 0,
        startY: Number(event.clientY) || 0,
        moved: false,
      };
    } else if (event.isPrimary !== false) {
      releaseOnlyPointer = null;
    }
  }

  function pointerMove(event) {
    attachmentGestureMove(event);
    const release = releaseOnlyPointer;
    const sameReleasePointer = release && (release.pointerId == null
      || event.pointerId == null
      || release.pointerId === event.pointerId);
    if (sameReleasePointer && !release.moved) updateReleaseOnlyMovement(release, event);
  }

  function pointerUp(event) {
    attachmentGestureEnd(event);
    const release = releaseOnlyPointer;
    const sameReleasePointer = release && (release.pointerId == null
      || event?.pointerId == null
      || release.pointerId === event.pointerId);
    if (sameReleasePointer) {
      updateReleaseOnlyMovement(release, event);
      if (release.moved || event?.type === "pointercancel"
        || (release.command?.type === 'open-file' && release.attachmentSessionRevision !== attachmentSessionRevision)) {
        releaseOnlyClickSuppression = {
          target: release.target,
          command: release.command,
          expiresAt: Date.now() + 750,
        };
      } else if (release.target && release.command) {
        event.preventDefault?.();
        const releaseX = Number(event?.clientX);
        const releaseY = Number(event?.clientY);
        const releaseClick = new root.ownerDocument.defaultView.MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: Number.isFinite(releaseX) ? releaseX : 0,
          clientY: Number.isFinite(releaseY) ? releaseY : 0,
          // A touchend has no client coordinates. Keeping detail at zero
          // makes the delegated click trust its actual target instead of
          // probing the meaningless point (0, 0).
          detail: Number.isFinite(releaseX) && Number.isFinite(releaseY) ? 1 : 0,
        });
        Object.defineProperty(releaseClick, RELEASE_CLICK_COMMAND, { value: release.command });
        // Thumbnail hydration can replace a tray button between press and
        // release. Rebind only this read-only action to the exact same file.
        const target = release.command.type === 'open-file' && !root.contains(release.target)
          ? [...root.querySelectorAll('button[data-action="open-file"]')]
            .find(node => commandFromTarget(node)?.fileId === release.command.fileId) || release.target
          : release.target;
        target.dispatchEvent(releaseClick);
        // The browser may still synthesize its own click after pointerup.
        // Consume that duplicate after the deliberate release click above.
        rememberImmediateClick(target, release.command);
      }
      releaseOnlyPointer = null;
    }
  }

  function touchStart(event) {
    if (releaseOnlyPointer || event.touches?.length !== 1) return;
    if (attachmentTrayGesture) {
      if (attachmentTrayGesture.touchLike && attachmentTrayGesture.touchIdentifier == null) {
        attachmentTrayGesture.touchIdentifier = attachmentTouchIdentifier(event);
        const point = attachmentGesturePoint(event, attachmentTrayGesture.touchIdentifier);
        if (point && !Number.isFinite(attachmentTrayGesture.startScreenX)
          && Number.isFinite(point.screenX) && Number.isFinite(point.screenY)) {
          attachmentTrayGesture.startScreenX = point.screenX;
          attachmentTrayGesture.startScreenY = point.screenY;
        }
      }
      return;
    }
    pointerDown(event);
  }

  function touchMove(event) {
    attachmentGestureMove(event);
    updateReleaseOnlyMovement(releaseOnlyPointer, event);
  }

  function touchEnd(event) {
    pointerUp(event);
  }

  function observationKeyDown(event) {
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
      || composing || event.isComposing || event.keyCode === 229
      || event.target !== composerControls.draft || lastState?.activeFlow?.id !== "launch") return;
    const message = [...(lastState.messages || [])].reverse()
      .find(item => item?.role !== "user" && (item?.type === "poll" || item?.type === "text"));
    const question = String(message?.question || message?.prompt || message?.text || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!/(?:deseja fazer alguma observacao|digite (?:diretamente )?a observacao)/i.test(question)) return;
    event.preventDefault();
    // Reuse the button's submit path and all its busy/attachment/empty guards.
    const send = composerControls["send-text"];
    if (!event.repeat && !event.target.disabled && send && !send.disabled) send.click();
  }

  function submit(event) {
    if (launchDiscountSelection.submit(event)) return;
    if (event.target?.matches?.("[data-payroll-amount]")) {
      event.preventDefault();
      const form = event.target;
      const field = form.elements.namedItem("amount");
      const value = field.value.trim();
      if (composerBusy || field.disabled || !value) return;
      emit({ type: "select-reply", label: value, replyId: `launch_payroll_split:${form.dataset.payrollAmount}:money:${value}` });
      return;
    }
    if (!event.target?.matches?.("[data-chat-form]")) return;
    event.preventDefault?.();
    if (composerBusy) return;
    if (composerControls.draft?.dataset?.diaryActivitiesInput === "true") {
      const value = diaryActivitiesForSubmission(composerControls.draft.value);
      if (!value) return;
      emit({ type: "draft-changed", value });
    }
    emit({ type: "send-text" });
  }

  function change(event) {
    const filter = event.target?.dataset?.rhidFilter;
    if (filter) {
      emit({ type: 'rhid-mascot-filter', field: filter, value: event.target.value });
      root.querySelector(`[data-rhid-filter="${filter}"]`)?.focus({ preventScroll: true });
      return;
    }
    const attendanceSelect = event.target;
    if (attendanceSelect?.matches?.('select[data-action="attendance-inline-select"]')) {
      if (attendanceSelect.disabled || composerBusy) return;
      const selected = attendanceSelect.selectedOptions[0];
      if (!selected || selected.disabled || !selected.value.startsWith("attendance_inline:")) return;
      attendanceInlineScroll = {
        top: root.querySelector('[role="log"]')?.scrollTop || 0,
        label: attendanceSelect.getAttribute('aria-label'),
        rowTop: attendanceSelect.closest('.chat-presence-table-row')?.getBoundingClientRect().top,
        sessionKey: attachmentGestureSessionKey,
        contextId: lastState?.activeFlow?.contextId,
      };
      emit({ type: "select-reply", messageId: attendanceSelect.dataset.messageId,
        replyId: selected.value, label: selected.textContent });
      return;
    }
    if (launchDiscountSelection.change(event) || provisionSelection.change(event)) return;
    if (["rhid-adjustment-time", "rhid-adjustment-reason"].includes(event.target?.dataset?.role)) { input(event); return; }
    const checkbox = event.target;
    if (checkbox?.matches?.('input[data-role="attendance-irregularity-preset"]')) {
      const dialog = attendanceIrregularityDialog;
      if (!dialog?.irregularity.completePunches || dialog.busy || checkbox.disabled) return;
      const reason = checkbox.closest('.chat-attendance-irregularity').querySelector('[data-role="attendance-irregularity-reason"]');
      if (checkbox.checked) dialog.reason = reason.value;
      dialog.nothingToReport = checkbox.checked;
      reason.value = checkbox.checked ? ATTENDANCE_NOTHING_TO_REPORT : dialog.reason;
      reason.readOnly = checkbox.checked;
      customEditReview?.highlight();
      return;
    }
    if (checkbox?.matches?.('input[data-action="attendance-holiday-toggle"]') && !checkbox.disabled) {
      const dialog = attendanceHolidayDialog;
      const id = String(checkbox.dataset.replyId || '');
      if (!dialog || dialog.busy || !dialog.options.some(option => option.id === id)) return;
      if (checkbox.checked) dialog.selectedIds.add(id);
      else dialog.selectedIds.delete(id);
      dialog.error = '';
      rerenderAttendance();
      return;
    }
    if (checkbox?.matches?.('input[data-action="epi-product-select-all"]') && !checkbox.disabled) {
      const productIds = [...checkbox.closest(".chat-epi-product-select").querySelectorAll('input[data-action="epi-product-select-toggle"]')]
        .filter(input => !input.disabled)
        .map(input => String(input.dataset.productId || ""))
        .filter(Boolean);
      emit({ type: "epi-product-select-all", productIds, selected: checkbox.checked });
      return;
    }
    if (checkbox?.matches?.('input[data-action="epi-product-select-toggle"]') && !checkbox.disabled) {
      const productId = String(checkbox.dataset.productId || "");
      emit({
        type: "epi-product-selection-changed",
        productId,
        selected: checkbox.checked,
      });
      const replacement = [...(root.querySelectorAll?.('input[data-action="epi-product-select-toggle"]') || [])]
        .find(input => String(input.dataset.productId || "") === productId);
      replacement?.focus?.();
      return;
    }
    if (checkbox?.matches?.('input[data-action="attendance-select-all"]') && !checkbox.disabled) {
      const ids = [...checkbox.closest(".chat-attendance-select").querySelectorAll('input[data-action="attendance-select-toggle"]')]
        .filter(input => !input.disabled)
        .map(input => String(input.dataset.replyId || ""));
      for (const id of ids) {
        if (!checkbox.checked) attendanceSelectedIds.delete(id);
        else if (checkbox.closest('.chat-attendance-select')?.dataset.supplierSync === 'true') attendanceSelectedIds.add(id);
        else if (!attendanceBulkEligible(attendanceOptions.get(id), attendanceSelectionPoll)) continue;
        else if (attendanceClockExempt(attendanceOptions.get(id), attendanceSelectionPoll) || !attendanceIrregularOption(id)) attendanceSelectedIds.add(id);
        else if (!attendanceSelectedIds.has(id)) attendanceIrregularityQueue.push(id);
      }
      if (attendanceIrregularityQueue.length && checkbox.checked) nextAttendanceIrregularity();
      else rerenderAttendance();
      return;
    }
    if (checkbox?.matches?.('input[data-action="launch-payroll-select-toggle"]') && !checkbox.disabled) {
      const id = String(checkbox.dataset.replyId || "");
      if (!launchPayrollEligibleIds.has(id)) return;
      if (checkbox.checked) launchPayrollSelectedIds.add(id);
      else launchPayrollSelectedIds.delete(id);
      if (lastState) {
        const state = lastState;
        lastState = null;
        render(state);
      }
      return;
    }
    if (!checkbox?.matches?.('input[data-action="attendance-select-toggle"]') || checkbox.disabled) return;
    const id = String(checkbox.dataset.replyId || "");
    if (!/^\d+$/.test(id)) return;
    if (checkbox.checked && checkbox.closest('.chat-attendance-select')?.dataset.supplierSync !== 'true'
      && openAttendanceIrregularity(id)) return;
    if (checkbox.checked) attendanceSelectedIds.add(id);
    else attendanceSelectedIds.delete(id);
    rerenderAttendance();
  }

  function compositionStart(event) {
    if (event.target === composerControls.draft) composing = true;
  }

  function compositionEnd(event) {
    if (event.target !== composerControls.draft) return;
    composing = false;
    input(event);
  }

  function render(state) {
    const sessionKey = JSON.stringify([state.sessionStatus, state.account?.homeAccountId ?? state.account?.localAccountId
      ?? state.account?.username ?? state.account?.id ?? state.account?.name ?? null]);
    const sessionChanged = sessionKey !== attachmentGestureSessionKey;
    if (sessionChanged) {
      cameras.close();
      attachmentGestureSessionKey = sessionKey;
      attachmentSessionRevision++;
      attendanceDeletionDialog = null;
      attendanceHolidayDialog = null;
    }
    const newestPoll = [...(state.messages || [])].reverse().find(message => message?.role !== "user" && message?.type === "poll");
    if (attendanceDeletionDialog && [...(state.messages || [])].reverse()
      .find(message => message?.role !== "user") !== newestPoll) attendanceDeletionDialog = null;
    const attendanceTable = newestPoll?.detail_table || newestPoll?.detailTable;
    // Inline choices replace the confirmation table rather than advance to a
    // new question. Keep its reading position across progress and the reply.
    const preserveAttendanceScroll = attendanceInlineScroll
      && attendanceInlineScroll.sessionKey === sessionKey
      && state.activeFlow?.id === 'attendance_validation'
      && state.activeFlow.contextId === attendanceInlineScroll.contextId
      && attendanceTable?.kind === 'presence';
    if (!preserveAttendanceScroll) attendanceInlineScroll = null;
    const isAttendancePoll = isAttendanceSelectionPoll(newestPoll);
    const nextAttendancePollKey = isAttendancePoll ? String(newestPoll.id || newestPoll.question || "") : "";
    if (attendanceHolidayDialog && (nextAttendancePollKey !== attendanceHolidayDialog.pollKey
      || attendanceValidationDate(newestPoll) !== attendanceHolidayDialog.date)) attendanceHolidayDialog = null;
    if (rhidAttendanceAdjustment?.presenceId !== undefined
      && (state.sessionStatus !== "authenticated" || !isAttendancePoll
        || String(newestPoll?.id || "") !== String(rhidAttendanceAdjustment.messageId))) rhidAttendanceAdjustment = null;
    if (sessionChanged || nextAttendancePollKey !== attendanceSelectionPollKey || !isAttendancePoll) {
      attendanceSelectedIds.clear();
      attendanceExpandedIds.clear();
      attendanceIrregularityBatchAsked.clear();
      attendanceIrregularityDialog = null;
      attendanceHolidayDialog = null;
      attendanceDeletionDialog = null;
      attendanceIrregularityPending = null;
      attendanceIrregularityQueue = [];
      if (attendanceReportSelection?.key === nextAttendancePollKey) {
        for (const id of attendanceReportSelection.ids) attendanceSelectedIds.add(id);
        attendanceReportSelection = null;
      }
    }
    const viewingRhid = (newestPoll?.detail_table || newestPoll?.detailTable)?.kind === "rhid_attendance";
    if (state.sessionStatus !== "authenticated" || (!viewingRhid && nextAttendancePollKey !== attendanceReportSelection?.key)) attendanceReportSelection = null;
    attendanceSelectionPollKey = nextAttendancePollKey;
    attendanceSelectionPoll = isAttendancePoll ? newestPoll : null;
    attendanceOptions = new Map(isAttendancePoll ? (newestPoll.options || []).map(option => [attendanceSelectionId(option), option]).filter(([id]) => id) : []);
    const eligibleAttendanceIds = new Set(isAttendancePoll ? (newestPoll.options || []).filter(option => !option.disabled).map(attendanceSelectionId).filter(Boolean) : []);
    for (const id of attendanceSelectedIds) {
      if (!eligibleAttendanceIds.has(id)) attendanceSelectedIds.delete(id);
    }
    const isLaunchPayrollPoll = newestPoll?.presentation === "launch_payroll_multi_select";
    const nextLaunchPayrollPollKey = isLaunchPayrollPoll ? launchPayrollSelectionKey(newestPoll) : "";
    if (nextLaunchPayrollPollKey !== launchPayrollSelectionPollKey) launchPayrollSelectedIds.clear();
    launchPayrollSelectionPollKey = nextLaunchPayrollPollKey;
    launchPayrollEligibleIds = new Set(isLaunchPayrollPoll
      ? (Array.isArray(newestPoll.options) ? newestPoll.options : []).filter(option => !option.disabled).map(launchPayrollEntryId).filter(Boolean)
      : []);
    for (const id of launchPayrollSelectedIds) {
      if (!launchPayrollEligibleIds.has(id)) launchPayrollSelectedIds.delete(id);
    }
    if (onlyDraftChanged(state)) {
      syncComposer(state, true);
      provisionSelection.sync(state, chatInteractionBusy(state, rhidAttendanceReportBusy));
      lastState = state;
      return;
    }
    const currentAttachmentTray = root.querySelector?.(".chat-attachments");
    if (currentAttachmentTray && !attachmentTrayGesture) attachmentTrayOpen = Boolean(currentAttachmentTray.open);
    const attachmentsOpen = attachmentTrayGesture
      ? attachmentTrayGesture.moved
        ? attachmentTrayOpen ?? attachmentTrayGesture.initialOpen
        : attachmentTrayGesture.desiredOpen
      : attachmentTrayOpen ?? Boolean(currentAttachmentTray?.open);
    const placement = state.signaturePlacement;
    const previousPlacement = lastState?.signaturePlacement;
    const preserveSignaturePad = signaturePadOpen && Boolean(lastState);
    const preserveSignaturePlacement = Boolean(
      signaturePlacementRuntime
      && placement?.status === "ready"
      && placement.open !== false
      && previousPlacement?.key === placement.key
      && previousPlacement?.status === placement.status,
    );
    if (placement?.key !== signaturePlacementRuntimeKey) {
      signaturePlacementRuntime?.destroy();
      signaturePlacementRuntime = null;
      signaturePlacementRuntimeKey = "";
      signaturePlacementSelection = placement?.selection || null;
      signaturePlacementScale = Number(placement?.selection?.scale) || 0.5;
      signaturePlacementStampBlob = null;
      signaturePlacementStampPoint = null;
      signaturePlacementStampKey = placement?.key || "";
      signaturePlacementClosedKey = "";
    }
    if (!placement) {
      signaturePlacementStampBlob = null;
      signaturePlacementStampPoint = null;
      signaturePlacementStampKey = "";
    }
    const renderState = placement
      ? { ...state, signaturePlacement: { ...placement, selection: signaturePlacementSelection, open: signaturePlacementClosedKey !== placement.key } }
      : state;
    const oldLaunches = root.querySelector?.(".chat-launches");
    const launchOpen = oldLaunches?.open;
    const sameLaunch = oldLaunches?.dataset.batchId === state.activeFlow?.launches?.id;
    const oldMeasurements = root.querySelector?.(".chat-measurements");
    const measurementOpen = oldMeasurements?.open;
    const sameMeasurements = oldMeasurements?.dataset.batchId === state.activeFlow?.measurementLines?.id;
    const oldProvisions = root.querySelector?.(".chat-provisions");
    const provisionOpen = oldProvisions?.open;
    const sameProvisions = oldProvisions?.dataset.batchId === state.activeFlow?.provisionLines?.id;
    const responseFinished = Boolean(lastState?.activeText && !state.activeText && !state.error);
    const pendingReportScroll = root.querySelector('.chat-pending-provisions--payments .chat-pending-provisions__list')?.scrollTop;
    const previousScroll = root.querySelector?.('[role="log"]')?.scrollTop || 0;
    const previousMascotBody = root.querySelector('.chat-rhid-mascot__body');
    const mascotScroll = previousMascotBody?.scrollTop || 0;
    const previousFocus = root.ownerDocument.activeElement;
    const previousPayrollAmount = root.querySelector("[data-payroll-amount] [name=amount]");
    const previousDeleteLayer = root.querySelector('[data-attendance-delete-dialog]');
    const deleteFocusAction = previousDeleteLayer?.contains(previousFocus) ? previousFocus.dataset.action : null;
    const sameProvisionLink = state.pendingProvisionLink && state.pendingProvisionLink === lastState?.pendingProvisionLink;
    const previousLinkFields = sameProvisionLink ? ['pending-provision-launch-id', 'pending-provision-link-child']
      .map(id => root.querySelector(`#${id}`)).filter(Boolean) : [];
    const mascotFocus = previousFocus?.closest('[data-rhid-mascot-report]') ? previousFocus : null;
    const previousRhidValidation = lastState?.rhidMascot?.validation;
    const mascotPunch = root.querySelector('[data-rhid-adjustment-dialog][data-message-id]')?.dataset;
    const mascotDateDraft = state.rhidMascot && (!state.rhidMascot.busy || state.rhidMascot.query === lastState?.rhidMascot?.query)
      ? ['rhid-start', 'rhid-end'].map(name => previousMascotBody?.querySelector(`[name="${name}"]`)).filter(Boolean)
      : [];
    const trayScroll = root.querySelector?.(".chat-file-tray")?.scrollTop || 0;
    const nextMessageKey = (state.messages || []).map(message => message.id).join("|");
    const previousCustomEdit = clearCustomEditReview();
    updateShell(renderChatMarkup(renderState, {
      showSettings: typeof onOpenSettings === "function",
      allowDemo: typeof onDemoAccess === "function",
      demo,
      signOutConfirm: signOutConfirmOpen,
      pendingDocumentDelete: Boolean(pendingDocumentDelete),
      attendanceHolidayDialog,
      attachmentSource: attachmentSourceOpen,
      datePicker: datePickerOpen,
      datePickerValue,
      rhidAttendanceReport: {
        open: rhidAttendanceReportOpen,
        directToday: rhidAttendanceReportDirectToday,
        date: rhidAttendanceReportDate,
        messageId: rhidAttendanceReportMessageId,
        busy: rhidAttendanceReportBusy,
        progress: rhidAttendanceReportProgress,
        error: rhidAttendanceReportError || rhidAttendanceMonthError,
        month: rhidAttendanceMonth,
        monthLoading: rhidAttendanceMonthLoading,
        monthKnown: rhidAttendanceMonthKnown,
        monthPresentDates: rhidAttendanceMonthPresentDates,
        monthIrregularCounts: rhidAttendanceMonthIrregularCounts,
        monthOutOfRangeCounts: rhidAttendanceMonthOutOfRangeCounts,
      },
      rhidAttendanceAdjustment,
      rhidRefresh,
      signaturePad: signaturePadOpen,
      signaturePadError,
      signaturePlacementStampApplied: Boolean(
        placement?.key && signaturePlacementStampKey === placement.key && signaturePlacementStampBlob,
      ),
      attendanceSelectedIds: [...attendanceSelectedIds],
      attendanceExpandedIds: [...attendanceExpandedIds],
      attendanceDeletionDialog,
      attendanceIrregularityDialog,
      attendanceIrregularityChecking: Boolean(attendanceIrregularityPending),
      launchPayrollSelectedIds: [...launchPayrollSelectedIds],
    }), state, { preserveSignaturePad, preserveSignaturePlacement });
    const payrollAmount = root.querySelector("[data-payroll-amount] [name=amount]");
    if (payrollAmount && previousPayrollAmount?.form?.dataset.payrollAmount === payrollAmount.form.dataset.payrollAmount) {
      payrollAmount.value = previousPayrollAmount.value;
      if (!payrollAmount.disabled && previousPayrollAmount === previousFocus) {
        payrollAmount.focus({ preventScroll: true });
        payrollAmount.setSelectionRange(previousPayrollAmount.selectionStart, previousPayrollAmount.selectionEnd);
      }
    }
    for (const previousField of mascotDateDraft) {
      const field = root.querySelector(`[name="${previousField.name}"]`);
      if (field?.defaultValue === previousField.defaultValue) field.value = previousField.value;
    }
    for (const previous of previousLinkFields) {
      const field = root.querySelector(`#${previous.id}`);
      if (!field || field.disabled) continue;
      field.value = previous.value;
      if (previous === previousFocus) {
        field.focus({ preventScroll: true });
        if (typeof previous.selectionStart === 'number') field.setSelectionRange(previous.selectionStart, previous.selectionEnd);
      }
    }
    if (state.pendingProvisionLink?.status === 'entry' && !lastState?.pendingProvisionLink) {
      root.querySelector('#pending-provision-launch-id')?.focus({ preventScroll: true });
    }
    const pendingReportList = root.querySelector('.chat-pending-provisions--payments .chat-pending-provisions__list');
    if (pendingReportList && pendingReportScroll !== undefined) pendingReportList.scrollTop = pendingReportScroll;
    attendancePickers = [...root.querySelectorAll('.chat-presence-table--batch')].map(table =>
      bindSearchableFilterSelects(table, { report: true, openOnFocus: false, popupHost: root.querySelector('.chat-shell') }));
    for (const layer of root.querySelectorAll('.chat-shell > .sfs-popup-layer')) layer.classList.add('chat-presence-picker');
    bindCustomEditReview(state, previousCustomEdit);
    provisionSelection.sync(state, chatInteractionBusy(state, rhidAttendanceReportBusy));
    launchDiscountSelection.sync(state);
    syncComposer(state);
    const attachments = root.querySelector?.(".chat-attachments");
    if (attachments) {
      attachments.open = Boolean(attachmentsOpen);
      attachmentTrayOpen = attachments.open;
    } else {
      attachmentTrayOpen = null;
    }
    const tray = root.querySelector?.(".chat-file-tray");
    const launches = root.querySelector?.(".chat-launches");
    if (launches && sameLaunch) launches.open = Boolean(launchOpen);
    const measurements = root.querySelector?.(".chat-measurements");
    if (measurements && sameMeasurements) measurements.open = Boolean(measurementOpen);
    const provisions = root.querySelector?.(".chat-provisions");
    if (provisions && sameProvisions) provisions.open = Boolean(provisionOpen);
    if (tray) tray.scrollTop = (launches && !sameLaunch) || (measurements && !sameMeasurements)
      || (provisions && !sameProvisions) ? 0 : trayScroll;
    const transcript = root.querySelector?.('[role="log"]');
    const messageChanged = messageKey !== nextMessageKey;
    if (transcript) {
      if (preserveAttendanceScroll) {
        transcript.scrollTop = attendanceInlineScroll.top;
        const anchor = [...transcript.querySelectorAll('select[data-action="attendance-inline-select"]')]
          .find(select => select.dataset.messageId === String(newestPoll.id)
            && select.getAttribute('aria-label') === attendanceInlineScroll.label);
        const row = anchor?.closest('.chat-presence-table-row');
        if (row && Number.isFinite(attendanceInlineScroll.rowTop)) {
          transcript.scrollTop += row.getBoundingClientRect().top - attendanceInlineScroll.rowTop;
        }
      } else if (responseFinished || (messageChanged && !state.activeText)) resetTranscriptPosition(transcript);
      else transcript.scrollTop = messageChanged ? transcript.scrollHeight : previousScroll;
    }
    if (!state.activeText && (lastState?.activeText || messageChanged) && !attendanceTable?.copy_offer) attendanceInlineScroll = null;
    if (responseFinished) resetComposerLayout();
    syncComposerInset();
    messageKey = nextMessageKey;
    lastState = state;
    pendingProvisionRenderDay = state.pendingProvisions ? provisionDateKey() : "";
    if (fileDragDepth > 0) showFileDropZone();
    if (signOutConfirmOpen) {
      root.querySelector('[data-action="cancel-sign-out"]')?.focus?.();
    }
    if (attachmentSourceOpen) {
      root.querySelector(typeof attachmentSourceOpen === "string" ? '[data-attachment-source-dialog] [data-action="pick-pending-provision-attachments"]' : '[data-action="pick-photos"]')?.focus?.({ preventScroll: true });
    }
    if (datePickerOpen) {
      root.querySelector('[data-role="date-picker"]')?.focus?.();
    }
    if (state.rhidMascot) {
      const panel = root.querySelector('[data-rhid-mascot-report]');
      const body = panel?.querySelector('.chat-rhid-mascot__body');
      if (body && !state.rhidMascot.busy && body.dataset.page === previousMascotBody?.dataset.page) body.scrollTop = mascotScroll;
      const dialog = activeModalDialog();
      const layer = dialog?.closest('[data-popup-backdrop]');
      if (layer?.parentElement === composerControls.shell) {
        for (const child of layer.parentElement.children) child.toggleAttribute('inert', child !== layer);
        const previousControl = dialog === panel && [...panel.querySelectorAll('button:enabled, input:enabled, select:enabled')].find(control => {
          if (previousRhidValidation) {
            return control.dataset.action === 'rhid-inconsistency-validate' && control.dataset.value === previousRhidValidation.key;
          }
          if (mascotPunch) {
            return ['messageId', 'personKey', 'slot'].every(key => control.dataset[key] === mascotPunch[key]);
          }
          if (mascotFocus?.name) return control.name === mascotFocus.name;
          return mascotFocus?.dataset.action && ['action', 'value', 'messageId', 'personKey', 'slot', 'reportDirection']
            .every(key => control.dataset[key] === mascotFocus.dataset[key]);
        });
        (previousControl || dialog.querySelector('[data-action="rhid-inconsistency-cancel"]:enabled, [data-role="rhid-adjustment-time"]:enabled') || dialog)
          .focus({ preventScroll: true });
      }
    } else if (previousMascotBody) {
      composerControls.composer?.removeAttribute('inert');
      root.querySelector('[data-action="open-rhid-mascot-report"]')?.focus({ preventScroll: true });
    }
    const deleteLayer = root.querySelector('[data-attendance-delete-dialog]');
    if (deleteLayer) {
      const dialog = activeModalDialog();
      const layer = dialog?.closest('[data-popup-backdrop]');
      if (layer?.parentElement === composerControls.shell) {
        for (const child of layer.parentElement.children) child.toggleAttribute('inert', child !== layer);
        const buttons = [...dialog.querySelectorAll('button:enabled')];
        (buttons.find(button => button.dataset.action === deleteFocusAction) || buttons[0] || dialog)
          .focus({ preventScroll: true });
      }
    } else if (previousDeleteLayer && !state.rhidMascot) {
      composerControls.composer?.removeAttribute('inert');
    }
    const completionLayer = root.querySelector('[data-attendance-completion-dialog]');
    if (completionLayer) {
      for (const child of completionLayer.parentElement.children) {
        if (child === completionLayer || child.hasAttribute('inert')) continue;
        child.setAttribute('inert', '');
        child.setAttribute('data-inert-for-attendance-completion', '');
      }
      completionLayer.querySelector('[role="dialog"]')?.focus({ preventScroll: true });
    } else {
      for (const child of root.querySelectorAll('[data-inert-for-attendance-completion]')) {
        child.removeAttribute('inert');
        child.removeAttribute('data-inert-for-attendance-completion');
      }
    }
    if (rhidAttendanceReportOpen && !root.inert) {
      const reportDialog = root.querySelector('[data-rhid-attendance-report-dialog]');
      const focusTarget = rhidAttendanceReportBusy || rhidAttendanceReportError || rhidAttendanceMonthError
        ? reportDialog
        : root.querySelector('[data-role="rhid-calendar-day"][aria-pressed="true"]') || reportDialog;
      focusTarget?.focus?.({ preventScroll: true });
    }
    syncSignaturePadOrientation();
    if (signaturePadCommit) updateSignaturePadStatus(signaturePadError);
    // SIGNATURE_GESTURE_LOCK_START: signature-pad-mount
    if (signaturePadOpen) setupSignaturePad();
    setupSignaturePlacement(renderState.signaturePlacement);
    // SIGNATURE_GESTURE_LOCK_END: signature-pad-mount
    configureSignaturePlacementStamp(renderState.signaturePlacement);
  }

  function prepareSignaturePadForFirstContact(event) {
    const canvas = event?.target?.closest?.('[data-role="signature-pad"]');
    if (!canvas) return;
    // Capture runs before the canvas handlers. The first iPhone touch can
    // arrive while the modal is still settling its flex layout; synchronizing
    // here prevents that first upward stroke from using the placeholder bitmap.
    if (resizeSignatureCanvasToDisplay(canvas)) drawSignatureStrokes(canvas);
  }

  function openPowerBiDashboard(options) {
    if (!powerBiDashboard) {
      const documentRef = root.ownerDocument || globalThis.document;
      powerBiDashboard = createPowerBiDashboardView({
        documentRef,
        host: documentRef?.body || root,
      });
    }
    return powerBiDashboard.open(options);
  }

  function setRhidAttendanceReportStatus({ busy = false, error = "", progress } = {}) {
    if (!rhidAttendanceReportOpen) return false;
    rhidAttendanceReportBusy = Boolean(busy);
    rhidAttendanceReportProgress = busy ? progress ?? rhidAttendanceReportProgress : null;
    rhidAttendanceReportError = String(error || "");
    if (lastState) { const state = lastState; lastState = null; render(state); }
    return true;
  }

  function openRhidAttendanceToday({ date = saoPauloDateIso() } = {}) {
    if (lastState?.sessionStatus !== "authenticated" || !isValidRhidReportDate(date) || rhidAttendanceReportBusy) return false;
    datePickerOpen = false;
    datePickerValue = "";
    rhidAttendanceReportOpen = true;
    rhidAttendanceReportDirectToday = true;
    rhidAttendanceReportDate = date;
    rhidAttendanceReportMessageId = "";
    rhidAttendanceReportBusy = true;
    rhidAttendanceReportProgress = null;
    rhidAttendanceReportError = "";
    rhidAttendanceMonthError = "";
    rhidAttendanceMonthLoading = false;
    const state = lastState;
    lastState = null;
    render(state);
    return true;
  }

  function setRhidAttendanceMonthStatus({ month, presentDates = [], irregularCounts = {}, outOfRangeCounts = {}, error = "" } = {}) {
    if (!rhidAttendanceReportOpen || month !== rhidAttendanceMonth) return false;
    rhidAttendanceMonthLoading = false;
    rhidAttendanceMonthKnown = !error;
    rhidAttendanceMonthPresentDates = Array.isArray(presentDates) ? presentDates : [];
    rhidAttendanceMonthIrregularCounts = !error && irregularCounts && typeof irregularCounts === "object" ? irregularCounts : {};
    rhidAttendanceMonthOutOfRangeCounts = !error && outOfRangeCounts && typeof outOfRangeCounts === "object" ? outOfRangeCounts : {};
    rhidAttendanceMonthError = String(error || "");
    if (lastState) { const state = lastState; lastState = null; render(state); }
    return true;
  }

  function setRhidAttendanceAdjustmentStatus({ busy = false, error = "", adjustmentId } = {}) {
    if (!rhidAttendanceAdjustment || (adjustmentId !== undefined && adjustmentId !== rhidAttendanceAdjustment.adjustmentId)) return false;
    rhidAttendanceAdjustment = { ...rhidAttendanceAdjustment, busy: Boolean(busy), error: String(error || "") };
    if (lastState) { const state = lastState; lastState = null; render(state); }
    return true;
  }

  function closeRhidAttendanceAdjustment({ adjustmentId } = {}) {
    if (!rhidAttendanceAdjustment || (adjustmentId !== undefined && adjustmentId !== rhidAttendanceAdjustment.adjustmentId)) return false;
    rhidAttendanceAdjustment = null;
    if (lastState) { const state = lastState; lastState = null; render(state); }
    return true;
  }

  function setRhidRefreshStatus({ busy = false, message = "", error = false } = {}) {
    rhidRefresh = { busy: Boolean(busy), message: String(message || ""), error: Boolean(error) };
    if (lastState) { const state = lastState; lastState = null; render(state); }
  }

  function closeRhidAttendanceReport({ render: shouldRender = true } = {}) {
    if (!rhidAttendanceReportOpen) return false;
    rhidAttendanceReportOpen = false;
    rhidAttendanceReportDate = "";
    rhidAttendanceReportMessageId = "";
    rhidAttendanceReportBusy = false;
    rhidAttendanceReportProgress = null;
    rhidAttendanceReportDirectToday = false;
    rhidAttendanceReportError = "";
    rhidAttendanceMonthError = "";
    if (shouldRender && lastState) { const state = lastState; lastState = null; render(state); }
    return true;
  }

  root.addEventListener("click", click);
  root.addEventListener("change", change);
  root.addEventListener("beforeinput", beforeInput);
  root.addEventListener("input", input);
  root.addEventListener("dragenter", fileDragEnter);
  root.addEventListener("dragover", fileDragOver);
  root.addEventListener("dragleave", fileDragLeave);
  root.addEventListener("drop", fileDrop);
  root.addEventListener("paste", pastedImages);
  root.addEventListener("pointerdown", pointerDown, { passive: false });
  root.addEventListener("pointermove", pointerMove, { passive: false });
  root.addEventListener("pointerup", pointerUp);
  root.addEventListener("pointercancel", pointerUp);
  root.addEventListener("pointerdown", voicePointerDown, { passive: false });
  root.addEventListener("pointermove", voicePointerMove, { passive: false });
  root.addEventListener("pointerup", voicePointerUp);
  root.addEventListener("pointercancel", voicePointerCancel);
  root.addEventListener("touchstart", touchStart, { passive: true });
  root.addEventListener("touchmove", touchMove, { passive: true });
  root.addEventListener("touchend", touchEnd);
  root.addEventListener("touchcancel", touchEnd);
  root.addEventListener("touchstart", voicePointerDown, { passive: false });
  root.addEventListener("touchmove", voiceTouchMove, { passive: false });
  root.addEventListener("touchend", voicePointerUp);
  root.addEventListener("touchcancel", voicePointerCancel);
  root.addEventListener("pointerdown", prepareSignaturePadForFirstContact, { capture: true, passive: false });
  root.addEventListener("touchstart", prepareSignaturePadForFirstContact, { capture: true, passive: false });
  root.addEventListener("submit", submit);
  root.addEventListener("compositionstart", compositionStart);
  root.addEventListener("compositionend", compositionEnd);
  root.addEventListener("keydown", voiceKeyDown);
  root.addEventListener("keydown", observationKeyDown);
  root.addEventListener("keydown", attendanceDialogKeyDown);
  root.addEventListener("keyup", voiceKeyUp);

  return Object.freeze({
    render,
    isRhidSigningHomeVisible() {
      return Boolean(root.querySelector('[data-action="open-rhid-monthly-signing"], [data-reply-id="start_today_pending_attendance"]'));
    },
    getRhidMascotNavigationRoot() {
      const panel = activeModalDialog();
      return panel?.matches('[data-rhid-mascot-report]') ? panel.closest('.chat-rhid-mascot-backdrop') : null;
    },
    chooseCaptureMode: () => cameraChooser.choose(),
    openPowerBiDashboard,
    openCameras: cameras.open,
    isCamerasOpen: cameras.isOpen,
    closeCameras: cameras.close,
    suspendCameras: cameras.suspend,
    resumeCameras: cameras.resume,
    clearCameraPreviews: cameras.clearPreviews,
    openRhidAttendanceToday,
    setRhidAttendanceReportStatus,
    setRhidAttendanceMonthStatus,
    setRhidAttendanceAdjustmentStatus,
    closeRhidAttendanceAdjustment,
    setRhidRefreshStatus,
    closeRhidAttendanceReport,
    on(type, handler) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(handler);
      return () => handlers.get(type)?.delete(handler);
    },
    destroy() {
      clearTimeout(accountingOpeningTimer);
      clearAttendancePickers();
      clearCustomEditReview();
      cameraChooser.destroy();
      signaturePadCommit = null;
      signaturePadOrientation?.destroy();
      signaturePadOrientation = null;
      signatureTrace.destroy();
      root.removeEventListener("click", click);
      root.removeEventListener("change", change);
      root.removeEventListener("beforeinput", beforeInput);
      root.removeEventListener("input", input);
      root.removeEventListener("dragenter", fileDragEnter);
      root.removeEventListener("dragover", fileDragOver);
      root.removeEventListener("dragleave", fileDragLeave);
      root.removeEventListener("drop", fileDrop);
      root.removeEventListener("paste", pastedImages);
      root.removeEventListener("pointerdown", pointerDown);
      root.removeEventListener("pointermove", pointerMove);
      root.removeEventListener("pointerup", pointerUp);
      root.removeEventListener("pointercancel", pointerUp);
      root.removeEventListener("pointerdown", voicePointerDown);
      root.removeEventListener("pointermove", voicePointerMove);
      root.removeEventListener("pointerup", voicePointerUp);
      root.removeEventListener("pointercancel", voicePointerCancel);
      root.removeEventListener("touchstart", touchStart);
      root.removeEventListener("touchmove", touchMove);
      root.removeEventListener("touchend", touchEnd);
      root.removeEventListener("touchcancel", touchEnd);
      root.removeEventListener("touchstart", voicePointerDown);
      root.removeEventListener("touchmove", voiceTouchMove);
      root.removeEventListener("touchend", voicePointerUp);
      root.removeEventListener("touchcancel", voicePointerCancel);
      clearAttachmentTrayGestureListeners();
      attachmentTrayGesture = null;
      attachmentTrayClickSuppression = null;
      attachmentTrayOpen = null;
      root.removeEventListener("pointerdown", prepareSignaturePadForFirstContact, { capture: true });
      root.removeEventListener("touchstart", prepareSignaturePadForFirstContact, { capture: true });
      root.removeEventListener("submit", submit);
      root.removeEventListener("compositionstart", compositionStart);
      root.removeEventListener("compositionend", compositionEnd);
      root.removeEventListener("keydown", voiceKeyDown);
      root.removeEventListener("keydown", observationKeyDown);
      root.removeEventListener("keydown", attendanceDialogKeyDown);
      root.removeEventListener("keyup", voiceKeyUp);
      voiceInput?.destroy();
      voiceInput = null;
      clearVoicePreview();
      voiceInputHeld = false;
      voiceInputLocked = false;
      voiceInputGestureOrigin = null;
      voiceInputPointerId = null;
      voiceInputSuppressClickUntil = 0;
      composerControls = { shell: null, composer: null, draft: null, voiceInput: null, voiceStatus: null, voicePanel: null, voiceRecordingStatus: null, voiceRecordingTime: null, voiceWaveform: null, voicePreview: null };
      fileDragDepth = 0;
      hideFileDropZone();
      composing = false;
      handlers.clear();
      powerBiDashboard?.destroy?.();
      cameras.close();
      powerBiDashboard = null;
      lastState = null;
      signaturePlacementRuntime?.destroy();
      signaturePlacementRuntime = null;
      signaturePlacementRuntimeKey = "";
      signOutConfirmOpen = false;
      pendingDocumentDelete = null;
      attachmentSourceOpen = false;
      datePickerOpen = false;
      datePickerValue = "";
      rhidAttendanceReportOpen = false;
      rhidAttendanceReportDate = "";
      rhidAttendanceReportBusy = false;
    rhidAttendanceReportProgress = null;
      rhidAttendanceReportError = "";
      rhidAttendanceMonthError = "";
      signaturePadOpen = false;
      signaturePadTargetFileId = "";
      signaturePadError = "";
      signaturePadStrokes = [];
      signaturePadCurrentStroke = null;
      signaturePadPointerId = null;
      signaturePadPointerType = null;
      signaturePadTouchIdentifier = null;
      signaturePadAnchorPoint = null;
      signaturePadMoveFamily = null;
      signaturePadListenersCleanup?.();
      root.innerHTML = "";
    },
    pauseSignaturePad() { signatureTrace.pause(); return pauseSignaturePad(); },
    openSignaturePad(fileId) { if (!signaturePadOpen) signatureTrace.reset(); return openSignaturePad(fileId); },
    cancelSignaturePad() {
      const cancel = root.querySelector('[data-action="cancel-signature-pad"]');
      cancel?.click();
      return Boolean(cancel);
    },
  });
}
