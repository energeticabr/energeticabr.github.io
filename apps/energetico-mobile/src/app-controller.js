import { createAssistantDialog } from './ui/assistant-dialog.js';
import { confirmedFinancialTimestamp } from './chat/financial-update-time.js';
import { createSefazSyncSession } from './ui/sefaz-sync-session.js';
import { createRegistrationGalleryMenu, REGISTRATION_GALLERY_CHOICES } from './ui/registration-gallery-menu.js';
import { resumeConversation } from './chat/resume-conversation.js';
import { createProvisionSettlementParentSession } from './ui/provision-settlement-parent-session.js';
import { createDdaAutoReminder } from './chat/dda-auto-reminder.js';
import { hasDdaMenuAlert, normalizeDdaReportRows } from './chat/dda-report-model.js';
import { DDA_REFUSED_STATUS } from './chat/dda-bank-status.js';
import { refreshDdaBank } from './chat/dda-bank-refresh.js';
import { createDdaDeviceScheduler } from './chat/dda-device-approval.js';
import { loadDdaPaymentLaunchFiles, waitForDdaPaymentLaunch, reconcileDdaLaunchAttachments } from './chat/dda-payment-launch.js';
import { createDdaSyncSession } from './ui/dda-sync-session.js';
import { createSicoobSyncSession } from './ui/sicoob-sync-session.js';
import { createFinancialSyncCoordinator } from './chat/financial-sync-coordinator.js';
import { PAYROLL_LAUNCH_REPLY_ID, PAYROLL_PROVISION_REPLY_ID, isSupplierPayrollMenu } from "./chat/supplier-payroll.js";
import { MEAL_VOUCHER_REPLY_ID, TRANSPORT_VOUCHER_REPLY_ID, VOUCHER_TYPES } from './chat/meal-voucher.js';
import { createMealVoucherTray } from './chat/meal-voucher-tray.js';
import { canDeleteRhidAdjustment } from './chat/rhid-adjustment-ownership.js';
import { diaryFieldVisitOptionId, isInLocoDiaryOption, selectedDiaryTypeVisitId } from './chat/diary-field-visit-options.js';
import { PAYROLL_BREAKDOWN_REPLY_ID, isPayrollBreakdownMenu } from './chat/payroll-breakdown.js';
import { createMediaThumbnail } from "./web/media-thumbnail.js";
import { signatureInkHash, signatureInkImage } from "./web/signature-trace.js";
import { locatedSignatureFileName } from "./native/signature-location.js";
import { signatureLayoutGeometry } from './web/signature-document-layout.js';
import { supportsFullNameDatabaseFilter, latestDatabaseFilter, preserveDatabaseFilterRegistrationOptions } from "./chat/database-filter.js";
import { normalizePartialDateSubmission } from "./chat/date-input.js";
import { isDemandsAreaOption, isInitialAreaSelectionMenu, showsWeeklyPayslipsInMenu } from "./chat/area-menu.js";
import { recommendEffectivePaymentDate } from "./chat/launch-payment-date-options.js";
import { attachmentFinishOption, isDiaryAttachmentPrompt, isDocumentAttachmentPrompt } from "./chat/attachment-finish.js";
import { isDiaryAttachmentFinalization, paintDiaryCompletion } from "./chat/diary-attachment-progress.js";
import { audioTranscriptionText, isAudioFile, isConstructionDiaryFlow } from "./chat/audio-transcription.js";
import { buildDailyRhidAttendanceTable, isRhidAttendanceDayFinalized, isValidRhidReportDate, rhidIrregularCountsByDate, rhidOutOfRangeCountsByDate, rhidUpdateLabel, shiftRhidReportDate } from "./chat/rhid-attendance-table.js";
import { indexRhidMonthlyHours, indexRhidMonthlyInconsistencies, rhidMascotAmbiguousNames, rhidMascotDay, rhidMascotFilters, rhidMascotMonths, rhidMascotPageSize, rhidMascotPunchMode } from './chat/rhid-mascot-report.js';
import { attendanceDeletablePunchContext, attendanceEditablePunchContext, attendanceRhidOptionContext, attendanceRhidPollEligible, attendanceValidationDate, buildAttendanceRhidBadge, isPendingAttendancePoll, pendingAttendanceDeletionContext } from "./chat/attendance-rhid-badges.js";
import { createAttendanceIrregularityData } from './chat/attendance-irregularity-data.js';
import { canCopyAttendanceIrregularity } from './chat/attendance-irregularity.js';
import {
  PRESENCE_OTHER_DATES_REPLY_ID,
  expandPresenceDatesMessage,
  latestPresenceValidationDate,
  presenceDateKey,
  scopePresenceResult,
} from "./chat/presence-date-scope.js";
import { normalizeConstructionDiaryText } from "./ui/construction-diary-text.js";
import { provisionDateKey, provisionDayOffset } from "./chat/pending-provision-dates.js";
import { decorateReportNavigation, getReportNeighbors, retainReportPresentation } from "./ui/report-navigation.js";
import { reportOrientation } from './native/report-orientation.js';
import { createReportSessionCache } from "./report-session-cache.js";
import { observeReportMutations, observeReportMutationFactory } from "./report-mutations.js";
import { subscribeDataMutations } from "../../../portal/data/data-mutations.js";
import { taxGuideStatus } from "./chat/tax-guides-gallery-model.js";
import { SHAREPOINT_SITES } from "../../../portal/config.js";
import { createNfeProposalAttachmentStore } from './chat/nfe-proposal-attachment-store.js';
import { decorateReportPrint, openFilteredReportPdf, preserveReportPdfReturn } from "./ui/report-print.js";
import { beginLoadingTask } from "./ui/loading-task.js";
import { createAcquisitionProgress } from "./chat/acquisition-progress.js";
import { validateAttachment } from "./chat/file-policy.js";
import { cameraStatusAlertsEnabled, createCameraStatusNotifications, setCameraStatusAlertsEnabled } from "./chat/camera-status-notifications.js";
import { createRhidMonthlySigningData, rhidSigningMonth, rhidSigningButtonState } from './chat/rhid-monthly-signing-data.js';
import { rhidMonthDateBounds, rhidNameKey } from './chat/rhid-monthly-model.js';
import { createRhidMonthlyPreviewData, rhidDecemberPreviewDate } from './chat/rhid-monthly-preview.js';
import { createRhidPreviewSignatureStore } from './chat/rhid-preview-signature-store.js';

async function defaultSignPdfAttachment(input) {
  const module = await import("./web/pdf-signing.js");
  return module.signPdfAttachment(input);
}

async function defaultLoadBernardoSignature() {
  return (await import("./web/signature-stamp.js")).loadBernardoStamp();
}

async function defaultLoadRhidReportLogo({ signal } = {}) {
  const response = await fetch(new URL('../../../assets/logo-energetica-oficial.png', import.meta.url), { signal });
  if (!response.ok) throw new Error('Não foi possível carregar a logo do relatório RHID. Tente novamente.');
  return new Uint8Array(await response.arrayBuffer());
}

async function defaultLaunchGalleryFactory(options) {
  const { createLaunchGallery } = await import("./ui/launch-gallery-view.js");
  return createLaunchGallery(options);
}

async function defaultOrdersGalleryFactory(options) {
  const { createOrdersGallery } = await import("./ui/orders-gallery-view.js");
  return createOrdersGallery(options);
}

async function defaultOrdersGalleryDataFactory(options) {
  const { createOrdersGalleryData } = await import("./chat/orders-gallery-data.js");
  return createOrdersGalleryData(options);
}

async function defaultTasksGalleryFactory(options) {
  const { createTasksGallery } = await import("./ui/tasks-gallery-view.js");
  return createTasksGallery(options);
}

async function defaultTasksGalleryDataFactory(options) {
  const { createTasksGalleryData } = await import("./chat/orders-gallery-data.js");
  return createTasksGalleryData(options);
}

async function defaultPaymentLedgerFactory(options) {
  const { createPaymentLedgerView } = await import('./ui/payment-ledger-view.js');
  return createPaymentLedgerView(options);
}

async function defaultProvisionReportFactory(options) {
  const { createProvisionReportView } = await import('./ui/provision-report-view.js');
  return createProvisionReportView(options);
}

async function defaultTrancidReportFactory(options) {
  return (await import('./ui/trancid-report-view.js')).createTrancidReportView(options);
}

async function defaultTrancidReportDataFactory(options) {
  return (await import('./chat/trancid-report-data.js')).createTrancidReportData(options);
}

async function defaultOrderValidationReportFactory(options) {
  const { createOrderValidationReportView } = await import('./ui/order-validation-report-view.js');
  return createOrderValidationReportView(options);
}

async function defaultManagementReportFactory(options) {
  const { createManagementReportView } = await import('./ui/management-report-view.js');
  return createManagementReportView(options);
}

async function defaultAttendanceSummaryFactory(options) {
  const { createAttendanceSummaryReportView } = await import('./ui/attendance-summary-view.js');
  return createAttendanceSummaryReportView(options);
}

async function defaultAttendanceSummaryDataFactory(options) {
  const { createAttendanceSummaryData } = await import('./chat/attendance-summary-data.js');
  return createAttendanceSummaryData(options);
}

async function defaultStageProgressFactory(options) {
  const { createStageProgressReportView } = await import('./ui/stage-progress-view.js');
  return createStageProgressReportView(options);
}

async function defaultGanttFactory(options) {
  const { createStageGanttView } = await import('./ui/stage-gantt-view.js');
  return createStageGanttView(options);
}

async function defaultStageProgressDataFactory(options) {
  const { createStageProgressData } = await import('./chat/stage-progress-data.js');
  return createStageProgressData(options);
}

async function defaultSupplierPayrollReportFactory(options) {
  const { createSupplierPayrollReportView } = await import('./ui/supplier-payroll-report-view.js');
  return createSupplierPayrollReportView(options);
}

async function defaultSupplierPayrollReportDataFactory(options) {
  const { createSupplierPayrollReportData } = await import('./chat/supplier-payroll-report-data.js');
  return createSupplierPayrollReportData(options);
}

async function defaultCommercialReceiptsViewFactory(options) {
  const { createCommercialReceiptsReportView } = await import('./ui/commercial-receipts-view.js');
  return createCommercialReceiptsReportView(options);
}

async function defaultCommercialReceiptsDataFactory(options) {
  const { createCommercialReceiptsData } = await import('./chat/commercial-receipts-data.js');
  return createCommercialReceiptsData(options);
}

async function defaultCommercialMilestonesViewFactory(options) {
  const { createCommercialMilestonesReportView } = await import('./ui/commercial-milestones-view.js');
  return createCommercialMilestonesReportView(options);
}

async function defaultCommercialMilestonesDataFactory(options) {
  const { createCommercialMilestonesData } = await import('./chat/commercial-milestones-data.js');
  return createCommercialMilestonesData(options);
}

async function defaultCommercialDocumentsViewFactory(options) {
  const { createCommercialDocumentsReportView } = await import('./ui/commercial-documents-view.js');
  return createCommercialDocumentsReportView(options);
}

async function defaultCommercialDocumentsDataFactory(options) {
  const { createCommercialDocumentsData } = await import('./chat/commercial-documents-data.js');
  return createCommercialDocumentsData(options);
}

async function defaultSacPathologiesViewFactory(options) {
  const { createSacPathologiesReportView } = await import('./ui/sac-pathologies-view.js');
  return createSacPathologiesReportView(options);
}

async function defaultSacPathologiesDataFactory(options) {
  const { createSacPathologiesData } = await import('./chat/sac-pathologies-data.js');
  return createSacPathologiesData(options);
}

async function defaultDepreciationReportViewFactory(options) {
  const { createDepreciationReportView } = await import('./ui/depreciation-report-view.js');
  return createDepreciationReportView(options);
}

async function defaultDepreciationReportDataFactory(options) {
  const { createDepreciationReportData } = await import('./chat/depreciation-report-data.js');
  return createDepreciationReportData(options);
}

async function defaultDocumentControlReportViewFactory(options) {
  const { createDocumentControlReportView } = await import('./ui/document-control-report-view.js');
  return createDocumentControlReportView(options);
}

async function defaultDocumentControlReportDataFactory(options) {
  const { createDocumentControlReportData } = await import('./chat/document-control-report-data.js');
  return createDocumentControlReportData(options);
}

async function defaultTaskAssociationReportViewFactory(options) {
  const { createTaskAssociationReportView } = await import('./ui/task-association-report-view.js');
  return createTaskAssociationReportView(options);
}

async function defaultTaskAssociationReportDataFactory(options) {
  const { createTaskAssociationReportData } = await import('./chat/task-association-report-data.js');
  return createTaskAssociationReportData(options);
}

async function defaultContractorControlReportViewFactory(options) {
  const { createContractorControlReportView } = await import('./ui/contractor-control-report-view.js');
  return createContractorControlReportView(options);
}

async function defaultGeneralSummaryReportViewFactory(options) {
  const { createGeneralSummaryReportView } = await import('./ui/general-summary-report-view.js');
  return createGeneralSummaryReportView(options);
}

async function defaultGeneralSummaryReportDataFactory(options) {
  const { createGeneralSummaryData } = await import('./chat/general-summary-report-data.js');
  return createGeneralSummaryData(options);
}

async function defaultRecentDiaryActivitiesDataFactory(options) {
  const { createRecentConstructionDiaryActivitiesData } = await import('./chat/recent-construction-diary-activities.js');
  return createRecentConstructionDiaryActivitiesData(options);
}

async function defaultDiaryFieldVisitDataFactory(options) {
  return (await import('./chat/diary-field-visits.js')).createDiaryFieldVisitData(options);
}

async function defaultPaymentLedgerDataFactory(options) {
  const { createSpendingReportsData } = await import('./chat/spending-reports-data.js');
  return createSpendingReportsData(options);
}

async function defaultContractorReportDataFactory(options) {
  const { createContractorReportData } = await import("./chat/contractor-report-data.js");
  return createContractorReportData(options);
}

async function defaultPaymentProgrammingGalleryFactory(options) {
  const { createPaymentProgrammingGallery } = await import("./ui/payment-programming-gallery-view.js");
  return createPaymentProgrammingGallery(options);
}

async function defaultPaymentProgrammingGalleryDataFactory(options) {
  const { createPaymentProgrammingGalleryData } = await import("./chat/orders-gallery-data.js");
  return createPaymentProgrammingGalleryData(options);
}

async function defaultRecurringExpensesGalleryFactory(options) {
  const { createRecurringExpensesGallery } = await import("./ui/recurring-expenses-gallery-view.js");
  return createRecurringExpensesGallery(options);
}

async function defaultRecurringExpensesGalleryDataFactory(options) {
  const { createRecurringExpensesGalleryData } = await import("./chat/orders-gallery-data.js");
  return createRecurringExpensesGalleryData(options);
}

async function defaultDdaReportFactory(options) {
  const { createDdaReportView } = await import("./ui/dda-report-view.js");
  return createDdaReportView(options);
}

async function defaultNfeReportFactory(options) {
  const { createNfeReportView } = await import("./ui/nfe-report-view.js");
  return createNfeReportView(options);
}

async function defaultSicoobTransactionReportFactory(options) {
  const { createSicoobTransactionReportView } = await import("./ui/sicoob-transaction-report-view.js");
  return createSicoobTransactionReportView(options);
}

async function defaultRegistrationGalleryFactory(options) {
  if (options.kind === 'taxGuides' && options.presentation === 'report') {
    const { createTaxGuidesReportView } = await import('./ui/tax-guides-report-view.js');
    return createTaxGuidesReportView(options);
  }
  if (options.kind === 'registrationMenu') {
    return createRegistrationGalleryMenu(options);
  }
  if (options.kind === 'assetMenu') {
    const { createAssetGalleryMenu } = await import('./ui/asset-gallery-menu.js');
    return createAssetGalleryMenu(options);
  }
  if (options.kind === "contractorEmployment") {
    const { createContractorEmploymentView } = await import("./ui/contractor-employment-view.js");
    return createContractorEmploymentView(options);
  }
  const { createRegistrationGallery } = await import("./ui/registration-gallery-view.js");
  return createRegistrationGallery(options);
}

async function defaultRegistrationGalleryDataFactory(options) {
  if (options.kind === "contractorEmployment") {
    const { createContractorEmploymentData } = await import("./chat/contractor-employment-data.js");
    return createContractorEmploymentData(options);
  }
  const { createRegistrationGalleryData } = await import("./chat/registration-gallery-data.js");
  return createRegistrationGalleryData(options);
}

async function defaultProvisionSettlementParentEditorFactory(options) {
  const [{ createProvisionSettlementParentEditor }] = await Promise.all([
    import('./ui/provision-settlement-parent-editor.js'), import('./ui/provision-settlement-parent-editor.css'),
  ]);
  return createProvisionSettlementParentEditor(options);
}

async function defaultPendingProvisionAttachmentsDataFactory(options) {
  const { createPendingProvisionAttachmentsData } = await import("./chat/orders-gallery-data.js");
  return createPendingProvisionAttachmentsData(options);
}

async function defaultHrPayrollGalleryDataFactory(options) {
  const { createHrPayrollGalleryData } = await import("./chat/orders-gallery-data.js");
  return createHrPayrollGalleryData(options);
}

async function defaultHrPayrollGalleryFactory(options) {
  const { createHrPayrollGallery } = await import("./ui/hr-payroll-gallery-view.js");
  return createHrPayrollGallery(options);
}

async function defaultPayrollSheetCreateFactory(options) {
  const { createPayrollSheetCreateView } = await import("./ui/payroll-sheet-create-view.js");
  return createPayrollSheetCreateView(options);
}

async function defaultSupplierPayrollFactory(options) {
  const { createSupplierPayrollView } = await import("./ui/supplier-payroll-view.js");
  return createSupplierPayrollView(options);
}

async function defaultSupplierPayrollDataFactory(options) {
  const { createSupplierPayrollData } = await import("./chat/supplier-payroll-data.js");
  return createSupplierPayrollData(options);
}
async function defaultPayrollProvisionFactory(options) {
  const { createPayrollProvisionView } = await import('./ui/payroll-provision-view.js');
  return createPayrollProvisionView(options);
}

async function defaultMealVoucherFactory(options) {
  const { createMealVoucherView } = await import('./ui/meal-voucher-view.js');
  return createMealVoucherView(options);
}

async function defaultMealVoucherDataFactory(options) {
  const { createMealVoucherData } = await import('./chat/meal-voucher-data.js');
  return createMealVoucherData(options);
}

async function defaultPayrollBreakdownFactory(options) {
  const { createPayrollBreakdownView } = await import('./ui/payroll-breakdown-view.js');
  return createPayrollBreakdownView(options);
}

async function defaultPayrollBreakdownDataFactory(options) {
  const { createPayrollBreakdownData } = await import('./chat/payroll-breakdown-data.js');
  return createPayrollBreakdownData(options);
}

function errorMessage(error, fallback) {
  return error?.message || fallback;
}

function pendingProvisionUploadError(error) {
  const validationMessages = new Set([
    'O nome do arquivo não é permitido.', 'O tamanho do arquivo não é permitido.',
    'O tipo deste arquivo não é permitido.', 'O arquivo selecionado não pode ser lido.',
  ]);
  if (error instanceof RangeError && validationMessages.has(error.message)) return error.message;
  if ([401, 403].includes(Number(error?.status)) || error?.code === 'AUTH_REQUIRED') {
    return 'A sessão Microsoft não autorizou o envio. Entre novamente e tente reenviar o arquivo.';
  }
  if (Number(error?.status) === 413) return 'O arquivo ultrapassa o tamanho aceito pelo SharePoint.';
  if (Number(error?.status) === 429) return 'O SharePoint está limitando os envios. Aguarde e tente novamente.';
  return 'O envio não foi confirmado. Confira a conexão e tente novamente.';
}

export function shouldRemoveSignedSource(targetId, preserveSource) {
  return Boolean(String(targetId || "").trim())
    && preserveSource !== true;
}

function withTimeout(promise, timeoutMs, message) {
  const duration = Math.max(1, Number(timeoutMs) || 15_000);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), duration);
    timer?.unref?.();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function currentQuestion(messages) {
  return messages.filter(message => message.role === "assistant")
    .map(message => message.question || message.text || message.caption || "")
    .filter(Boolean).join("\n");
}

function sameRecordsExceptPreview(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((record, index) => {
    const candidate = right[index];
    if (record === candidate) return true;
    if (!record || !candidate || typeof record !== "object" || typeof candidate !== "object") return false;
    const keys = new Set([...Object.keys(record), ...Object.keys(candidate)]);
    keys.delete("previewUrl");
    return [...keys].every(key => record[key] === candidate[key]);
  });
}

function newUploadMessageId() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const hex = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.padEnd(32, "0").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const PORTAL_MAIN_MENU_CONFIRM_ID = "portal_confirm_main_menu";
const LAUNCH_GALLERY_ID = "action_launch_gallery";
const ORDERS_GALLERY_ID = "action_orders_gallery";
const TASKS_GALLERY_ID = "action_tasks_gallery";
const PAYMENT_LEDGER_ID = 'action_payment_ledger';
const CARGOS_TABLE_ID = 'action_cargos_table';
const ATTENDANCE_SUMMARY_ID = 'action_attendance_summary';
const RHID_MASCOT_ACTION = 'open-rhid-mascot-report';
const HOLERITE_REPORT_ACTION = 'open-holerite-report';
const WEEKLY_PAYSLIPS_ACTION = 'action_hr_weekly_payslips';
const WEEKLY_PAYSLIP_MENU_REFRESH_MS = 5 * 60_000;
const DEMANDS_MENU_REFRESH_MS = 5 * 60_000;
const ACCOUNTING_PAYSLIPS_ACTION = 'action_hr_accounting_payslips';
const STAGE_PROGRESS_ID = 'action_stage_progress';
const STAGE_GANTT_ACTION = 'open-stage-gantt';
const STAGE_DEMONSTRATIVE_FLOW = 'construction_stage_demonstrative_create';
const STAGE_PROGRESS_SCOPES = Object.freeze(['Sites.Read.All']);
const SUPPLIER_PAYROLL_REPORT_ID = 'action_supplier_payroll_report';
const SUPPLIER_PAYROLL_REPORT_SCOPES = Object.freeze(['Sites.Read.All']);
const COMMERCIAL_RECEIPTS_ID = 'action_commercial_receipts';
const COMMERCIAL_RECEIPTS_SCOPES = Object.freeze(['Sites.Read.All']);
const COMMERCIAL_MILESTONES_ID = 'action_commercial_milestones';
const COMMERCIAL_MILESTONES_SCOPES = Object.freeze(['Sites.Read.All']);
const COMMERCIAL_DOCUMENTS_ID = 'action_commercial_documents';
const COMMERCIAL_DOCUMENTS_SCOPES = Object.freeze(['Sites.Read.All']);
const SAC_PATHOLOGIES_ID = 'action_sac_pathologies';
const SAC_PATHOLOGIES_SCOPES = Object.freeze(['Sites.Read.All']);
export const DEPRECIATION_REPORT_ID = 'home-depreciation-report';
const DEPRECIATION_REPORT_SCOPES = Object.freeze(['Sites.Read.All']);
export const DOCUMENT_CONTROL_REPORT_ID = 'home-document-control-report';
const DOCUMENT_CONTROL_REPORT_SCOPES = Object.freeze(['Sites.Read.All']);
const DOCUMENT_CONTROL_ATTACHMENT_SCOPES = Object.freeze([`https://${SHAREPOINT_SITES.personal.host}/AllSites.Write`]);
export const TASK_ASSOCIATION_REPORT_ID = 'home-task-association-report';
const TASK_ASSOCIATION_REPORT_SCOPES = Object.freeze(['Sites.Read.All']);
export const CONTRACTOR_CONTROL_REPORT_ID = 'home-contractor-control-report';
export const GENERAL_SUMMARY_REPORT_ID = 'header-general-summary-report';
const MANAGEMENT_REPORT_ID = 'action_management_report';
const PROVISION_REPORT_ID = 'provision-report';
const ORDER_VALIDATION_REPORT_ID = 'order-validation-report';
const PAYMENT_PROGRAMMING_GALLERY_ID = "action_payment_programming_gallery";
const RECURRING_EXPENSES_GALLERY_ID = "action_recurring_expenses_gallery";
const POWERBI_DASHBOARD_REPLY_ID = "action_powerbi_dashboard";
const POWERBI_SCOPES = Object.freeze(["https://analysis.windows.net/powerbi/api/Report.Read.All"]);
const REGISTRATION_GALLERY_KIND = Object.freeze({
  action_hr_tax_guides_gallery: 'taxGuides',
  action_notas_fiscais_sefaz_gallery: "notas_fiscais_sefaz",
  action_dda_gallery: "dda",
  action_dda_report: "ddaReport",
  action_nfe_report: "nfeReport",
  action_sicoob_transaction_report: "sicoobTransactionReport",
  action_hr_gallery_presencas: "presenceDescriptions",
  action_hr_gallery_validar_presencas: "presenceDescriptions",
  action_hr_gallery_funcionarios: "contractorEmployment",
  action_financial_movement_gallery: 'financial_movement',
  action_investment_gallery: 'investment',
  action_institution_gallery: 'institution',
  action_investment_type_gallery: 'investment_type',
  action_profitability_gallery: 'profitability',
  action_taxation_gallery: 'taxation',
  action_provision_description_gallery: "provisionDescription",
  action_group_gallery: "group",
  action_family_gallery: "family",
  action_subfamily_gallery: "subfamily",
  action_product_gallery: "product",
  action_supplier_gallery: "supplier",
  action_account_gallery: "account",
  action_material_type_gallery: "materialType",
  action_unit_of_measure_gallery: "unitOfMeasure",
  action_branch_gallery: "branch",
  action_documents_gallery: "documents",
  action_asset_gallery: "asset",
  action_asset_hub: 'assetMenu',
  action_registration_hub: 'registrationMenu',
  action_asset_launches_gallery: 'assetLaunches',
  action_asset_function_gallery: "assetFunction",
  action_asset_product_gallery: "assetProduct",
  action_asset_group_gallery: "assetGroup",
  action_work_diary_gallery: "workDiary",
  action_quote_gallery: "quotes",
  action_contract_gallery: "contracts",
  action_contract_line_gallery: "contractLines",
  action_measurement_gallery: "measurements",
  action_measurement_line_gallery: "measurementLines",
  action_stage_demonstrative_gallery: "stageDemonstratives",
  action_construction_stage_gallery: "constructionStages",
  action_recurring_tasks_gallery: "recurringTasks",
  action_delegated_tasks_gallery: "delegatedTasks",
});
const DOCUMENT_SIGNING_EDIT_SIGNATURE_ID = "document_signing_edit_signature";
const GALLERY_CREATION_ACTIONS = Object.freeze({
  action_hr_gallery_presencas: ["action_create_supplier_attendance", "CRIAR PRESENÇA DE FORNECEDOR"],
  action_hr_gallery_validar_presencas: ["action_create_supplier_attendance", "CRIAR PRESENÇA DE FORNECEDOR"],
  action_financial_movement_gallery: ['action_financial_movement', 'APONTAR MOVIMENTAÇÃO'],
  action_investment_gallery: ['action_register_investment', 'CADASTRO INVESTIMENTO'],
  action_institution_gallery: ['action_register_institution', 'CADASTRO INSTITUIÇÃO'],
  action_investment_type_gallery: ['action_register_investment_type', 'CADASTRO TIPO INVESTIMENTO'],
  action_profitability_gallery: ['action_register_profitability', 'CADASTRO DE RENTABILIDADE'],
  action_taxation_gallery: ['action_register_taxation', 'CADASTRO TRIBUTAÇÃO'],
  action_provision_description_gallery: ["action_payment", "CRIAR UMA PROVISÃO DE PAGAMENTO"],
  action_launch_gallery: ["action_launch", "EFETUAR LANÇAMENTO"],
  action_orders_gallery: ["action_pending_order_registration", "EFETUAR CADASTRO DE PEDIDO (NOTAS PENDENTES)"],
  action_tasks_gallery: ["action_task", "ADICIONAR UMA NOVA TAREFA"],
  action_payment_programming_gallery: ["action_payment", "CRIAR UMA PROVISÃO DE PAGAMENTO"],
  action_recurring_expenses_gallery: ["action_recurring_expense", "CRIAR UMA DESPESA RECORRENTE"],
  action_group_gallery: ["action_register_supply_group", "CADASTRAR GRUPO"],
  action_family_gallery: ["action_register_supply_family", "CADASTRAR FAMÍLIA"],
  action_subfamily_gallery: ["action_register_supply_subfamily", "CADASTRAR SUBFAMÍLIA"],
  action_product_gallery: ["action_register_supply_product", "CADASTRAR PRODUTO"],
  action_documents_gallery: ["action_document", "ADICIONAR UM NOVO DOCUMENTO"],
  action_asset_gallery: ["action_register_fixed_asset", "CADASTRAR IMOBILIZADO"],
  action_asset_function_gallery: ["action_register_fixed_asset_function", "CADASTRAR FUNÇÃO DO IMOBILIZADO"],
  action_asset_product_gallery: ["action_register_fixed_asset_product", "CADASTRAR PRODUTO IMOBILIZADO"],
  action_asset_group_gallery: ["action_register_fixed_asset_group", "CADASTRAR GRUPO IMOBILIZADO"],
  action_work_diary_gallery: ["action_create_construction_diary", "CADASTRAR DIÁRIO DE OBRAS"],
  action_quote_gallery: ["action_create_new_quotation", "CRIAR NOVA COTAÇÃO"],
  action_contract_gallery: ["action_register_contractor_contract", "CADASTRAR CONTRATO DE EMPREITEIRO"],
  action_contract_line_gallery: ["action_register_contract_line", "CADASTRAR LINHA CONTRATO"],
  action_measurement_gallery: ["action_register_measurement", "CADASTRAR MEDIÇÃO"],
  action_measurement_line_gallery: ["action_register_measurement_line", "CADASTRAR LINHA MEDIÇÃO"],
  action_stage_demonstrative_gallery: ["action_create_construction_stage_demonstrative", "CRIAR DEMONSTRATIVO DE ETAPA"],
  action_construction_stage_gallery: ["action_register_construction_stage", "CADASTRO DE ETAPA OBRA"],
  action_recurring_tasks_gallery: ["action_recurring_task_registration", "CADASTRAR TAREFA RECORRENTE"],
  action_delegated_tasks_gallery: ["action_delegated_task", "CRIAR UMA TAREFA DELEGADA"],
});
const DOCUMENT_SIGNING_REOPEN_LAST_ID = "document_signing_reopen_last";
const GALLERY_EMBEDDED_REGISTRATIONS = [
  [['register_fixed_asset_item'], ['fixed_asset_registration'], 'fixed_asset_product_registration', ['item_imobilizado']],
  [['financial_catalog_create'], ['fixed_asset_product_registration'], 'fixed_asset_group_registration', ['grupo_produto_imobilizado']],
  [['financial_catalog_create'], ['fixed_asset_product_registration'], 'fixed_asset_function_registration', ['funcao_produto_imobilizado']],
  [['register_supplier', 'NOVO_FORNECEDOR', 'payment_supplier_registration', 'new_quotation_supplier_registration'],
    ['launch', 'payment', 'recurring_expense', 'new_quotation'], 'supply_supplier_registration'],
  [['register_product'], ['launch', 'payment'], 'supply_product_registration'],
  [['NOVO'], ['launch', 'payment'], 'supply_product_registration', ['produto_lancamento', 'produto_pagamento']],
  [['register_subfamily', 'NOVO_SUBFAMILIA_PRODUTO'], ['supply_product_registration'], 'supply_subfamily_registration'],
  [['register_family', 'NOVO_FAMILIA_SUBFAMILIA'], ['supply_subfamily_registration'], 'supply_family_registration'],
  [['register_group', 'NOVO_GRUPO_FAMILIA'], ['supply_family_registration'], 'supply_group_registration'],
  [['register_new_document_type'], ['document'], 'document_type_registration'],
  [['register_new_document_group'], ['document_type_registration'], 'document_group_registration'],
  [['financial_catalog_create'], ['financial_movement'], 'institution_registration', ['instituicao_movimentacao']],
  [['financial_catalog_create'], ['financial_movement'], 'investment_registration', ['descricao_movimentacao']],
  [['financial_catalog_create'], ['investment_registration'], 'institution_registration', ['instituicao_cadastro_investimento']],
  [['NOVO_DEMONSTRATIVO_ETAPA_ATIVIDADE'], ['construction_stage_demonstrative_create'],
    'hr_activity_registration', ['atividade_demonstrativo_etapa']],
];
const DOCUMENT_SIGNING_POSITION_BACK_ID = "document_signing_position_back";
const DOCUMENT_LINE_FINALIZE_ID = "document_line_finalize";
const EPI_ORDER_BLANK_REPLY_ID = "document_signing_epi_order_blank";
const EPI_SUPPLIER_DOCUMENT_BLANK_REPLY_ID = "document_signing_epi_supplier_document_blank";
const NAVIGATION_BACK_ID = "navigation_back";
const FLOW_REMINDER_DELAY_MS = 5 * 60 * 1000;
const FLOW_REMINDER_TITLE = "Energético";
const ATTACHMENT_REMINDER_DELAY_MS = 5 * 60 * 1000;
const ATTACHMENT_REMINDER_BODY = "Anexo recebido há 5 minutos sem postagem";
const SHARED_IMPORT_TIMEOUT_MS = 15_000;
const RESUME_LISTENER_TIMEOUT_MS = 5_000;
const AUTH_INITIALIZE_TIMEOUT_MS = 15_000;
// Interactive Microsoft login includes the system browser, MFA and possible
// Conditional Access. Fifteen seconds is enough for silent restoration but
// can expire while the user is still completing the browser step.
const AUTH_SIGN_IN_TIMEOUT_MS = 120_000;
const PENDING_PROVISION_REMINDER_KEY = "energetico.pending-provision-reminder";
const PENDING_PROVISION_AUTO_INTERVAL_MS = 30 * 60 * 1000;
const PENDING_PROVISION_EVE_DISMISSAL_LIMIT = 2;
const PENDING_PROVISION_ATTACHMENT_CONCURRENCY = 4;
const DOCUMENT_LINE_SELECTION_KEY = "energetico.document-line-selection";
const MEDIA_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;

function isMenuFlow(flow) {
  return String(flow?.id || "").trim().toLocaleLowerCase("pt-BR").startsWith("menu:");
}

function isAttachmentStagingSubmenu(flow) {
  return flow?.id === "menu:choosing_action" || flow?.id === "menu:choosing_subaction";
}

function documentSigningFlow(flow) {
  return String(flow?.id || "").trim().toLocaleLowerCase("pt-BR") === "document_signing";
}

function normalizedChoiceText(value) {
  return String(value || "").trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

function lineAdditionDecision(result, activeFlow) {
  if (!documentSigningFlow(activeFlow)) return null;
  const latestPoll = [...(Array.isArray(result?.messages) ? result.messages : [])]
    .reverse()
    .find(message => message?.role !== "user" && message?.type === "poll");
  if (!latestPoll || !Array.isArray(latestPoll.options)) return null;
  const question = normalizedChoiceText(latestPoll.question || latestPoll.prompt || latestPoll.text);
  if (!/(?:outro\s+produto|outra\s+linha|mais\s+(?:um|uma)\s+produto)/i.test(question)) return null;
  const matchingOption = pattern => latestPoll.options.find(option => {
    const replyId = normalizedChoiceText(option?.reply || option?.id);
    const label = normalizedChoiceText(option?.label || option?.title);
    return pattern.test(replyId) || pattern.test(label.replace(/^[✅❌]\s*/u, ""));
  }) || null;
  const advanceOption = matchingOption(/^(?:sim|yes)\b/);
  if (!advanceOption) return null;
  return {
    advanceOption,
    finalizeOption: matchingOption(/^(?:nao|no)\b/),
  };
}

function documentProductPollKind(message) {
  if (message?.type !== "poll" || !Array.isArray(message.options)) return "";
  const filterKey = normalizedChoiceText(message.databaseFilterKey);
  if (filterKey === "document_signing_payment_product") return "payment";
  if (filterKey === "document_signing_epi_product") return "epi";
  const question = normalizedChoiceText(message.question || message.prompt || message.text);
  if (/\bqual\b.*\bproduto\b.*foi\s+pago/i.test(question)) return "payment";
  if (/\bqual\b.*\bproduto\b.*epi\s+foi\s+entregue/i.test(question)) return "epi";
  return "";
}

function epiDescriptionKey(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .trim()
    .replace(/\s+/gu, " ")
    .toLocaleLowerCase("pt-BR")
    .replace(/ß/gu, "ss")
    .replace(/ς/gu, "σ");
}

function epiDeliveryProduct(item) {
  if (!item || typeof item !== "object") return null;
  const id = String(item.sourceId ?? item.source_id ?? item.id ?? "").trim();
  const description = String(item.description ?? item.PRODUTO ?? "").trim();
  const unit = String(item.unit ?? item.UNIDADE ?? "").trim();
  if (!description) return null;
  return {
    id,
    replyId: id,
    description,
    unit,
    quantity: item.quantity,
    label: String(item.label || `${id ? `${id} - ` : ""}${description}${unit ? ` (${unit})` : ""}`),
    option: { ...item },
  };
}

function epiDeliveryItemKey(item) {
  const description = epiDescriptionKey(item?.description);
  if (!description) return "";
  return JSON.stringify([description, epiDescriptionKey(item?.unit)]);
}

function epiProductDetails(option) {
  const source = option?.source_values || option?.sourceValues || {};
  const label = String(option?.label || option?.title || option?.value || "").trim();
  const withoutId = label.replace(/^\s*[^\-–—]+\s*[\-–—]\s*/u, "");
  const unitMatch = withoutId.match(/\s+\(([^()]*)\)\s*$/u);
  const description = String(source.PRODUTO || option?.description || option?.value
    || (unitMatch ? withoutId.slice(0, unitMatch.index) : withoutId)).trim();
  const id = String(option?.id || option?.reply || "").trim();
  return {
    id,
    replyId: String(option?.reply || option?.id || "").trim(),
    label,
    description,
    unit: String(source.UNIDADE || option?.unit || unitMatch?.[1] || "").trim(),
    option: { ...option },
  };
}

function epiOptionMatchesReply(option, replyId) {
  const sought = String(replyId || "").trim();
  if (!sought) return false;
  return [option?.id, option?.reply].some(value => {
    const candidate = String(value || "").trim();
    return candidate === sought
      || sought.endsWith(":" + candidate)
      || candidate.endsWith(":" + sought);
  });
}

function isEpiQuantityQuestion(poll) {
  if (poll?.type !== "poll") return false;
  const question = normalizedChoiceText(poll.question || poll.prompt || poll.text);
  return /\bquantidade\b|\bqtd\b/i.test(question);
}

function isEmptyEpiProductCatalog(result) {
  const text = (Array.isArray(result?.messages) ? result.messages : [])
    .map(message => message?.text || message?.question || "")
    .join(" ");
  return /nao ha produtos epi ativos cadastrados/i.test(normalizedChoiceText(text));
}

function epiQuantityPdfCompatible(value) {
  let raw = String(value || "").trim().replace(/ /g, "");
  if (!raw || raw.length > 24 || /e/i.test(raw)) return false;
  if (raw.includes(",")) raw = raw.replace(/\./g, "").replace(/,/g, ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(raw)) return false;
  if (raw.startsWith("-")) return false;
  const unsigned = raw.replace(/^[+-]/u, "");
  const [integer = "0", fraction = ""] = unsigned.split(".");
  if (fraction.length > 6) return false;
  const whole = integer.replace(/^0+(?=\d)/u, "") || "0";
  const maximum = "999999999999999";
  if (whole.length > maximum.length || (whole.length === maximum.length && whole > maximum)) return false;
  if (whole === maximum && /[1-9]/u.test(fraction)) return false;
  return /[1-9]/u.test(whole + fraction);
}

function isDocumentProductPoll(message) {
  return Boolean(documentProductPollKind(message));
}

function latestDocumentProductKind(messages = []) {
  const poll = [...messages].reverse().find(message => message?.role !== "user" && isDocumentProductPoll(message));
  return poll ? documentProductPollKind(poll) : "";
}

function withLegacyDocumentLineFinalize(result) {
  const messages = Array.isArray(result?.messages) ? result.messages : [];
  const pollIndex = messages.findLastIndex(message => message?.role !== "user" && isDocumentProductPoll(message));
  if (pollIndex < 0) return result;
  const poll = messages[pollIndex];
  if (poll.options.some(option => String(option?.reply || option?.id || "") === DOCUMENT_LINE_FINALIZE_ID)) {
    return result;
  }
  const nextMessages = messages.slice();
  nextMessages[pollIndex] = {
    ...poll,
    options: [{
      id: DOCUMENT_LINE_FINALIZE_ID,
      reply: DOCUMENT_LINE_FINALIZE_ID,
      label: "✅ FINALIZAR",
      legacyDocumentLineFinalize: true,
    }, ...poll.options],
  };
  return { ...result, messages: nextMessages };
}

function currentDocumentLineFinalizeOption(messages = []) {
  const latestPoll = [...messages].reverse().find(message => message?.role !== "user" && message?.type === "poll");
  if (!latestPoll || !Array.isArray(latestPoll.options)) return null;
  return latestPoll.options.find(option => (
    String(option?.reply || option?.id || "") === DOCUMENT_LINE_FINALIZE_ID
  )) || null;
}

function currentLineDecisionOption(messages, activeFlow) {
  return lineAdditionDecision({ messages }, activeFlow)?.finalizeOption || null;
}

function isMainMenuPrompt(text) {
  return /qual\s+(?:área|area|fluxo)\s+voc[eê]\s+deseja\s+(?:acessar|iniciar)/i.test(String(text || ""));
}

function isMenuResult(result) {
  const stage = String(result?.stage || "").trim().toLocaleLowerCase("pt-BR");
  const messages = Array.isArray(result?.messages) ? result.messages : [];
  const hasMenuPrompt = messages.some(message => {
    const text = String(message?.question || message?.prompt || message?.text || "");
    return isMainMenuPrompt(text);
  });
  const responsePrompt = String(result?.question || result?.prompt || "");
  return result?.returned_to_main_menu === true
    || result?.resetConversation === true
    || stage === "choosing_group"
    || (Array.isArray(result?.results) && result.results.some(item => item?.stage === "choosing_group"))
    || (!isAttachmentStagingSubmenu(result?.activeFlow) && (hasMenuPrompt || isMainMenuPrompt(responsePrompt)));
}

function hasCompletedSubmission(result = {}) {
  return (Array.isArray(result.results) ? result.results : []).some(item => {
    const status = String(item?.status || "").trim().toLowerCase();
    return status === "completed" || status.endsWith("_completed") || status === "document_signed";
  });
}

function hasPostedDocumentContinuation(result, previousFlow, command) {
  return previousFlow?.id === "document" && result.activeFlow?.id === "document"
    && ["document_add_another", "document_submit_final", "retry_submission", "retry_after_error",
      "confirm_yes", "continuar", "resume"]
      .includes(String(command || "").trim().toLowerCase())
    && Array.isArray(result.attachments)
    && result.results?.at(-1)?.status === "awaiting_document_defaults";
}

function isDifferentActiveFlow(previousFlow, nextFlow) {
  if (!nextFlow) return false;
  if (!previousFlow) return true;
  return ["id", "contextId", "title"].some(key => (
    previousFlow[key] != null
      && nextFlow[key] != null
      && String(previousFlow[key]).trim() !== String(nextFlow[key]).trim()
  ));
}

function hasAttachmentCompressionChoice(messages = []) {
  return (Array.isArray(messages) ? messages : []).some(message => (
    Array.isArray(message?.options)
      && message.options.some(option => String(option?.reply || option?.id || "")
        .trim().toLowerCase().startsWith("attachment_compression_"))
  ));
}

function attachmentCompressionDescriptor(item) {
  if (!item || typeof item !== "object") return null;
  const id = String(item.id || "").trim();
  const fileName = String(item.fileName || item.file?.name || "arquivo").trim() || "arquivo";
  const mimeType = String(item.mimeType || item.file?.type || "application/octet-stream").trim();
  const size = Number(item.size ?? item.file?.size ?? 0);
  const mediaUrl = String(item.mediaUrl || "").trim();
  if (!id && !mediaUrl) return null;
  return {
    ...(id ? { id } : {}),
    fileName,
    mimeType,
    size: Number.isFinite(size) ? size : 0,
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(item.previewUrl ? { previewUrl: String(item.previewUrl) } : {}),
  };
}

function attachCompressionPreview(result, originalAttachment) {
  const messages = Array.isArray(result?.messages) ? result.messages : [];
  const targetIndex = messages.findLastIndex(message => (
    message?.type === "poll"
      && Array.isArray(message.options)
      && message.options.some(option => [
        "attachment_compression_use", "attachment_compression_use_compressed",
      ].includes(String(option?.reply || option?.id || "").trim().toLowerCase()))
  ));
  if (targetIndex < 0 || messages[targetIndex].attachment_compression_preview
    || messages[targetIndex].attachmentCompressionPreview || messages[targetIndex].attachment_compression) return result;
  const original = attachmentCompressionDescriptor(originalAttachment);
  if (!original) return result;
  const remoteAttachments = Array.isArray(result?.attachments) ? result.attachments : [];
  const compressed = remoteAttachments.find(item => String(item?.id || "") === original.id)
    || remoteAttachments.find(item => String(item?.fileName || "").trim() === original.fileName)
    || null;
  if (!compressed) return result;
  const compressedDescriptor = attachmentCompressionDescriptor(compressed);
  if (!compressedDescriptor) return result;
  const preview = { original, compressed: compressedDescriptor };
  const nextMessages = messages.slice();
  nextMessages[targetIndex] = {
    ...nextMessages[targetIndex],
    attachment_compression_preview: preview,
  };
  return { ...result, messages: nextMessages };
}

function localDateIso(value = new Date()) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function pendingProvisionDateInputValue(value) {
  const key = provisionDateKey(value);
  return key ? `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}` : "";
}

function pendingProvisionDateIso(value) {
  const match = String(value || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return "";
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  if (month < 1 || month > 12 || day < 1 || date.getFullYear() !== year
    || date.getMonth() !== month - 1 || date.getDate() !== day) return "";
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function pendingProvisionStorageKey(account) {
  const id = String(account?.homeAccountId || account?.username || "").trim();
  return id ? `${PENDING_PROVISION_REMINDER_KEY}:${id}` : "";
}

function readPendingProvisionReminder(account) {
  const key = pendingProvisionStorageKey(account);
  if (!key) return null;
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(key) || "null");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function writePendingProvisionReminder(account, value) {
  const key = pendingProvisionStorageKey(account);
  if (!key) return;
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // A private browsing quota failure should not block the reminder screen.
  }
}

function pendingProvisionLinkStorage(account, update, required = false) {
  const key = pendingProvisionStorageKey(account);
  if (!key && !required) return [];
  const storageKey = `${key}:launch-link`;
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(storageKey) || '[]');
    const entries = Array.isArray(stored) ? stored.filter(entry => [entry?.id, entry?.childId, entry?.launchId]
      .every(id => typeof id === 'string' && /^[1-9]\d{0,14}$/.test(id))) : [];
    if (required && (!key || !globalThis.localStorage)) throw new Error('Armazenamento indisponível.');
    if (update) globalThis.localStorage?.setItem(storageKey, JSON.stringify(update(entries)));
    return entries;
  } catch {
    if (required) throw new Error('Não foi possível guardar a retomada do vínculo neste dispositivo. Reabra a tela e tente novamente.');
    return [];
  }
}

function documentLineSelectionStorageKey(account) {
  const id = String(account?.homeAccountId || account?.username || "").trim();
  return id ? `${DOCUMENT_LINE_SELECTION_KEY}:${id}` : "";
}

function readDocumentLineSelection(account, activeFlow, productKind) {
  const key = documentLineSelectionStorageKey(account);
  if (!key || !globalThis.localStorage || !documentSigningFlow(activeFlow) || !productKind) return null;
  try {
    const value = JSON.parse(globalThis.localStorage.getItem(key) || "null");
    if (!value || typeof value !== "object" || value.productKind !== productKind) return null;
    const savedContext = String(value.contextId || "").trim();
    const currentContext = String(activeFlow?.contextId || "").trim();
    if (!savedContext || !currentContext || savedContext !== currentContext) return null;
    const option = value.finalizeOption;
    return option && (option.reply || option.id) ? option : null;
  } catch {
    return null;
  }
}

function writeDocumentLineSelection(account, activeFlow, productKind, finalizeOption) {
  const key = documentLineSelectionStorageKey(account);
  if (!key || !globalThis.localStorage) return;
  try {
    if (!finalizeOption) {
      globalThis.localStorage.removeItem(key);
      return;
    }
    // The legacy VM exposes FINALIZAR one step behind the product list. Keep
    // that decision across an app restart so the visible list remains usable.
    globalThis.localStorage.setItem(key, JSON.stringify({
      contextId: String(activeFlow?.contextId || "").trim(),
      productKind,
      finalizeOption: {
        id: String(finalizeOption.id || finalizeOption.reply || ""),
        reply: String(finalizeOption.reply || finalizeOption.id || ""),
        label: String(finalizeOption.label || finalizeOption.title || "NÃO"),
      },
    }));
  } catch {
    // Persistence is best effort; the current session remains functional.
  }
}

export function createAppController({
  store,
  view,
  client,
  auth,
  native,
  recovery,
  mediaLoadTimeoutMs = 30_000,
  rhidReportTimeoutMs = 30_000,
  conversationResumeTimeoutMs,
  conversationResumeRetryDelay,
  attendanceIrregularityDataFactory = createAttendanceIrregularityData,
  authTimeoutMs,
  authSignInTimeoutMs,
  signPdfAttachment = defaultSignPdfAttachment,
  loadBernardoSignature = defaultLoadBernardoSignature,
  launchGalleryFactory = defaultLaunchGalleryFactory,
  ordersGalleryFactory = defaultOrdersGalleryFactory,
  ordersGalleryDataFactory = defaultOrdersGalleryDataFactory,
  tasksGalleryFactory = defaultTasksGalleryFactory,
  tasksGalleryDataFactory = defaultTasksGalleryDataFactory,
  cargosFactory = async options => (await import('./ui/cargos-view.js')).createCargosView(options),
  cargosDataFactory = async options => (await import('./chat/cargos-data.js')).createCargosData(options),
  attendanceSummaryFactory = defaultAttendanceSummaryFactory,
  attendanceSummaryDataFactory = defaultAttendanceSummaryDataFactory,
  rhidMonthlyFactory = async options => (await import('./ui/rhid-monthly-report-view.js')).createRhidMonthlyReportView(options),
  rhidMonthlyDataFactory = async options => (await import('./chat/rhid-monthly-data.js')).createRhidMonthlyData(options),
  rhidMonthlySigningDataFactory = async options => createRhidMonthlySigningData(options),
  rhidMonthlySigningGalleryFactory = async options => (await import('./ui/rhid-monthly-signing-view.js')).createRhidMonthlySigningView(options),
  rhidInconsistencyValidationsFactory = async options => (await import('./chat/rhid-inconsistency-validations.js')).createRhidInconsistencyValidations(options),
  rhidReportLogoLoader = defaultLoadRhidReportLogo,
  stageProgressFactory = defaultStageProgressFactory,
  ganttFactory = defaultGanttFactory,
  stageProgressDataFactory = defaultStageProgressDataFactory,
  supplierPayrollReportFactory = defaultSupplierPayrollReportFactory,
  supplierPayrollReportDataFactory = defaultSupplierPayrollReportDataFactory,
  commercialReceiptsViewFactory = defaultCommercialReceiptsViewFactory,
  commercialReceiptsDataFactory = defaultCommercialReceiptsDataFactory,
  commercialMilestonesViewFactory = defaultCommercialMilestonesViewFactory,
  commercialMilestonesDataFactory = defaultCommercialMilestonesDataFactory,
  commercialDocumentsViewFactory = defaultCommercialDocumentsViewFactory,
  commercialDocumentsDataFactory = defaultCommercialDocumentsDataFactory,
  sacPathologiesViewFactory = defaultSacPathologiesViewFactory,
  sacPathologiesDataFactory = defaultSacPathologiesDataFactory,
  depreciationReportViewFactory = defaultDepreciationReportViewFactory,
  depreciationReportDataFactory = defaultDepreciationReportDataFactory,
  documentControlReportViewFactory = defaultDocumentControlReportViewFactory,
  documentControlReportDataFactory = defaultDocumentControlReportDataFactory,
  taskAssociationReportViewFactory = defaultTaskAssociationReportViewFactory,
  taskAssociationReportDataFactory = defaultTaskAssociationReportDataFactory,
  contractorControlReportViewFactory = defaultContractorControlReportViewFactory,
  contractorControlReportDataFactory = defaultContractorReportDataFactory,
  generalSummaryReportViewFactory = defaultGeneralSummaryReportViewFactory,
  generalSummaryReportDataFactory = defaultGeneralSummaryReportDataFactory,
  paymentLedgerFactory = defaultPaymentLedgerFactory,
  managementReportFactory = defaultManagementReportFactory,
  provisionReportFactory = defaultProvisionReportFactory,
  orderValidationReportFactory = defaultOrderValidationReportFactory,
  paymentLedgerDataFactory = defaultPaymentLedgerDataFactory,
  paymentProgrammingGalleryFactory = defaultPaymentProgrammingGalleryFactory,
  paymentProgrammingGalleryDataFactory = defaultPaymentProgrammingGalleryDataFactory,
  recurringExpensesGalleryFactory = defaultRecurringExpensesGalleryFactory,
  recurringExpensesGalleryDataFactory = defaultRecurringExpensesGalleryDataFactory,
  registrationGalleryFactory = defaultRegistrationGalleryFactory,
  ddaReportFactory = defaultDdaReportFactory,
  nfeReportFactory = defaultNfeReportFactory,
  reportOrientationController = reportOrientation,
  sicoobTransactionReportFactory = defaultSicoobTransactionReportFactory,
  ddaSyncSessionFactory = createDdaSyncSession,
  sefazSyncSessionFactory = createSefazSyncSession,
  sicoobSyncSessionFactory = createSicoobSyncSession,
  enableDdaReminders = false,
  enableDdaMenuAlert = false,
  enableSicoobMenuAlert = false,
  enableTaxGuidesMenuAlert = false,
  enableContractorMenuAlert = false,
  trancidReportFactory = defaultTrancidReportFactory,
  trancidReportDataFactory = defaultTrancidReportDataFactory,
  registrationGalleryDataFactory = defaultRegistrationGalleryDataFactory,
  provisionSettlementParentEditorFactory = defaultProvisionSettlementParentEditorFactory,
  pendingProvisionAttachmentsDataFactory = defaultPendingProvisionAttachmentsDataFactory,
  pendingConstructionDiaryDataFactory,
  recentDiaryActivitiesDataFactory = defaultRecentDiaryActivitiesDataFactory,
  diaryFieldVisitDataFactory = defaultDiaryFieldVisitDataFactory,
  hrPayrollGalleryFactory = defaultHrPayrollGalleryFactory,
  hrPayrollGalleryDataFactory = defaultHrPayrollGalleryDataFactory,
  payrollSheetCreateFactory = defaultPayrollSheetCreateFactory,
  supplierPayrollFactory = defaultSupplierPayrollFactory,
  supplierPayrollDataFactory = defaultSupplierPayrollDataFactory,
  payrollProvisionFactory = defaultPayrollProvisionFactory,
  mealVoucherFactory = defaultMealVoucherFactory,
  mealVoucherDataFactory = defaultMealVoucherDataFactory,
  payrollBreakdownFactory = defaultPayrollBreakdownFactory,
  payrollBreakdownDataFactory = defaultPayrollBreakdownDataFactory,
  databaseFilterDebounceMs = 300,
  onDiagnosticError,
}) {
  if (!store || !view || !client || !auth || !native) {
    throw new TypeError("O controlador requer todos os serviços do Energético.");
  }

  const cameraStatusNotifications = createCameraStatusNotifications({
    listEvents: client.listCameraStatusEvents,
    notify: native.notifyCameraStatus,
  });

  const initializeTimeoutMs = Number.isFinite(Number(authTimeoutMs))
    ? Number(authTimeoutMs)
    : AUTH_INITIALIZE_TIMEOUT_MS;
  // Keep the old authTimeoutMs test/integration override useful while making
  // the production interactive timeout long enough for Microsoft MFA.
  const signInTimeoutMs = Number.isFinite(Number(authSignInTimeoutMs))
    ? Number(authSignInTimeoutMs)
    : Number.isFinite(Number(authTimeoutMs))
      ? Number(authTimeoutMs)
      : AUTH_SIGN_IN_TIMEOUT_MS;

  let account = null;
  let pendingHomeExit = null;
  let finishingFlow = false;
  let verifyingTextAttachments = false;
  // Render an actionable login immediately. Session restoration is silent and
  // must never leave the first screen disabled while a native bridge responds.
  let sessionStatus = "signed-out";
  let sessionError = null;
  let microsoftRenewalRevision = null;
  let started = false;
  let stopped = false;
  let galleryOpeningRevision = 0;
  let galleryCreationReturn = null;
  let mascotNavigationOpening = null;
  let trancidReport = null, trancidReportOpening = null, trancidReportSession = null;
  let trancidReportGeneration = 0;
  let launchGallery = null;
  let launchGalleryOpening = null;
  let ordersGallery = null;
  let ordersGalleryOpening = null;
  const ordersGalleryData = new Map();
  const ordersGalleryDataOpening = new Map();
  let tasksGallery = null;
  let tasksGalleryOpening = null;
  let paymentLedger = null;
  let paymentLedgerOpening = null;
  let spendingReportsRevision = 0;
  let cargosTable = null;
  let cargosTableOpening = null;
  let cargosTableRevision = 0;
  let attendanceSummaryReport = null;
  let attendanceSummaryOpening = null;
  let attendanceSummarySession = null;
  let rhidMonthlyReport = null;
  let rhidMonthlyOpening = null;
  let rhidMonthlySession = null;
  let rhidMonthlyPdf = null;
  const rhidSigningData = new Map();
  const rhidPreviewSignatures = createRhidPreviewSignatureStore();
  let rhidSigningState = null;
  let rhidSigningRefreshing = null;
  let rhidSigningRefreshingMonth = '';
  let rhidSigningRefreshingAccount = null;
  let rhidSigningRefreshingRevision = -1;
  let rhidSigningGallery = null;
  let rhidSigningGalleryOpening = null;
  let rhidSigningGallerySession = null;
  let rhidGalleryPdf = null;
  let rhidSigningObservedMonth = '';
  let rhidSigningDateTimer = null;
  let rhidSignatureCapture = null;
  let rhidSignatureBernardo = false;
  let rhidStampLoading = null;
  let stageProgressReport = null;
  let stageProgressOpening = null;
  let stageProgressSession = null;
  let supplierPayrollReport = null;
  let supplierPayrollReportOpening = null;
  let supplierPayrollReportSession = null;
  let commercialReceiptsReport = null;
  let commercialReceiptsOpening = null;
  let commercialReceiptsSession = null;
  let commercialMilestonesReport = null;
  let commercialMilestonesOpening = null;
  let commercialMilestonesSession = null;
  let commercialDocumentsReport = null;
  let commercialDocumentsOpening = null;
  let commercialDocumentsSession = null;
  let sacPathologiesReport = null;
  let sacPathologiesOpening = null;
  let sacPathologiesSession = null;
  let depreciationReport = null;
  let depreciationReportOpening = null;
  let depreciationReportSession = null;
  let documentControlReport = null;
  let documentControlReportOpening = null;
  let documentControlReportSession = null;
  let taskAssociationReport = null;
  let taskAssociationReportOpening = null;
  let taskAssociationReportSession = null;
  let contractorControlReport = null;
  let contractorControlReportOpening = null;
  let contractorControlReportSession = null;
  let generalSummaryReport = null;
  let generalSummaryReportOpening = null;
  let generalSummaryReportSession = null;
  let managementReport = null;
  let managementReportOpening = null;
  let provisionReport = null;
  let provisionReportOpening = null;
  let orderValidationReport = null;
  let orderValidationReportOpening = null;
  let paymentProgrammingGallery = null;
  let paymentProgrammingGalleryOpening = null;
  let recurringExpensesGallery = null;
  let recurringExpensesGalleryOpening = null;
  const registrationGalleries = new Map();
  const proposalAttachmentStore = createNfeProposalAttachmentStore();
  const proposalAccountKey = owner => owner?.homeAccountId || owner?.localAccountId || owner?.idTokenClaims?.oid || owner?.username || '';
  const pendingProposalInvoices = new Set();
  let proposalDestinationUpdate = Promise.resolve();
  function updateProposalShareDestination(destination) {
    const update = proposalDestinationUpdate.catch(()=>{}).then(()=>native.setProposalShareDestination?.(destination));
    proposalDestinationUpdate = update;
    return update;
  }
  const registrationGalleryOpenings = new Map();
  const registrationGalleryOpenOptions = new WeakMap();
  let supplierPayroll = null;
  let supplierPayrollOpening = null;
  let payrollProvision = null;
  let payrollProvisionOpening = null;
  const voucherPanels = new Map();
  let mealVoucherOpening = null;
  let payrollBreakdown = null;
  let payrollBreakdownOpening = null;
  let hrPayrollGallery = null;
  let hrPayrollGalleryName = "";
  let hrPayrollGalleryOpening = null;
  let hrPayrollGalleryData = null;
  let payrollSheetCreate = null;
  let payrollSheetCreateOpening = null;
  let payrollSheetCreateRevision = 0;
  const payrollSheetAttemptsByAccount = new Map();
  let gallerySignatureResolve = null;
  let unsubscribeStore = null;
  const unsubscribeCommands = [];
  let uploadQueue = Promise.resolve();
  const galleryUploadBaselines = new WeakMap();
  let attachmentRevision = 0;
  let snapshotPending = null;
  const rhidAttendanceReportRequests = new Map();
  // These read-only indicators belong to the authenticated view, never to a
  // recovered conversation or to the presence values submitted to SharePoint.
  const attendanceRhidBadgeReports = new Map();
  const attendanceRhidConfirmedAdjustments = new Map();
  const attendanceRhidDeletedRevisions = new Map();
  let attendanceRhidBadgeOwner = null;
  let attendanceRhidBadgeRevision = -1;
  let attendanceRhidBadgeTimer = null;
  let attendanceRhidBadgeNextRefresh = 0;
  const rhidPendingValidationRequests = new Set();
  let rhidAttendanceReportPreviousSnapshot = null;
  let rhidAttendanceReportNavigationRevision = 0;
  let rhidMascot = null;
  let rhidRefreshRequest = null;
  let resuming = false;
  let conversationResumeRecord = null;
  let attachmentActionBusy = false;
  const idleWaiters = new Set();
  let completionMenuTimer = null;
  let completionMenuRevision = 0;
  let attendanceCompletionCount = null;
  let responseTransitionTimer = null;
  let responseTransitionRevision = 0;
  const responseTransitionWaiters = new Set();
  let databaseFilterTimer = null;
  let databaseFilterRevision = 0;
  let lastDatabaseFilter = { key: "", query: "" };
  let databaseFilterRequestedKey = "";
  let lastPresenceValidationDate = "";
  let legacyDocumentLineFinalizeOption = null;
  const epiSelectedProducts = new Map();
  const epiButtonItems = new Map();
  const epiRemoteItems = new Map();
  let pendingEpiButtonProduct = null;
  let epiDirectFinalizeOption = null;
  let epiFinalizeProgress = null;
  let epiRenderSourceMessages = null;
  let epiRenderSourcePoll = null;
  let epiRenderSelectionSignature = "";
  let epiRenderMessages = null;
  let epiSelectionIds = [];
  let epiSelectionIdsSignature = "[]";
  let recoveryAccountId = null;
  let recoveryVerified = false;
  let recoveryPreview = null;
  let recoveryReference = null;
  let olderReferences = [];
  let recoveryUncertain = false;
  let recoveryWarning = null;
  const previewUrls = new Set();
  const previewLoading = new Set();
  const previewQueue = new Map();
  let previewTimer = null;
  let previewBusy = false;
  let previewAbort = null;
  let signaturePlacementLoad = null;
  let pendingLiveSignatureCapture = null;
  let signaturePlacementData = null;
  // A generated signed document can be edited after the VM has already
  // returned to the main menu. Keep its source files locally so the resize
  // button opens the placement viewer instead of sending an unknown command
  // that the VM interprets as a request for the main menu.
  let signaturePlacementOverride = null;
  let weeklyPayslipSignatureCapture = null;
  let signaturePlacementGeneration = 0;
  let signaturePlacementEditPending = false;
  let localSignatureEditSource = null;
  let signaturePlacementStamp = null;
  let attachmentSigningBusy = false;
  let draftEditRevision = 0;
  let checkpointMessages = null;
  let checkpointQuestion = "";
  let unsubscribeRecovery = null;
  let unsubscribeResume = null;
  let sharedResume = null;
  let sharedResumeRequested = false;
  let sharedImportInFlight = null;
  let sharedImportAccount;
  // A read that finishes after the account/session changed belongs to the
  // previous session. Keep its source IDs out of the next login so a stale
  // shared attachment cannot be uploaded after sign-out.
  const ignoredSharedIds = new Set();

  function clearLegacyDocumentLineSelection() {
    legacyDocumentLineFinalizeOption = null;
    writeDocumentLineSelection(account, null, "", null);
  }
  function clearEpiProductSelection() {
    epiSelectedProducts.clear();
    epiButtonItems.clear();
    epiRemoteItems.clear();
    pendingEpiButtonProduct = null;
    epiDirectFinalizeOption = null;
    epiFinalizeProgress = null;
  }
  function epiCommittedItemKeys() {
    return new Set([
      ...[...epiRemoteItems.values()].map(item => epiDescriptionKey(item.description)),
      ...epiButtonItems.keys(),
    ].filter(Boolean));
  }
  function epiCommittedItemCount() {
    const keys = new Set(epiRemoteItems.keys());
    for (const item of epiButtonItems.values()) {
      const key = epiDeliveryItemKey(item);
      if (key) keys.add(key);
    }
    return keys.size;
  }
  function syncEpiDeliverySnapshot(activeFlow) {
    if (activeFlow === undefined) return;
    if (!documentSigningFlow(activeFlow)) {
      clearEpiProductSelection();
      return;
    }
    const delivery = activeFlow?.epiDelivery;
    if (!delivery || typeof delivery !== "object") return;
    if (Array.isArray(delivery.items)) {
      epiRemoteItems.clear();
      for (const rawItem of delivery.items) {
        const item = epiDeliveryProduct(rawItem);
        const key = epiDeliveryItemKey(item);
        if (key && !epiRemoteItems.has(key)) epiRemoteItems.set(key, item);
      }
    }
    if (delivery.stage === "document_signing_epi_quantity") {
      const pending = epiDeliveryProduct(delivery.pendingProduct);
      if (pending) pendingEpiButtonProduct = pending;
    } else if (Object.hasOwn(delivery, "pendingProduct") && delivery.pendingProduct == null) {
      pendingEpiButtonProduct = null;
    }
  }
  function reconcileEpiFinalizeProgress(activeFlow, messages) {
    const progress = epiFinalizeProgress;
    const delivery = activeFlow?.epiDelivery;
    if (!progress || !documentSigningFlow(activeFlow) || !delivery || typeof delivery !== "object") return;

    const committedDescriptions = epiCommittedItemKeys();
    for (const [id, product] of epiSelectedProducts) {
      if (committedDescriptions.has(epiDescriptionKey(product.description))) epiSelectedProducts.delete(id);
    }

    if (delivery.stage === "document_signing_epi_quantity") {
      const pending = epiDeliveryProduct(delivery.pendingProduct);
      const pendingKey = epiDeliveryItemKey(pending);
      const pendingIndex = progress.products.findIndex(product => epiDeliveryItemKey(product) === pendingKey);
      if (pendingIndex >= 0) {
        progress.index = pendingIndex;
        progress.phase = "quantity";
        delete progress.advanceReplyId;
      }
      return;
    }

    if (delivery.stage === "document_signing_epi_more") {
      // The VM's more stage proves the quantity was accepted, even when its
      // response was lost locally. Resume at the explicit yes/no decision.
      for (let index = progress.index; index < progress.products.length; index += 1) {
        if (committedDescriptions.has(epiDescriptionKey(progress.products[index].description))) {
          progress.index = index;
        }
      }
      const advanceOption = lineAdditionDecision({ messages }, activeFlow)?.advanceOption;
      progress.phase = "advance";
      progress.advanceReplyId = String(advanceOption?.reply || advanceOption?.id || progress.advanceReplyId || "yes");
      return;
    }

    if (delivery.stage === "document_signing_epi_product" && progress.phase === "advance") {
      // Product stage after an uncertain SIM means the VM already advanced.
      // Discard the stale cursor so remaining checkboxes can be finalized
      // again; the committed item is excluded from the next batch by snapshot.
      const advancedProduct = progress.products[progress.index];
      if (advancedProduct) {
        const advancedDescription = epiDescriptionKey(advancedProduct.description);
        for (const [id, product] of epiSelectedProducts) {
          if (epiDescriptionKey(product.description) === advancedDescription) epiSelectedProducts.delete(id);
        }
      }
      epiFinalizeProgress = null;
    }
  }
  let starting = false;
  let initialConversationRevision = null;
  let appInForeground = true;
  let sessionRevision = 0;
  let operationProgress = null;
  let foregroundProgress = null;
  let responseTransitionProgress = null;
  function clearOperationProgress(record = foregroundProgress) {
    record?.task?.stop();
    record?.abort?.abort();
    if (record && conversationResumeRecord === record) { conversationResumeRecord = null; resuming = false; diaryAttachmentProgress = null; }
    if (foregroundProgress === record) { foregroundProgress = null; operationProgress = null; }
  }
  function beginOperationProgress(label) {
    clearOperationProgress();
    const owner = account, revision = sessionRevision;
    const record = { abort: new AbortController() };
    foregroundProgress = record;
    record.task = beginLoadingTask(value => {
      operationProgress = label ? { ...value, label } : value;
      if (!stopped) render();
    }, { signal: record.abort.signal, isCurrent: () => !stopped && account === owner
      && sessionRevision === revision && foregroundProgress === record });
    record.task.prepared();
    record.options = { progressSignal: record.abort.signal, onOperationProgress: record.task.report };
    return record;
  }
  function completeOperationProgress(record, result) {
    if (!record) return;
    record.task.acquired();
    if (result?.status === "processed" && !result.error
      && !result.results?.some(item => /error|fail|paused|invalid|unavailable|reupload/i.test(String(item?.status || "")))) record.task.complete();
  }
  let diaryAttachmentProgress = null;
  let diaryProgressAbort = null;
  function clearDiaryAttachmentProgress() {
    diaryProgressAbort?.abort();
    diaryProgressAbort = null;
    diaryAttachmentProgress = null;
  }
  let attachmentUploadProgress = null;
  let attachmentUploadAbort = null;
  function clearAttachmentUploadProgress() {
    attachmentUploadAbort?.abort();
    attachmentUploadAbort = null;
    attachmentUploadProgress = null;
  }
  let attendanceIrregularitySource = null;
  function getAttendanceIrregularitySource() {
    const owner = account, revision = sessionRevision;
    if (attendanceIrregularitySource?.owner === owner && attendanceIrregularitySource.revision === revision) {
      attendanceIrregularitySource.assertSession();
      return attendanceIrregularitySource.data;
    }
    const assertSession = () => {
      if (stopped || !owner || sessionStatus !== 'authenticated' || account !== owner || sessionRevision !== revision
        || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== owner.homeAccountId)) {
        throw new Error('A sessão mudou. Abra novamente a presença antes de prosseguir.');
      }
    };
    assertSession();
    const tokenRequests = new Map();
    const tokenProvider = async scopes => {
      assertSession();
      const key = JSON.stringify(Array.isArray(scopes) ? [...new Set(scopes)].sort() : scopes);
      if (tokenRequests.has(key)) return tokenRequests.get(key);
      const pending = (async () => {
        const token = await auth.getToken(scopes).catch(async error => {
          assertSession();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          const resumeAction = scopes?.includes('Sites.ReadWrite.All') ? 'attendance-irregularity-save' : 'attendance-irregularity-read';
          await auth.authorize(scopes, { resumeAction });
          assertSession();
          return auth.getToken(scopes);
        });
        assertSession();
        return token;
      })();
      tokenRequests.set(key, pending);
      try { return await pending; }
      finally { if (tokenRequests.get(key) === pending) tokenRequests.delete(key); }
    };
    const data = attendanceIrregularityDataFactory({ tokenProvider, assertSession });
    attendanceIrregularitySource = { owner, revision, assertSession, data, deletedIds: new Set(), deleting: false, batch: null };
    return data;
  }
  const reportSnapshots = createReportSessionCache();
  // Payroll details depend on the source's complete sheet/payment scans, not
  // just the visible sheet rows. Retain that state within this auth session.
  let supplierPayrollSessionSource = null;
  function invalidateGalleryReportSources() {
    // Several reports share gallery-backed lists; clear all session snapshots so
    // their next opening reads the current source instead of a prior capture.
    reportSnapshots.invalidate();
    supplierPayrollSessionSource = null;
  }
  let unsubscribeReportMutations;
  client = observeReportMutations(client);
  ordersGalleryDataFactory = observeReportMutationFactory(ordersGalleryDataFactory);
  tasksGalleryDataFactory = observeReportMutationFactory(tasksGalleryDataFactory);
  hrPayrollGalleryDataFactory = observeReportMutationFactory(hrPayrollGalleryDataFactory);
  supplierPayrollDataFactory = observeReportMutationFactory(supplierPayrollDataFactory);
  paymentProgrammingGalleryDataFactory = observeReportMutationFactory(paymentProgrammingGalleryDataFactory);
  recurringExpensesGalleryDataFactory = observeReportMutationFactory(recurringExpensesGalleryDataFactory);
  registrationGalleryDataFactory = observeReportMutationFactory(registrationGalleryDataFactory);
  const provisionSettlementParent = createProvisionSettlementParentSession({
    getState: () => ({ ...store.getState(), account, sessionStatus, sessionRevision }),
    canInteract: () => !stopped && sessionStatus === 'authenticated' && !flowBusy() && !(recoveryAccountId && !recoveryVerified),
    sendText,
    createData: ({ assertSession }) => registrationGalleryDataFactory({ kind: 'provisionDescription', assertSession,
      accountKey: account?.homeAccountId || account?.localAccountId || '', userEmail: account?.username || account?.email || '',
      tokenProvider: ordersGalleryTokenProvider(assertSession),
    }),
    createEditor: provisionSettlementParentEditorFactory,
    onError: error => setSessionError(error, 'Não foi possível abrir a edição do descritivo.'),
  });
  pendingProvisionAttachmentsDataFactory = observeReportMutationFactory(pendingProvisionAttachmentsDataFactory);
  function cachedReportSource(namespace, source, assertQuery) {
    const owner = account, revision = sessionRevision;
    return reportSnapshots.wrap(namespace, source, () => {
      assertQuery();
      if (stopped || !owner || account !== owner || sessionRevision !== revision
        || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== owner.homeAccountId)) {
        throw new DOMException('Consulta cancelada.', 'AbortError');
      }
    });
  }
  let pendingAutomaticExit = null;
  let flowReminderTimer = null;
  let flowReminderRevision = 0;
  let attachmentReminderTimer = null;
  let attachmentReminderRevision = 0;
  let pendingProvisionSnapshot = null;
  let pendingProvisionMenuDueDate = "";
  let pendingNotesSnapshot = null;
  let pendingNotesSessionDismissed = false;
  let pendingConstructionDiarySnapshot = null;
  let pendingConstructionDiaryFillingId = "";
  let pendingConstructionDiaryError = "";
  let pendingConstructionDiarySessionDismissed = false;
  let pendingConstructionDiaryRequest = null;
  let pendingConstructionDiaryData = null;
  let recentDiaryPoll = null;
  let recentDiaryAccount = null;
  let recentDiaryContext = '';
  let recentDiaryActivities = [];
  let recentDiaryActivitiesLoading = false;
  let recentDiaryActivitiesError = false;
  let recentDiaryActivitiesRequest = null;
  let recentDiaryActivitiesAbort = null;
  let diaryFieldVisitContext = null;
  let pendingNoteLaunchOrderId = "";
  let pendingNoteLaunchFailed = false;
  let pendingNoteLaunchNeedsResync = false;
  let pendingNoteLaunchProgress = null;
  let pendingProvisionReminderOpen = false;
  let pendingProvisionReminderError = "";
  let pendingProvisionRequest = null;
  let pendingProvisionSnapshotRevision = 0;
  let pendingProvisionOpenRequest = null;
  let pendingProvisionSync = null;
  let pendingProvisionLastAutoShownAt = null;
  let pendingProvisionEveDismissals = null;
  let ddaReminderInteraction = 0;
  const ddaMenuRefusedIds = new Set();
  let ddaMenuRows = null, ddaMenuVersion = 0, ddaMenuRequest = null;
  let renderedDdaMenuAlert = false;
  function ddaMenuHasAlert() {
    return Boolean(account && !stopped && ddaMenuRows?.account === account &&
      ddaMenuRows.revision === sessionRevision && hasDdaMenuAlert(ddaMenuRows.rows));
  }
  function updateDdaMenuRows(rows, change) {
    // A confirmed refusal stays effective for this session even when another read still shows the bank status.
    for (const row of rows) {
      if (row.status === DDA_REFUSED_STATUS) ddaMenuRefusedIds.add(row.id);
    }
    const current = ddaMenuRows?.account === account && ddaMenuRows.revision === sessionRevision ? ddaMenuRows.rows : null;
    const updatedRows = change && current ? current.map(row => row.id === change.id ? { ...row, ...change } : row) : rows;
    ddaMenuRows = { account, revision: sessionRevision, rows: updatedRows.filter(row => !ddaMenuRefusedIds.has(row.id)) };
    if (renderedDdaMenuAlert !== ddaMenuHasAlert()) render();
  }
  function resetDdaMenuAlert() {
    abortDdaMenuRequest();
    ddaMenuRows = null;
    ddaMenuRefusedIds.clear();
    ddaMenuVersion++;
  }
  function abortDdaMenuRequest() {
    ddaMenuRequest?.controller.abort();
    ddaMenuRequest = null;
  }
  function loadDdaMenuSnapshot() {
    if (!account || stopped || sessionStatus !== 'authenticated') return Promise.reject(new Error('DDA_SESSION_ENDED'));
    if (ddaMenuRequest) return ddaMenuRequest.promise;
    const owner = account, revision = sessionRevision, menuVersion = ddaMenuVersion;
    const controller = new AbortController(), { signal } = controller;
    const assertSession = () => {
      signal.throwIfAborted();
      if (stopped || account !== owner || revision !== sessionRevision) throw new Error('DDA_SESSION_ENDED');
    };
    const request = { controller };
    ddaMenuRequest = request;
    const load = async () => {
      const data = await registrationGalleryDataFactory({ kind: 'dda', assertSession,
        accountKey: owner.homeAccountId || owner.localAccountId || owner.idTokenClaims?.oid || '',
        userEmail: owner.username || owner.email || '',
        tokenProvider: async scopes => { assertSession(); const token = await auth.getToken(scopes); assertSession(); return token; },
      });
      assertSession();
      const snapshot = await data.loadSnapshot({ refresh: true, signal });
      assertSession();
      if (enableDdaMenuAlert && menuVersion === ddaMenuVersion) updateDdaMenuRows(normalizeDdaReportRows(snapshot));
      return { snapshot, provisionLink: data.provisionLink };
    };
    let timer;
    const bounded = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      timer = setTimeout(() => controller.abort(), 25_000);
      timer.unref?.();
    });
    request.promise = Promise.race([load(), bounded]).finally(() => {
      clearTimeout(timer);
      if (ddaMenuRequest === request) ddaMenuRequest = null;
    });
    return request.promise;
  }
  function refreshDdaMenuAlert() {
    if (enableDdaMenuAlert) void loadDdaMenuSnapshot().catch(() => {});
  }
  let sicoobMenuAlert = false, sicoobMenuRequest = null;
  function cancelSicoobMenuRead() {
    sicoobMenuRequest?.abort();
    sicoobMenuRequest = null;
  }
  function resetSicoobMenuAlert() {
    cancelSicoobMenuRead();
    sicoobMenuAlert = false;
  }
  function updateSicoobMenuAlert(pending) {
    if (sicoobMenuAlert === pending) return;
    sicoobMenuAlert = pending;
    render();
  }
  function refreshSicoobMenuAlert() {
    if (!enableSicoobMenuAlert || !account || stopped || sessionStatus !== 'authenticated' || sicoobMenuRequest) return;
    const owner = account, revision = sessionRevision;
    const request = sicoobMenuRequest = new AbortController();
    const { signal } = request;
    const assertSession = () => {
      signal.throwIfAborted();
      if (stopped || account !== owner || sessionRevision !== revision) throw new Error('SICOOB_SESSION_ENDED');
    };
    const timeout = setTimeout(() => {
      if (sicoobMenuRequest === request) cancelSicoobMenuRead();
    }, 25_000);
    timeout.unref?.();
    void (async () => {
      try {
        const data = await registrationGalleryDataFactory({ kind: 'financial_movement', assertSession,
          accountKey: owner.homeAccountId || owner.localAccountId || owner.idTokenClaims?.oid || '',
          userEmail: owner.username || owner.email || '',
          tokenProvider: async scopes => { assertSession(); const token = await auth.getToken(scopes); assertSession(); return token; },
        });
        assertSession();
        const pending = await data.orderLink?.hasPendingUnlinked?.({ signal });
        assertSession();
        if (typeof pending === 'boolean') updateSicoobMenuAlert(pending);
      } catch { /* A failed read leaves the last confirmed alert visible. */ }
      finally {
        clearTimeout(timeout);
        if (sicoobMenuRequest === request) sicoobMenuRequest = null;
      }
    })();
  }
  let taxGuidesMenuAlert = false;
  let contractorMenuAlert = false, contractorMenuRequest = null;
  function resetContractorMenuAlert() {
    contractorMenuRequest?.abort();
    contractorMenuRequest = null;
    contractorMenuAlert = false;
  }
  async function refreshContractorMenuAlert({ replace = false } = {}) {
    if (!enableContractorMenuAlert || !account || stopped || sessionStatus !== "authenticated") return;
    if (contractorMenuRequest && !replace) return;
    contractorMenuRequest?.abort();
    const controller = contractorMenuRequest = new AbortController();
    const { signal } = controller;
    const owner = account, revision = sessionRevision;
    const current = () => !signal.aborted && !stopped && account === owner && sessionRevision === revision;
    const timeout = setTimeout(() => controller.abort(), 30_000);
    timeout.unref?.();
    try {
      const source = await contractorControlReportDataFactory({
        tokenProvider: async () => {
          if (!current()) throw new DOMException("Consulta cancelada.", "AbortError");
          return auth.getToken(["Sites.Read.All"]);
        },
      });
      const pending = await source.hasPendingMeasurements?.({ signal });
      if (current() && typeof pending === "boolean" && pending !== contractorMenuAlert) {
        contractorMenuAlert = pending;
        render();
      }
    } catch {
      // Preserve the last known state when a background read is unavailable.
    } finally {
      clearTimeout(timeout);
      if (contractorMenuRequest === controller) contractorMenuRequest = null;
    }
  }
  let taxGuidesMenuRequest = null;
  let taxGuidesReadVersion = 0;
  let taxGuidesSnapshotVersion = 0;
  function cancelTaxGuidesMenuRead() {
    taxGuidesMenuRequest?.controller.abort();
    taxGuidesMenuRequest = null;
  }
  function resetTaxGuidesMenuAlert() {
    cancelTaxGuidesMenuRead();
    taxGuidesMenuAlert = false;
  }
  function updateTaxGuidesMenuAlert(snapshot, version) {
    if (version < taxGuidesSnapshotVersion || !Array.isArray(snapshot?.rows)
      || snapshot.complete === false || snapshot.hasMore === true) return;
    taxGuidesSnapshotVersion = version;
    if (taxGuidesMenuRequest?.version < version) cancelTaxGuidesMenuRead();
    const pending = snapshot.rows.some(row => taxGuideStatus(row) === 'PENDENTE');
    if (taxGuidesMenuAlert === pending) return;
    taxGuidesMenuAlert = pending;
    render();
  }
  async function refreshTaxGuidesMenuAlert() {
    if (!enableTaxGuidesMenuAlert || !account || stopped || sessionStatus !== 'authenticated' || taxGuidesMenuRequest) return;
    const owner = account, revision = sessionRevision;
    const controller = new AbortController();
    const request = taxGuidesMenuRequest = { controller, version: ++taxGuidesReadVersion };
    const { signal } = controller;
    function assertSession() {
      signal.throwIfAborted();
      if (stopped || account !== owner || sessionRevision !== revision) {
        throw new DOMException('Consulta de guias cancelada.', 'AbortError');
      }
    }
    const timeout = setTimeout(() => {
      if (taxGuidesMenuRequest === request) cancelTaxGuidesMenuRead();
    }, 25_000);
    timeout.unref?.();
    try {
      const data = await registrationGalleryDataFactory({
        kind: 'taxGuides',
        assertSession,
        accountKey: owner.homeAccountId || owner.localAccountId || owner.idTokenClaims?.oid || '',
        userEmail: owner.username || owner.email || '',
        async tokenProvider(scopes, { forceRefresh = false } = {}) {
          assertSession();
          const token = await auth.getToken(scopes, forceRefresh ? { forceRefresh: true } : undefined);
          assertSession();
          return token;
        },
      });
      assertSession();
      const snapshot = await data.loadSnapshot({ refresh: true, signal });
      assertSession();
      updateTaxGuidesMenuAlert(snapshot, request.version);
    } catch { /* A failed read keeps the last confirmed alert. */ }
    finally {
      clearTimeout(timeout);
      if (taxGuidesMenuRequest === request) taxGuidesMenuRequest = null;
    }
  }
  const ddaPaymentLaunches = new Map();
  let ddaPaymentLaunchAbort = null;
  let sefazSyncSession = null;
  function disposeSefazSyncSession(){sefazSyncSession?.destroy();sefazSyncSession=null;}
  function ensureSefazSyncSession(){
    if(!account||stopped||sessionStatus!=='authenticated'||!['refreshSefaz','getSefazRefreshStatus','getSefazRefreshPending','acknowledgeSefazRefresh'].every(name=>typeof client[name]==='function'))return null;
    if(sefazSyncSession)return sefazSyncSession;
    const owner=account,revision=sessionRevision;
    const isCurrent=()=>!stopped&&account===owner&&sessionRevision===revision&&sessionStatus==='authenticated';
    const accountKey=owner.homeAccountId||owner.localAccountId||owner.idTokenClaims?.oid||owner.username||'';
    if(!accountKey)return null;
    sefazSyncSession=sefazSyncSessionFactory({client,isCurrent,accountKey});
    return sefazSyncSession;
  }
  function resumeSefazSync(){void ensureSefazSyncSession()?.resume();}
  let ddaSyncSession = null;
  function disposeDdaSyncSession(){
    financialSyncCoordinator?.destroy();financialSyncCoordinator=null;
    unsubscribeSicoobMenuSync?.();unsubscribeSicoobMenuSync=null;
    sicoobSyncSession?.destroy();sicoobSyncSession=null;
    ddaSyncSession?.destroy();ddaSyncSession=null;
  }
  function ensureDdaSyncSession(){
    if(!account||stopped||sessionStatus!=='authenticated'||typeof client.getDdaRefreshPending!=='function'||typeof client.acknowledgeDdaRefresh!=='function')return null;
    if(ddaSyncSession)return ddaSyncSession;
    const owner=account,revision=sessionRevision;
    const isCurrent=()=>!stopped&&account===owner&&sessionRevision===revision&&sessionStatus==='authenticated';
    const assertSession=()=>{if(!isCurrent())throw Error('DDA_SESSION_ENDED');};
    ddaSyncSession=ddaSyncSessionFactory({client,isCurrent,accountKey:owner.homeAccountId||owner.localAccountId||owner.idTokenClaims?.oid||owner.username||'',
      loadRows:async({signal})=>{
        assertSession();
        const menuVersion = ddaMenuVersion;
        const data=await registrationGalleryDataFactory({kind:'dda',assertSession,accountKey:owner.homeAccountId||owner.localAccountId||owner.idTokenClaims?.oid||owner.username||'',
          userEmail:owner.username||owner.email||'',tokenProvider:async scopes=>{assertSession();const token=await auth.getToken(scopes);assertSession();return token;}});
        const snapshot=await data.loadSnapshot({refresh:true,signal});assertSession();
        if (enableDdaMenuAlert && menuVersion === ddaMenuVersion && !signal?.aborted) {
          ddaMenuVersion++;
          updateDdaMenuRows(normalizeDdaReportRows(snapshot));
        }
        return snapshot.rows;
      }});
    return ddaSyncSession;
  }
  let sicoobSyncSession = null, financialSyncCoordinator = null, unsubscribeSicoobMenuSync = null;
  function ensureSicoobSyncSession(){
    if(!account||stopped||sessionStatus!=='authenticated'||!['refreshSicoob','getSicoobRefreshStatus','getSicoobRefreshPending','acknowledgeSicoobRefresh'].every(name=>typeof client[name]==='function'))return null;
    if(sicoobSyncSession)return sicoobSyncSession;
    const owner=account,revision=sessionRevision;
    const accountKey=owner.homeAccountId||owner.localAccountId||owner.idTokenClaims?.oid||owner.username||'';
    if(!accountKey)return null;
    sicoobSyncSession=sicoobSyncSessionFactory({client,accountKey,isCurrent:()=>!stopped&&account===owner&&sessionRevision===revision&&sessionStatus==='authenticated'});
    if (enableSicoobMenuAlert) {
      let lastSuccessfulAt;
      unsubscribeSicoobMenuSync = sicoobSyncSession.subscribe?.(state => {
        if (state.lastSuccessfulAt && state.lastSuccessfulAt !== lastSuccessfulAt) {
          lastSuccessfulAt = state.lastSuccessfulAt;
          cancelSicoobMenuRead();
          refreshSicoobMenuAlert();
        }
      });
    }
    return sicoobSyncSession;
  }
  function ensureFinancialSync(source){
    const sicoob=ensureSicoobSyncSession();
    // Older/demo transports can still use their supported source monitor.
    if(!sicoob)return source==='dda'?ensureDdaSyncSession():source==='fiscal'?ensureSefazSyncSession():null;
    if(!financialSyncCoordinator)financialSyncCoordinator=createFinancialSyncCoordinator({sicoob,dda:ensureDdaSyncSession(),fiscal:ensureSefazSyncSession()});
    return financialSyncCoordinator.forSource(source);
  }
  function resumeDdaSync(){
    void ensureDdaSyncSession()?.resume();
    void ensureSicoobSyncSession()?.resume();
    refreshSicoobMenuAlert();
  }
  async function loadTrancidReport({ month, signal, refresh = false } = {}, context) {
    const owner = context?.owner || account, revision = context?.revision ?? sessionRevision;
    const origin = context?.origin ?? globalThis.location?.origin;
    const controller = new AbortController();
    const sources = [...new Set([signal, context?.abort?.signal].filter(Boolean))];
    const abort = () => controller.abort();
    const assertCurrent = () => {
      if (!owner || stopped || sessionStatus !== 'authenticated' || account !== owner || sessionRevision !== revision
        || globalThis.location?.origin !== origin || controller.signal.aborted) {
        throw new DOMException('A sessão do relatório Trancid foi encerrada.', 'AbortError');
      }
    };
    for (const source of sources) { if (source.aborted) controller.abort(); else source.addEventListener('abort', abort, { once: true }); }
    try {
      assertCurrent();
      const readBalances = async () => {
        if (context.balances && !refresh) return context.balances;
        const tokenProvider = async scopes => {
          assertCurrent();
          try {
            const token = await auth.getToken(scopes);
            assertCurrent();
            return token;
          } catch (error) {
            assertCurrent();
            if (typeof auth.authorize !== 'function'
              || !/AUTH_REQUIRED|interaction_required|consent_required|login_required/i.test(String(error?.code || error?.errorCode || ''))) throw error;
            await auth.authorize(scopes);
            assertCurrent();
            const token = await auth.getToken(scopes);
            assertCurrent();
            return token;
          }
        };
        const [data, { buildTrancidReport }] = await Promise.all([
          trancidReportDataFactory({ tokenProvider }), import('./chat/trancid-report-model.js'),
        ]);
        assertCurrent();
        const snapshot = await data.loadSnapshot({ signal: controller.signal });
        assertCurrent();
        const report = buildTrancidReport(snapshot);
        return {
          cards: report.cards.map(card => ({
            name: card.supplier, cardLast4: card.card.slice(-4), balanceCents: card.balanceCents,
          })),
          stale: Boolean(report.lastError),
        };
      };
      const [loads, balances] = await Promise.allSettled([
        Promise.resolve().then(() => client.trancidRechargeRequest('loads', { month, refresh }, { signal: controller.signal })),
        readBalances(),
      ]);
      assertCurrent();
      if (balances.status === 'fulfilled') context.balances = balances.value;
      else if (context.balances) context.balances = { ...context.balances, stale: true };
      return {
        ...(loads.status === 'fulfilled' ? loads.value : { month, loadsUnavailable: true }),
        balanceCards: context.balances?.cards || [],
        balancesUnavailable: !context.balances,
        balancesStale: Boolean(context.balances?.stale),
      };
    } finally { for (const source of sources) source.removeEventListener('abort', abort); }
  }

  function disposeTrancidReport() {
    trancidReportGeneration++;
    const panel = trancidReport, session = trancidReportSession;
    trancidReport = trancidReportOpening = trancidReportSession = null;
    session?.abort.abort(); panel?.destroy?.();
  }

  async function openTrancidReport() {
    if (!account || stopped || sessionStatus !== 'authenticated' || flowBusy() || store.getState().activeFlow) return false;
    if (trancidReportOpening) return trancidReportOpening;
    closeGalleryOverlays();
    disposeTrancidReport();
    const generation = trancidReportGeneration;
    const session = { owner: account, revision: sessionRevision, origin: globalThis.location?.origin,
      abort: new AbortController() };
    trancidReportSession = session;
    const current = () => !session.abort.signal.aborted && trancidReportSession === session
      && !stopped && account === session.owner && sessionRevision === session.revision && sessionStatus === 'authenticated'
      && globalThis.location?.origin === session.origin;
    let cancel;
    const cancelled = new Promise(resolve => { cancel = () => resolve(false); });
    session.abort.signal.addEventListener('abort', cancel, { once: true });
    const work = Promise.resolve().then(async () => {
      try {
        const panel = decorateControllerReport(await trancidReportFactory({ document: globalThis.document,
          loadReport: query => loadTrancidReport(query, session),
          onClose: () => { if (trancidReportSession === session) disposeTrancidReport(); },
        }), 'open-trancid-report');
        if (!current()) { panel?.destroy?.(); return false; }
        trancidReport = panel;
        const result = await panel.open();
        return current() && result !== false;
      } catch (error) {
        if (current() && error?.name !== 'AbortError') setSessionError(error, 'Não foi possível abrir o relatório dos cartões Trancid.');
        if (trancidReportSession === session) disposeTrancidReport();
        return false;
      }
    });
    const opening = Promise.race([work, cancelled]).finally(() => {
      session.abort.signal.removeEventListener('abort', cancel);
      if (trancidReportGeneration === generation && trancidReportOpening === opening) trancidReportOpening = null;
    });
    trancidReportOpening = opening; return opening;
  }

  const ddaAutoReminder = createDdaAutoReminder({
    canOpen: canOpenAutomaticDda,
    accountId: () => String(account?.homeAccountId || account?.username || '').trim(),
    interaction: () => ddaReminderInteraction,
    enabled: () => enableDdaReminders && Boolean(account) && !stopped,
    onChange: () => render(),
    loadData: async ({ signal }) => {
      const owner = account, revision = sessionRevision, interaction = ddaReminderInteraction;
      const assertSession = () => {
        if (!owner || stopped || account !== owner || revision !== sessionRevision || signal.aborted || interaction !== ddaReminderInteraction) throw new Error('DDA_SESSION_ENDED');
      };
      assertSession();
      const data = await loadDdaMenuSnapshot();
      assertSession();
      return data;
    },
    open: options => {
      const interaction = ddaReminderInteraction;
      return openRegistrationGallery('ddaReport', 'action_dda_report', { ...options,
        isCurrent: () => interaction === ddaReminderInteraction && options.isCurrent(),
      });
    },
  });
  function canOpenAutomaticDda() {
    const state = store.getState();
    if (!account || stopped || starting || sessionStatus !== 'authenticated' || flowBusy()
      || view.isCamerasOpen?.()
      || hrBenefitPanel || hrBenefitOpening
      || codexPanel || codexOpening
      || state.activeFlow || state.draft?.trim() || state.pendingFiles.length
      || pendingNoteLaunchOrderId || pendingConstructionDiaryFillingId || pendingProvisionSettlementPaymentId
      || (recoveryAccountId && !recoveryVerified) || recoveryPreview
      || trancidReportOpening || pendingProvisionSnapshot || pendingProvisionReminderOpen || pendingProvisionRequest
      || mascotNavigationOpening || [...registrationGalleryOpenings.keys()].some(key => key !== 'ddaReport')) return false;
    // Dialogs include PDF previews and other manually opened reports. Never
    // replace them with a background reminder, including on native foreground.
    return ![...(globalThis.document?.querySelectorAll('[role="dialog"], [aria-modal="true"]') || [])]
      .some(node => !node.closest('[hidden], [aria-hidden="true"]') && node.getClientRects().length);
  }
  let pendingProvisionReminderTimer = null;
  let pendingProvisionReminderRevision = 0;
  let pendingProvisionAttachmentsData = null;
  let pendingProvisionAttachmentsAccount = null;
  let pendingProvisionAttachmentsSourceKind = "";
  let pendingProvisionAttachmentsDataRequest = null;
  let pendingProvisionAttachmentsDataRequestAccount = null;
  let pendingProvisionAttachmentsDataRequestSourceKind = "";
  let pendingProvisionSharePointAuthorization = null;
  let pendingProvisionAttachmentStates = new Map();
  let pendingProvisionAttachmentStateRevision = 0;
  let pendingProvisionExpandedPaymentId = "";
  let pendingProvisionSettlementPaymentId = "";
  let pendingProvisionSettlementPresentation = null;
  let pendingProvisionDateEditPaymentId = "";
  let pendingProvisionDateEditValue = "";
  let pendingProvisionDateEditError = "";
  let pendingProvisionDateEditBusy = false;
  let pendingProvisionLink = null;
  let pendingProvisionDeletion = null;
  let pendingProvisionDeletionContext = null;
  let pendingProvisionDeletionRevision = 0;
  let pendingProvisionUploads = new Map();
  let pendingProvisionUploadsRevision = 0;
  let currentAssistantPollSnapshot = null;
  let attachmentCompressionReturnPoint = null;
  let pendingProvisionAttachmentGeneration = 0;
  const storageWarning = "Não foi possível salvar a prévia neste aparelho. Os dados já recebidos pela VM continuam preservados, mas copie o rascunho antes de fechar.";

  function signaturePlacementRequest() {
    if (signaturePlacementEditPending) return null;
    const state = store.getState();
    const activePlacement = state.activeFlow?.documentSigningPlacement;
    const placement = signaturePlacementOverride || activePlacement;
    if (!placement || ![
      "document_signing_waiting_configuration",
      "document_signing_waiting_position",
    ].includes(String(placement.stage || ""))) return null;
    const attachments = Array.isArray(state.attachments) ? state.attachments : [];
    const hasGenericMime = item => {
      const mimeType = String(item?.mimeType || "").trim().toLowerCase();
      return !mimeType || mimeType === "application/octet-stream" || mimeType === "binary/octet-stream";
    };
    const isPdf = item => String(item?.mimeType || "").trim().toLowerCase() === "application/pdf"
      || (hasGenericMime(item) && /\.pdf$/i.test(String(item?.fileName || "").trim()));
    const isImage = item => String(item?.mimeType || "").trim().toLowerCase().startsWith("image/")
      || (hasGenericMime(item) && /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(String(item?.fileName || "").trim()));
    const hasDeclaredSource = source => Boolean(
      String(source?.id || "").trim() || String(source?.fileName || "").trim(),
    );
    const uniqueAttachment = predicate => {
      const matches = attachments.filter(predicate);
      return matches.length === 1 ? matches[0] : null;
    };
    const document = placement.document?.mediaUrl || placement.document?.blob
      ? { ...placement.document, id: String(placement.document.id || placement.document.mediaUrl) }
      : hasDeclaredSource(placement.document) ? null : uniqueAttachment(isPdf);
    const signature = placement.signature?.mediaUrl || placement.signature?.blob
      ? { ...placement.signature, id: String(placement.signature.id || placement.signature.mediaUrl) }
      : hasDeclaredSource(placement.signature)
        ? null
        : uniqueAttachment(item => item?.id !== document?.id && isImage(item));
    const canLoadDocument = Boolean(document?.blob || document?.mediaUrl);
    const canLoadSignature = Boolean(signature?.blob || signature?.mediaUrl);
    if (!document?.id || !signature?.id || !canLoadDocument || !canLoadSignature
      || ((!document.blob || !signature.blob) && typeof client.fetchMedia !== "function")) return null;
    const targetAttachment = attachments.find(item => (
      String(item?.id || "") === String(document.id || "")
      || (document.mediaUrl && String(item?.mediaUrl || "") === String(document.mediaUrl))
    ));
    const stage = String(placement.stage || "");
    return {
      key: `${document.id}:${signature.id}:${stage}:${signaturePlacementOverride?.messageId || "active"}`,
      stage,
      document,
      signature,
      signerName: String(
        placement.signerName
          || state.activeFlow?.signerName
          || state.account?.displayName
          || state.account?.name
          || "USUÁRIO",
      ).trim() || "USUÁRIO",
      signedAt: placement.signedAt || state.activeFlow?.signedAt || null,
      selection: placement.selection || null,
      singleSignature: placement.kind === 'weekly-payslip' || placement.singleSignature === true,
      preserveSource: placement.preserveSource === true,
      ...(targetAttachment?.id ? { targetAttachmentId: String(targetAttachment.id) } : {}),
    };
  }

  function localPlacementForRequest(request) {
    if (!request || !signaturePlacementData) return null;
    if (signaturePlacementOverride?.kind === "attachment") return signaturePlacementOverride;
    if (["report", "weekly-payslip"].includes(signaturePlacementOverride?.kind)) {
      return signaturePlacementData.key === request.key && signaturePlacementData.status === "ready"
        ? signaturePlacementOverride : null;
    }
    if (signaturePlacementData?.key !== request?.key
      || signaturePlacementData.status !== "ready") return null;
    const documentBlob = signaturePlacementData.document?.blob;
    const signatureBlob = signaturePlacementData.signature?.blob;
    if (!documentBlob || typeof documentBlob.arrayBuffer !== "function"
      || !signatureBlob || typeof signatureBlob.arrayBuffer !== "function") return null;
    return {
      kind: request.targetAttachmentId ? "attachment" : "document",
      requestKey: request.key,
      ...(request.targetAttachmentId ? { targetAttachmentId: request.targetAttachmentId } : {}),
      messageId: request.targetAttachmentId ? `attachment:${request.targetAttachmentId}` : `document:${request.key}`,
      stage: request.stage,
      document: {
        ...request.document,
        id: String(request.targetAttachmentId || request.document.id),
        fileName: String(request.document.fileName || "documento.pdf"),
        mimeType: "application/pdf",
        blob: documentBlob,
      },
      signature: {
        ...request.signature,
        blob: signatureBlob,
      },
      signerName: request.signerName,
      signedAt: request.signedAt,
      preserveSource: request.preserveSource === true,
      signatureEvidence: signaturePlacementData.signatureEvidence,
      uploadMessageId: signaturePlacementData.uploadMessageId,
    };
  }

  function fetchMediaWithTimeout(item, label, signal) {
    const timeout = Math.max(1, Number(mediaLoadTimeoutMs) || 30_000);
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const abort = () => controller?.abort();
    signal?.addEventListener("abort", abort, { once: true });
    let timer = null;
    const request = Promise.resolve().then(() => {
      if (signal?.aborted) throw new DOMException("Consulta cancelada.", "AbortError");
      return client.fetchMedia(item, controller ? { signal: controller.signal } : undefined);
    });
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        abort();
        reject(new Error(`O carregamento de ${label} demorou mais que o esperado.`));
      }, timeout);
    });
    return Promise.race([request, deadline]).finally(() => {
      signal?.removeEventListener("abort", abort);
      if (timer !== null) clearTimeout(timer);
    });
  }

  function syncSignaturePlacement() {
    const request = signaturePlacementRequest();
    if (!request) {
      if (signaturePlacementData || signaturePlacementLoad) {
        signaturePlacementGeneration += 1;
        signaturePlacementLoad = null;
        signaturePlacementData = null;
      }
      return null;
    }
    if (signaturePlacementStamp && signaturePlacementStamp.key !== request.key) signaturePlacementStamp = null;
    if (signaturePlacementData?.key === request.key
      && ["loading", "ready", "signing", "error"].includes(signaturePlacementData.status)) return signaturePlacementData;
    if (signaturePlacementLoad?.key === request.key) return signaturePlacementData;

    const generation = ++signaturePlacementGeneration;
    const load = { key: request.key, generation, evidenceRequestId: newUploadMessageId() };
    signaturePlacementLoad = load;
    signaturePlacementData = {
      status: "loading",
      key: request.key,
      stage: request.stage,
      document: { fileName: request.document.fileName },
      signature: { fileName: request.signature.fileName },
      signerName: request.signerName,
      signedAt: request.signedAt,
      selection: request.selection,
    };
    // Render the modal immediately while both files are downloaded.
    render();
    Promise.all([
      request.document.blob || fetchMediaWithTimeout(request.document, "o documento"),
      request.signature.blob || fetchMediaWithTimeout(request.signature, "a assinatura"),
    ])
      .then(async ([documentBlob, signatureBlob]) => {
        if (stopped || generation !== signaturePlacementGeneration || signaturePlacementLoad?.key !== request.key) return;
        if (!documentBlob || typeof documentBlob.arrayBuffer !== "function"
          || !signatureBlob || typeof signatureBlob.arrayBuffer !== "function") {
          throw new Error("A VM não devolveu os arquivos para posicionar a assinatura.");
        }
        if (typeof client.prepareSignatureEvidence !== "function") {
          throw new Error("O serviço de integridade da assinatura não está disponível.");
        }
        let signatureEvidence = await client.prepareSignatureEvidence({
          documentBlob, fileName: request.document.fileName, documentId: request.document.id,
          signerName: request.signerName, requestId: load.evidenceRequestId, publicVerification: true,
        });
        if (stopped || generation !== signaturePlacementGeneration || signaturePlacementLoad?.key !== request.key) return;
        if (signatureEvidence.verificationUrl) {
          if (typeof client.captureSignatureEvidence !== "function") throw new Error("O serviço de captura da assinatura não está disponível.");
          const inkSha256 = await signatureInkHash(signatureBlob);
          const recent = pendingLiveSignatureCapture?.account === account && pendingLiveSignatureCapture.inkSha256 === inkSha256
            ? pendingLiveSignatureCapture.trace : null;
          const trace = signatureBlob.signatureTrace || recent
            || { version: 1, mode: "unavailable", strokes: [], durationMs: 0, truncated: false };
          if (request.signature.fileName === locatedSignatureFileName && trace.version !== 2) {
            throw new Error("A localização deste desenho não está disponível. Volte e desenhe a assinatura novamente.");
          }
          const inkImageBase64 = await signatureInkImage(signatureBlob);
          signatureEvidence = await client.captureSignatureEvidence({ recordId: signatureEvidence.id, capture: { ...trace, inkSha256, inkImageBase64 } });
          if (trace.version === 2 && signatureEvidence.locationRecorded !== true) {
            throw new Error("O servidor ainda não confirmou a localização da assinatura.");
          }
          if (stopped || generation !== signaturePlacementGeneration || signaturePlacementLoad?.key !== request.key) return;
          if (trace.version === 2) {
            const { latitude, longitude } = trace.location;
            signatureEvidence = { ...signatureEvidence, location: { latitude, longitude } };
          }
        }
        Object.defineProperty(signatureBlob, "signatureEvidence", { value: signatureEvidence, configurable: true });
        if (["attachment", "report", "weekly-payslip"].includes(signaturePlacementOverride?.kind)) {
          signaturePlacementOverride.signatureEvidence = signatureEvidence;
          signaturePlacementOverride.signedAt = signatureEvidence.signedAt;
        }
        signaturePlacementData = {
          status: "ready",
          key: request.key,
          stage: request.stage,
          document: { fileName: request.document.fileName, blob: documentBlob },
          signature: { fileName: request.signature.fileName, blob: signatureBlob },
          signerName: request.signerName,
          signedAt: signatureEvidence.signedAt,
          signatureEvidence,
          uploadMessageId: newUploadMessageId(),
          selection: request.selection,
          singleSignature: request.singleSignature,
        };
      })
      .catch(error => {
        if (stopped || generation !== signaturePlacementGeneration || signaturePlacementLoad?.key !== request.key) return;
        signaturePlacementData = {
          status: "error",
          key: request.key,
          stage: request.stage,
          error: errorMessage(error, "Não foi possível carregar o documento para escolher o local da assinatura."),
        };
      })
      .finally(() => {
        if (signaturePlacementLoad?.key === request.key) signaturePlacementLoad = null;
        // Render only after the load guard is released.  Rendering from the
        // promise callback while `signaturePlacementLoad` was still active
        // could leave the loading dialog mounted; opening it again with the X
        // happened to trigger the missing render and made the PDF appear.
        if (!stopped && generation === signaturePlacementGeneration
          && signaturePlacementData?.key === request.key) render();
      });
    return signaturePlacementData;
  }

  function invalidateSignaturePlacement({ clearOverride = false } = {}) {
    if (clearOverride) signaturePlacementOverride = null;
    signaturePlacementStamp = null;
    signaturePlacementGeneration += 1;
    signaturePlacementLoad = null;
    signaturePlacementData = null;
  }

  function withUploadedSignaturePlacementSources(result, uploadedItem) {
    const placement = result?.activeFlow?.documentSigningPlacement;
    if (uploadedItem?.hideFromAttachmentTray !== true || !placement || ![
      "document_signing_waiting_configuration",
      "document_signing_waiting_position",
    ].includes(String(placement.stage || ""))) return result;
    if (placement.document?.mediaUrl && placement.signature?.mediaUrl) return result;

    const attachments = Array.isArray(result.attachments) ? result.attachments : [];
    const isPdf = item => String(item?.mimeType || "").toLowerCase() === "application/pdf"
      || /\.pdf$/i.test(String(item?.fileName || "").trim());
    const isImage = item => String(item?.mimeType || "").toLowerCase().startsWith("image/")
      || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(String(item?.fileName || "").trim());
    const document = placement.document?.mediaUrl
      ? placement.document
      : [...attachments].reverse().find(isPdf);
    const uploadedFile = uploadedItem.file;
    const uploadedName = String(uploadedFile?.name || "").trim().toLocaleLowerCase();
    const uploadedType = String(uploadedFile?.type || "").trim().toLocaleLowerCase();
    const uploadedSize = Number(uploadedFile?.size);
    const images = [...attachments].reverse().filter(item => item?.id !== document?.id && isImage(item));
    const signature = placement.signature?.mediaUrl
      ? placement.signature
      : images.find(item => {
        const sameName = !uploadedName
          || String(item?.fileName || "").trim().toLocaleLowerCase() === uploadedName;
        const sameType = !uploadedType
          || String(item?.mimeType || "").trim().toLocaleLowerCase() === uploadedType;
        const remoteSize = Number(item?.size);
        const sameSize = !Number.isFinite(uploadedSize) || uploadedSize <= 0
          || !Number.isFinite(remoteSize) || remoteSize <= 0 || remoteSize === uploadedSize;
        return sameName && sameType && sameSize;
      }) || images[0];
    if (!document?.mediaUrl || !signature?.mediaUrl) return result;

    return {
      ...result,
      activeFlow: {
        ...result.activeFlow,
        documentSigningPlacement: {
          ...placement,
          document,
          signature,
        },
      },
    };
  }

  function flowReminderDetails() {
    const activeFlow = store.getState().activeFlow;
    const flowTitle = String(activeFlow?.title || "").trim();
    if (!account || stopped || !activeFlow?.id || !flowTitle) return null;
    return {
      title: FLOW_REMINDER_TITLE,
      body: `O fluxo de ${flowTitle} está aguardando finalização.`,
    };
  }

  function notifyFlowReminder(details) {
    if (typeof globalThis.Notification !== "function"
      || globalThis.Notification.permission !== "granted") return false;
    try {
      new globalThis.Notification(details.title, {
        body: details.body,
        tag: "energetico-active-flow",
      });
      return true;
    } catch {
      return false;
    }
  }

  function cancelFlowReminder() {
    flowReminderRevision += 1;
    if (flowReminderTimer !== null) clearTimeout(flowReminderTimer);
    flowReminderTimer = null;
    void native.cancelFlowReminder?.();
  }

  function reminderTimeout(callback, delayMs = FLOW_REMINDER_DELAY_MS) {
    const timer = setTimeout(callback, delayMs);
    // Node based controller tests must not stay alive for five minutes just
    // because an inactive-flow fallback was armed.
    timer?.unref?.();
    return timer;
  }

  function armFlowReminder() {
    cancelFlowReminder();
    const details = flowReminderDetails();
    if (!details) return;
    const revision = flowReminderRevision;
    flowReminderTimer = reminderTimeout(() => {
      flowReminderTimer = null;
      if (stopped || revision !== flowReminderRevision || !flowReminderDetails()) return;
      notifyFlowReminder(details);
    }, FLOW_REMINDER_DELAY_MS);
  }

  function clearPendingProvisionAttachmentState({ clearData = false } = {}) {
    pendingProvisionLink = null;
    pendingProvisionDeletionRevision += 1;
    pendingProvisionDeletion = null;
    pendingProvisionDeletionContext = null;
    pendingProvisionAttachmentGeneration += 1;
    pendingProvisionAttachmentStates = new Map();
    pendingProvisionAttachmentStateRevision += 1;
    pendingProvisionExpandedPaymentId = "";
    pendingProvisionDateEditPaymentId = "";
    pendingProvisionDateEditValue = "";
    pendingProvisionDateEditError = "";
    pendingProvisionDateEditBusy = false;
    pendingProvisionUploads = new Map();
    pendingProvisionUploadsRevision += 1;
    if (clearData) {
      pendingProvisionAttachmentsData = null;
      pendingProvisionAttachmentsAccount = null;
      pendingProvisionAttachmentsSourceKind = "";
      pendingProvisionAttachmentsDataRequest = null;
      pendingProvisionAttachmentsDataRequestAccount = null;
      pendingProvisionAttachmentsDataRequestSourceKind = "";
    }
  }

  function pendingProvisionAttachmentStateForView() {
    return Object.fromEntries(pendingProvisionAttachmentStates.entries());
  }

  function pendingProvisionUploadsForView() {
    return Object.fromEntries([...pendingProvisionUploads.entries()].map(([paymentId, state]) => [paymentId, {
      items: (state.items || []).map(item => ({
        id: String(item.id || item.file?.id || item.fileName || ""),
        fileName: String(item.file?.name || item.fileName || "arquivo"),
        size: Number(item.file?.size ?? item.size) || 0,
        status: String(item.status || "ready"),
        error: String(item.error || ''),
      })),
      busy: state.busy === true,
      picking: state.picking === true,
      error: String(state.error || ""),
    }]));
  }

  function setPendingProvisionUploads(paymentId, state) {
    pendingProvisionUploads.set(paymentId, state);
    pendingProvisionUploadsRevision += 1;
  }

  function setPendingProvisionAttachmentState(paymentId, state) {
    pendingProvisionAttachmentStates.set(paymentId, state);
    pendingProvisionAttachmentStateRevision += 1;
  }

  function pendingProvisionAttachmentLoadIsCurrent({ targetAccount, targetRevision, generation, snapshot }) {
    return !stopped
      && account === targetAccount
      && sessionRevision === targetRevision
      && pendingProvisionAttachmentGeneration === generation
      && pendingProvisionSnapshot === snapshot;
  }

  async function getPendingProvisionAttachmentsData(targetAccount = account, targetRevision = sessionRevision, sourceKind = pendingProvisionSnapshot?.sourceKind) {
    const kind = sourceKind === "provision-description" ? sourceKind : "";
    if (!targetAccount || stopped) throw new Error("A sessão Microsoft não está ativa.");
    if (pendingProvisionAttachmentsData && pendingProvisionAttachmentsAccount === targetAccount && pendingProvisionAttachmentsSourceKind === kind) {
      return pendingProvisionAttachmentsData;
    }
    if (pendingProvisionAttachmentsDataRequest && pendingProvisionAttachmentsDataRequestAccount === targetAccount && pendingProvisionAttachmentsDataRequestSourceKind === kind) {
      return pendingProvisionAttachmentsDataRequest;
    }
    const assertCurrentSession = () => {
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) {
        throw new Error("A sessão dos anexos foi encerrada.");
      }
    };
    const tokenProvider = async scopes => {
      assertCurrentSession();
      try {
        const token = await auth.getToken(scopes);
        assertCurrentSession();
        return token;
      } catch (error) {
        assertCurrentSession();
        if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
        if (!pendingProvisionSharePointAuthorization) {
          const authorization = Promise.resolve(auth.authorize(scopes)).finally(() => {
            if (pendingProvisionSharePointAuthorization === authorization) {
              pendingProvisionSharePointAuthorization = null;
            }
          });
          pendingProvisionSharePointAuthorization = authorization;
        }
        await pendingProvisionSharePointAuthorization;
        assertCurrentSession();
        const token = await auth.getToken(scopes);
        assertCurrentSession();
        return token;
      }
    };
    const request = Promise.resolve().then(() => pendingProvisionAttachmentsDataFactory({
      tokenProvider, assertSession: assertCurrentSession, sourceKind: kind,
      confirmPayrollLink: payload => client.launchGalleryRequest("payroll_provision_link", payload),
    })).then(data => {
      if (typeof data?.listAttachments !== "function" || typeof data?.downloadAttachment !== "function") {
        throw new Error("A consulta autenticada dos anexos não está disponível.");
      }
      return data;
    });
    pendingProvisionAttachmentsDataRequest = request;
    pendingProvisionAttachmentsDataRequestAccount = targetAccount;
    pendingProvisionAttachmentsDataRequestSourceKind = kind;
    try {
      const data = await request;
      assertCurrentSession();
      if (pendingProvisionAttachmentsDataRequest === request) {
        pendingProvisionAttachmentsData = data;
        pendingProvisionAttachmentsAccount = targetAccount;
        pendingProvisionAttachmentsSourceKind = kind;
      }
      return data;
    } catch (error) {
      if (pendingProvisionAttachmentsDataRequest === request) {
        pendingProvisionAttachmentsDataRequest = null;
        pendingProvisionAttachmentsDataRequestAccount = null;
        pendingProvisionAttachmentsDataRequestSourceKind = "";
      }
      throw error;
    }
  }

  function pendingUploadBusy() { return [...pendingProvisionUploads.values()].some(item => item.busy); }
  function invalidatePendingPickers() {
    for (const [id, item] of pendingProvisionUploads) if (item.picking) setPendingProvisionUploads(id, { ...item, picking: false });
  }
  function pendingAttachmentSource(id, snapshot = pendingProvisionSnapshot) {
    const row = snapshot?.rows?.find(item => String(item?.id ?? '').trim() === String(id));
    return row?.sourceKind || snapshot?.sourceKind || '';
  }
  async function loadPendingProvisionAttachmentList(paymentId, context) {
    const id = String(paymentId || "").trim();
    if (!id || !pendingProvisionAttachmentLoadIsCurrent(context)) return false;
    const current = pendingProvisionAttachmentStates.get(id);
    setPendingProvisionAttachmentState(id, { ...current, status: "loading", error: "", actionError: "" });
    render();
    try {
      const data = await getPendingProvisionAttachmentsData(context.targetAccount, context.targetRevision, pendingAttachmentSource(id, context.snapshot));
      const items = await data.listAttachments(id);
      if (!pendingProvisionAttachmentLoadIsCurrent(context)) return false;
      const safeItems = (Array.isArray(items) ? items : [])
        .filter(item => typeof item?.fileName === 'string' && item.fileName.trim());
      setPendingProvisionAttachmentState(id, {
        status: safeItems.length ? "available" : "empty",
        items: safeItems,
        error: "",
        actionError: "",
      });
      render();
      return true;
    } catch {
      if (!pendingProvisionAttachmentLoadIsCurrent(context)) return false;
      setPendingProvisionAttachmentState(id, {
        status: "error",
        items: [],
        error: "Não foi possível consultar os anexos. Use Tentar novamente para repetir a consulta.",
        actionError: "",
      });
      render();
      return false;
    }
  }

  function beginPendingProvisionAttachmentDiscovery(snapshot, additionalRows) {
    if (!additionalRows) clearPendingProvisionAttachmentState();
    const rows = additionalRows ?? snapshot.rows;
    const context = {
      targetAccount: account,
      targetRevision: sessionRevision,
      generation: pendingProvisionAttachmentGeneration,
      snapshot,
    };
    for (const row of rows) {
      const id = String(row?.id ?? "").trim();
      if (id) setPendingProvisionAttachmentState(id, { status: "loading", items: [], error: "", actionError: "" });
    }
    render();
    if (!rows.length) return;
    let cursor = 0;
    const workers = Array.from({
      length: Math.min(PENDING_PROVISION_ATTACHMENT_CONCURRENCY, rows.length),
    }, async () => {
      while (cursor < rows.length && pendingProvisionAttachmentLoadIsCurrent(context)) {
        const row = rows[cursor++];
        const id = String(row?.id ?? "").trim();
        if (id) await loadPendingProvisionAttachmentList(id, context);
      }
    });
    void Promise.all(workers);
  }

  function attachmentReminderDetails() {
    const attachments = store.getState().attachments;
    if (!account || stopped || !Array.isArray(attachments) || !attachments.length) return null;
    return { title: FLOW_REMINDER_TITLE, body: ATTACHMENT_REMINDER_BODY };
  }

  function notifyAttachmentReminder(details) {
    if (typeof globalThis.Notification !== "function"
      || globalThis.Notification.permission !== "granted") return false;
    try {
      new globalThis.Notification(details.title, {
        body: details.body,
        tag: "energetico-attachment-without-posting",
      });
      return true;
    } catch {
      return false;
    }
  }

  function cancelAttachmentReminder() {
    attachmentReminderRevision += 1;
    if (attachmentReminderTimer !== null) clearTimeout(attachmentReminderTimer);
    attachmentReminderTimer = null;
    void native.cancelAttachmentReminder?.();
  }

  function scheduleAttachmentReminder() {
    cancelAttachmentReminder();
    const details = attachmentReminderDetails();
    if (!details) return;
    const revision = attachmentReminderRevision;
    const schedule = native.scheduleAttachmentReminder?.({
      ...details,
      delayMs: ATTACHMENT_REMINDER_DELAY_MS,
    });
    Promise.resolve(schedule).then(scheduled => {
      if (stopped || revision !== attachmentReminderRevision || !attachmentReminderDetails()) {
        if (scheduled) void native.cancelAttachmentReminder?.();
        return;
      }
      if (scheduled) return;
      attachmentReminderTimer = reminderTimeout(() => {
        attachmentReminderTimer = null;
        if (stopped || revision !== attachmentReminderRevision || !attachmentReminderDetails()) return;
        notifyAttachmentReminder(details);
      }, ATTACHMENT_REMINDER_DELAY_MS);
    }).catch(() => {
      if (stopped || revision !== attachmentReminderRevision || !attachmentReminderDetails()) return;
      attachmentReminderTimer = reminderTimeout(() => {
        attachmentReminderTimer = null;
        if (stopped || revision !== attachmentReminderRevision || !attachmentReminderDetails()) return;
        notifyAttachmentReminder(details);
      }, ATTACHMENT_REMINDER_DELAY_MS);
    });
  }

  function handleBackground() {
    appInForeground = false;
    view.suspendCameras?.();
    cameraStatusNotifications.suspend();
    sefazSyncSession?.suspend();
    sicoobSyncSession?.suspend();
    // A WebView may be backgrounded without delivering the final pointerup.
    // Stop only the live canvas interaction so returning to the app cannot
    // append background coordinates to the previous signature stroke.
    view.pauseSignaturePad?.();
    if (attachmentReminderDetails()) scheduleAttachmentReminder();
    else cancelAttachmentReminder();
    const details = flowReminderDetails();
    if (!details) return;
    cancelFlowReminder();
    const revision = flowReminderRevision;
    const schedule = native.scheduleFlowReminder?.({
      ...details,
      delayMs: FLOW_REMINDER_DELAY_MS,
    });
    Promise.resolve(schedule).then(scheduled => {
      if (stopped || revision !== flowReminderRevision || !flowReminderDetails()) {
        if (scheduled) void native.cancelFlowReminder?.();
        return;
      }
      if (scheduled) return;
      flowReminderTimer = reminderTimeout(() => {
        flowReminderTimer = null;
        if (stopped || revision !== flowReminderRevision || !flowReminderDetails()) return;
        notifyFlowReminder(details);
      }, FLOW_REMINDER_DELAY_MS);
    }).catch(() => {
      if (stopped || revision !== flowReminderRevision || !flowReminderDetails()) return;
      flowReminderTimer = reminderTimeout(() => {
        flowReminderTimer = null;
        if (stopped || revision !== flowReminderRevision || !flowReminderDetails()) return;
        notifyFlowReminder(details);
      }, FLOW_REMINDER_DELAY_MS);
    });
  }

  async function handleForeground() {
    appInForeground = true;
    view.resumeCameras?.();
    armFlowReminder();
    if (attachmentReminderDetails()) scheduleAttachmentReminder();
    else cancelAttachmentReminder();
    if (initialConversationRevision === sessionRevision) return true;
    void refreshTaxGuidesMenuAlert();
    void refreshContractorMenuAlert();
    if (!cameraStatusNotifications.resume()) startCameraStatusNotificationsIfEnabled();
    refreshWeeklyRechargeReminders();
    void refreshWeeklyPayslipMenu();
    void refreshDemandsMenu();
    resumeDdaSync();
    resumeSefazSync();
    await refreshPendingProvisionSnapshot().then(refreshPendingConstructionDiaries);
    void ddaAutoReminder.refresh();
    refreshDdaMenuAlert();
    return true;
  }

  function pendingConstructionDiaryTime() {
    const hour = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23",
    }).format(new Date());
    return Number(hour) >= 15;
  }

  async function refreshPendingConstructionDiaries() {
    if (!account || stopped || pendingConstructionDiarySessionDismissed
      || typeof pendingConstructionDiaryDataFactory !== "function") return false;
    if (!pendingConstructionDiaryTime()) {
      pendingConstructionDiarySnapshot = null;
      render();
      return false;
    }
    if (pendingConstructionDiaryRequest) return pendingConstructionDiaryRequest;
    const targetAccount = account, targetRevision = sessionRevision;
    const current = () => !stopped && account === targetAccount && sessionRevision === targetRevision;
    const request = Promise.resolve().then(async () => {
      const controller = new AbortController();
      try {
        if (!pendingConstructionDiaryData) {
          const data = await pendingConstructionDiaryDataFactory({ tokenProvider: async scopes => {
            if (!current()) throw new Error("A sessão dos diários foi encerrada.");
            let token;
            try { token = await auth.getToken(scopes); }
            catch (error) {
              if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
              if (!pendingProvisionSharePointAuthorization) {
                const authorization = Promise.resolve(auth.authorize(scopes)).finally(() => {
                  if (pendingProvisionSharePointAuthorization === authorization) pendingProvisionSharePointAuthorization = null;
                });
                pendingProvisionSharePointAuthorization = authorization;
              }
              await pendingProvisionSharePointAuthorization;
              if (!current()) throw new Error("A sessão dos diários foi encerrada.");
              token = await auth.getToken(scopes);
            }
            if (!current()) throw new Error("A sessão dos diários foi encerrada.");
            return token;
          } });
          if (!current()) return false;
          pendingConstructionDiaryData = data;
        }
        const snapshot = await withTimeout(pendingConstructionDiaryData.loadSnapshot({ signal: controller.signal }),
          8_000, "A consulta dos diários pendentes excedeu o tempo limite.");
        if (!current() || pendingConstructionDiarySessionDismissed) return false;
        const rows = (Array.isArray(snapshot?.rows) ? snapshot.rows : []).filter(row => (
          String(row?.status || "").trim().toUpperCase() === "PENDENTE"
        ));
        pendingConstructionDiarySnapshot = rows.length && pendingConstructionDiaryTime()
          ? { ...snapshot, rows, count: rows.length } : null;
        render();
        return Boolean(pendingConstructionDiarySnapshot);
      } catch {
        // A read-only reminder must not block the chat or show stale records.
        if (current()) { pendingConstructionDiarySnapshot = null; render(); }
        return false;
      } finally {
        controller.abort();
        if (pendingConstructionDiaryRequest === request) pendingConstructionDiaryRequest = null;
      }
    });
    pendingConstructionDiaryRequest = request;
    return request;
  }

  function dismissPendingConstructionDiaries() {
    if (!pendingConstructionDiarySnapshot || pendingProvisionSnapshot || pendingConstructionDiaryFillingId) return false;
    pendingConstructionDiarySessionDismissed = true;
    pendingConstructionDiarySnapshot = null;
    render();
    return true;
  }

  function isPendingConstructionDiaryPicker(poll, activeFlow) {
    if (activeFlow?.id !== "construction_diary_fill") return false;
    const question = normalizedSettlementText(poll?.question);
    return question.includes("QUAL DIARIO DE OBRA PENDENTE")
      || question.includes("DESEJA PREENCHER MAIS ALGUM");
  }

  function isSelectedConstructionDiary(activeFlow, id) {
    if (activeFlow?.id !== "construction_diary_fill" || activeFlow.paused
      || !activeFlow.contextId || !Array.isArray(activeFlow.rows)) return false;
    const selected = activeFlow.rows.filter(row => normalizedSettlementText(row?.label) === "ID");
    return selected.length === 1 && String(selected[0].value ?? "").trim() === id;
  }

  async function fillPendingConstructionDiary(diaryId) {
    const id = String(diaryId || "").trim();
    if (!/^[1-9]\d*$/.test(id) || !account || stopped || flowBusy({ allowUncertainRecovery: true }) || pendingProvisionSnapshot
      || pendingConstructionDiaryFillingId
      || !pendingConstructionDiarySnapshot?.rows?.some(row => String(row.id) === id)) return false;
    const local = store.getState();
    if (local.draft.trim() || local.pendingFiles.length) {
      pendingConstructionDiaryError = "Envie ou remova o texto e os arquivos ainda não enviados antes de preencher este diário.";
      render();
      return false;
    }
    const targetAccount = account, targetRevision = sessionRevision;
    const current = () => !stopped && account === targetAccount && sessionRevision === targetRevision;
    pendingConstructionDiaryFillingId = id;
    pendingConstructionDiaryError = "";
    render();
    const fail = message => {
      if (current()) { pendingConstructionDiaryError = message; render(); }
      return false;
    };
    const advance = async option => {
      if (!current() || !option) return false;
      return sendSettlementReply(String(option.label || option.title || id),
        String(option.reply || option.id), targetAccount, targetRevision, undefined, current);
    };
    const finish = () => {
      pendingConstructionDiarySessionDismissed = true;
      pendingConstructionDiarySnapshot = null;
      return true;
    };
    try {
      // Resume first: a previous request may have arrived despite a lost response.
      if (!await continueConversation() || !current()) return fail("Não foi possível retomar a conversa. Tente novamente.");
      let poll = currentAssistantPoll();
      if (isSelectedConstructionDiary(currentAssistantActiveFlow(), id)
        && !isPendingConstructionDiaryPicker(poll, currentAssistantActiveFlow())) return finish();
      const stages = ["group_construction_stage", "action_construction_diary_section", "action_fill_construction_diary"];
      let stage = stages.findIndex(reply => pendingNoteOption(poll, reply));
      if (!isPendingConstructionDiaryPicker(poll, currentAssistantActiveFlow())) {
        const active = currentAssistantActiveFlow();
        if (stage < 0 || (active && !String(active.id || "").startsWith("menu:"))) {
          return fail("Conclua o formulário em andamento ou volte ao menu antes de preencher este diário. Seus dados foram preservados.");
        }
        for (; stage < stages.length; stage++) {
          if (!await advance(pendingNoteOption(poll, stages[stage])) || !current()) {
            return fail("A VM não abriu a seleção de diários pendentes. Tente novamente.");
          }
          poll = currentAssistantPoll();
        }
      }
      if (!isPendingConstructionDiaryPicker(poll, currentAssistantActiveFlow())) {
        return fail("A VM não mostrou a seleção dos diários pendentes. Tente novamente.");
      }
      const contextId = String(currentAssistantActiveFlow()?.contextId || "");
      if (!contextId) return fail("A VM não identificou o contexto da seleção do diário.");
      const option = pendingNoteOption(poll, `choice:diario_obra_pendente:${id}`)
        || pendingNoteOption(poll, id);
      // The backend resolves plain numeric input against its complete pending
      // options, including records outside the currently displayed page.
      const sent = option ? await advance(option)
        : await sendSettlementReply(id, undefined, targetAccount, targetRevision, undefined, current);
      if (!current()) return false;
      if (!sent) return fail(`Não foi possível confirmar o preenchimento do diário ${id}. Tente novamente.`);
      if (currentAssistantActiveFlow()?.contextId === contextId
        || isPendingConstructionDiaryPicker(currentAssistantPoll(), currentAssistantActiveFlow())
        || !isSelectedConstructionDiary(currentAssistantActiveFlow(), id)) {
        return fail(`A VM não confirmou a seleção do diário de ID ${id}. O lembrete permanece aberto.`);
      }
      return finish();
    } catch (error) {
      return fail(`Não foi possível iniciar o diário de ID ${id}. ${error?.message || "Tente novamente."}`);
    } finally {
      if (current()) { pendingConstructionDiaryFillingId = ""; render(); }
    }
  }

  function pendingProvisionReminderSuppressed() {
    const saved = readPendingProvisionReminder(account);
    const recentAutomaticOpening = [pendingProvisionLastAutoShownAt, saved?.lastAutoShownAt]
      .some(timestamp => typeof timestamp === "number" && Number.isFinite(timestamp)
        && Date.now() - timestamp < PENDING_PROVISION_AUTO_INTERVAL_MS);
    if (recentAutomaticOpening) return true;
    if (!saved) return false;
    if (saved.mode === "always") return false;
    if (saved.mode === "today") return saved.date === localDateIso();
    const until = Number(saved.until);
    return Number.isFinite(until) && until > Date.now();
  }

  function pendingProvisionEveDismissalCount(today) {
    const saved = readPendingProvisionReminder(account)?.eveDismissals;
    return Math.max(
      pendingProvisionEveDismissals?.date === today ? pendingProvisionEveDismissals.count : 0,
      saved?.date === today && Number.isInteger(saved.count) ? saved.count : 0,
    );
  }

  function pendingProvisionAutomaticCutoff(today) {
    return pendingProvisionEveDismissalCount(today) >= PENDING_PROVISION_EVE_DISMISSAL_LIMIT
      ? today : provisionDayOffset(today, 1);
  }

  function splitPendingProvisionRows(rows, cutoff) {
    const visible = [], deferredRows = [];
    for (const row of rows) {
      const target = provisionDateKey(row.dueDate) <= cutoff ? visible : deferredRows;
      target.push(row);
    }
    return { visible, deferredRows };
  }

  function rememberPendingProvisionMenuDate(rows, { complete = true } = {}) {
    let earliest = complete ? "" : pendingProvisionMenuDueDate;
    for (const row of rows) {
      const date = provisionDateKey(row.dueDate);
      if (date && (!earliest || date < earliest)) earliest = date;
    }
    pendingProvisionMenuDueDate = earliest;
  }

  function recordPendingProvisionEveDismissal() {
    if (!pendingProvisionSnapshot || pendingProvisionSnapshot.openedManually) return;
    const today = provisionDateKey();
    const tomorrow = provisionDayOffset(today, 1);
    if (!pendingProvisionSnapshot.rows.some(row => provisionDateKey(row.dueDate) === tomorrow)) return;
    const count = Math.min(pendingProvisionEveDismissalCount(today) + 1, PENDING_PROVISION_EVE_DISMISSAL_LIMIT);
    pendingProvisionEveDismissals = { date: today, count };
    writePendingProvisionReminder(account, {
      ...readPendingProvisionReminder(account),
      eveDismissals: pendingProvisionEveDismissals,
    });
  }

  function cancelScheduledPendingProvisionReminder() {
    pendingProvisionReminderRevision += 1;
    if (pendingProvisionReminderTimer !== null) clearTimeout(pendingProvisionReminderTimer);
    pendingProvisionReminderTimer = null;
    void native.cancelProvisionReminder?.();
  }

  function schedulePendingProvisionReminder(delayMs, notify) {
    pendingProvisionReminderRevision += 1;
    const revision = pendingProvisionReminderRevision;
    if (pendingProvisionReminderTimer !== null) clearTimeout(pendingProvisionReminderTimer);
    pendingProvisionReminderTimer = reminderTimeout(() => {
      pendingProvisionReminderTimer = null;
      if (stopped || revision !== pendingProvisionReminderRevision || !account) return;
      void refreshPendingProvisionSnapshot().then(() => ddaAutoReminder.refresh());
    }, delayMs);
    if (!notify) {
      void native.cancelProvisionReminder?.();
      return;
    }
    const details = {
      title: FLOW_REMINDER_TITLE,
      body: "Há provisões de pagamento pendentes.",
      delayMs,
    };
    const schedule = native.scheduleProvisionReminder?.(details);
    if (schedule !== undefined) void Promise.resolve(schedule).catch(() => {});
  }

  async function refreshPendingProvisionSnapshot({ manual = false, alertOnly = false, synchronize = false, isCurrent = () => true, progressOptions } = {}) {
    if (!account || stopped || view.isCamerasOpen?.() || typeof client.getPendingProvisionSnapshot !== "function") return false;
    if (!synchronize && (pendingProvisionReminderOpen || pendingProvisionSnapshot)) {
      const today = provisionDateKey();
      if (pendingProvisionSnapshot && (pendingProvisionSnapshot.today !== today || manual && !pendingProvisionSnapshot.openedManually)) {
        pendingProvisionSnapshot.today = today;
        if (manual) pendingProvisionSnapshot.openedManually = true;
        const cutoff = pendingProvisionSnapshot.openedManually ? provisionDayOffset(today, 2) : pendingProvisionAutomaticCutoff(today);
        const { visible, deferredRows } = splitPendingProvisionRows(pendingProvisionSnapshot.deferredRows, cutoff);
        pendingProvisionSnapshot.deferredRows = deferredRows;
        if (visible.length) {
          pendingProvisionSnapshot.rows = [...pendingProvisionSnapshot.rows, ...visible];
          pendingProvisionSnapshot.count = pendingProvisionSnapshot.rows.length;
          pendingProvisionSnapshot.totalsUnavailable ||= visible.some(row => row.amountDueDisplay === null || row.total == null || row.total === "");
          beginPendingProvisionAttachmentDiscovery(pendingProvisionSnapshot, visible);
        } else render();
      }
      return true;
    }
    if (pendingProvisionRequest) return pendingProvisionRequest;
    const allowReminder = synchronize || manual || (!alertOnly && !pendingProvisionReminderSuppressed());
    const snapshotAccount = account;
    const snapshotRevision = sessionRevision;
    const snapshotGeneration = ++pendingProvisionSnapshotRevision;
    const snapshotPoll = manual ? latestAssistantPoll() : null;
    const current = () => !stopped && !view.isCamerasOpen?.() && account === snapshotAccount && sessionRevision === snapshotRevision
      && pendingProvisionSnapshotRevision === snapshotGeneration && isCurrent()
      && (!manual || (!flowBusy() && !store.getState().activeFlow && latestAssistantPoll() === snapshotPoll));
    pendingProvisionRequest = Promise.resolve().then(async () => {
      try {
        const original = await client.getPendingProvisionSnapshot(progressOptions);
        if (!current()) return false;
        let rows = Array.isArray(original?.rows) ? original.rows : [];
        let upcomingUnavailable = false;
        if (original?.sourceKind !== "provision-description") {
          let upcoming = [];
          try {
            const data = await getPendingProvisionAttachmentsData(snapshotAccount, snapshotRevision, "");
            if (typeof data.loadUpcomingPayments === "function") {
              const readController = new AbortController();
              let timer;
              const timeout = new Promise((_, reject) => {
                timer = setTimeout(() => {
                  readController.abort();
                  reject(new Error("A consulta dos próximos vencimentos excedeu o tempo limite."));
                }, 8_000);
              });
              try { upcoming = await Promise.race([data.loadUpcomingPayments({ signal: readController.signal, includeOverdue: true }), timeout]); }
              finally { clearTimeout(timer); }
            }
          } catch { upcomingUnavailable = true; }
          const rowsById = new Map();
          for (const row of rows) {
            const id = String(row?.id ?? "").trim();
            // The legacy VM sends the unit amount without freight; SharePoint confirms its total.
            if (!id || !rowsById.has(id)) rowsById.set(id || Symbol(), { ...row, total: "" });
          }
          for (const row of upcoming) {
            const id = String(row?.id ?? "").trim();
            const originalRow = id ? rowsById.get(id) : null;
            rowsById.set(id || Symbol(), originalRow ? { ...row, ...originalRow, total: row.total } : row);
          }
          rows = [...rowsById.values()];
        }
        if (!current()) return false;
        rememberPendingProvisionMenuDate(rows, { complete: !upcomingUnavailable });
        if (!allowReminder || (!synchronize && !manual && pendingProvisionReminderSuppressed())) {
          render();
          return false;
        }
        const today = provisionDateKey();
        let deferredRows = [];
        if (!manual) {
          ({ visible: rows, deferredRows } = splitPendingProvisionRows(rows, pendingProvisionAutomaticCutoff(today)));
        }
        const totalsUnavailable = rows.some(row => row.amountDueDisplay === null || row.total == null || row.total === "");
        const snapshot = { ...original, today, rows, deferredRows, count: rows.length, due: rows.length > 0, upcomingUnavailable, totalsUnavailable };
        if (manual) snapshot.openedManually = true;
        const due = snapshot?.due === true && Array.isArray(snapshot.rows) && snapshot.rows.length > 0;
        if (!due && !manual && !synchronize) {
          cancelScheduledPendingProvisionReminder();
          pendingProvisionSnapshot = null;
          pendingProvisionReminderOpen = false;
          pendingProvisionReminderError = "";
          clearPendingProvisionAttachmentState();
          render();
          return false;
        }
        if (!manual && !synchronize) {
          cancelScheduledPendingProvisionReminder();
          pendingProvisionLastAutoShownAt = Date.now();
          writePendingProvisionReminder(snapshotAccount, {
            ...readPendingProvisionReminder(snapshotAccount),
            lastAutoShownAt: pendingProvisionLastAutoShownAt,
          });
        }
        snapshot.due = due || manual || synchronize;
        if (!synchronize) pendingProvisionSync = null;
        pendingProvisionSnapshot = snapshot;
        pendingProvisionReminderOpen = false;
        pendingProvisionReminderError = "";
        beginPendingProvisionAttachmentDiscovery(snapshot);
        return due || manual || synchronize;
      } catch {
        if (manual && !synchronize && current()) setSessionError(new Error("Não foi possível consultar as provisões de pagamento. Toque no mascote para tentar novamente."));
        // A temporary network failure must not hide the normal chat. The next
        // foreground event retries the read-only check.
        return false;
      } finally {
        if (pendingProvisionSnapshotRevision === snapshotGeneration) pendingProvisionRequest = null;
      }
    });
    return pendingProvisionRequest;
  }

  async function synchronizePendingProvisions() {
    const snapshot = pendingProvisionSnapshot;
    if (!account || stopped || !snapshot || pendingProvisionReminderOpen || pendingProvisionSync?.busy
      || pendingProvisionRequest || pendingProvisionDeletion || pendingProvisionDateEditPaymentId
      || pendingProvisionLink || pendingProvisionSettlementPaymentId
      || [...pendingProvisionUploads.values()].some(item => item.busy || item.picking || item.items?.length)) return false;
    const owner = account, revision = sessionRevision;
    const sync = { busy: true, error: '' };
    const current = () => !stopped && account === owner && sessionRevision === revision && pendingProvisionSync === sync;
    pendingProvisionSync = sync;
    invalidateGalleryReportSources();
    render();
    try {
      const updated = await withTimeout(refreshPendingProvisionSnapshot({
        synchronize: true, manual: Boolean(snapshot.openedManually),
        isCurrent: () => current() && pendingProvisionSnapshot === snapshot,
      }), 15_000, 'A atualização das provisões excedeu o tempo limite.');
      if (!current()) return false;
      if (!updated) throw new Error('Não foi possível atualizar as provisões. Tente novamente.');
      pendingProvisionSync = null;
      return true;
    } catch {
      if (current()) {
        pendingProvisionSnapshotRevision += 1;
        pendingProvisionRequest = null;
        pendingProvisionSync = { busy: false, error: 'Não foi possível atualizar as provisões. Tente novamente.' };
      }
      return false;
    } finally {
      if (!stopped && account === owner && sessionRevision === revision) render();
    }
  }

  async function openPendingProvisions() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    if (pendingProvisionOpenRequest) return pendingProvisionOpenRequest;
    const targetAccount = account, targetRevision = sessionRevision;
    const targetPoll = latestAssistantPoll();
    const current = () => !stopped && account === targetAccount && sessionRevision === targetRevision;
    const openingCurrent = () => current() && pendingProvisionOpenRequest === request
      && latestAssistantPoll() === targetPoll;
    const progress = beginOperationProgress("Consultando provisões de pagamento…");
    const work = Promise.resolve().then(async () => {
      if (pendingProvisionRequest) await pendingProvisionRequest;
      if (!openingCurrent() || flowBusy() || store.getState().activeFlow) return false;
      sessionError = "";
      const result = await refreshPendingProvisionSnapshot({ manual: true, isCurrent: openingCurrent, progressOptions: progress.options });
      if (result && openingCurrent()) { progress.task.acquired(); progress.task.complete(); }
      return result;
    });
    const request = withTimeout(work, 15_000,
      "A consulta das provisões demorou demais. Toque no mascote para tentar novamente.").catch(error => {
      if (current() && pendingProvisionOpenRequest === request) {
        pendingProvisionSnapshotRevision += 1;
        pendingProvisionRequest = null;
        if (openingCurrent() && !flowBusy() && !store.getState().activeFlow) setSessionError(error);
      }
      return false;
    });
    pendingProvisionOpenRequest = request;
    render();
    try { return await request; }
    finally {
      clearOperationProgress(progress);
      if (pendingProvisionOpenRequest === request) pendingProvisionOpenRequest = null;
      if (current()) render();
    }
  }

  async function refreshPendingNotesSnapshot() {
    if (!account || stopped || typeof client.getPendingNotesSnapshot !== "function") return false;
    const snapshotAccount = account;
    const snapshotRevision = sessionRevision;
    try {
      const snapshot = await client.getPendingNotesSnapshot();
      if (stopped || account !== snapshotAccount || sessionRevision !== snapshotRevision) return false;
      if (!pendingNotesSessionDismissed && Array.isArray(snapshot?.rows) && snapshot.rows.length) {
        pendingNotesSnapshot = snapshot;
        render();
      }
      return true;
    } catch {
      return false;
    }
  }

  function dismissPendingNotes() {
    pendingNotesSessionDismissed = true;
    pendingNotesSnapshot = null;
    pendingNoteLaunchProgress = null;
    pendingNoteLaunchNeedsResync = false;
    pendingNoteLaunchFailed = false;
    render();
    return true;
  }

  async function refreshRhidAttendance() {
    if (!account || stopped || typeof client.refreshRhidAttendance !== "function"
      || typeof client.getRhidRefreshStatus !== "function") {
      view.setRhidRefreshStatus?.({ error: true, message: "A atualização RHID está indisponível nesta sessão." });
      return false;
    }
    if (rhidRefreshRequest) return rhidRefreshRequest;
    const refreshAccount = account;
    const refreshRevision = sessionRevision;
    view.setRhidRefreshStatus?.({ busy: true, message: "Consultando RHID e atualizando o SharePoint…" });
    let request;
    request = Promise.resolve().then(async () => {
      try {
        const started = await client.refreshRhidAttendance();
        let status = started;
        for (let attempt = 0; status?.status === "running" && attempt < 225; attempt += 1) {
          if (stopped || account !== refreshAccount || sessionRevision !== refreshRevision) return false;
          if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 4000));
          status = await client.getRhidRefreshStatus(started.requestId);
        }
        if (status?.status !== "completed") {
          throw new Error(status?.status === "failed"
            ? "O fluxo RHID falhou antes de confirmar a atualização."
            : "A atualização ainda não foi confirmada. Tente consultar novamente em alguns minutos.");
        }
        if (stopped || account !== refreshAccount || sessionRevision !== refreshRevision) return false;
        clearAttendanceRhidBadges("", { preserveConfirmed: true });
        render();
        view.setRhidRefreshStatus?.({ busy: false, message: "SharePoint atualizado com os dados disponíveis no RHID." });
        return true;
      } catch (error) {
        if (!stopped && account === refreshAccount && sessionRevision === refreshRevision) {
          view.setRhidRefreshStatus?.({
            busy: false,
            error: true,
            message: error?.message || "A atualização RHID não foi confirmada. Tente novamente.",
          });
        }
        return false;
      } finally {
        if (rhidRefreshRequest === request) rhidRefreshRequest = null;
      }
    });
    rhidRefreshRequest = request;
    return request;
  }

  function disposeRhidMascot() {
    rhidMascot?.lifetime.abort();
    rhidMascot?.query?.abort();
    rhidMascot = null;
  }

  function setRhidMascotDays(report, rowsByDay, descriptiveRows, { acknowledge = true } = {}) {
    const descriptiveByDay = new Map();
    for (const row of descriptiveRows || []) {
      if (!descriptiveByDay.has(row.date)) descriptiveByDay.set(row.date, []);
      descriptiveByDay.get(row.date).push(row);
    }
    report.comparisonError = descriptiveRows === null;
    report.descriptiveByDay = descriptiveByDay;
    for (const [date, rows] of rowsByDay) {
      rowsByDay.set(date, withConfirmedAttendanceAdjustments({ date, rows }, date, { acknowledge }).rows);
    }
    report.rowsByDay = rowsByDay;
    report.ambiguousNames = rhidMascotAmbiguousNames(rowsByDay);
    report.days = [...rowsByDay].sort(([left], [right]) => right.localeCompare(left))
      .map(([date, rows]) => rhidMascotDay(rows, date, report.comparisonError ? null : descriptiveByDay.get(date) || [], report.ambiguousNames));
  }

  async function loadMonthlyRhidInconsistencies(report, { snapshot, signal }) {
    const { month, start, end, monthEnd, source } = report;
    const [result, comparison, validations] = await Promise.all([
      snapshot ?? withTimeout(client.getRhidAttendanceMonth(month, { signal }),
        rhidReportTimeoutMs, 'A consulta mensal do RHID demorou demais.'),
      withTimeout(source.then(data => data.loadRhidPresences({ start, end: monthEnd, signal })),
        rhidReportTimeoutMs, 'A consulta do Descritivo Presença demorou demais.').then(
        rows => ({ rows }), error => ({ rows: null, authorizationRequired: error?.code === 'AUTH_REQUIRED' }),
      ),
      withTimeout(report.validationStore().then(store => store.loadMonth(month, { signal })),
        rhidReportTimeoutMs, 'A consulta das validações RHID demorou demais.').catch(() => null),
    ]);
    signal.throwIfAborted();
    if (result?.month !== month || !Array.isArray(result.rows) || result.partial || result.truncated || result.error || result.aborted) {
      throw new Error('A consulta mensal do RHID veio incompleta. Atualize o relatório.');
    }
    const rowsByDay = new Map();
    for (const row of result.rows) {
      const date = String(row?.DATA_REFERENCIA ?? '').slice(0, 10);
      if (!isValidRhidReportDate(date) || date.slice(0, 7) !== month) throw new Error('A consulta mensal do RHID contém datas inválidas.');
      if (date < start || date > end) continue;
      if (!rowsByDay.has(date)) rowsByDay.set(date, []);
      rowsByDay.get(date).push(row);
    }
    // A supplied preview snapshot can already include unacknowledged local adjustments.
    setRhidMascotDays(report, rowsByDay, comparison.rows, { acknowledge: !snapshot });
    report.snapshot = result;
    report.comparisonAuthorizationRequired = comparison.authorizationRequired && typeof auth.authorize === 'function';
    report.validationsUnavailable = !validations;
    report.validatedKeys = validations ?? report.validatedKeys;
    const index = await indexRhidMonthlyInconsistencies(report.days, report.ambiguousNames, report.validatedKeys);
    signal.throwIfAborted();
    report.monthlyIndex = index;
    report.error = '';
  }

  async function reloadMonthlyRhidInconsistencies(report) {
    if (report.busy || report.saving) return false;
    const query = new AbortController();
    const current = () => rhidMascot === report && !query.signal.aborted;
    Object.assign(report, { query, page: 0, busy: true });
    render();
    try {
      await loadMonthlyRhidInconsistencies(report, { signal: query.signal });
      return current();
    } catch (error) {
      if (current()) {
        report.error = error?.message || 'Não foi possível consultar as inconsistências RHID.';
        report.monthlyIndex = new Map();
      }
      return false;
    } finally {
      if (current()) {
        report.busy = false;
        render();
      }
      query.abort();
    }
  }

  async function loadRhidMascotPeriod(start, end, mode) {
    const report = rhidMascot;
    if (!report || report.saving || report.monthlySupplier) return false;
    report.query?.abort();
    const query = new AbortController();
    const current = () => rhidMascot === report && report.query === query && !query.signal.aborted;
    Object.assign(report, { start, end, mode, query, page: 0, today: provisionDateKey(), busy: true, error: '',
      comparisonError: false, comparisonAuthorizationRequired: false });
    render();
    try {
      const months = mode === 'period' ? rhidMascotMonths(start, end, report.today) : [];
      const comparison = withTimeout(report.source.then(source => source.loadRhidPresences({ start, end, signal: query.signal })),
        rhidReportTimeoutMs, 'A consulta do Descritivo Presença demorou demais.').then(
        rows => ({ rows }), error => ({ rows: null, authorizationRequired: error?.code === 'AUTH_REQUIRED' }),
      );
      const rowsByDay = new Map();
      if (start === end) {
        const result = await withTimeout(client.getRhidAttendanceReport(start, { signal: query.signal }),
          rhidReportTimeoutMs, 'A consulta RHID demorou demais.');
        if (result?.date !== start || !Array.isArray(result.rows)) throw new Error('A VM não confirmou o relatório do dia.');
        rowsByDay.set(start, result.rows);
      } else {
        for (const month of months) {
          const result = await withTimeout(client.getRhidAttendanceMonth(month, { signal: query.signal }),
            rhidReportTimeoutMs, 'A consulta mensal do RHID demorou demais.');
          if (!current()) return false;
          if (result?.month !== month || !Array.isArray(result.rows)) throw new Error('A VM não confirmou as batidas do período.');
          for (const row of result.rows) {
            const day = String(row?.DATA_REFERENCIA || '').slice(0, 10);
            if (!isValidRhidReportDate(day) || !day.startsWith(month) || day < start || day > end) continue;
            if (!rowsByDay.has(day)) rowsByDay.set(day, []);
            rowsByDay.get(day).push(row);
          }
        }
      }
      const { rows: descriptiveRows, authorizationRequired } = await comparison;
      if (!current()) return false;
      setRhidMascotDays(report, rowsByDay, descriptiveRows);
      report.comparisonAuthorizationRequired = authorizationRequired && typeof auth.authorize === 'function';
      return true;
    } catch (error) {
      if (current()) {
        report.days = [];
        report.rowsByDay = new Map();
        report.error = error?.message || 'Não foi possível consultar as presenças RHID.';
      }
      return false;
    } finally {
      if (current()) {
        report.busy = false;
        render();
      }
      query.abort();
    }
  }

  function openRhidMascotReport() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow || rhidMascot) return false;
    const today = provisionDateKey();
    const report = { today, days: [], filters: {}, directory: [], directoryBusy: true, lifetime: new AbortController() };
    rhidMascot = report;
    const { signal } = report.lifetime;
    const current = () => rhidMascot === report && !signal.aborted;
    report.source = Promise.resolve().then(() => attendanceSummaryDataFactory({ tokenProvider: async scopes => {
      if (!current()) throw new DOMException('Consulta cancelada.', 'AbortError');
      return auth.getToken(scopes);
    } }));
    loadRhidMascotDirectory(report);
    return loadRhidMascotPeriod(today, today, 'day');
  }

  function loadRhidMascotDirectory(report) {
    const { signal } = report.lifetime;
    const current = () => rhidMascot === report && !signal.aborted;
    report.directoryBusy = true;
    report.directoryError = false;
    void withTimeout(report.source.then(source => current() ? source.loadSupplierDirectory({ signal }) : []),
      rhidReportTimeoutMs, 'A consulta de fornecedores demorou demais.')
      .then(directory => { if (current()) report.directory = directory; })
      .catch(() => { if (current()) report.directoryError = true; })
      .finally(() => { if (current()) { report.directoryBusy = false; render(); } });
  }

  async function authorizeRhidMascotComparison() {
    const report = rhidMascot;
    if (!report?.comparisonAuthorizationRequired || report.authorizing) return false;
    report.authorizing = true;
    render();
    try {
      await auth.authorize(['Sites.Read.All'], { resumeAction: RHID_MASCOT_ACTION });
      if (rhidMascot !== report) return false;
      loadRhidMascotDirectory(report);
      return report.monthlySupplier ? await reloadMonthlyRhidInconsistencies(report)
        : await loadRhidMascotPeriod(report.start, report.end, report.mode);
    } catch {
      return false;
    } finally {
      report.authorizing = false;
      if (rhidMascot === report) render();
    }
  }

  function visibleRhidMascotDays(report) {
    return report.monthlySupplier ? report.monthlyIndex.get(report.monthlySupplier.key) || [] : report.days;
  }

  function startRhidInconsistencyValidation({ value: key }) {
    const report = rhidMascot;
    if (!report?.monthlySupplier || report.busy || report.saving || report.error || report.validation
      || report.validationsUnavailable || report.comparisonError || !key) return false;
    const day = visibleRhidMascotDays(report).find(day => day.validationKey === key);
    if (!day) return false;
    report.validation = { key, date: day.reportDate, name: day.people[0].name };
    render();
    return true;
  }

  async function confirmRhidInconsistencyValidation() {
    const report = rhidMascot;
    const validation = report?.validation;
    if (!validation || report.saving || report.busy
      || !visibleRhidMascotDays(report).some(day => day.validationKey === validation.key)) return false;
    report.validation = { ...validation, error: '' };
    report.saving = true;
    render();
    try {
      const { signal } = report.lifetime;
      const store = await report.validationStore();
      await store.save(validation, { signal });
      if (rhidMascot !== report || signal.aborted) return false;
      report.validatedKeys.add(validation.key);
      const { key } = report.monthlySupplier;
      const remaining = visibleRhidMascotDays(report).filter(day => day.validationKey !== validation.key);
      report.monthlyIndex.set(key, remaining);
      report.page = Math.min(report.page, Math.max(0, Math.ceil(remaining.length / rhidMascotPageSize) - 1));
      report.validation = null;
      return true;
    } catch {
      report.validation = { ...validation, error: 'Não foi possível registrar a validação. Tente novamente.' };
      return false;
    } finally {
      report.saving = false;
      if (rhidMascot === report) render();
    }
  }

  async function saveRhidMascotPunch({ messageId, personKey, slot, time, reason }) {
    const report = rhidMascot;
    const date = messageId.slice('rhid-mascot:'.length);
    const person = report && visibleRhidMascotDays(report).find(table => table.reportDate === date)?.people.find(item => item.personKey === personKey);
    const mode = rhidMascotPunchMode(person, slot, date, Boolean(report?.monthlySupplier));
    if (!report || report.busy || report.saving || report.error || report.validation || !mode
      || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(time || '')) || !String(reason || '').trim()) {
      view.setRhidAttendanceAdjustmentStatus?.({ error: 'A batida não está mais disponível. Atualize o relatório RHID.' });
      return false;
    }
    report.saving = true;
    try {
      const saved = await client.saveRhidAttendanceAdjustment({ date, personKey, slot, time, reason: reason.trim(), fillMissing: mode === 'fill' });
      if (rhidMascot !== report) return false;
      if (saved?.time !== time) throw new Error('A VM não confirmou o ajuste de ponto RHID.');
      attendanceRhidConfirmedAdjustments.set(JSON.stringify([date, personKey, slot]), {
        date, personKey, slot, adjustment: { ...saved, reason: reason.trim() },
      });
      clearAttendanceRhidBadges(date);
      const { rows } = withConfirmedAttendanceAdjustments({ date, rows: report.rowsByDay.get(date) }, date);
      report.rowsByDay.set(date, rows);
      const descriptiveRows = report.comparisonError ? null : report.descriptiveByDay.get(date) || [];
      report.days = report.days.map(day => day.reportDate === date ? rhidMascotDay(rows, date, descriptiveRows, report.ambiguousNames) : day);
      if (report.monthlySupplier) {
        const index = await indexRhidMonthlyInconsistencies(report.days, report.ambiguousNames, report.validatedKeys);
        if (rhidMascot !== report) return false;
        report.monthlyIndex = index;
        const lastPage = Math.ceil(visibleRhidMascotDays(report).length / rhidMascotPageSize) - 1;
        report.page = Math.min(report.page, Math.max(0, lastPage));
      }
      view.closeRhidAttendanceAdjustment?.();
      report.saving = false;
      render();
      return true;
    } catch (error) {
      if (rhidMascot === report) view.setRhidAttendanceAdjustmentStatus?.({ error: error?.message || 'Não foi possível salvar o horário.' });
      return false;
    } finally {
      report.saving = false;
    }
  }

  async function generateRhidAttendanceReport(selectedDate, { openPdf = false, replaceMessageId = "" } = {}) {
    const day = String(selectedDate || "").trim();
    const requestKey = replaceMessageId ? `message:${String(replaceMessageId)}` : "new-report";
    if (!isValidRhidReportDate(day)) {
      view.setRhidAttendanceReportStatus?.({ error: "Selecione uma data válida." });
      return false;
    }
    if (!account || stopped || typeof client.getRhidAttendanceReport !== "function") {
      const message = "A consulta do relatório RHID está indisponível nesta sessão.";
      if (openPdf) setSessionError(new Error(message));
      view.setRhidAttendanceReportStatus?.({ busy: false, error: message });
      return false;
    }
    if (rhidAttendanceReportRequests.has(requestKey)) return rhidAttendanceReportRequests.get(requestKey);
    const reportOrigin = store.getState();
    const reportOriginSnapshot = !replaceMessageId ? {
      messages: reportOrigin.messages,
      activeFlow: reportOrigin.activeFlow,
      completionNavigation: reportOrigin.completionNavigation,
      attachments: reportOrigin.attachments,
    } : null;
    const navigationRevision = rhidAttendanceReportNavigationRevision;
    if (replaceMessageId) {
      const currentMessage = store.getState().messages.find(item => String(item?.id || "") === String(replaceMessageId));
      const currentTable = currentMessage?.detail_table || currentMessage?.detailTable;
      if (currentMessage?.type !== "poll" || currentTable?.kind !== "rhid_attendance" || currentTable.navigationBusy === true) return false;
      if (!store.replaceMessage?.(replaceMessageId, {
        ...currentMessage,
        detail_table: { ...currentTable, navigationBusy: true, navigationError: "" },
      })) return false;
    }
    const reportAccount = account;
    const reportRevision = sessionRevision;
    view.setRhidAttendanceReportStatus?.({ busy: true, error: "" });
    let request;
    request = Promise.resolve().then(async () => {
      const progressAbort = new AbortController();
      const progress = beginLoadingTask(value => view.setRhidAttendanceReportStatus?.({ busy: true, progress: value }),
        { signal: progressAbort.signal, isCurrent: () => !stopped && account === reportAccount && sessionRevision === reportRevision
          && rhidAttendanceReportNavigationRevision === navigationRevision && rhidAttendanceReportRequests.get(requestKey) === request });
      progress.prepared();
      try {
        const report = await withTimeout(
          client.getRhidAttendanceReport(day, { onProgress: progress.report, progressSignal: progressAbort.signal }),
          rhidReportTimeoutMs,
          "A consulta RHID demorou demais. Tente novamente.",
        );
        if (stopped || account !== reportAccount || sessionRevision !== reportRevision) return false;
        const current = store.getState();
        if (!replaceMessageId && (
          rhidAttendanceReportNavigationRevision !== navigationRevision
          || !sameRecordsExceptPreview(current.messages, reportOriginSnapshot.messages)
          || !sameRecordsExceptPreview(current.attachments, reportOriginSnapshot.attachments)
          || current.activeText
          || current.activeFlow !== reportOriginSnapshot.activeFlow
          || current.completionNavigation !== reportOriginSnapshot.completionNavigation
        )) {
          view.closeRhidAttendanceReport?.();
          return false;
        }
        const reportDay = isValidRhidReportDate(report.date) ? report.date : day;
        const reportDate = formatDatePickerValue(reportDay);
        const rows = Array.isArray(report.rows) ? report.rows.filter(row => row && typeof row === "object") : [];
        progress.acquired();
        const table = { ...buildDailyRhidAttendanceTable(rows), reportDate: reportDay };
        table.pendingValidationCount = Number.isSafeInteger(report.pendingValidationCount) && report.pendingValidationCount >= 0
          ? report.pendingValidationCount : 0;
        const updateLabel = rhidUpdateLabel(report);
        const message = {
          type: "poll",
          question: `📊 RELATÓRIO DE PRESENÇAS RHID — ${reportDate}`,
          options: [],
          detail_table: {
            ...table,
            reportDate: reportDay,
            title: "📋 PRESENÇAS",
            updateLabel,
          },
        };
        if (replaceMessageId) {
          if (!store.replaceMessage?.(replaceMessageId, message)) return false;
        } else {
          reportOriginSnapshot.messages = current.messages;
          reportOriginSnapshot.attachments = current.attachments;
          rhidAttendanceReportPreviousSnapshot = reportOriginSnapshot;
          view.closeRhidAttendanceReport?.({ render: false });
          store.ingestRemoteMessages([message], {
            resetConversation: false,
            activeFlow: current.activeFlow,
            attachments: current.attachments,
          });
        }
        if (replaceMessageId) view.closeRhidAttendanceReport?.();
        if (rhidAttendanceReportNavigationRevision !== navigationRevision) return false;
        if (openPdf) {
          const { buildRhidAttendancePdf } = await import("./chat/rhid-attendance-pdf.js");
          const pdf = await buildRhidAttendancePdf(table, { dateLabel: reportDate, updateLabel });
          if (stopped || account !== reportAccount || sessionRevision !== reportRevision) return false;
          if (rhidAttendanceReportNavigationRevision !== navigationRevision) return false;
          await showMedia(pdf, `presencas-rhid-${day}.pdf`, { layout: 'report-pdf' });
        }
        progress.complete();
        return true;
      } catch (error) {
        if (!stopped && account === reportAccount && sessionRevision === reportRevision) {
          if (replaceMessageId) {
            const retryMessage = "Não foi possível atualizar o relatório. Tente novamente.";
            const currentMessage = store.getState().messages.find(item => String(item?.id || "") === String(replaceMessageId));
            const currentTable = currentMessage?.detail_table || currentMessage?.detailTable;
            if (currentMessage?.type === "poll" && currentTable?.kind === "rhid_attendance") {
              store.replaceMessage(replaceMessageId, {
                ...currentMessage,
                detail_table: {
                  ...currentTable,
                  navigationBusy: false,
                  navigationError: retryMessage,
                },
              });
            }
            view.setRhidAttendanceReportStatus?.({ busy: false, error: retryMessage });
          } else {
            if (openPdf) setSessionError(error, "Não foi possível gerar ou abrir o PDF de presenças RHID.");
            view.setRhidAttendanceReportStatus?.({ busy: false, error: error?.message || "Não foi possível gerar o relatório RHID." });
          }
        }
        return false;
      } finally {
        progress.stop(); progressAbort.abort();
        if (rhidAttendanceReportRequests.get(requestKey) === request) rhidAttendanceReportRequests.delete(requestKey);
      }
    });
    rhidAttendanceReportRequests.set(requestKey, request);
    return request;
  }

  function navigateRhidAttendanceReport({ messageId, value } = {}) {
    const id = String(messageId || "").trim();
    const message = store.getState().messages.find(item => String(item?.id || "") === id);
    const table = message?.detail_table || message?.detailTable;
    if (!id || message?.type !== "poll" || table?.kind !== "rhid_attendance" || table.navigationBusy === true) return false;
    const day = value === 'reload' && table.adjustmentRefreshRequired === true
      ? table.reportDate : shiftRhidReportDate(table.reportDate, Number(value));
    return day ? generateRhidAttendanceReport(day, { replaceMessageId: id }) : false;
  }

  async function startRhidPendingValidation({ messageId, personKey, value } = {}) {
    const state = store.getState();
    const report = state.messages.find(item => String(item?.id || "") === String(messageId || ""));
    const table = report?.detail_table || report?.detailTable;
    const person = table?.people?.find(item => item.personKey === personKey);
    const presenceId = String(value || "");
    if (!account || stopped || flowBusy() || rhidPendingValidationRequests.size || state.activeFlow?.id === "attendance_validation"
      || typeof client.startRhidPendingValidation !== "function"
      || report?.type !== "poll" || table?.kind !== "rhid_attendance"
      || !isValidRhidReportDate(table.reportDate) || !person?.pendingPresenceIds?.includes(presenceId)) return false;
    if (state.attachments?.length) {
      setSessionError(new Error("Conclua ou retire os anexos pendentes antes de abrir a validação de presença."));
      return false;
    }
    const requestKey = `${messageId}:${personKey}:${presenceId}`;
    if (rhidPendingValidationRequests.has(requestKey)) return false;
    rhidPendingValidationRequests.add(requestKey);
    const targetAccount = account, targetRevision = sessionRevision;
    try {
      const remote = await client.startRhidPendingValidation({
        date: table.reportDate, personKey, presenceId,
      });
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
      const current = store.getState();
      if (!sameRecordsExceptPreview(current.messages, state.messages)
        || !sameRecordsExceptPreview(current.attachments, state.attachments)
        || current.activeFlow !== state.activeFlow) {
        setSessionError(new Error("A validação foi aberta na VM, mas a tela mudou. Toque em Retomar conversa para sincronizar."));
        return false;
      }
      lastPresenceValidationDate = table.reportDate;
      const result = preparePresenceResult(remote);
      sessionError = null;
      store.ingestRemoteMessages(result.messages, { ...result, resetConversation: false });
      rememberCurrentAssistantPoll(result, result.messages);
      hydrateMediaPreviews();
      return true;
    } catch (error) {
      if (!stopped && account === targetAccount && sessionRevision === targetRevision)
        setSessionError(error, "Não foi possível abrir a validação desta presença.");
      return false;
    } finally {
      rhidPendingValidationRequests.delete(requestKey);
    }
  }

  async function startRhidDayValidation({ messageId } = {}) {
    const state = store.getState();
    const report = state.messages.find(item => String(item?.id || "") === String(messageId || ""));
    const table = report?.detail_table || report?.detailTable;
    if (!account || stopped || flowBusy() || rhidPendingValidationRequests.size
      || report?.type !== "poll" || table?.kind !== "rhid_attendance"
      || table.navigationBusy === true || !isValidRhidReportDate(table.reportDate)
      || !Number.isSafeInteger(table.pendingValidationCount) || table.pendingValidationCount < 1) return false;
    if (state.attachments?.length) {
      setSessionError(new Error("Conclua ou retire os anexos pendentes antes de abrir a validação de presença."));
      return false;
    }
    const previous = rhidAttendanceReportPreviousSnapshot;
    if (state.activeFlow?.id === "attendance_validation"
      && previous?.activeFlow?.id === "attendance_validation"
      && attendanceValidationDate(latestAssistantPoll(previous.messages)) === table.reportDate) {
      rhidAttendanceReportPreviousSnapshot = null;
      lastPresenceValidationDate = table.reportDate;
      return store.restoreSnapshot(previous);
    }
    if (typeof client.startRhidDayValidation !== "function") return false;
    const requestKey = "day:" + messageId;
    rhidPendingValidationRequests.add(requestKey);
    const targetAccount = account, targetRevision = sessionRevision;
    try {
      const remote = await client.startRhidDayValidation(table.reportDate);
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
      const current = store.getState();
      if (!sameRecordsExceptPreview(current.messages, state.messages)
        || !sameRecordsExceptPreview(current.attachments, state.attachments)
        || current.activeFlow !== state.activeFlow) {
        setSessionError(new Error("A validação foi aberta na VM, mas a tela mudou. Toque em Retomar conversa para sincronizar."));
        return false;
      }
      lastPresenceValidationDate = table.reportDate;
      const result = preparePresenceResult(remote);
      sessionError = null;
      store.ingestRemoteMessages(result.messages, { ...result, resetConversation: false });
      rememberCurrentAssistantPoll(result, result.messages);
      hydrateMediaPreviews();
      return true;
    } catch (error) {
      if (!stopped && account === targetAccount && sessionRevision === targetRevision)
        setSessionError(error, "Não foi possível abrir as presenças pendentes desta data.");
      return false;
    } finally {
      rhidPendingValidationRequests.delete(requestKey);
    }
  }

  let rhidAttendanceMonthGeneration = 0;
  async function loadRhidAttendanceMonth({ value } = {}) {
    const generation = ++rhidAttendanceMonthGeneration;
    const month = String(value || "");
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) || !account || stopped || typeof client.getRhidAttendanceMonth !== "function") {
      view.setRhidAttendanceMonthStatus?.({ month, error: "Calendário RHID indisponível nesta sessão." });
      return false;
    }
    const reportAccount = account;
    const reportRevision = sessionRevision;
    try {
      const summary = await client.getRhidAttendanceMonth(month);
      if (stopped || account !== reportAccount || sessionRevision !== reportRevision || generation !== rhidAttendanceMonthGeneration) return false;
      view.setRhidAttendanceMonthStatus?.({ month, presentDates: summary.presentDates,
        ...(Array.isArray(summary.rows) ? { irregularCounts: rhidIrregularCountsByDate(summary.rows, month), outOfRangeCounts: rhidOutOfRangeCountsByDate(summary.rows, month) } : {}),
      });
      return true;
    } catch (error) {
      if (!stopped && account === reportAccount && sessionRevision === reportRevision && generation === rhidAttendanceMonthGeneration) {
        view.setRhidAttendanceMonthStatus?.({ month, error: "Não foi possível consultar as presenças do mês. Tente novamente." });
      }
      return false;
    }
  }

  const rhidAttendanceAdjustmentRequests = new Set();
  async function changeAttendanceValidationPunch({ messageId, presenceId, personKey, slot, time, reason, adjustmentId, originalTime = "", revisionId, remove }) {
    const state = store.getState();
    const message = latestAssistantPoll(state.messages);
    const option = message?.options?.find(item => attendanceRhidOptionContext(item, message)?.presenceId === String(presenceId));
    const context = attendanceRhidOptionContext(option, message);
    const entry = attendanceRhidBadgeReports.get(context?.date);
    const decorated = entry?.status === "ready"
      ? { ...option, rhidBadge: buildAttendanceRhidBadge(context, entry.report) } : null;
    const target = remove ? attendanceDeletablePunchContext(decorated, message, slot, account)
      : attendanceEditablePunchContext(decorated, message, slot);
    const key = `${target?.date}:${personKey}:${slot}`;
    const validOperation = remove
      ? target && String(target.adjustment.id) === String(revisionId)
        && typeof client.deleteRhidAttendanceAdjustment === "function"
      : target?.originalTime === originalTime && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(time || ""))
        && Boolean(String(reason || "").trim()) && typeof client.saveRhidAttendanceAdjustment === "function";
    if (!account || stopped || sessionStatus !== "authenticated" || flowBusy()
      || attendanceRhidBadgeOwner !== account || attendanceRhidBadgeRevision !== sessionRevision
      || String(message?.id || "") !== String(messageId || "") || !target || target.personKey !== personKey
      || !validOperation || rhidAttendanceAdjustmentRequests.has(key)) {
      view.setRhidAttendanceAdjustmentStatus?.({ busy: false, adjustmentId, error: "Não foi possível validar o ajuste. Atualize as presenças e tente novamente." });
      return false;
    }
    const owner = account, revision = sessionRevision;
    const { date } = target;
    rhidAttendanceAdjustmentRequests.add(key);
    try {
      const result = remove
        ? await client.deleteRhidAttendanceAdjustment({ date, personKey, slot, revisionId: String(revisionId) })
        : await client.saveRhidAttendanceAdjustment({ date, personKey, slot, time, reason: String(reason).trim() });
      if (stopped || account !== owner || sessionRevision !== revision) return false;
      const adjustmentKey = JSON.stringify([date, personKey, slot]);
      if (remove) {
        if (result?.deleted !== true || String(result.revisionId) !== String(revisionId)) {
          throw new Error("A VM não confirmou a exclusão do registro.");
        }
        const deleted = attendanceRhidDeletedRevisions.get(date) || new Map();
        deleted.set(JSON.stringify([personKey, slot]), Number(revisionId));
        attendanceRhidDeletedRevisions.set(date, deleted);
        attendanceRhidConfirmedAdjustments.delete(adjustmentKey);
      } else {
        if (result?.time !== time) throw new Error("A VM não confirmou o ajuste de ponto RHID.");
        attendanceRhidConfirmedAdjustments.set(adjustmentKey, {
          date, personKey, slot, adjustment: { ...result, time, reason: String(reason).trim() },
        });
      }
      const latest = attendanceRhidBadgeReports.get(date);
      const report = latest?.status === "ready" ? latest.report : entry.report;
      const confirmedReport = withConfirmedAttendanceAdjustments(report, date);
      clearAttendanceRhidBadges(date);
      attendanceRhidBadgeReports.set(date, { status: "ready", report: confirmedReport, expiresAt: Date.now() + 60_000 });
      view.closeRhidAttendanceAdjustment?.({ adjustmentId });
      render();
      return true;
    } catch (error) {
      if (!stopped && account === owner && sessionRevision === revision)
        view.setRhidAttendanceAdjustmentStatus?.({ busy: false, adjustmentId,
          error: error?.message || (remove ? "Não foi possível deletar o registro." : "Não foi possível salvar o horário.") });
      return false;
    } finally {
      rhidAttendanceAdjustmentRequests.delete(key);
    }
  }

  async function saveRhidAttendanceAdjustment({ messageId, presenceId, personKey, slot, time, reason, adjustmentId, originalTime, revisionId, remove = false } = {}) {
    if (!remove && String(messageId || '').startsWith('rhid-mascot:')) {
      return saveRhidMascotPunch({ messageId, personKey, slot, time, reason });
    }
    if (presenceId !== undefined) {
      return changeAttendanceValidationPunch({ messageId, presenceId, personKey, slot, time, reason, adjustmentId, originalTime, revisionId, remove });
    }
    const id = String(messageId || "").trim();
    const message = store.getState().messages.find(item => String(item?.id || "") === id);
    const table = message?.detail_table || message?.detailTable;
    const day = String(table?.reportDate || "");
    const key = `${id}:${personKey}:${slot}`;
    const currentAdjustment = table?.people?.find(person => person.personKey === personKey)?.slots?.[slot]?.adjustment;
    const validOperation = remove
      ? canDeleteRhidAdjustment(currentAdjustment, account) && String(currentAdjustment.id) === String(revisionId)
        && typeof client.deleteRhidAttendanceAdjustment === 'function'
      : /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(time || '')) && Boolean(String(reason || '').trim())
        && typeof client.saveRhidAttendanceAdjustment === 'function';
    if (!account || stopped || message?.type !== "poll" || table?.kind !== "rhid_attendance"
      || !isRhidAttendanceDayFinalized(day) || !table.people?.some(person => person.personKey === personKey)
      || !["entry1", "exit1", "entry2", "exit2"].includes(slot)
      || !validOperation || rhidAttendanceAdjustmentRequests.has(key)) {
      view.setRhidAttendanceAdjustmentStatus?.({ busy: false, error: "Não foi possível validar o ajuste. Atualize o relatório e tente novamente." });
      return false;
    }
    const currentAccount = account, currentRevision = sessionRevision;
    rhidAttendanceAdjustmentRequests.add(key);
    try {
      if (remove) {
        const result = await client.deleteRhidAttendanceAdjustment({ date: day, personKey, slot, revisionId: String(revisionId) });
        if (result?.deleted !== true || String(result.revisionId) !== String(revisionId)) throw new Error('A VM não confirmou a exclusão do registro.');
      } else await client.saveRhidAttendanceAdjustment({ date: day, personKey, slot, time, reason: String(reason).trim() });
      if (stopped || account !== currentAccount || sessionRevision !== currentRevision) return false;
      if (remove) attendanceRhidConfirmedAdjustments.delete(JSON.stringify([day, personKey, slot]));
      clearAttendanceRhidBadges(day);
      if (remove) {
        const current = store.getState().messages.find(item => String(item?.id || '') === id);
        const currentTable = current?.detail_table || current?.detailTable;
        if (current?.type === 'poll' && currentTable?.kind === 'rhid_attendance' && currentTable.reportDate === day) {
          store.replaceMessage(id, { ...current, detail_table: { ...currentTable, rows: [], people: [],
            adjustmentRefreshRequired: true, navigationBusy: true, navigationError: '' } });
        }
      }
      view.closeRhidAttendanceAdjustment?.();
      try {
        const report = await client.getRhidAttendanceReport(day);
        if (stopped || account !== currentAccount || sessionRevision !== currentRevision) return false;
        const currentMessage = store.getState().messages.find(item => String(item?.id || "") === id);
        const currentTable = currentMessage?.detail_table || currentMessage?.detailTable;
        if (currentMessage?.type !== "poll" || currentTable?.kind !== "rhid_attendance" || currentTable.reportDate !== day) return true;
        const rows = Array.isArray(report.rows) ? report.rows.filter(row => row && typeof row === "object") : [];
        store.replaceMessage(id, {
          ...currentMessage,
          detail_table: { ...currentTable, ...buildDailyRhidAttendanceTable(rows), updateLabel: rhidUpdateLabel(report),
            adjustmentRefreshRequired: false, navigationBusy: false, navigationError: "" },
        });
      } catch {
        const currentMessage = store.getState().messages.find(item => String(item?.id || "") === id);
        const currentTable = currentMessage?.detail_table || currentMessage?.detailTable;
        if (currentMessage?.type === "poll" && currentTable?.kind === "rhid_attendance" && currentTable.reportDate === day) {
          store.replaceMessage(id, { ...currentMessage, detail_table: { ...currentTable,
            navigationBusy: false,
            navigationError: `${remove ? 'Registro excluído.' : 'Horário salvo.'} Não foi possível atualizar a tela; consulte esta data novamente.` } });
        }
      }
      return true;
    } catch (error) {
      if (!stopped && account === currentAccount && sessionRevision === currentRevision) {
        view.setRhidAttendanceAdjustmentStatus?.({ busy: false, error: error?.message || (remove ? 'Não foi possível excluir o registro.' : 'Não foi possível salvar o horário.') });
      }
      return false;
    } finally {
      rhidAttendanceAdjustmentRequests.delete(key);
    }
  }

  let rhidAttendanceShareBusy = false;
  async function shareRhidAttendanceReport(messageId) {
    if (!account || stopped || rhidAttendanceShareBusy || typeof native.exportMedia !== "function") return false;
    const id = String(messageId || "").trim();
    const message = store.getState().messages.find(item => String(item?.id || "") === id);
    const table = message?.detail_table || message?.detailTable;
    const day = String(table?.reportDate || "");
    if (message?.type !== "poll" || table?.kind !== "rhid_attendance" || table.adjustmentRefreshRequired === true
      || !/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Array.isArray(table.headers) || !Array.isArray(table.rows) || !table.rows.length) return false;

    const shareAccount = account;
    const shareRevision = sessionRevision;
    const isCurrent = () => !stopped && account === shareAccount && sessionRevision === shareRevision
      && store.getState().messages.some(item => String(item?.id || "") === id
        && (item.detail_table || item.detailTable) === table && table.adjustmentRefreshRequired !== true);
    rhidAttendanceShareBusy = true;
    try {
      const { buildRhidAttendancePdf } = await import("./chat/rhid-attendance-pdf.js");
      const pdf = await buildRhidAttendancePdf(table, {
        dateLabel: formatDatePickerValue(day),
        updateLabel: table.updateLabel,
      });
      if (!isCurrent()) return false;
      await native.exportMedia(pdf, `presencas-rhid-${day}.pdf`);
      return isCurrent();
    } catch (error) {
      if (isCurrent()) setSessionError(error, "Não foi possível compartilhar o PDF de presenças RHID.");
      return false;
    } finally {
      rhidAttendanceShareBusy = false;
    }
  }

  function closePendingProvisions() {
    if (!pendingProvisionSnapshot || pendingUploadBusy() || pendingProvisionSync?.busy) return false;
    invalidatePendingPickers();
    pendingProvisionReminderOpen = true;
    pendingProvisionReminderError = "";
    render();
    return true;
  }

  function dismissPendingProvisions({ userDismissal = false } = {}) {
    if (pendingProvisionDeletion?.status === 'deleting' || pendingUploadBusy()) return false;
    if (!pendingProvisionSnapshot) return false;
    if (userDismissal) recordPendingProvisionEveDismissal();
    if (pendingProvisionSync?.busy) {
      pendingProvisionSnapshotRevision += 1;
      pendingProvisionRequest = null;
    }
    pendingProvisionSnapshot = null;
    pendingProvisionSync = null;
    pendingProvisionReminderOpen = false;
    pendingProvisionReminderError = "";
    clearPendingProvisionAttachmentState();
    render();
    return true;
  }

  function cancelPendingProvisionReminderChoice() {
    if (!pendingProvisionSnapshot) return false;
    pendingProvisionReminderOpen = false;
    pendingProvisionReminderError = "";
    render();
    return true;
  }

  function choosePendingProvisionReminder(value) {
    if (!pendingProvisionSnapshot) return false;
    const choice = String(value || "").trim().toLowerCase();
    let saved;
    let delayMs = 0;
    if (choice === "always") {
      saved = { mode: "always" };
    } else if (choice === "2h") {
      delayMs = 2 * 60 * 60 * 1000;
      saved = { mode: "hours", until: Date.now() + delayMs };
    } else if (choice === "today") {
      saved = { mode: "today", date: localDateIso() };
    } else {
      const hours = Number.parseFloat(String(value || "").replace(",", "."));
      if (!Number.isFinite(hours) || hours <= 0 || hours > 8760) {
        pendingProvisionReminderError = "Informe um número de horas entre 0,1 e 8760.";
        render();
        return false;
      }
      delayMs = Math.round(hours * 60 * 60 * 1000);
      saved = { mode: "hours", until: Date.now() + delayMs };
    }
    recordPendingProvisionEveDismissal();
    writePendingProvisionReminder(account, { ...readPendingProvisionReminder(account), ...saved });
    if (delayMs) {
      const reminderDay = provisionDateKey(new Date(Date.now() + delayMs));
      const cutoff = pendingProvisionAutomaticCutoff(reminderDay);
      const notify = pendingProvisionSnapshot.rows.some(row => provisionDateKey(row.dueDate) <= cutoff);
      schedulePendingProvisionReminder(delayMs, notify);
    } else cancelScheduledPendingProvisionReminder();
    pendingProvisionSnapshot = null;
    pendingProvisionReminderOpen = false;
    pendingProvisionReminderError = "";
    clearPendingProvisionAttachmentState();
    render();
    return true;
  }

  function latestAssistantPoll(messages = store.getState().messages) {
    const current = [...(Array.isArray(messages) ? messages : [])].reverse().find(message => message?.role !== "user");
    return current?.type === "poll" && Array.isArray(current.options) ? current : null;
  }

  function rememberCurrentAssistantPoll(result, messages = result?.messages) {
    const poll = latestAssistantPoll(messages);
    if (!poll) {
      currentAssistantPollSnapshot = null;
      return;
    }
    const activeFlow = Object.hasOwn(result || {}, "activeFlow")
      ? result.activeFlow
      : result?.resetConversation === true ? null : store.getState().activeFlow;
    currentAssistantPollSnapshot = { poll, activeFlow };
  }

  function normalizedSettlementText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleUpperCase("pt-BR")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isScheduledSettlementFlow(activeFlow) {
    const signature = normalizedSettlementText([activeFlow?.id, activeFlow?.title].filter(Boolean).join(" "));
    return /SCHEDULED.{0,20}PAYMENT|PAYMENT.{0,20}SETTLEMENT|SETTLE.{0,20}PAYMENT/.test(signature)
      || /BAIXAR.{0,20}PAGAMENTO|PAGAMENTO.{0,20}AGENDADO/.test(signature);
  }

  function hasScheduledPaymentSelectionQuestion(poll) {
    const question = normalizedSettlementText(poll?.question || poll?.prompt || poll?.text);
    return /PAGAMENTO/.test(question)
      && /AGENDADO|PREVISTO/.test(question)
      && /QUAL|SELECIONE|ESCOLHA/.test(question)
      && /PAGO|BAIXA|BAIXAR/.test(question);
  }

  function isScheduledPaymentSelection(poll, activeFlow, sourceKind) {
    const groupedSelection = sourceKind === "provision-description" && (
      [poll?.stepKey, poll?.step_key, activeFlow?.stepKey, activeFlow?.step_key].includes("provisao_para_baixa")
      || (Array.isArray(poll?.options) && poll.options.some(option => /^provision_description:[1-9]\d*$/.test(String(option?.reply || option?.id || ""))))
    );
    return isScheduledSettlementFlow(activeFlow) && (groupedSelection || hasScheduledPaymentSelectionQuestion(poll));
  }

  function currentAssistantPoll() {
    const snapshot = currentAssistantPollSnapshot;
    if (!snapshot) return null;
    if (hasScheduledPaymentSelectionQuestion(snapshot.poll)
      && !isScheduledSettlementFlow(snapshot.activeFlow)) return null;
    return snapshot.poll;
  }

  function currentAssistantActiveFlow() {
    return currentAssistantPollSnapshot?.activeFlow ?? store.getState().activeFlow;
  }

  function isSettlementQuantityQuestion(poll) {
    return /\bQTD\b|QUANTIDADE/.test(normalizedSettlementText(poll?.question || poll?.prompt || poll?.text));
  }

  function scheduledSettlementEntry(poll) {
    const matches = (Array.isArray(poll?.options) ? poll.options : []).filter(option => {
      const label = normalizedSettlementText([option?.label, option?.title, option?.text].filter(Boolean).join(" "));
      const reference = normalizedSettlementText([option?.reply, option?.id].filter(Boolean).join(" "));
      const hasAction = /BAIXAR|DAR BAIXA|CONFIRMAR BAIXA|REGISTRAR BAIXA/.test(label)
        || /SETTLE|PAYMENT_SETTLEMENT|BAIXAR_PAGAMENTO/.test(reference);
      return hasAction
        && /PAGAMENTO|PGTO|PAGTO/.test(`${label} ${reference}`)
        && /AGENDADO|PREVISTO/.test(`${label} ${reference}`);
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function pendingGroupOption(poll) {
    const matches = (Array.isArray(poll?.options) ? poll.options : []).filter(option => {
      const reference = String(option?.reply || option?.id || "").trim().toLocaleLowerCase("pt-BR");
      const label = normalizedSettlementText([option?.label, option?.title, option?.text].filter(Boolean).join(" "));
      return reference === "group_pending" || /(^|\s)PENDENCIAS(?:\s*\(\d+\))?(\s|$)/.test(label);
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function pendingProvisionsOption(poll) {
    const matches = (Array.isArray(poll?.options) ? poll.options : []).filter(option =>
      String(option?.reply || option?.id || "").trim().toLowerCase() === "pending_payment_provisions");
    return matches.length === 1 ? matches[0] : null;
  }

  function isPortalGroupMenu(poll, activeFlow) {
    const flowId = String(activeFlow?.id || "").trim().toLocaleLowerCase("pt-BR");
    const question = normalizedSettlementText(poll?.question || poll?.prompt || poll?.text);
    return /^group_[a-z0-9_]+$/.test(flowId)
      || /QUAL AREA VOCE DESEJA ACESSAR/.test(question)
      || /QUAL FLUXO VOCE DESEJA INICIAR/.test(question)
      || (Array.isArray(poll?.options) && poll.options.some(option => /^group_[a-z0-9_]+$/i.test(String(option?.reply || option?.id || "").trim())));
  }

  function isSuppliesFlowMenu(poll, activeFlow) {
    const flowId = String(activeFlow?.id || "").trim().toLocaleLowerCase("pt-BR");
    const question = normalizedSettlementText(poll?.question || poll?.prompt || poll?.text);
    return flowId === "group_supplies"
      || /SUPRIMENTOS.*QUAL FLUXO VOCE DESEJA INICIAR/.test(question);
  }

  function isPaymentProvisionAttachmentFlow(poll, activeFlow) {
    const context = normalizedSettlementText([
      activeFlow?.id, activeFlow?.title, poll?.question, poll?.prompt, poll?.text,
    ].filter(Boolean).join(" "));
    return /ADICIONAR.{0,40}ANEXOS?.{0,60}PROVISAO.{0,25}PAGAMENTO/.test(context)
      || /PROVISAO.{0,25}PAGAMENTO.{0,60}ADICIONAR.{0,30}ANEXOS?/.test(context);
  }

  function paymentProvisionBlankFormOption(result, activeFlow) {
    if (String(activeFlow?.id || "").trim().toLocaleLowerCase("pt-BR") !== "payment_provision") return null;
    const poll = latestAssistantPoll(result?.messages);
    if (!/\bFORMA DE PAGAMENTO\b/.test(normalizedSettlementText(poll?.question || poll?.prompt || poll?.text))) return null;
    const options = (Array.isArray(poll?.options) ? poll.options : []).filter(option =>
      /\bEM BRANCO\b/.test(normalizedSettlementText([option?.label, option?.title, option?.text].filter(Boolean).join(" "))));
    if (options.length !== 1) return null;
    const replyId = [options[0]?.reply, options[0]?.replyId, options[0]?.id]
      .map(value => String(value || "").trim())
      .find(Boolean);
    return replyId ? { replyId } : null;
  }

  function paymentProvisionSyncNotice(result) {
    const poll = latestAssistantPoll(result?.messages);
    if (!poll) return result;
    return {
      ...result,
      messages: result.messages.map(message => message === poll
        ? { type: "text", text: "Aguardando sincronização com a VM. Toque em Retomar conversa para continuar." }
        : message),
    };
  }

  function isDraftExitConfirmation(poll) {
    const options = Array.isArray(poll?.options) ? poll.options : [];
    return options.some(option => /^portal_draft_exit_(?:save|discard|cancel)$/i.test(String(option?.reply || option?.id || "").trim()))
      || /ABANDONAR.*FLUXO/.test(normalizedSettlementText(poll?.question || poll?.prompt || poll?.text));
  }

  function scheduledPaymentOption(poll, paymentId, sourceKind) {
    const id = String(paymentId || "").trim();
    if (!/^\d+$/.test(id)) return null;
    const matches = (Array.isArray(poll?.options) ? poll.options : []).filter(option => {
      // The VM poll has a canonical reply plus a UI transport ID such as
      // choice:provisao_para_baixa:provision_description:28. Strip only that
      // known selection envelope; conflicting parents/children still fail shut.
      const references = [option?.reply, option?.id]
        .map(value => String(value ?? "").trim().replace(/^choice:provisao_para_baixa:/, ""))
        .filter(Boolean);
      if (sourceKind === "provision-description") {
        return references.length > 0 && references.every(value => value === `provision_description:${id}`);
      }
      if (references.some(value => value.startsWith("provision_description:"))) return false;
      const directValues = [option?.paymentId, option?.payment_id, option?.reply, option?.id]
        .map(value => String(value ?? "").trim());
      if (directValues.includes(id)) return true;
      if (directValues.some(value => new RegExp(`^(?:scheduled[_-]?payment|payment|provision|pending[_-]?provision)[:_-]${id}$`, "i").test(value))) return true;
      const label = String(option?.label || option?.title || option?.text || "").trim();
      return new RegExp(`^#?${id}\\s*(?:[-–—:])`).test(label);
    });
    if (matches.length !== 1) return null;
    return sourceKind === "provision-description"
      ? { ...matches[0], reply: `provision_description:${id}` }
      : matches[0];
  }

  function pendingNoteOption(poll, replyId) {
    const options = (Array.isArray(poll?.options) ? poll.options : []).filter(option =>
      String(option?.reply || option?.id || "").trim() === replyId);
    return options.length === 1 ? options[0] : null;
  }

  function isPendingNoteOrderQuestion(poll) {
    return /QUAL E O PEDIDO EXISTENTE/.test(normalizedSettlementText(poll?.question || poll?.prompt || poll?.text));
  }

  function isPendingNoteDateQuestion(poll) {
    return /DATA DE PAGAMENTO PREVISTO/.test(normalizedSettlementText(poll?.question || poll?.prompt || poll?.text));
  }

  function isSelectedPendingNoteOrder(activeFlow, orderId) {
    if (activeFlow?.id !== "launch" || !Array.isArray(activeFlow.rows)) return false;
    const rows = label => activeFlow.rows.filter(row => normalizedSettlementText(row?.label) === label);
    const type = rows("TIPO DE PEDIDO");
    const selected = rows("ID DO PEDIDO EXISTENTE");
    return type.length === 1 && normalizedSettlementText(type[0].value) === "PEDIDO EXISTENTE"
      && selected.length === 1 && String(selected[0].value ?? "").trim() === orderId;
  }

  async function launchPendingNote(orderId) {
    const id = String(orderId || "").trim();
    if (!/^\d+$/.test(id) || !account || stopped || flowBusy() || pendingNoteLaunchOrderId
      || !pendingNotesSnapshot?.rows?.some(row => String(row?.id ?? "").trim() === id)) return false;
    const targetAccount = account;
    const targetRevision = sessionRevision;
    const progress = pendingNoteLaunchProgress?.orderId === id
      && pendingNoteLaunchProgress.account === targetAccount
      && pendingNoteLaunchProgress.revision === targetRevision
      ? pendingNoteLaunchProgress
      : { orderId: id, account: targetAccount, revision: targetRevision,
        launchedByPopup: false, existingOrderAttempted: false, modalityAttempted: false,
        orderAttempted: false, orderPromptContextId: "" };
    pendingNoteLaunchProgress = progress;
    const currentAttempt = () => pendingNoteLaunchProgress === progress
      && account === targetAccount && sessionRevision === targetRevision && !stopped;
    pendingNoteLaunchOrderId = id;
    pendingNoteLaunchFailed = false;
    render();
    let succeeded = false;
    const advance = async (option, stageName, onRequest) => {
      if (!currentAttempt()) return false;
      if (!option) {
        setSessionError(new Error(`A VM não mostrou ${stageName}. O popup permanece aberto para tentar novamente.`));
        return false;
      }
      const sent = await sendSettlementReply(
        String(option.label || option.title || option.text || option.id || ""),
        String(option.reply || option.id || ""), targetAccount, targetRevision, onRequest, currentAttempt,
      );
      if (!sent && currentAttempt()) {
        pendingNoteLaunchNeedsResync = true;
        if (!sessionError && !store.getState().error) {
          setSessionError(new Error(`Não foi possível avançar em ${stageName}. Retome a conversa e tente novamente.`));
        }
      }
      return sent;
    };
    try {
      let resynced = false;
      if (pendingNoteLaunchNeedsResync) {
        pendingNoteLaunchNeedsResync = false;
        if (!await continueConversation()) {
          if (currentAttempt()) pendingNoteLaunchNeedsResync = true;
          return false;
        }
        resynced = true;
      }
      if (!currentAttempt()) return false;
      let poll = currentAssistantPoll();
      const stages = [
        ["group_supplies", "o menu de áreas com Suprimentos"],
        ["action_supply_launches", "Lançamentos em Suprimentos"],
        ["action_launch", "Efetuar Lançamento no submenu de Suprimentos"],
        ["choice:pedido_lancamento:2", "Pedido Existente"],
        ["choice:tipo_lancamento:2", "Lançamento Múltiplo"],
      ];
      let stage = stages.findIndex(([reply]) => pendingNoteOption(poll, reply));
      if (currentAssistantActiveFlow()?.id === "launch" && stage >= 3
        && !progress.launchedByPopup && !progress.existingOrderAttempted) {
        // A launch already in progress belongs to a different action. The
        // popup must start its own Pedido Existente flow, not inherit it.
        stage = -1;
      }
      if (isPendingNoteDateQuestion(poll) && currentAssistantActiveFlow()?.id === "launch"
        && !progress.orderAttempted) stage = -1;
      else if (isPendingNoteDateQuestion(poll) && currentAssistantActiveFlow()?.id === "launch") {
        const contextId = String(currentAssistantActiveFlow()?.contextId || "");
        if (resynced && progress.orderAttempted && progress.orderPromptContextId
          && contextId && contextId !== progress.orderPromptContextId
          && isSelectedPendingNoteOrder(currentAssistantActiveFlow(), id)) {
          succeeded = true;
          dismissPendingNotes();
          return true;
        }
        setSessionError(new Error(`A pergunta de data atual não comprova a seleção do pedido ${id} por este atalho. O popup permanece aberto.`));
        return false;
      }
      if (stage < 0 && isPendingNoteOrderQuestion(poll) && currentAssistantActiveFlow()?.id === "launch") {
        stage = stages.length;
      }
      if (stage >= 4 && (!progress.existingOrderAttempted
        || (stage >= 5 && !progress.modalityAttempted))) {
        setSessionError(new Error("O lançamento em andamento não foi iniciado como Pedido Existente por este atalho. Conclua ou saia desse fluxo antes de tentar novamente."));
        return false;
      }
      if (stage < 0) {
        const diaryActive = /^construction_diary_(?:create|fill)$/.test(String(currentAssistantActiveFlow()?.id || ""));
        if (!await advance(diaryActive
          ? { reply: "abandon_construction_diary", label: "ABANDONAR DIÁRIO DE OBRAS" }
          : { reply: PORTAL_MAIN_MENU_CONFIRM_ID, label: "" }, "a saída do fluxo anterior")) return false;
        poll = currentAssistantPoll();
        if (isDraftExitConfirmation(poll)) {
          dismissPendingNotes();
          setSessionError(new Error("Confirme na conversa se deseja abandonar o fluxo atual. Os dados pendentes serão perdidos; depois, abra novamente a nota pendente."));
          return false;
        }
        if (pendingNoteOption(poll, "diary_partial_save_no")) {
          setSessionError(new Error("Confirme na conversa se deseja abandonar o diário atual antes de abrir a nota pendente."));
          return false;
        }
        if (!isPortalGroupMenu(poll, currentAssistantActiveFlow())) {
          setSessionError(new Error("A VM não confirmou a saída do fluxo anterior. O popup permanece aberto."));
          return false;
        }
        stage = 0;
      }
      for (let index = stage; index < stages.length; index++) {
        const [reply, name] = stages[index];
        const option = pendingNoteOption(poll, reply);
        const onRequest = index === 2 ? () => { progress.launchedByPopup = true; }
          : index === 3 ? () => { progress.existingOrderAttempted = true; }
          : index === 4 ? () => { progress.modalityAttempted = true; } : undefined;
        if (!await advance(option, name, onRequest)) return false;
        if (!currentAttempt()) return false;
        poll = currentAssistantPoll();
      }
      if (!isPendingNoteOrderQuestion(poll)) {
        setSessionError(new Error("A VM não mostrou a seleção do pedido existente. O popup permanece aberto para tentar novamente."));
        return false;
      }
      const order = pendingNoteOption(poll, `choice:pedido_existente_lancamento:${id}`);
      progress.orderPromptContextId = String(currentAssistantActiveFlow()?.contextId || "");
      if (!progress.orderPromptContextId) {
        setSessionError(new Error("A VM não identificou o contexto do pedido existente. O popup permanece aberto."));
        return false;
      }
      const markOrderRequest = () => { progress.orderAttempted = true; };
      const selected = order
        ? await advance(order, `o pedido ${id}`, markOrderRequest)
        : await sendSettlementReply(id, undefined, targetAccount, targetRevision, markOrderRequest, currentAttempt);
      if (!selected) {
        if (!currentAttempt()) return false;
        pendingNoteLaunchNeedsResync = true;
        if (!sessionError && !store.getState().error) {
          setSessionError(new Error(`Não foi possível selecionar o pedido ${id}. Retome a conversa e tente novamente.`));
        }
        return false;
      }
      if (!currentAttempt()) return false;
      poll = currentAssistantPoll();
      if (!isPendingNoteDateQuestion(poll) || currentAssistantActiveFlow()?.id !== "launch"
        || !currentAssistantActiveFlow()?.contextId
        || currentAssistantActiveFlow().contextId === progress.orderPromptContextId) {
        setSessionError(new Error(isPendingNoteOrderQuestion(poll)
          ? `O pedido ${id} não foi encontrado pela VM. Confira a lista e tente novamente.`
          : `A VM recebeu o pedido ${id}, mas não mostrou a pergunta de data. Confira a etapa atual.`));
        return false;
      }
      if (!isSelectedPendingNoteOrder(currentAssistantActiveFlow(), id)) {
        setSessionError(new Error(`A VM não confirmou a seleção do pedido ${id}. O popup permanece aberto para conferir a etapa atual.`));
        return false;
      }
      succeeded = true;
      dismissPendingNotes();
      return true;
    } catch (error) {
      if (currentAttempt()) {
        setSessionError(error, `Não foi possível iniciar o lançamento do pedido ${id}.`);
      }
      return false;
    } finally {
      if (account === targetAccount && sessionRevision === targetRevision) {
        if (pendingNoteLaunchProgress === progress) pendingNoteLaunchFailed = !succeeded;
        pendingNoteLaunchOrderId = "";
        if (!stopped) render();
      }
    }
  }

  function hidePendingProvisionsForSettlement() {
    pendingProvisionSnapshot = null;
    pendingProvisionReminderOpen = false;
    pendingProvisionReminderError = "";
    clearPendingProvisionAttachmentState();
    render();
  }

  async function sendSettlementReply(text, replyId, targetAccount, targetRevision, onRequest, isCurrent, behavior = {}) {
    const sent = await sendText(text, replyId, { ...behavior, onRequest, isCurrent });
    if (!sent || stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
    const transitioned = await waitForResponseTransition();
    return transitioned && !stopped && account === targetAccount && sessionRevision === targetRevision;
  }

  async function enterScheduledPaymentSelection(poll, targetAccount, targetRevision, sourceKind) {
    if (isScheduledPaymentSelection(poll, currentAssistantActiveFlow(), sourceKind)) return poll;

    const tray = store.getState();
    const preserveTray = unsubmittedUserAttachments(tray.attachments).length > 0
      || tray.pendingFiles.some(file => file.hideFromAttachmentTray !== true);
    if (preserveTray) {
      // Preserve the tray on the server before switching to settlement.
      const returned = await returnToMainMenu() && await waitForResponseTransition();
      if (!returned || stopped || account !== targetAccount || sessionRevision !== targetRevision) return null;
      poll = currentAssistantPoll();
    }

    const activeFlow = currentAssistantActiveFlow();
    const restartFromMainMenu = isSuppliesFlowMenu(poll, activeFlow);
    let entry = restartFromMainMenu ? null : scheduledSettlementEntry(poll);
    let provisionsOption = restartFromMainMenu ? null : pendingProvisionsOption(poll);
    if (!entry && !provisionsOption) {
      let pendingOption = restartFromMainMenu ? null : pendingGroupOption(poll);
      if (!pendingOption) {
        const diaryActive = /^construction_diary_(?:create|fill)$/.test(String(activeFlow?.id || ""));
        const returned = await sendSettlementReply(
          diaryActive ? "ABANDONAR DIÁRIO DE OBRAS" : "",
          diaryActive ? "abandon_construction_diary" : PORTAL_MAIN_MENU_CONFIRM_ID,
          targetAccount, targetRevision,
          undefined, undefined, { autoDiscardExit: true, requireMenuResult: !diaryActive },
        );
        if (!returned || stopped || account !== targetAccount || sessionRevision !== targetRevision) return null;
        poll = currentAssistantPoll();
        if (isDraftExitConfirmation(poll)) {
          setSessionError(new Error("A VM não confirmou o abandono do fluxo anterior. A baixa não foi iniciada."));
          return null;
        }
        const diaryExit = pendingNoteOption(poll, "diary_partial_save_no");
        if (diaryExit) {
          const discarded = await sendSettlementReply(
            String(diaryExit.label || "SAIR SEM POSTAR AGORA"),
            "diary_partial_save_no", targetAccount, targetRevision,
            undefined, undefined, { autoDiscardExit: true, requireMenuResult: true },
          );
          if (!discarded) return null;
          poll = currentAssistantPoll();
        }
        if (!isPortalGroupMenu(poll, currentAssistantActiveFlow())) {
          setSessionError(new Error("A VM não confirmou a saída do fluxo anterior. A baixa não foi iniciada."));
          return null;
        }
        pendingOption = pendingGroupOption(poll);
      }
      if (!pendingOption) {
        setSessionError(new Error("Não consegui abrir Pendências pelo menu atual. Seus dados foram preservados; volte a Pendências e tente novamente."));
        return null;
      }

      const openedPending = await sendSettlementReply(
        String(pendingOption.label || pendingOption.title || "PENDÊNCIAS"),
        String(pendingOption.reply || pendingOption.id || "group_pending"),
        targetAccount,
        targetRevision,
        undefined, undefined, { allowAttachmentTrayNavigation: true },
      );
      if (!openedPending) return null;
      poll = currentAssistantPoll();
      entry = scheduledSettlementEntry(poll);
      provisionsOption = pendingProvisionsOption(poll);
    }

    if (!entry && provisionsOption) {
      const openedProvisions = await sendSettlementReply(
        String(provisionsOption.label || provisionsOption.title || "PROVISÕES PGTO PENDENTES"),
        String(provisionsOption.reply || provisionsOption.id || "pending_payment_provisions"),
        targetAccount,
        targetRevision,
        undefined, undefined, { allowAttachmentTrayNavigation: true },
      );
      if (!openedProvisions) return null;
      poll = currentAssistantPoll();
      entry = scheduledSettlementEntry(poll);
    }

    if (!entry) {
      setSessionError(new Error("A VM não mostrou a opção de baixa de pagamento agendado em Pendências. O fluxo foi preservado para você continuar."));
      return null;
    }
    const entered = await sendSettlementReply(
      String(entry.label || entry.title || "BAIXAR PAGAMENTO AGENDADO"),
      String(entry.reply || entry.id || ""),
      targetAccount,
      targetRevision,
      undefined, undefined, { allowAttachmentTrayNavigation: true },
    );
    if (!entered) return null;
    poll = currentAssistantPoll();
    if (!isScheduledPaymentSelection(poll, currentAssistantActiveFlow(), sourceKind)) {
      setSessionError(new Error("A VM não abriu a seleção de pagamentos agendados. O fluxo foi preservado para você continuar."));
      return null;
    }
    return poll;
  }

  async function requestPendingProvisionDeletion(paymentId) {
    const id = String(paymentId || '').trim();
    const row = pendingProvisionSnapshot?.rows?.find(item => String(item?.id ?? '').trim() === id);
    if (!account || stopped || pendingProvisionReminderOpen || pendingProvisionDateEditPaymentId
      || pendingUploadBusy() || pendingProvisionSettlementPaymentId || pendingProvisionDeletion?.status === 'deleting' || !row
      || (pendingProvisionSnapshot.sourceKind !== 'provision-description' && row.sourceKind !== 'provision-description')) return false;
    const targetAccount = account, targetRevision = sessionRevision;
    const revision = ++pendingProvisionDeletionRevision;
    const current = () => !stopped && account === targetAccount && sessionRevision === targetRevision
      && pendingProvisionDeletionRevision === revision && pendingProvisionDeletion?.paymentId === id;
    pendingProvisionDeletionContext = null;
    pendingProvisionDeletion = { paymentId: id, supplier: row.supplier, status: 'loading', canConfirm: false, children: [], error: '' };
    render();
    try {
      const data = await getPendingProvisionAttachmentsData(targetAccount, targetRevision, 'provision-description');
      if (!current()) return false;
      if (typeof data.previewDeletion !== 'function') throw new Error('A consulta completa para excluir este descritivo não está disponível.');
      const context = await data.previewDeletion(id);
      if (!current()) return false;
      if (String(context?.id) !== id || !Array.isArray(context.children)) throw new Error('Não foi possível conferir todas as provisões vinculadas.');
      pendingProvisionDeletionContext = context;
      pendingProvisionDeletion = { paymentId: id, supplier: context.supplier || row.supplier,
        status: 'ready', canConfirm: true, children: context.children, error: '',
        ...(context.scheduledPayrollWarning ? { scheduledPayrollWarning: context.scheduledPayrollWarning } : {}) };
      render();
      return true;
    } catch (error) {
      if (!current()) return false;
      pendingProvisionDeletion = { ...pendingProvisionDeletion, status: 'error', canConfirm: false,
        error: error?.message || 'Não foi possível conferir o descritivo e todas as provisões vinculadas. Nada foi excluído.' };
      render();
      return false;
    }
  }

  function cancelPendingProvisionDeletion() {
    if (!pendingProvisionDeletion || pendingProvisionDeletion.status === 'deleting') return false;
    pendingProvisionDeletionRevision += 1;
    pendingProvisionDeletion = null;
    pendingProvisionDeletionContext = null;
    render();
    return true;
  }

  async function confirmPendingProvisionDeletion(paymentId) {
    const id = String(paymentId || '').trim(), context = pendingProvisionDeletionContext;
    if (!account || stopped || !context || id !== pendingProvisionDeletion?.paymentId
      || pendingProvisionDeletion.status === 'deleting' || !pendingProvisionDeletion.canConfirm) return false;
    const targetAccount = account, targetRevision = sessionRevision, revision = pendingProvisionDeletionRevision;
    const current = () => !stopped && account === targetAccount && sessionRevision === targetRevision
      && revision === pendingProvisionDeletionRevision && context === pendingProvisionDeletionContext;
    pendingProvisionDeletion = { ...pendingProvisionDeletion, status: 'deleting', canConfirm: false, error: '' };
    render();
    try {
      const data = await getPendingProvisionAttachmentsData(targetAccount, targetRevision, 'provision-description');
      if (!current()) return false;
      if (typeof data.deleteDescription !== 'function') throw new Error('A exclusão segura deste descritivo não está disponível.');
      const result = await data.deleteDescription(context, { confirm: true });
      if (!current()) return false;
      if (result?.deleted !== true || String(result.id) !== id) throw new Error('Não foi possível confirmar a exclusão completa. Atualize a lista antes de tentar novamente.');
      const rows = (pendingProvisionSnapshot?.rows || []).filter(row => String(row?.id ?? '') !== id);
      pendingProvisionSnapshot = { ...pendingProvisionSnapshot, due: true, rows, count: rows.length };
      rememberPendingProvisionMenuDate([...rows, ...pendingProvisionSnapshot.deferredRows]);
      pendingProvisionAttachmentStates.delete(id);
      pendingProvisionUploads.delete(id);
      pendingProvisionAttachmentStateRevision += 1;
      pendingProvisionUploadsRevision += 1;
      if (pendingProvisionExpandedPaymentId === id) pendingProvisionExpandedPaymentId = '';
      pendingProvisionDeletion = null;
      pendingProvisionDeletionContext = null;
      pendingProvisionDeletionRevision += 1;
      pendingProvisionSnapshotRevision += 1;
      render();
      return true;
    } catch (error) {
      if (!current()) return false;
      const canRetry = error?.code === 'PROVISION_DESCRIPTION_DELETE_INCOMPLETE'
        && error.requiresPreview !== true && error.retryable !== false;
      pendingProvisionDeletion = { ...pendingProvisionDeletion, status: 'error', canConfirm: canRetry,
        error: error?.message || 'A exclusão não foi confirmada. Confira os registros antes de tentar novamente.' };
      if (!canRetry) pendingProvisionDeletionContext = null;
      render();
      return false;
    }
  }

  function editPendingProvisionDueDate(paymentId) {
    const id = String(paymentId || "").trim();
    const row = pendingProvisionSnapshot?.rows?.find(item => String(item?.id ?? "").trim() === id);
    if (!account || stopped || pendingProvisionDeletion || pendingProvisionReminderOpen || pendingProvisionDateEditBusy || pendingUploadBusy() || !row || !id) return false;
    pendingProvisionDateEditPaymentId = id;
    pendingProvisionDateEditValue = pendingProvisionDateInputValue(row.dueDate);
    pendingProvisionDateEditError = "";
    render();
    return true;
  }

  function cancelPendingProvisionDateEdit() {
    if (!pendingProvisionDateEditPaymentId || pendingProvisionDateEditBusy) return false;
    pendingProvisionDateEditPaymentId = "";
    pendingProvisionDateEditValue = "";
    pendingProvisionDateEditError = "";
    render();
    return true;
  }

  async function savePendingProvisionDueDate(paymentId, rawValue) {
    const id = String(paymentId || "").trim();
    const selectedRow = pendingProvisionSnapshot?.rows?.find(row => String(row?.id ?? "").trim() === id);
    if (!account || stopped || pendingProvisionDeletion || pendingProvisionReminderOpen || pendingProvisionDateEditBusy
      || !id || id !== pendingProvisionDateEditPaymentId
      || !selectedRow) return false;
    // A mixed/legacy snapshot may only identify the list on the selected row.
    // Empty string is an explicit legacy child kind, not permission to reuse a parent provider.
    const sourceKind = selectedRow.sourceKind ?? pendingProvisionSnapshot?.sourceKind ?? "";
    const date = pendingProvisionDateIso(rawValue);
    if (!date) {
      pendingProvisionDateEditValue = String(rawValue || "").slice(0, 10);
      pendingProvisionDateEditError = "Digite uma data válida no formato DD/MM/AAAA.";
      render();
      return false;
    }
    const targetAccount = account;
    const targetRevision = sessionRevision;
    pendingProvisionDateEditBusy = true;
    pendingProvisionDateEditValue = pendingProvisionDateInputValue(date);
    pendingProvisionDateEditError = "";
    render();
    try {
      if (!["", "provision-description"].includes(sourceKind)) {
        throw Object.assign(new Error("A origem desta provisão não foi identificada. Atualize a lista antes de editar o vencimento."), { code: "PENDING_PROVISION_SOURCE_INVALID" });
      }
      const data = await getPendingProvisionAttachmentsData(targetAccount, targetRevision, sourceKind);
      if (typeof data.updateDueDate !== "function") throw new Error("A edição da data não está disponível para esta provisão.");
      await data.updateDueDate(id, date);
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;

      const today = provisionDateKey();
      const consultationCutoff = provisionDayOffset(today, 2);
      const cutoff = pendingProvisionSnapshot?.openedManually ? consultationCutoff : pendingProvisionAutomaticCutoff(today);
      const inWindow = date <= cutoff;
      const recalculateAmount = date <= consultationCutoff && sourceKind === "provision-description" && Object.hasOwn(selectedRow, "amountDueDisplay");
      let confirmedRow;
      if (recalculateAmount) {
        // The edit synchronizes the date of the children. Never reuse the subtotal of the old day.
        const readback = new AbortController();
        try {
          const refreshed = await withTimeout(client.getPendingProvisionSnapshot({ signal: readback.signal }),
            8_000, "O subtotal do novo vencimento não foi confirmado.");
          if (refreshed?.sourceKind === "provision-description") {
            confirmedRow = refreshed.rows.find(row => String(row?.id ?? "").trim() === id && row.dueDate === date);
          }
        } catch { /* The date is already saved; the new subtotal is unconfirmed. */ }
        finally { readback.abort(); }
        if (stopped || account !== targetAccount || sessionRevision !== targetRevision || pendingProvisionDateEditPaymentId !== id) return false;
      }
      let deferredRow;
      const updatedRows = (pendingProvisionSnapshot?.rows || []).flatMap(row => {
        if (String(row?.id ?? "").trim() !== id) return [row];
        const updated = confirmedRow || { ...row, dueDate: sourceKind === "provision-description"
          ? date : `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`,
          ...(recalculateAmount ? { amountDueDisplay: null, amountPaidDisplay: null } : {}) };
        if (inWindow) return [updated];
        if (date <= consultationCutoff) deferredRow = updated;
        return [];
      });
      const deferredRows = [...(pendingProvisionSnapshot?.deferredRows || [])];
      if (deferredRow) deferredRows.push(deferredRow);
      rememberPendingProvisionMenuDate([...updatedRows, ...deferredRows]);
      pendingProvisionDateEditPaymentId = "";
      pendingProvisionDateEditValue = "";
      pendingProvisionDateEditError = "";
      pendingProvisionDateEditBusy = false;
      if (updatedRows.length) {
        const totalsUnavailable = updatedRows.some(row => row.amountDueDisplay === null || row.total == null || row.total === "");
        pendingProvisionSnapshot = { ...pendingProvisionSnapshot, due: true, count: updatedRows.length, rows: updatedRows, deferredRows, totalsUnavailable };
        if (!updatedRows.some(row => String(row?.id ?? "").trim() === pendingProvisionExpandedPaymentId)) {
          pendingProvisionExpandedPaymentId = "";
        }
      } else {
        pendingProvisionSnapshot = null;
        pendingProvisionReminderOpen = false;
        clearPendingProvisionAttachmentState();
      }
      render();
      return true;
    } catch (error) {
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
      pendingProvisionDateEditBusy = false;
      pendingProvisionDateEditError = ['PROVISION_DESCRIPTION_SYNC_INCOMPLETE', 'PENDING_PROVISION_SOURCE_INVALID'].includes(error?.code)
        ? error.message : "Não foi possível atualizar a data no SharePoint. Confira a conexão e tente novamente.";
      render();
      return false;
    }
  }

  async function pickPendingProvisionAttachments(paymentId, source = "files") {
    const id = String(paymentId || "").trim();
    if (!account || stopped || pendingProvisionReminderOpen || !id
      || pendingProvisionExpandedPaymentId !== id
      || !['available', 'empty'].includes(pendingProvisionAttachmentStates.get(id)?.status)
      || pendingProvisionUploads.get(id)?.busy || pendingProvisionUploads.get(id)?.picking) return false;
    const picker = { photos: native.pickPhotos, files: native.pickDocuments, scan: native.scanDocument }[source];
    if (typeof picker !== 'function') return false;
    const targetAccount = account;
    const targetRevision = sessionRevision;
    const generation = pendingProvisionAttachmentGeneration;
    const pickingState = { ...(pendingProvisionUploads.get(id) || {items: []}), picking: true, error: '' };
    setPendingProvisionUploads(id, pickingState);
    render();
    const isCurrent = () => !stopped && account === targetAccount && sessionRevision === targetRevision
      && pendingProvisionAttachmentGeneration === generation && pendingProvisionUploads.get(id) === pickingState;
    try {
      const picked = Array.from(await picker.call(native) || []);
      if (!isCurrent() || pendingProvisionExpandedPaymentId !== id || !picked.length) return false;
      const attachmentNames = new Set((pendingProvisionAttachmentStates.get(id)?.items || [])
        .map(item => String(item.fileName || "").toLocaleLowerCase("pt-BR")));
      const current = pendingProvisionUploads.get(id) || { items: [], busy: false, error: "" };
      const queuedNames = new Set((current.items || []).map(item => String(item.file?.name || item.fileName || "").toLocaleLowerCase("pt-BR")));
      const additions = [];
      for (const file of picked) {
        const fileName = String(file?.name || "").trim();
        if (!fileName || typeof file?.arrayBuffer !== "function") continue;
        const key = fileName.toLocaleLowerCase("pt-BR");
        const conflict = attachmentNames.has(key) || queuedNames.has(key);
        additions.push({
          id: String(file.id || newUploadMessageId()),
          file,
          fileName,
          size: Number(file.size) || 0,
          status: conflict ? "conflict" : "ready",
          error: "",
        });
        queuedNames.add(key);
      }
      if (!additions.length) {
        setPendingProvisionUploads(id, { ...current, picking: false, error: "Não foi possível ler os arquivos selecionados." });
        render();
        return false;
      }
      setPendingProvisionUploads(id, {
        ...current,
        picking: false,
        items: [...(current.items || []), ...additions],
        error: additions.some(item => item.status === "conflict")
          ? "Um arquivo com esse nome já existe nesta provisão ou foi selecionado mais de uma vez. Remova ou renomeie o arquivo repetido."
          : "",
      });
      render();
      return true;
    } catch {
      if (isCurrent()) {
        const current = pendingProvisionUploads.get(id) || { items: [], busy: false, error: "" };
        setPendingProvisionUploads(id, { ...current, picking: false, error: "Não foi possível selecionar os anexos. Tente novamente." });
        render();
      }
      return false;
    } finally {
      if (isCurrent()) {
        setPendingProvisionUploads(id, { ...pickingState, picking: false });
        render();
      }
    }
  }

  function cancelPendingProvisionUploads(paymentId) {
    const id = String(paymentId || '').trim();
    if (!pendingProvisionUploads.has(id) || pendingProvisionUploads.get(id)?.busy) return false;
    pendingProvisionUploads.delete(id);
    pendingProvisionUploadsRevision += 1;
    render();
    return true;
  }

  function removePendingProvisionUpload(paymentId, uploadId) {
    const id = String(paymentId || "").trim();
    const current = pendingProvisionUploads.get(id);
    const selectedId = String(uploadId || "");
    if (!current || current.busy || current.picking || !selectedId) return false;
    const items = current.items.filter(item => String(item.id || item.file?.id || item.fileName || "") !== selectedId);
    if (items.length === current.items.length) return false;
    if (items.length) setPendingProvisionUploads(id, { ...current, items, error: "" });
    else {
      pendingProvisionUploads.delete(id);
      pendingProvisionUploadsRevision += 1;
    }
    render();
    return true;
  }

  async function sendPendingProvisionAttachments(paymentId) {
    const id = String(paymentId || "").trim();
    const current = pendingProvisionUploads.get(id);
    const sendableItems = (current?.items || []).filter(item => item.status !== "conflict");
    if (!account || stopped || pendingProvisionReminderOpen || !id || !sendableItems.length || current.busy || current.picking
      || !['available', 'empty'].includes(pendingProvisionAttachmentStates.get(id)?.status)) return false;
    const targetAccount = account;
    const targetRevision = sessionRevision;
    let items = [...current.items];
    const generation = pendingProvisionAttachmentGeneration, token = {};
    const uploadCurrent = () => !stopped && account === targetAccount && sessionRevision === targetRevision && pendingProvisionAttachmentGeneration === generation && pendingProvisionUploads.get(id)?.uploadToken === token;
    setPendingProvisionUploads(id, { ...current, items, busy: true, error: "", uploadToken: token });
    render();
    try {
      const data = await getPendingProvisionAttachmentsData(targetAccount, targetRevision, pendingAttachmentSource(id));
      if (!uploadCurrent()) return false;
      if (typeof data.uploadAttachment !== "function" || typeof data.listAttachments !== "function") {
        throw new Error("O envio de anexos para esta provisão não está disponível.");
      }
      const before = await data.listAttachments(id, { refresh: true });
      if (!uploadCurrent()) return false;
      const beforeNames = new Set((before || []).map(item => String(item.fileName || "").toLocaleLowerCase("pt-BR")));
      const conflicts = new Set();
      for (const staged of [...sendableItems]) {
        if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
        const name = String(staged.file?.name || staged.fileName || "");
        const key = name.toLocaleLowerCase("pt-BR");
        if (beforeNames.has(key)) {
          if (staged.status === "error") {
            items = items.filter(item => item.file !== staged.file);
          } else {
            conflicts.add(key);
            items = items.map(item => item.file === staged.file ? { ...item, status: "conflict", error: "Já existe um anexo com esse nome." } : item);
          }
          setPendingProvisionUploads(id, { ...pendingProvisionUploads.get(id), items, busy: true });
          render();
          continue;
        }
        if (staged.status === "conflict") continue;
        items = items.map(item => item.file === staged.file ? { ...item, status: "uploading", error: "" } : item);
        setPendingProvisionUploads(id, { ...pendingProvisionUploads.get(id), items, busy: true });
        render();
        try {
          await data.uploadAttachment(id, staged.file);
          if (!uploadCurrent()) return false;
          items = items.filter(item => item.file !== staged.file);
          setPendingProvisionUploads(id, { ...pendingProvisionUploads.get(id), items, busy: true });
          render();
        } catch (error) {
          if (!uploadCurrent()) return false;
          items = items.map(item => item.file === staged.file ? { ...item, status: "error", error: pendingProvisionUploadError(error) } : item);
          setPendingProvisionUploads(id, { ...pendingProvisionUploads.get(id), items, busy: true });
          render();
        }
      }
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
      const refreshed = await data.listAttachments(id, { refresh: true });
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
      if (!uploadCurrent()) return false;
      const refreshedItems = (Array.isArray(refreshed) ? refreshed : []).filter(item => item?.fileName);
      const refreshedNames = new Set(refreshedItems.map(item => String(item.fileName).toLocaleLowerCase("pt-BR")));
      items = items.filter(item => !(item.status === "error"
        && refreshedNames.has(String(item.file?.name || item.fileName || "").toLocaleLowerCase("pt-BR"))
        && !beforeNames.has(String(item.file?.name || item.fileName || "").toLocaleLowerCase("pt-BR"))));
      setPendingProvisionAttachmentState(id, {
        status: refreshedItems.length ? "available" : "empty",
        items: refreshedItems,
        error: "",
        actionError: "",
      });
      setPendingProvisionUploads(id, {
        items,
        busy: false,
        error: items.length
          ? conflicts.size || items.some(item => item.status === "conflict")
            ? "Corrija os nomes repetidos e reenvie os arquivos restantes."
            : `${items.find(item => item.status === 'error')?.error || 'Alguns anexos não foram confirmados.'} Os arquivos restantes continuam na fila para nova tentativa.`
          : "",
      });
      render();
      return items.length === 0;
    } catch (error) {
      if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return false;
      setPendingProvisionUploads(id, {
        ...pendingProvisionUploads.get(id),
        items: pendingProvisionUploads.get(id)?.items || items,
        busy: false,
        error: `${pendingProvisionUploadError(error)} Os arquivos continuam na fila para nova tentativa.`,
      });
      render();
      return false;
    }
  }

  function openPendingProvisionLink(paymentId) {
    const id = String(paymentId || '').trim();
    const row = pendingProvisionSnapshot?.rows?.find(item => String(item?.id) === id);
    if (!account || stopped || !row || pendingProvisionLink || pendingProvisionDeletion || pendingProvisionReminderOpen
      || pendingProvisionDateEditPaymentId || pendingUploadBusy() || pendingProvisionSettlementPaymentId
      || (row.sourceKind || pendingProvisionSnapshot.sourceKind) !== 'provision-description') return false;
    pendingProvisionLink = { id, supplier: row.supplier, status: 'entry', launchId: '', childId: '' };
    render();
    return true;
  }

  function resumePendingProvisionLink(id, launchId) {
    if (!account || stopped || !pendingProvisionSnapshot || pendingProvisionLink || pendingProvisionReminderOpen
      || pendingProvisionDeletion || pendingProvisionDateEditPaymentId || pendingUploadBusy() || pendingProvisionSettlementPaymentId) return false;
    const recovery = pendingProvisionLinkStorage(account).find(entry => entry.id === id && entry.launchId === launchId);
    if (!recovery) return false;
    const row = pendingProvisionSnapshot.rows.find(item => String(item.id) === id);
    pendingProvisionLink = { ...recovery, supplier: row?.supplier, recovery, status: 'entry' };
    return runPendingProvisionLink(recovery.launchId);
  }

  function closePendingProvisionLink() {
    if (!pendingProvisionLink || pendingProvisionLink.status === 'saving') return false;
    pendingProvisionLink = null;
    render();
    return true;
  }

  async function runPendingProvisionLink(value, save = false) {
    const link = pendingProvisionLink;
    if (!account || stopped || !link || ['loading', 'saving', 'success'].includes(link.status)
      || save && !link.preview?.children.some(row => row.id === value)
      || link.recovery && value !== (save ? link.recovery.childId : link.recovery.launchId)) return false;
    const targetAccount = account, targetRevision = sessionRevision;
    const activeLink = {
      ...link, error: '', status: save ? 'saving' : 'loading', childId: save ? value : link.recovery?.childId || '',
      launchId: save ? link.launchId : String(value ?? '').trim(), preview: save ? link.preview : null,
    };
    pendingProvisionLink = activeLink;
    const current = () => !stopped && account === targetAccount && sessionRevision === targetRevision
      && pendingProvisionLink === activeLink;
    render();
    try {
      const data = await getPendingProvisionAttachmentsData(targetAccount, targetRevision, 'provision-description');
      if (!current()) return false;
      if (!save) {
        const preview = await data.previewLaunchLink(link.id, activeLink.launchId);
        if (!current()) return false;
        if (link.recovery && !preview.children.some(row => row.id === link.recovery.childId)) {
          throw new Error('A provisão deste vínculo mudou desde a confirmação. Confira os registros.');
        }
        pendingProvisionLink = { ...activeLink, preview, status: 'ready' };
      } else {
        const isOperation = entry => entry.id === link.id && entry.launchId === link.launchId && entry.childId === value;
        const result = await data.saveLaunchLink(link.preview, value, {
          rememberOperation: operation => {
            if (!current()) throw new Error('A sessão Microsoft foi encerrada.');
            pendingProvisionLinkStorage(targetAccount, entries => [...entries.filter(entry => !isOperation(entry)), operation], true);
          },
        });
        if (!current()) return false;
        if (result?.id !== link.id || !result.paidDate) throw new Error('A baixa não foi confirmada pelo SharePoint.');
        pendingProvisionLinkStorage(targetAccount, entries => entries.filter(entry => !isOperation(entry)));
        const snapshot = pendingProvisionSnapshot;
        const formatAmount = value => Number.isFinite(value)
          ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value) : null;
        const deferredRows = [...(snapshot.deferredRows || [])];
        const rows = snapshot.rows.flatMap(row => {
          if (String(row.id) !== link.id) return [row];
          if (result.parentPaid) return [];
          const cutoff = snapshot.openedManually ? provisionDayOffset(snapshot.today, 2) : pendingProvisionAutomaticCutoff(snapshot.today);
          const updated = { ...row, dueDate: result.dueDate, pendingChildIds: result.pendingChildIds,
            amountDueDisplay: formatAmount(result.amountDue), amountPaidDisplay: formatAmount(result.amountPaid) };
          if (!cutoff || result.dueDate <= cutoff) return [updated];
          deferredRows.push(updated);
          return [];
        });
        Object.assign(snapshot, { rows, deferredRows, count: rows.length,
          totalsUnavailable: rows.some(row => row.amountDueDisplay === null || row.total == null || row.total === '') });
        rememberPendingProvisionMenuDate([...rows, ...deferredRows]);
        pendingProvisionAttachmentStateRevision += 1;
        pendingProvisionLink = { ...activeLink, status: 'success', result };
      }
      render();
      return true;
    } catch (error) {
      if (!current()) return false;
      pendingProvisionLink = { ...activeLink, status: 'error',
        error: error?.message || 'Não foi possível confirmar o vínculo. Tente novamente.' };
      render();
      return false;
    }
  }

  async function settlePendingProvision(paymentId) {
    const id = String(paymentId || "").trim();
    const row = pendingProvisionSnapshot?.rows?.find(item => String(item?.id ?? "").trim() === id);
    if (!row || row.settlementBlocked === true) return false;
    const sourceKind = pendingProvisionSnapshot.sourceKind || row.sourceKind;
    return startProvisionSettlement(id, sourceKind);
  }

  async function startProvisionSettlement(id, sourceKind, { closeSourceReport } = {}) {
    if (!account || stopped || pendingProvisionDeletion || flowBusy() || pendingProvisionReminderOpen
      || pendingUploadBusy() || pendingProvisionSettlementPaymentId || !/^\d+$/.test(id)) return false;
    const state = store.getState();
    if (closeSourceReport && (state.activeFlow || state.draft?.trim())) return false;

    const targetAccount = account;
    const targetRevision = sessionRevision;
    pendingProvisionSettlementPaymentId = id;
    // Keep the visible conversation stable while the VM opens the selected payment.
    const { messages, activeFlow, completionNavigation, draft, attachments, pendingFiles } = state;
    pendingProvisionSettlementPresentation = { messages, activeFlow, completionNavigation, draft, attachments, pendingFiles };
    let progress;
    try {
      closeSourceReport?.();
      progress = beginLoadingTask(value => {
        pendingProvisionSettlementPresentation = {
          ...pendingProvisionSettlementPresentation, pendingProvisionSettlementProgress: value,
        };
        render();
      }, { isCurrent: () => !stopped && account === targetAccount && sessionRevision === targetRevision
        && pendingProvisionSettlementPaymentId === id });
      hidePendingProvisionsForSettlement();
      progress.prepared();
      let poll = currentAssistantPoll();
      if (!isScheduledPaymentSelection(poll, currentAssistantActiveFlow(), sourceKind)) {
        poll = await enterScheduledPaymentSelection(poll, targetAccount, targetRevision, sourceKind);
        if (!poll) return false;
      }

      let option = scheduledPaymentOption(poll, id, sourceKind);
      if (!option && closeSourceReport && latestDatabaseFilter([poll])?.key === 'provisao_para_baixa') {
        const searched = await sendSettlementReply(id, 'filter_query', targetAccount, targetRevision,
          undefined, undefined, { silent: true, preserveDraft: true, allowAttachmentTrayNavigation: true });
        if (!searched) return false;
        poll = currentAssistantPoll();
        if (isScheduledPaymentSelection(poll, currentAssistantActiveFlow(), sourceKind)) {
          option = scheduledPaymentOption(poll, id, sourceKind);
        }
      }
      if (!option) {
        hidePendingProvisionsForSettlement();
        setSessionError(new Error(`Não encontrei o pagamento ${id} na lista da VM. O fluxo continua disponível para seleção manual.`));
        return false;
      }
      progress.units(1, 2);
      hidePendingProvisionsForSettlement();
      const selected = await sendSettlementReply(
        String(option.label || option.title || id),
        String(option.reply || option.id || id),
        targetAccount,
        targetRevision,
        undefined, undefined, { allowAttachmentTrayNavigation: true },
      );
      if (!selected) return false;
      progress.acquired();
      const nextPoll = currentAssistantPoll();
      const review = nextPoll?.detail_table || nextPoll?.detailTable;
      const groupedReview = sourceKind === "provision-description"
        && review?.kind === "provision_settlement_review" && String(review.descriptionId) === id;
      if (!isSettlementQuantityQuestion(nextPoll) && !groupedReview) {
        setSessionError(new Error("A VM recebeu o pagamento selecionado, mas não apresentou a pergunta de quantidade esperada. Confira o fluxo antes de continuar."));
        return false;
      }
      progress.complete();
      return true;
    } finally {
      progress?.stop();
      if (account === targetAccount && sessionRevision === targetRevision) {
        pendingProvisionSettlementPaymentId = "";
        pendingProvisionSettlementPresentation = null;
        if (!stopped) render();
      }
    }
  }

  function togglePendingProvisionAttachments(paymentId) {
    if (!pendingProvisionSnapshot || pendingProvisionReminderOpen) return false;
    const id = String(paymentId || "").trim();
    if (!id || !pendingProvisionSnapshot.rows?.some(row => String(row.id ?? "").trim() === id)) return false;
    const entry = pendingProvisionAttachmentStates.get(id);
    if (!['available', 'empty'].includes(entry?.status)) return false;
    if (pendingUploadBusy()) return false;
    invalidatePendingPickers();
    pendingProvisionExpandedPaymentId = pendingProvisionExpandedPaymentId === id ? "" : id;
    render();
    return true;
  }

  function retryPendingProvisionAttachments(paymentId) {
    if (!pendingProvisionSnapshot || pendingProvisionReminderOpen) return false;
    const id = String(paymentId || "").trim();
    if (!id || pendingProvisionAttachmentStates.get(id)?.status !== "error") return false;
    const context = {
      targetAccount: account,
      targetRevision: sessionRevision,
      generation: pendingProvisionAttachmentGeneration,
      snapshot: pendingProvisionSnapshot,
    };
    void loadPendingProvisionAttachmentList(id, context);
    return true;
  }

  async function pendingProvisionAttachmentBlob(paymentId, attachment, targetAccount, targetRevision, options) {
    const data = await getPendingProvisionAttachmentsData(targetAccount, targetRevision, pendingAttachmentSource(paymentId));
    const payload = await data.downloadAttachment(paymentId, attachment.fileName, options);
    if (stopped || account !== targetAccount || sessionRevision !== targetRevision) return null;
    const mimeType = String(attachment.mimeType || "application/octet-stream");
    return payload instanceof Blob && payload.type === mimeType
      ? payload
      : new Blob([payload], { type: mimeType });
  }

  async function openPendingProvisionAttachment(paymentId, fileName) {
    if (!account || stopped || pendingProvisionReminderOpen) return false;
    const id = String(paymentId || "").trim();
    const name = String(fileName || "").trim();
    const entry = pendingProvisionAttachmentStates.get(id);
    const attachment = entry?.items?.find(item => item.fileName === name);
    if (!attachment) return false;
    const targetAccount = account;
    const targetRevision = sessionRevision;
    try {
      await showMedia(options => pendingProvisionAttachmentBlob(id, attachment, targetAccount, targetRevision, options), attachment.fileName);
      return true;
    } catch {
      if (!stopped && account === targetAccount) {
        setPendingProvisionAttachmentState(id, {
          ...entry,
          actionError: `Não foi possível abrir ${attachment.fileName}. Tente novamente.`,
        });
        render();
      }
      return false;
    }
  }

  async function sharePendingProvisionAttachment(paymentId, fileName) {
    if (!account || stopped || pendingProvisionReminderOpen || typeof native.exportMedia !== "function") return false;
    const id = String(paymentId || "").trim();
    const name = String(fileName || "").trim();
    const entry = pendingProvisionAttachmentStates.get(id);
    const attachment = entry?.items?.find(item => item.fileName === name);
    if (!attachment) return false;
    const targetAccount = account;
    const targetRevision = sessionRevision;
    try {
      const blob = await pendingProvisionAttachmentBlob(id, attachment, targetAccount, targetRevision);
      if (!blob || stopped || account !== targetAccount) return false;
      await native.exportMedia(blob, attachment.fileName);
      return true;
    } catch {
      if (!stopped && account === targetAccount) {
        setPendingProvisionAttachmentState(id, {
          ...entry,
          actionError: `Não foi possível encaminhar ${attachment.fileName}. Tente novamente.`,
        });
        render();
      }
      return false;
    }
  }

  function openRecovery() {
    recoveryAccountId = recovery && account?.homeAccountId || null;
    recoveryVerified = false;
    recoveryPreview = recoveryAccountId ? recovery.read(recoveryAccountId) : null;
    recoveryReference = recoveryPreview?.reference || null;
    olderReferences = recoveryPreview?.references || [];
    recoveryUncertain = false;
    draftEditRevision = 0;
  }

  function persistRecovery() {
    if (!recoveryAccountId || stopped) return;
    const state = store.getState();
    if (!recoveryVerified) {
      // Do not replace the saved preview with an empty/offline startup screen.
      if (draftEditRevision > 0) {
        const keepPreview = recoveryPreview?.draft && recoveryPreview.draft !== state.draft;
        const references = [recoveryReference, ...olderReferences].filter(Boolean);
        recovery.schedule(recoveryAccountId, {
          ...recoveryPreview, draft: state.draft,
          reference: keepPreview ? recoveryPreview : references[0] || null,
          references: keepPreview ? references : references.slice(1),
        });
      }
      return;
    }
    if (checkpointMessages !== state.messages) {
      checkpointMessages = state.messages;
      checkpointQuestion = currentQuestion(state.messages);
    }
    const resumableFlow = state.activeFlow && !isMenuFlow(state.activeFlow)
      ? state.activeFlow
      : null;
    const hasPendingFiles = state.pendingFiles.length > 0;
    const hasRecoveryContent = Boolean(
      resumableFlow
      || state.draft
      || state.activeText
      || hasPendingFiles
      || recoveryUncertain
      || recoveryReference
      || olderReferences.length
    );
    if (!hasRecoveryContent) {
      recovery.clear(recoveryAccountId);
      recoveryPreview = null;
      return;
    }
    recovery.schedule(recoveryAccountId, {
      activeFlow: resumableFlow, question: checkpointQuestion,
      draft: state.draft || state.activeText?.text || "",
      pendingNames: state.pendingFiles.map(item => item.file?.name || "arquivo"),
      uncertain: recoveryUncertain || Boolean(state.activeText) || state.pendingFiles.some(item => item.status === "sending"),
      reference: recoveryReference,
      references: olderReferences,
    });
  }

  function flushRecovery() {
    if (!recoveryAccountId || stopped) return;
    persistRecovery();
    if (recovery.flush() === false) {
      recoveryWarning = storageWarning;
      render();
    }
  }

  function reconcileRecovery(draftRevision, result = {}) {
    if (!recoveryAccountId || recoveryVerified) return;
    const saved = recoveryPreview;
    const state = store.getState();
    // A menu returned by the VM is already the current state and cannot be
    // resumed. Discard an older preview and its staged files instead of
    // promoting them to a recovery card every time the app opens.
    if (isMenuFlow(state.activeFlow) || isMenuResult(result)) {
      // Discard the previous form preview, but keep the authoritative tray
      // when the VM retained unsubmitted files for the next flow.
      cancelAttachmentReminder();
      if (hasCompletedSubmission(result)) store.syncAttachments([]);
      recoveryVerified = true;
      recoveryPreview = null;
      recoveryReference = null;
      olderReferences = [];
      persistRecovery();
      return;
    }
    const sameContext = Boolean(saved?.activeFlow?.contextId
      && saved.activeFlow.contextId === state.activeFlow?.contextId);
    recoveryVerified = true;
    if (saved) {
      const sameQuestion = Boolean(saved.question && saved.question === currentQuestion(state.messages));
      const restore = sameContext && sameQuestion && !state.activeFlow?.paused && !saved.uncertain && !state.draft
        && draftRevision === draftEditRevision;
      if (saved.draft && restore) store.setDraft(saved.draft);
      if ((!restore && saved.draft) || saved.uncertain || saved.pendingNames?.length) {
        if (recoveryReference && (saved.draft !== recoveryReference.draft
          || saved.activeFlow?.contextId !== recoveryReference.activeFlow?.contextId)) {
          olderReferences = [recoveryReference, ...olderReferences];
        }
        recoveryReference = { ...saved, reference: null, references: [] };
      }
    }
    recoveryPreview = state.activeFlow ? {
      activeFlow: state.activeFlow, question: "", draft: "", pendingNames: [], status: "current",
    } : null;
    persistRecovery();
  }

  function recoverDraft() {
    if (!recoveryVerified || !recoveryReference?.draft || store.getState().draft) return;
    cancelCompletionMenu();
    const draft = recoveryReference.draft;
    recoveryReference = olderReferences[0] || null;
    olderReferences = olderReferences.slice(1);
    recoveryPreview = null;
    store.setDraft(draft);
  }

  function reconcileSavedFlow(result, previousState) {
    const results = result.results || [];
    const state = store.getState();
    const completed = isMenuResult(result) || result.resetConversation === true || results.some(item => {
      const status = String(item?.status || "").trim().toLowerCase();
      return status === "completed" || status.endsWith("_completed");
    });
    if (completed) {
      cancelAttachmentReminder();
      recoveryPreview = null;
      recoveryReference = null;
      olderReferences = [];
      // A successful submission consumes the staged files. Do not keep an
      // attachment from the completed post in the tray after reopening.
      if (hasCompletedSubmission(result)) store.syncAttachments([]);
      return;
    }
    if (result.returned_to_main_menu === true) {
      // A confirmed menu exit is represented by the VM draft catalogue/menu;
      // do not put the just-decided flow back above that menu as a local card.
      // The VM has already either copied the staged media into the draft,
      // deleted it for a normal exit, or deliberately retained it for the
      // transfer action. Reconcile the authoritative snapshot immediately so
      // the next menu never renders a stale tray.
      store.syncAttachments(Array.isArray(result.attachments) ? result.attachments : []);
      cancelAttachmentReminder();
      if (recoveryAccountId) {
        recoveryPreview = null;
        recoveryReference = null;
        olderReferences = [];
      }
      return;
    }
    if (!recoveryAccountId) return;
    if (results.some(item => item.draft_saved === true) && state.draft && previousState.activeFlow) {
      if (recoveryReference) olderReferences = [recoveryReference, ...olderReferences];
      recoveryReference = {
        activeFlow: previousState.activeFlow, draft: state.draft,
        question: currentQuestion(previousState.messages),
        pendingNames: previousState.pendingFiles.map(item => item.file?.name || "arquivo"),
        uncertain: recoveryUncertain,
      };
      store.setDraft("");
    }
    if (results.some(item => item.draft_resumed === true) && !store.getState().draft
      && state.activeFlow?.contextId && !state.activeFlow.paused) {
      const references = [recoveryReference, ...olderReferences].filter(Boolean);
      const index = references.findIndex(item => item.draft && !item.uncertain
        && item.activeFlow?.contextId === state.activeFlow.contextId
        && item.question && item.question === currentQuestion(state.messages));
      if (index >= 0) {
        const [saved] = references.splice(index, 1);
        recoveryReference = references[0] || null;
        olderReferences = references.slice(1);
        store.setDraft(saved.draft);
      }
    }
  }

  function cancelCompletionMenu() {
    completionMenuRevision += 1;
    if (completionMenuTimer !== null) clearTimeout(completionMenuTimer);
    completionMenuTimer = null;
    attendanceCompletionCount = null;
  }

  function cancelResponseTransition() {
    if (responseTransitionProgress) clearOperationProgress(responseTransitionProgress);
    responseTransitionProgress = null;
    responseTransitionRevision += 1;
    if (responseTransitionTimer !== null) clearTimeout(responseTransitionTimer);
    responseTransitionTimer = null;
    responseTransitionWaiters.forEach(resolve => resolve(false));
    responseTransitionWaiters.clear();
  }

  function waitForResponseTransition() {
    if (responseTransitionTimer === null) return Promise.resolve(true);
    return new Promise(resolve => responseTransitionWaiters.add(resolve));
  }

  function isTransientSuccessMessage(message) {
    if (message?.type !== "text") return false;
    const text = String(message.text || "").trim().toLocaleLowerCase("pt-BR");
    if (!text || /(?:erro|falha|não foi|nao foi|impossível|impossivel|não pôde|nao pode)/i.test(text)) return false;
    return /(?:anexo|arquivo|foto|pdf|tarefa|lançamento|lancamento|documento)/i.test(text)
      && /(?:recebid|enviad|adicionad|registrad|processad|salv|confirmad|sucesso)/i.test(text);
  }

  function stagedResponse(result) {
    if (result?.resetConversation === true || !Array.isArray(result?.messages) || result.messages.length < 2) return null;
    const [first, ...next] = result.messages;
    if (!isTransientSuccessMessage(first) || !next.length) return null;
    return { immediate: { ...result, messages: [first] }, nextMessages: next };
  }

  function scheduleResponseTransition(nextMessages) {
    cancelResponseTransition();
    // The response was acquired; only its next presentation remains.
    const progress = responseTransitionProgress = beginOperationProgress();
    progress.task.acquired();
    const revision = responseTransitionRevision;
    const transitionAccount = account;
    responseTransitionTimer = setTimeout(() => {
      responseTransitionTimer = null;
      if (stopped || account !== transitionAccount || revision !== responseTransitionRevision) {
        clearOperationProgress(progress);
        if (responseTransitionProgress === progress) responseTransitionProgress = null;
        responseTransitionWaiters.forEach(resolve => resolve(false));
        responseTransitionWaiters.clear();
        return;
      }
      attachmentRevision += 1;
      const replaced = store.replaceCurrentResponse(nextMessages);
      if (replaced) progress.task.complete();
      clearOperationProgress(progress);
      if (responseTransitionProgress === progress) responseTransitionProgress = null;
      if (replaced) rememberCurrentAssistantPoll({}, nextMessages);
      hydrateMediaPreviews();
      responseTransitionWaiters.forEach(resolve => resolve(replaced));
      responseTransitionWaiters.clear();
    }, 1000);
    render();
  }

  function scheduleCompletionMenu(result) {
    const completionId = result.deferredMenu?.completionId;
    const delaySeconds = result.deferredMenu?.delaySeconds;
    if (!account || stopped || typeof client.getCompletionMenu !== "function"
      || typeof completionId !== "string" || !completionId.trim()
      || !Number.isFinite(delaySeconds) || delaySeconds < 0 || delaySeconds > 60) return;
    cancelCompletionMenu();
    const revision = completionMenuRevision;
    const menuAccount = account;
    const count = result.results?.find(item => item.status === "pending_attendance_completed")?.attendance_submitted_count;
    const showAttendanceCompletion = Number.isSafeInteger(count) && count > 0;
    if (showAttendanceCompletion) attendanceCompletionCount = count;
    const stillCurrent = () => !stopped && account === menuAccount
      && revision === completionMenuRevision && !flowBusy() && !store.getState().draft.trim();
    completionMenuTimer = setTimeout(async () => {
      completionMenuTimer = null;
      if (showAttendanceCompletion) {
        attendanceCompletionCount = null;
        render();
      }
      if (!stillCurrent()) return;
      try {
        const menu = await client.getCompletionMenu(completionId);
        if (!stillCurrent() || menu.results?.some(item => item.status === "obsolete")) return;
        if (!menu.results?.some(item => item.status === "sent") || !menu.messages?.length) {
          throw new Error("A VM não devolveu o menu principal.");
        }
        attachmentRevision += 1;
        store.ingestRemoteMessages(menu.messages, { ...menu, resetConversation: true });
        rememberCurrentAssistantPoll({ ...menu, resetConversation: true }, menu.messages);
        cancelAttachmentReminder();
        hydrateMediaPreviews();
      } catch {
        if (stillCurrent()) setSessionError(new Error(showAttendanceCompletion
          ? "As presenças foram submetidas, mas não foi possível carregar o menu principal. Toque em Retomar conversa."
          : "O cadastro continua confirmado, mas não foi possível carregar o menu principal. Toque em Retomar conversa."));
      }
    }, showAttendanceCompletion ? 1500 : delaySeconds * 1000);
    if (showAttendanceCompletion) render();
  }

  function flowBusy({ allowUncertainRecovery = false } = {}) {
    const state = store.getState();
    return resuming || attachmentActionBusy || verifyingTextAttachments
      || Boolean(attachmentUploadProgress) || responseTransitionTimer !== null
      || Boolean(state.activeText) || state.pendingFiles.some(item => item.status === "sending")
      || (!allowUncertainRecovery && (recoveryUncertain || microsoftRenewalRevision === sessionRevision));
  }

  function needsConversationRecovery() {
    return recoveryUncertain || microsoftRenewalRevision === sessionRevision || Boolean(recoveryAccountId && !recoveryVerified);
  }

  function cancelDatabaseFilter({ resetLast = false } = {}) {
    if (databaseFilterTimer !== null) clearTimeout(databaseFilterTimer);
    databaseFilterTimer = null;
    databaseFilterRevision += 1;
    if (resetLast) {
      lastDatabaseFilter = { key: "", query: "" };
      databaseFilterRequestedKey = "";
    }
  }

  function scheduleDatabaseFilter(command = {}) {
    const context = latestDatabaseFilter(store.getState().messages);
    if (!context || context.key !== String(command.filterKey || "")) return false;
    if (databaseFilterTimer !== null) clearTimeout(databaseFilterTimer);
    const revision = ++databaseFilterRevision;
    const query = String(command.value || "").trim();
    if (query && query.split(/\s+/u).length > 2 && !supportsFullNameDatabaseFilter(context.message)) {
      databaseFilterTimer = null;
      return false;
    }
    const run = async () => {
      databaseFilterTimer = null;
      const current = latestDatabaseFilter(store.getState().messages);
      if (stopped || revision !== databaseFilterRevision || !current || current.key !== context.key) return;
      if (flowBusy()) {
        databaseFilterTimer = setTimeout(run, 50);
        databaseFilterTimer?.unref?.();
        return;
      }
      if (lastDatabaseFilter.key === context.key && lastDatabaseFilter.query === query) return;
      if (!query && databaseFilterRequestedKey !== context.key) return;
      if (query) databaseFilterRequestedKey = context.key;
      const sent = await sendText(
        query || "Limpar filtro",
        query ? "filter_query" : "filter_clear",
        { silent: true, preserveDraft: true },
      );
      // This response changed the catalog even if the user has since typed again.
      // Deduplicate against the applied query, not an older completed draft.
      if (sent) {
        lastDatabaseFilter = { key: context.key, query };
      }
    };
    databaseFilterTimer = setTimeout(run, Math.max(0, Number(databaseFilterDebounceMs) || 0));
    databaseFilterTimer?.unref?.();
    return true;
  }

  function discardExpiredTemporaryAttachment() {
    const state = store.getState();
    const message = [...(state.messages || [])].reverse().find(item => {
      const text = [item?.question, item?.prompt, item?.text, item?.caption].filter(Boolean).join(" ");
      const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
      return /anexo\s+temporario\s+nao\s+esta\s+mais\s+disponivel/.test(normalized)
        && /dados\s+do\s+formulario\s+foram\s+preservados/.test(normalized)
        && /reenvie\s+o\s+arquivo/.test(normalized);
    });
    if (!message) return false;
    const rawText = [message.question, message.prompt, message.text, message.caption]
      .filter(Boolean)
      .join(" ");
    const fileName = rawText.match(/reenvie\s+o\s+arquivo\s*:\s*([\s\S]+)$/i)?.[1]?.trim();
    const normalizeFileName = value => String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLocaleLowerCase("pt-BR");
    const normalizedFileName = normalizeFileName(fileName);
    const target = state.attachments.find(item => normalizeFileName(item.fileName) === normalizedFileName)
      || (state.attachments.length === 1 ? state.attachments[0] : null);
    return target ? store.removeAttachment(target.id) : false;
  }

  function pendingAttachmentGuard() {
    const pending = store.getState().pendingFiles;
    if (!pending.length) return null;
    const failed = pending.filter(item => item.status === "failed");
    if (failed.length) {
      const names = failed.map(item => item.file?.name || "arquivo").join(", ");
      return `Há anexo(s) que não foram confirmados pela VM (${names}). Tente novamente ou remova-os antes de enviar o formulário.`;
    }
    return "Aguarde a confirmação de todos os anexos antes de enviar o formulário.";
  }

  function verifyAttachmentSnapshotBeforeSubmit() {
    const current = store.getState().attachments;
    if (!current.length || typeof client.getAttachments !== "function") return true;
    return Promise.resolve().then(async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const remote = await client.getAttachments();
        if (!Array.isArray(remote)) throw new Error("A VM não devolveu a confirmação dos anexos.");
        const available = remote.filter(item => item?.id && item?.mediaUrl);
        const remoteIds = new Set(available.map(item => String(item.id)));
        const retained = current.filter(item => item?.id && remoteIds.has(String(item.id)));
        const unmatched = current.filter(item => item?.id && !remoteIds.has(String(item.id)));
        const usedIds = new Set(retained.map(item => String(item.id)));
        const sameFile = (left, right) => Boolean(left?.fileName)
          && left.fileName === right.fileName && left.mimeType === right.mimeType
          && Number(left.size) === Number(right.size)
          && (left.existing === true) === (right.existing === true)
          && (left.readOnly === true) === (right.readOnly === true);
        const missing = unmatched.filter(item => {
          // The VM changes public IDs with the flow revision. Accept a renewed
          // ID only for an unambiguous file confirmed by the current snapshot.
          const matches = available.filter(candidate => !usedIds.has(String(candidate.id)) && sameFile(item, candidate));
          if (matches.length !== 1 || unmatched.filter(candidate => sameFile(item, candidate)).length !== 1) return true;
          usedIds.add(String(matches[0].id));
          return false;
        });
        if (!missing.length) {
          // Atualiza URLs/metadados somente depois de confirmar a coleção
          // inteira. Uma resposta transitória vazia não pode apagar a galeria
          // local nem esconder os arquivos que o usuário acabou de enviar.
          store.syncAttachments(remote);
          return true;
        }
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error(
        "A VM não confirmou todos os anexos deste fluxo. A postagem foi bloqueada; os arquivos foram mantidos para uma nova tentativa.",
      );
    }).catch(error => {
      setSessionError(error, "Não foi possível confirmar os anexos antes da postagem.");
      return false;
    });
  }

  function withConfirmedAttendanceAdjustments(report, day, { acknowledge = false } = {}) {
    if (!report || report.date !== day || !Array.isArray(report.rows)) return report;
    let rows = report.rows;
    const keyFor = row => String(row?.ID_PESSOA_RHID || "").trim()
      ? `rhid:${String(row.ID_PESSOA_RHID).trim()}` : `id:${String(row?.Id || "").trim()}`;
    const deleted = attendanceRhidDeletedRevisions.get(day);
    if (deleted?.size) {
      // SharePoint's adjustment IDs increase with each revision. A delayed
      // read can contain the withdrawn revision or one it had superseded.
      rows = rows.map(row => {
        const adjustments = Object.entries(row?.ADMIN_AJUSTES || {});
        const personKey = keyFor(row);
        const active = adjustments.filter(([slot, value]) => {
          const revision = Number(value?.id);
          const withdrawnThrough = deleted.get(JSON.stringify([personKey, slot]));
          return !(revision > 0 && revision <= withdrawnThrough);
        });
        return active.length === adjustments.length ? row : { ...row, ADMIN_AJUSTES: Object.fromEntries(active) };
      });
    }
    for (const [key, saved] of attendanceRhidConfirmedAdjustments) {
      if (saved.date !== day) continue;
      // A real administrative value acknowledges or supersedes our temporary
      // overlay. A lagging collection with no adjustment does neither.
      if (acknowledge && rows.some(row => keyFor(row) === saved.personKey
        && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(row?.ADMIN_AJUSTES?.[saved.slot]?.time || "")))) {
        attendanceRhidConfirmedAdjustments.delete(key);
        continue;
      }
      rows = rows.map(row => keyFor(row) === saved.personKey
        ? { ...row, ADMIN_AJUSTES: { ...row.ADMIN_AJUSTES, [saved.slot]: saved.adjustment } } : row);
    }
    return rows === report.rows ? report : { ...report, rows };
  }

  function clearAttendanceRhidBadges(day = "", { preserveConfirmed = false } = {}) {
    if (attendanceRhidBadgeTimer !== null) clearTimeout(attendanceRhidBadgeTimer);
    attendanceRhidBadgeTimer = null;
    attendanceRhidBadgeNextRefresh = 0;
    if (day) attendanceRhidBadgeReports.delete(day);
    else {
      attendanceRhidBadgeReports.clear();
      if (!preserveConfirmed) {
        attendanceRhidConfirmedAdjustments.clear();
        attendanceRhidDeletedRevisions.clear();
        attendanceRhidBadgeOwner = null;
        attendanceRhidBadgeRevision = -1;
      }
    }
  }

  function attendanceRhidBadgeReport(day) {
    let entry = attendanceRhidBadgeReports.get(day);
    if (entry && (entry.status === "loading" || entry.expiresAt > Date.now())) return entry;
    const owner = account, revision = sessionRevision;
    entry = { status: "loading", report: null, expiresAt: Infinity };
    attendanceRhidBadgeReports.set(day, entry);
    const current = () => !stopped && sessionStatus === "authenticated" && account === owner && sessionRevision === revision
      && attendanceRhidBadgeReports.get(day) === entry;
    // Start outside render. One request per day serves every visible supplier;
    // checkbox/filter changes can never create parallel requests for that day.
    Promise.resolve().then(() => {
      if (!current()) return null;
      return withTimeout(client.getRhidAttendanceReport(day, { includeRegistration: true }), rhidReportTimeoutMs,
        "Não foi possível consultar o RHID nesta data.");
    }).then(report => {
      if (!current()) return;
      entry.report = withConfirmedAttendanceAdjustments(report, day, { acknowledge: true });
      entry.status = "ready";
      entry.expiresAt = Date.now() + 60_000;
      render();
    }).catch(() => {
      if (!current()) return;
      entry.status = "unavailable";
      entry.expiresAt = Date.now() + 30_000;
      render();
    });
    return entry;
  }

  function decorateAttendanceRhidBadges(state, messages) {
    if (!account || stopped || sessionStatus !== "authenticated") {
      clearAttendanceRhidBadges();
      return messages;
    }
    if (attendanceRhidBadgeOwner !== account || attendanceRhidBadgeRevision !== sessionRevision) {
      clearAttendanceRhidBadges();
      attendanceRhidBadgeOwner = account;
      attendanceRhidBadgeRevision = sessionRevision;
    }
    const activePoll = latestAssistantPoll(messages);
    if (!attendanceRhidPollEligible(activePoll)) {
      if (attendanceRhidBadgeTimer !== null) clearTimeout(attendanceRhidBadgeTimer);
      attendanceRhidBadgeTimer = null;
      attendanceRhidBadgeNextRefresh = 0;
      return messages;
    }
    let nextRefresh = Infinity;
    let changed = false;
    const options = activePoll.options.map(option => {
      const context = attendanceRhidOptionContext(option, activePoll);
      if (!context) return option;
      changed = true;
      let rhidBadge;
      if (!context.date || typeof client.getRhidAttendanceReport !== "function") {
        rhidBadge = buildAttendanceRhidBadge(context, null);
      } else {
        const entry = attendanceRhidBadgeReport(context.date);
        nextRefresh = Math.min(nextRefresh, entry.expiresAt);
        rhidBadge = entry.status === "loading"
          ? { status: "loading", label: "CONSULTANDO RHID", date: context.date,
            description: "Consultando o ponto deste fornecedor na data da presença." }
          : buildAttendanceRhidBadge(context, entry.status === "ready" ? entry.report : null);
      }
      return { ...option, rhidBadge };
    });
    if (attendanceRhidBadgeNextRefresh !== nextRefresh) {
      if (attendanceRhidBadgeTimer !== null) clearTimeout(attendanceRhidBadgeTimer);
      attendanceRhidBadgeTimer = null;
      attendanceRhidBadgeNextRefresh = nextRefresh;
      if (Number.isFinite(nextRefresh)) {
        attendanceRhidBadgeTimer = setTimeout(() => {
          attendanceRhidBadgeTimer = null;
          attendanceRhidBadgeNextRefresh = 0;
          if (!stopped && account) render();
        }, Math.max(1, nextRefresh - Date.now()));
        attendanceRhidBadgeTimer?.unref?.();
      }
    }
    if (!changed) return messages;
    const decorated = messages.slice();
    decorated[decorated.lastIndexOf(activePoll)] = { ...activePoll, options };
    return decorated;
  }

  function clearDiaryFieldVisits() {
    diaryFieldVisitContext?.abort.abort();
    diaryFieldVisitContext = null;
  }

  function decorateDiaryFieldVisits(state, messages) {
    const poll = latestAssistantPoll(messages);
    const selectedDiaryId = selectedDiaryTypeVisitId(poll, state.activeFlow);
    const diaryIds = isPendingConstructionDiaryPicker(poll, state.activeFlow)
      ? [...new Set((poll?.options || []).map(diaryFieldVisitOptionId).filter(Boolean))]
      : selectedDiaryId ? [selectedDiaryId] : [];
    if (!account || stopped || sessionStatus !== 'authenticated' || !diaryIds.length) {
      clearDiaryFieldVisits(); return messages;
    }
    const selectionKey = JSON.stringify([state.activeFlow?.contextId, diaryIds]);
    if (diaryFieldVisitContext?.poll !== poll || diaryFieldVisitContext.selectionKey !== selectionKey || diaryFieldVisitContext.account !== account
      || diaryFieldVisitContext.revision !== sessionRevision) {
      clearDiaryFieldVisits();
      const context = { poll, selectionKey, account, revision: sessionRevision, abort: new AbortController(), visits: new Set(), loading: true, error: false };
      diaryFieldVisitContext = context;
      const current = () => !stopped && diaryFieldVisitContext === context && account === context.account && sessionRevision === context.revision;
      const request = Promise.resolve().then(async () => {
        if (!current()) return;
        const data = await diaryFieldVisitDataFactory({ tokenProvider: async scopes => {
          if (!current() || context.abort.signal.aborted) throw new Error('A sessão do diário foi encerrada.');
          const token = await auth.getToken(scopes);
          if (!current() || context.abort.signal.aborted) throw new Error('A sessão do diário foi encerrada.');
          return token;
        } });
        if (!current() || context.abort.signal.aborted) return;
        return data.load({ diaryIds, signal: context.abort.signal });
      });
      void withTimeout(request, 8_000, 'Consulta de visitas indisponível.').then(visits => {
        if (!current() || context.abort.signal.aborted) return;
        if (!Array.isArray(visits) || visits.some(id => !diaryIds.includes(String(id)))) throw new Error('IDs de visitas inconsistentes.');
        context.visits = new Set(visits.map(String));
      }).catch(() => {
        if (current()) { context.error = true; context.abort.abort(); }
      }).finally(() => {
        if (current()) { context.loading = false; render(); }
      });
    }
    const context = diaryFieldVisitContext;
    const decorated = messages.slice();
    decorated[decorated.lastIndexOf(poll)] = { ...poll,
      options: (poll.options || []).map(option => ({ ...option, diaryFieldVisit: selectedDiaryId
        ? context.visits.has(selectedDiaryId) && isInLocoDiaryOption(option)
        : context.visits.has(diaryFieldVisitOptionId(option)) })),
      diaryFieldVisitsLoading: context.loading, diaryFieldVisitsError: context.error,
    };
    return decorated;
  }

  function render() {
    provisionSettlementParent.sync();
    queueMicrotask(() => { void ddaAutoReminder.drain(); });
    if ((!needsConversationRecovery() && !flowBusy()) || stopped || !account) {
      const waiters = [...idleWaiters];
      idleWaiters.clear();
      waiters.forEach(resolve => resolve());
    }
    const state = store.getState();
    const rhidPreviewDate = rhidDecemberPreviewDate(account);
    syncWeeklyRechargeReminders(state);
    syncWeeklyPayslipMenu(state);
    syncDemandsMenu(state);
    const currentDiaryPoll = latestAssistantPoll(state.messages);
    const diaryActivityPrompt = /^construction_diary_(?:create|fill)$/.test(String(state.activeFlow?.id || ""))
      && /atividades\s+executadas/i.test(String(currentDiaryPoll?.question || currentDiaryPoll?.prompt || ""));
    const activeDiaryPoll = diaryActivityPrompt && account && !stopped ? currentDiaryPoll : null;
    const diaryReferenceValue = label => {
      const matches = (state.activeFlow?.rows || []).filter(row => normalizedSettlementText(row?.label) === label);
      return matches.length === 1 ? String(matches[0].value || '').trim() : '';
    };
    const diaryReference = { diaryDate: diaryReferenceValue('DATA'), branch: diaryReferenceValue('FILIAL') };
    const diaryContext = activeDiaryPoll ? JSON.stringify([sessionRevision, state.activeFlow?.contextId, diaryReferenceValue('ID'), diaryReference]) : '';
    if (activeDiaryPoll !== recentDiaryPoll || diaryContext !== recentDiaryContext || (activeDiaryPoll && account !== recentDiaryAccount)) {
      recentDiaryActivitiesAbort?.abort();
      recentDiaryActivitiesAbort = null;
      recentDiaryActivitiesRequest = null;
      recentDiaryPoll = activeDiaryPoll;
      recentDiaryAccount = activeDiaryPoll ? account : null;
      recentDiaryContext = diaryContext;
      recentDiaryActivities = [];
      recentDiaryActivitiesLoading = Boolean(activeDiaryPoll);
      recentDiaryActivitiesError = false;
    }
    // Keep the checked batch visually stable while the VM records each item.
    const nextEpiSelectionIds = epiFinalizeProgress
      ? epiFinalizeProgress.products.map(product => String(product.id))
      : [...epiSelectedProducts.keys()];
    const nextEpiSelectionIdsSignature = JSON.stringify(nextEpiSelectionIds);
    if (nextEpiSelectionIdsSignature !== epiSelectionIdsSignature) {
      epiSelectionIds = nextEpiSelectionIds;
      epiSelectionIdsSignature = nextEpiSelectionIdsSignature;
    }
    let renderMessages = state.messages;
    if (documentSigningFlow(state.activeFlow) && Array.isArray(state.messages)) {
      const activePoll = latestAssistantPoll(state.messages);
      if (documentProductPollKind(activePoll) === "epi") {
        if (epiRenderSourceMessages !== state.messages
          || epiRenderSourcePoll !== activePoll
          || epiRenderSelectionSignature !== epiSelectionIdsSignature) {
          const activePollIndex = state.messages.lastIndexOf(activePoll);
          renderMessages = state.messages.slice();
          if (activePollIndex >= 0) {
            renderMessages[activePollIndex] = { ...activePoll, epiSelectedProductIds: epiSelectionIds };
          }
          epiRenderSourceMessages = state.messages;
          epiRenderSourcePoll = activePoll;
          epiRenderSelectionSignature = epiSelectionIdsSignature;
          epiRenderMessages = renderMessages;
        } else {
          renderMessages = epiRenderMessages;
        }
      }
    }
    renderMessages = decorateAttendanceRhidBadges(state, renderMessages);
    renderMessages = decorateDiaryFieldVisits(state, renderMessages);
    if (activeDiaryPoll) {
      const poll = latestAssistantPoll(renderMessages);
      if (poll) {
        renderMessages = renderMessages.slice();
        renderMessages[renderMessages.lastIndexOf(poll)] = {
          ...poll, recentDiaryActivities, recentDiaryActivitiesLoading, recentDiaryActivitiesError,
        };
      }
    }
    const signaturePlacement = syncSignaturePlacement();
    renderedDdaMenuAlert = ddaMenuHasAlert();
    view.render({
      ...state,
      ddaMenuAlert: renderedDdaMenuAlert,
      sicoobMenuAlert,
      pendingProvisionMenuAlert: Boolean(pendingProvisionMenuDueDate && pendingProvisionMenuDueDate < provisionDateKey()),
      taxGuidesMenuAlert,
      contractorMenuAlert,
      weeklyRechargeReminders: {
        Swile: weeklyRechargeReminders?.Swile?.visible === true,
        Trancid: weeklyRechargeReminders?.Trancid?.visible === true,
      },
      weeklyPayslipPendingCount: weeklyPayslipMenu?.count,
      openTaskCount: demandsMenu?.count,
      rhidMonthlySigning: rhidSigningState,
      rhidMonthlyPreview: rhidPreviewDate,
      rhidMascot: rhidMascot ? { ...rhidMascot, days: visibleRhidMascotDays(rhidMascot),
        monthlyIdentityError: rhidMascot.monthlySupplier && rhidMascot.monthlyIndex.get(rhidMascot.monthlySupplier.key) === null,
      } : null,
      attendanceCompletionCount,
      diaryAttachmentProgress,
      attachmentUploadProgress,
      operationProgress,
      ...(renderMessages !== state.messages ? { messages: renderMessages } : {}),
      ...pendingProvisionSettlementPresentation,
      epiSelectedProductIds: epiSelectionIds,
      account,
      sessionStatus,
      resuming,
      responseTransitionPending: responseTransitionTimer !== null,
      recoveryPreview,
      recoveryReference,
      recoveryReferenceCount: (recoveryReference ? 1 : 0) + olderReferences.length,
      recoveryWarning,
      recoveryBlocked: microsoftRenewalRevision === sessionRevision || Boolean(recoveryAccountId && !recoveryVerified),
      recoveryUncertain,
      pendingProvisions: pendingProvisionSnapshot,
      pendingProvisionSync,
      pendingProvisionOpening: Boolean(account && pendingProvisionOpenRequest),
      pendingNotes: ddaAutoReminder.pending && !pendingNoteLaunchOrderId ? null : pendingNotesSnapshot,
      pendingConstructionDiaries: pendingProvisionSnapshot || (ddaAutoReminder.pending && !pendingConstructionDiaryFillingId) || !pendingConstructionDiaryTime()
        ? null : pendingConstructionDiarySnapshot,
      pendingConstructionDiaryFillingId,
      pendingConstructionDiaryError,
      pendingNoteLaunchOrderId,
      pendingNoteLaunchFailed,
      pendingProvisionReminderOpen,
      pendingProvisionReminderError,
      pendingProvisionAttachments: pendingProvisionAttachmentStateForView(),
      pendingProvisionAttachmentRevision: pendingProvisionAttachmentStateRevision,
      pendingProvisionExpandedPaymentId,
      pendingProvisionSettlementPaymentId,
      pendingProvisionDateEditPaymentId,
      pendingProvisionDateEditValue,
      pendingProvisionDateEditError,
      pendingProvisionDateEditBusy,
      pendingProvisionDeletion,
      pendingProvisionLink,
      pendingProvisionLinkRecoveries: pendingProvisionSnapshot ? pendingProvisionLinkStorage(account) : null,
      pendingProvisionUploads: pendingProvisionUploadsForView(),
      pendingProvisionUploadsRevision,
      signaturePlacement,
      error: resuming || pendingProvisionSettlementPresentation ? null : sessionError || state.error,
    });
    if (activeDiaryPoll && recentDiaryActivitiesLoading && !recentDiaryActivitiesRequest) {
      const controller = new AbortController();
      const requestAccount = account;
      const requestRevision = sessionRevision;
      const requestPoll = activeDiaryPoll;
      const requestContext = diaryContext;
      recentDiaryActivitiesAbort = controller;
      const current = () => !stopped && account === requestAccount && sessionRevision === requestRevision
        && recentDiaryPoll === requestPoll && recentDiaryContext === requestContext && !controller.signal.aborted;
      const request = (async () => {
        try {
          const data = await recentDiaryActivitiesDataFactory({ tokenProvider: async scopes => {
            try { return await auth.getToken(scopes); }
            catch (error) {
              if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
              await auth.authorize(scopes);
              if (!current()) throw new Error("A sessão do diário foi encerrada.");
              return auth.getToken(scopes);
            }
          } });
          if (!current()) return;
          const activities = await data.load({ ...diaryReference, signal: controller.signal });
          if (!current()) return;
          recentDiaryActivities = Array.isArray(activities) ? activities : [];
          recentDiaryActivitiesError = false;
        } catch {
          if (!current()) return;
          recentDiaryActivities = [];
          recentDiaryActivitiesError = true;
        } finally {
          if (current()) {
            recentDiaryActivitiesLoading = false;
            recentDiaryActivitiesRequest = null;
            recentDiaryActivitiesAbort = null;
            render();
          }
        }
      })();
      recentDiaryActivitiesRequest = request;
    }
  }

  function withoutDeletedAttendance(poll, deletedIds) {
    if (!deletedIds?.size || !Array.isArray(poll?.options) || !isPendingAttendancePoll(poll)) return poll;
    const keep = option => !deletedIds.has(attendanceRhidOptionContext(option, poll)?.presenceId);
    const options = poll.options.filter(keep);
    const previousAllOptions = Array.isArray(poll.presenceDateAllOptions) ? poll.presenceDateAllOptions : null;
    const allOptions = previousAllOptions?.filter(keep);
    if (options.length === poll.options.length && allOptions?.length === previousAllOptions?.length) return poll;
    const date = attendanceValidationDate(poll);
    const empty = date && !options.some(option => attendanceRhidOptionContext(option, poll));
    return { ...poll, options, presenceDateKey: date,
      ...(allOptions ? { presenceDateAllOptions: allOptions } : {}),
      ...(empty ? { presenceDateSummary: { date, count: 0 } } : {}),
    };
  }

  function preparePresenceResult(result) {
    const scoped = scopePresenceResult(result, lastPresenceValidationDate);
    const source = attendanceIrregularitySource;
    const isLegacyTransferPrompt = message => message?.options?.some(option =>
      /^portal_transfer_/.test(String(option.reply || option.id || "")));
    return {
      ...scoped,
      legacyTransferPrompt: scoped.messages?.some(isLegacyTransferPrompt),
      messages: (scoped.messages || []).map(message => isLegacyTransferPrompt(message)
        ? { type: "poll", question: "RETORNAR AO MENU PRINCIPAL",
          options: [{ id: "navigation_main_menu", label: "IR PARA O MENU" }] }
        : source?.deletedIds.size && source.owner === account && source.revision === sessionRevision
          ? withoutDeletedAttendance(message, source.deletedIds) : message),
    };
  }

  function setSessionError(error, fallback) {
    sessionError = errorMessage(error, fallback);
    try { onDiagnosticError?.(error, sessionError); } catch { /* Reporting must not interfere with displaying the error. */ }
    render();
  }

  async function powerBiAccessToken() {
    try {
      return await auth.getToken(POWERBI_SCOPES);
    } catch (error) {
      if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
      await auth.authorize(POWERBI_SCOPES, { resumeAction: POWERBI_DASHBOARD_REPLY_ID });
      return auth.getToken(POWERBI_SCOPES);
    }
  }

  function returnToMainMenu() {
    if (!account || stopped || flowBusy()) return false;
    cancelMascotOrientationTransition();
    const flow = store.getState().activeFlow;
    // Leaving a form never authorizes deletion of its unsubmitted files.
    if (!pendingAutomaticExit) {
      pendingHomeExit = { account, sessionRevision, flowId: String(flow?.id || ""), contextId: String(flow?.contextId || "") };
    }
    const revision = sessionRevision;
    const returning = sendText("", PORTAL_MAIN_MENU_CONFIRM_ID, {
      autoDiscardExit: true, requireMenuResult: true, preservePendingFiles: true,
    });
    void returning.then(sent => {
      if (sent && revision === sessionRevision) {
        void refreshPendingProvisionSnapshot({ alertOnly: true });
        refreshDdaMenuAlert();
        refreshSicoobMenuAlert();
        void refreshTaxGuidesMenuAlert();
        void refreshContractorMenuAlert();
      }
    }).catch(() => {});
    return returning;
  }

  function unsubmittedUserAttachments(items = []) {
    return items.filter(item => item?.existing !== true && item?.readOnly !== true && item?.origin !== "existing");
  }

  function reconcilePendingAutomaticExit(result) {
    if (!pendingAutomaticExit) return;
    const flow = result?.activeFlow;
    const poll = latestAssistantPoll(result?.messages);
    const discard = (poll?.options || []).find(option =>
      String(option?.reply || option?.id || "").trim() === pendingAutomaticExit.replyId);
    if (pendingAutomaticExit.account !== account
      || pendingAutomaticExit.sessionRevision !== sessionRevision
      || !isDraftExitConfirmation(poll)
      || !discard
      || String(flow?.id || "") !== pendingAutomaticExit.flowId
      || String(flow?.contextId || "") !== pendingAutomaticExit.contextId) {
      pendingAutomaticExit = null;
      return;
    }
    pendingAutomaticExit.label = String(discard.label || pendingAutomaticExit.label);
  }

  function recoverHomeExitIntent(result) {
    if (!pendingHomeExit || pendingAutomaticExit || pendingHomeExit.account !== account
      || pendingHomeExit.sessionRevision !== sessionRevision) return;
    const flow = result?.activeFlow;
    if (String(flow?.id || "") !== pendingHomeExit.flowId
      || String(flow?.contextId || "") !== pendingHomeExit.contextId) return;
    const replyId = "portal_draft_exit_discard";
    const options = (latestAssistantPoll(result?.messages)?.options || []).filter(option =>
      String(option?.reply || option?.id || "").trim() === replyId);
    if (options.length !== 1) return;
    pendingAutomaticExit = { ...pendingHomeExit, replyId, label: String(options[0].label || "SIM, ABANDONAR"), preservePendingFiles: false };
  }

  async function openPowerBiDashboard() {
    const dashboardAccount = account;
    if (!dashboardAccount || stopped) return false;
    disposeSupplierPayrollReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    try {
      const accessToken = await powerBiAccessToken();
      if (stopped || account !== dashboardAccount) return false;
      return await (view.openPowerBiDashboard?.({
        accessToken,
        onHome: returnToMainMenu,
        getAccessToken: async () => {
          if (stopped || account !== dashboardAccount) throw new Error("A sessão do Power BI foi encerrada.");
          return powerBiAccessToken();
        },
      }) ?? false);
    } catch (error) {
      if (!stopped && account === dashboardAccount) {
        setSessionError(error, "Não foi possível abrir o Power BI. Verifique a permissão Microsoft Report.Read.All e o acesso da conta ao relatório.");
      }
      return false;
    }
  }

  function updateEpiProductSelection({ productId, selected } = {}) {
    if (epiFinalizeProgress) {
      render();
      return false;
    }
    const state = store.getState();
    syncEpiDeliverySnapshot(state.activeFlow);
    const poll = latestAssistantPoll(state.messages);
    if (!documentSigningFlow(state.activeFlow) || documentProductPollKind(poll) !== "epi") return false;
    const option = poll.options.find(item => String(item?.id || item?.reply || "") === String(productId || ""));
    if (!option) return false;
    const product = epiProductDetails(option);
    const key = epiDescriptionKey(product.description);
    if (!product.id || !key) return false;

    if (selected) {
      if (epiCommittedItemKeys().has(key)) {
        setSessionError(new Error("Este EPI já foi incluído; o PDF não aceita descrições repetidas."));
        return false;
      }
      if ([...epiSelectedProducts.values()].some(item => (
        item.id !== product.id && epiDescriptionKey(item.description) === key
      ))) {
        setSessionError(new Error("Este produto já está selecionado; o PDF não aceita descrições repetidas."));
        return false;
      }
      const isNew = !epiSelectedProducts.has(product.id);
      if (isNew && epiSelectedProducts.size + epiCommittedItemCount() >= 100) {
        setSessionError(new Error("O comprovante aceita no máximo 100 itens."));
        return false;
      }
      epiSelectedProducts.set(product.id, product);
    } else {
      epiSelectedProducts.delete(product.id);
    }
    sessionError = null;
    render();
    return true;
  }

  function updateEpiProductSelectionBatch({ productIds, selected } = {}) {
    if (epiFinalizeProgress || !Array.isArray(productIds) || !productIds.length) return false;
    const state = store.getState();
    syncEpiDeliverySnapshot(state.activeFlow);
    const poll = latestAssistantPoll(state.messages);
    if (!documentSigningFlow(state.activeFlow) || documentProductPollKind(poll) !== "epi") return false;
    const ids = [...new Set(productIds.map(String))];
    const next = new Map(epiSelectedProducts);
    if (selected) {
      const committedKeys = epiCommittedItemKeys();
      const selectedKeys = new Set([...next.values()].map(item => epiDescriptionKey(item.description)));
      for (const id of ids) {
        if (next.has(id)) continue;
        const option = poll.options.find(item => String(item?.id || item?.reply || "") === id);
        if (!option) return false;
        const product = epiProductDetails(option);
        const key = epiDescriptionKey(product.description);
        if (!product.id || !key) return false;
        if (committedKeys.has(key) || selectedKeys.has(key)) {
          setSessionError(new Error("Este produto já foi incluído; o PDF não aceita descrições repetidas."));
          return false;
        }
        if (next.size + epiCommittedItemCount() >= 100) {
          setSessionError(new Error("O comprovante aceita no máximo 100 itens."));
          return false;
        }
        next.set(id, product);
        selectedKeys.add(key);
      }
    } else {
      for (const id of ids) next.delete(id);
    }
    epiSelectedProducts.clear();
    for (const [id, product] of next) epiSelectedProducts.set(id, product);
    sessionError = null;
    render();
    return true;
  }

  function hydrateMediaPreviews() {
    // The VM does not assign message IDs. Use the normalized store records,
    // whose IDs are also used by the view and setMessagePreview.
    const { messages, attachments } = store.getState();
    const previewAccount = account;
    const candidates = [
      ...(Array.isArray(messages) ? messages.map(item => ({ ...item, previewKey: `message:${item.id}` })) : []),
      ...(Array.isArray(attachments) ? attachments.map(item => ({ ...item, previewKey: `attachment:${item.id}` })) : []),
    ].filter(item => item.id && item.mediaUrl && (
      item.type === "image" || item.type === "document"
      || String(item.mimeType || "").startsWith("image/")
      || String(item.mimeType || "").toLowerCase() === "application/pdf"
      || /\.pdf$/i.test(String(item.fileName || "").trim())
    ));
    for (const item of candidates) {
      // Large originals remain available through Open/Share. Do not fetch a
      // second complete copy just to decorate the tray during a mobile upload.
      if (item.previewUrl
        || Number(item.size) > MEDIA_PREVIEW_MAX_BYTES) continue;
      // Metadata echoes rotate media URLs. Refresh waiting descriptors rather
      // than stranding earlier files behind the stale URL from the first upload.
      if (previewLoading.has(item.previewKey) && !previewQueue.has(item.previewKey)) continue;
      previewLoading.add(item.previewKey);
      previewQueue.set(item.previewKey, { item, account: previewAccount, revision: sessionRevision });
    }
    scheduleMediaPreview();
  }

  function scheduleMediaPreview() {
    if (stopped || previewBusy || previewTimer !== null || !previewQueue.size) return;
    previewTimer = setTimeout(() => {
      previewTimer = null;
      void loadNextMediaPreview();
    }, 100);
  }

  async function loadNextMediaPreview() {
    if (stopped || previewBusy || !previewQueue.size) return;
    // Give uploads and conversation writes first use of the connection. Only
    // one optional download/decoder may hold the original in memory at a time.
    if (flowBusy() || store.getState().pendingFiles.length) { scheduleMediaPreview(); return; }
    const [key, task] = previewQueue.entries().next().value;
    previewQueue.delete(key);
    const { item } = task;
    const latestItem = () => {
      if (stopped || !account || account !== task.account || sessionRevision !== task.revision) return null;
      const collection = key.startsWith('message:') ? store.getState().messages : store.getState().attachments;
      return collection.find(candidate => candidate.id === item.id);
    };
    const currentItem = () => {
      const candidate = latestItem();
      return candidate?.mediaUrl === item.mediaUrl && Number(candidate?.size || 0) === Number(item.size || 0)
        && !candidate?.previewUrl ? candidate : null;
    };
    previewBusy = true;
    const abort = new AbortController();
    previewAbort = abort;
    try {
      if (!currentItem()) return;
      const blob = await withTimeout(client.fetchMedia(item, { signal: abort.signal, maxBytes: MEDIA_PREVIEW_MAX_BYTES }), 15_000,
        'A prévia do anexo demorou mais que o esperado.');
      if (!currentItem() || blob.size > MEDIA_PREVIEW_MAX_BYTES) return;
      const url = await createMediaThumbnail(blob, item.fileName || item.caption || 'arquivo');
      if (!url) return;
      if (!currentItem()) { URL.revokeObjectURL(url); return; }
      previewUrls.add(url);
      if (key.startsWith('message:')) store.setMessagePreview(item.id, url);
      else store.setAttachmentPreview(item.id, url);
    } catch {
      // A missing optional thumbnail never blocks the original or the form.
    } finally {
      abort.abort();
      if (previewAbort === abort) previewAbort = null;
      previewLoading.delete(key);
      previewBusy = false;
      const latest = latestItem();
      if (latest && !latest.previewUrl && (latest.mediaUrl !== item.mediaUrl || Number(latest.size || 0) !== Number(item.size || 0))) {
        hydrateMediaPreviews();
      }
      scheduleMediaPreview();
    }
  }

  function startupNeedsDiaryEvidenceCheck() {
    const state = store.getState();
    const savedRecoveryStates = [recoveryPreview, recoveryReference, ...olderReferences];
    return Boolean(state.activeFlow?.id === 'construction_diary_fill'
      || state.pendingFiles.length
      || recoveryUncertain
      || savedRecoveryStates.some(saved => saved?.activeFlow?.id === 'construction_diary_fill'
        || saved?.uncertain === true || saved?.pendingNames?.length));
  }

  async function continueConversation({ dismissUnavailableAttachments = false, checkDiaryEvidence = true, allowMicrosoftRenewal = false } = {}) {
    const followupTimeoutMs = conversationResumeTimeoutMs ?? 30_000;
    if (!account || stopped || flowBusy({ allowUncertainRecovery: true })) return false;
    disposeGeneralSummaryReport();
    cancelResponseTransition();
    currentAssistantPollSnapshot = null;
    cancelCompletionMenu();
    const conversationAccount = account;
    const conversationRevision = sessionRevision;
    const currentConversation = () => account === conversationAccount && sessionRevision === conversationRevision && !stopped
      && conversationResumeRecord === genericProgress && !genericProgress.abort.signal.aborted;
    const previousFlow = store.getState().activeFlow;
    const resumeDraftRevision = draftEditRevision;
    const renewMicrosoft = allowMicrosoftRenewal && microsoftRenewalRevision === conversationRevision;
    const genericProgress = beginOperationProgress(renewMicrosoft ? 'Renovando sessão Microsoft…' : 'Restabelecendo conexão com a VM…');
    conversationResumeRecord = genericProgress;
    sessionError = null;
    resuming = true;
    render();
    try {
      if (!currentConversation()) return false;
      if (renewMicrosoft) {
        try {
          await auth.authorize(['User.Read'], { interaction: 'popup' });
        } catch (error) {
          if (currentConversation()) setSessionError(error, "Não foi possível renovar a sessão Microsoft.");
          return false;
        }
        if (!currentConversation()) return false;
      }
      attachmentRevision += 1;
      let paymentProvisionAutoReplyError = null;
      const resumed = await resumeConversation(client, {
        ...genericProgress.options, signal: genericProgress.abort.signal,
        timeoutMs: conversationResumeTimeoutMs, retryDelay: conversationResumeRetryDelay, checkDiaryEvidence,
        onEvidenceProgress: value => {
          if (!currentConversation()) return;
          diaryAttachmentProgress = value;
          render();
        },
      });
      if (!currentConversation()) return false;
      if (microsoftRenewalRevision === conversationRevision) microsoftRenewalRevision = null;
      let result = preparePresenceResult(resumed);
      if (result.legacyTransferPrompt) {
        const fresh = unsubmittedUserAttachments(store.getState().attachments);
        result = preparePresenceResult(await withTimeout(client.sendText({ text: "", replyId: PORTAL_MAIN_MENU_CONFIRM_ID,
          ...(fresh.length ? { homeAttachmentIds: fresh.map(item => item.id), expectedContextId: String(previousFlow?.contextId || '') } : {}),
        }, genericProgress?.options), followupTimeoutMs, "A VM ainda não confirmou o retorno ao menu. Retome a conversa."));
        if (!currentConversation()) return false;
        if (isDraftExitConfirmation(latestAssistantPoll(result.messages))) {
          result = preparePresenceResult(await withTimeout(client.sendText({ text: "SIM, ABANDONAR", replyId: "portal_draft_exit_discard" }, genericProgress?.options), followupTimeoutMs, "A VM ainda não confirmou o retorno ao menu. Retome a conversa."));
          if (!currentConversation()) return false;
        }
      }
      const blankPaymentFormOption = paymentProvisionBlankFormOption(
        result,
        result.activeFlow || store.getState().activeFlow,
      );
      if (blankPaymentFormOption) {
        try {
          result = preparePresenceResult(await withTimeout(client.sendText({
            replyId: blankPaymentFormOption.replyId,
            omitText: true,
          }, genericProgress?.options), followupTimeoutMs, 'A VM ainda não confirmou o avanço da provisão. Retome a conversa para conferir a etapa atual.'));
        } catch (error) {
          paymentProvisionAutoReplyError = error;
          result = paymentProvisionSyncNotice(result);
        }
      }
      if (!currentConversation()) return false;
      const hadPendingAutomaticExit = Boolean(pendingAutomaticExit);
      reconcilePendingAutomaticExit(result);
      recoverHomeExitIntent(result);
      let automaticExitCompleted = false;
      if (pendingAutomaticExit) {
        result = preparePresenceResult(await withTimeout(client.sendText({
          text: pendingAutomaticExit.label,
          replyId: pendingAutomaticExit.replyId,
          ...(unsubmittedUserAttachments(store.getState().attachments).length ? {
            homeAttachmentIds: unsubmittedUserAttachments(store.getState().attachments).map(item => item.id),
            expectedContextId: String(previousFlow?.contextId || ''),
          } : {}),
        }, genericProgress?.options), followupTimeoutMs, 'A VM ainda não confirmou o retorno ao menu. Retome a conversa para conferir a etapa atual.'));
        if (!currentConversation()) return false;
        if (!isMenuResult(result)) throw new Error("A VM não confirmou o retorno ao menu principal. Tente novamente.");
        pendingAutomaticExit = null;
        automaticExitCompleted = true;
      }
      // Some resume responses identify the current menu only by its stage and
      // accidentally echo the previous flow metadata. Treat that response as
      // authoritative menu state so the old header cannot become resumable.
      const menuResult = isMenuResult(result);
      let ingestedResult = menuResult
        ? { ...result, activeFlow: null, resetConversation: true,
          attachments: hasCompletedSubmission(result) ? [] : unsubmittedUserAttachments(result.attachments || []) }
        : result;
      if (menuResult) {
        clearLegacyDocumentLineSelection();
        clearEpiProductSelection();
      } else {
        syncEpiDeliverySnapshot(ingestedResult.activeFlow);
        reconcileEpiFinalizeProgress(ingestedResult.activeFlow, ingestedResult.messages);
        const productKind = latestDocumentProductKind(ingestedResult.messages);
        const restoredFinalizeOption = readDocumentLineSelection(
          account,
          ingestedResult.activeFlow,
          productKind,
        );
        if (restoredFinalizeOption) {
          legacyDocumentLineFinalizeOption = restoredFinalizeOption;
          ingestedResult = withLegacyDocumentLineFinalize(ingestedResult);
        }
      }
      attachmentRevision += 1;
      store.ingestRemoteMessages(ingestedResult.messages, {
        ...ingestedResult,
        resetConversation: ingestedResult.resetConversation === true,
        attachments: ingestedResult.attachments,
      });
      if (menuResult && (hadPendingAutomaticExit || automaticExitCompleted || pendingHomeExit)) {
        store.setDraft("");
        for (const file of store.getState().pendingFiles) {
          if (file.hideFromAttachmentTray === true) store.discardFile(file.id);
        }
        pendingHomeExit = null;
      }
      if (!menuResult && isDifferentActiveFlow(previousFlow, result.activeFlow)) pendingHomeExit = null;
      recoveryUncertain = Boolean(paymentProvisionAutoReplyError);
      if (paymentProvisionAutoReplyError) {
        sessionError = "Não foi possível confirmar o avanço automático da provisão. Toque em Retomar conversa para sincronizar antes de continuar.";
      }
      rememberCurrentAssistantPoll(ingestedResult, ingestedResult.messages);
      hydrateMediaPreviews();
      // A retomada pode devolver a pergunta atual sem a coleção de anexos
      // (especialmente após fechar/reabrir o aplicativo). Consulte o snapshot
      // explicitamente para que a lista suspensa reapareça antes da próxima
      // resposta do usuário.
      if (!menuResult && typeof client.getAttachments === "function") {
        try {
          const snapshotRequest = client.getAttachments({ signal: genericProgress.abort.signal });
          const attachments = await withTimeout(snapshotRequest, followupTimeoutMs, "A consulta de anexos demorou demais.");
          if (currentConversation()) {
            attachmentRevision += 1;
            store.syncAttachments(attachments);
            hydrateMediaPreviews();
          }
        } catch {
          // A resposta da VM continua válida; a próxima atualização tentará
          // novamente sem bloquear a conversa.
        }
      }
      if (!currentConversation()) return false;
      reconcileRecovery(resumeDraftRevision, ingestedResult);
      persistRecovery();
      if (attachmentReminderDetails()) scheduleAttachmentReminder();
      else cancelAttachmentReminder();
      scheduleCompletionMenu(result);
      if (!paymentProvisionAutoReplyError) completeOperationProgress(genericProgress, result);
      return !paymentProvisionAutoReplyError;
    } catch (error) {
      if (currentConversation()) {
        if (typeof auth.authorize === "function" && ['AUTH_REQUIRED', 'AUTH_FAILED', 'microsoft_token_rejected'].includes(error?.code)) {
          microsoftRenewalRevision = conversationRevision;
          sessionError = "Toque em Retomar conversa para renovar a sessão Microsoft. Seu rascunho foi preservado.";
          render();
        } else {
          setSessionError(error, "Não foi possível retomar a conversa com a VM.");
        }
      }
      return false;
    } finally {
      const ownsResume = conversationResumeRecord === genericProgress;
      clearOperationProgress(genericProgress);
      if (ownsResume && !stopped) render();
    }
  }

  function disposeLaunchGallery() {
    gallerySignatureResolve?.(null);
    gallerySignatureResolve = null;
    launchGallery?.destroy?.();
    launchGallery = null;
  }

  function disposeOrdersGallery() {
    ordersGallery?.destroy?.();
    ordersGallery = null;
    ordersGalleryData.clear();
    ordersGalleryDataOpening.clear();
  }

  function disposeTasksGallery() {
    tasksGallery?.destroy?.();
    tasksGallery = null;
  }

  function disposeContractorReports() {
    cargosTableOpening = null;
    cargosTable?.destroy?.();
    cargosTable = null;
    orderValidationReportOpening = null;
    orderValidationReport?.destroy?.();
    orderValidationReport = null;
    provisionReportOpening = null;
    managementReportOpening = null;
    paymentLedgerOpening = null;
    provisionReport?.destroy?.();
    provisionReport = null;
    managementReport?.destroy?.();
    managementReport = null;
    paymentLedger?.destroy?.();
    paymentLedger = null;
  }

  function disposeAttendanceSummaryReport() {
    const session = attendanceSummarySession;
    const panel = attendanceSummaryReport;
    attendanceSummarySession = null;
    attendanceSummaryOpening = null;
    attendanceSummaryReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeRhidMonthlyReport() {
    const session = rhidMonthlySession, panel = rhidMonthlyReport;
    const target = rhidMonthlyPdf;
    rhidMonthlySession = rhidMonthlyReport = rhidMonthlyOpening = null;
    rhidMonthlyPdf = null;
    disposeRhidPdf(target);
    session?.abort();
    panel?.destroy?.();
  }

  function disposeRhidPdf(target) {
    if (!target) return;
    if (rhidSignatureCapture === target) {
      rhidSignatureCapture = null;
      rhidSignatureBernardo = false;
      view.cancelSignaturePad?.();
    }
    if (rhidStampLoading?.target === target) rhidStampLoading = null;
    if (signaturePlacementOverride?.reportSession === target) invalidateSignaturePlacement({ clearOverride: true });
    native.closePreview?.();
  }

  function currentRhidPdf(target) {
    return Boolean(target && !stopped && account === target.account && sessionRevision === target.revision
      && (target.gallery ? target === rhidGalleryPdf && rhidSigningGallerySession === target.lifetime
        : target === rhidMonthlyPdf && rhidMonthlySession === target.lifetime)
      && !target.lifetime.signal.aborted && !target.signal?.aborted);
  }

  async function previewRhidPdf(target, signedRecord) {
    if (!currentRhidPdf(target)) return false;
    if (target.gallery) target.gallery.resumePdf(signedRecord);
    else rhidMonthlyReport?.resume?.();
    const canSign = !target.gallery || (!target.signed && target.canSign());
    await showMedia(target.signedSource || target.blob, target.signed ? signedPdfFileName(target.fileName) : target.fileName, {
      layout: "report-pdf", returnLabel: target.gallery ? "Voltar à galeria" : "Voltar ao relatório",
      resolveReturnFocus: target.resolveReturnFocus,
      initialPage: target.previewPage || 1,
      onSign: canSign ? context => startRhidPdfSignature(target, false, false, context?.page) : undefined,
      signLabel: target.gallery ? "✍️ Assinar digitalmente" : undefined,
      onStamp: target.gallery ? undefined : context => startRhidPdfSignature(target, true, false, context?.page),
      onClose: () => {
        if (rhidStampLoading?.target === target) {
          rhidStampLoading = null;
          rhidSignatureCapture = null;
          rhidSignatureBernardo = false;
        }
      },
    });
    return currentRhidPdf(target);
  }

  async function startRhidPdfSignature(target, bernardo = false, redraw = false, page = target.previewPage || 1) {
    if (!currentRhidPdf(target) || attachmentSigningBusy || rhidSignatureCapture
      || weeklyPayslipSignatureCapture || signaturePlacementOverride
      || (target.gallery && (target.signed || bernardo || !target.canSign()))) return false;
    if (!Number.isInteger(page) || page < 1 || (target.reports.length > 1 && page > target.reports.length)) return false;
    target.previewPage = page;
    rhidSignatureCapture = target;
    rhidSignatureBernardo = bernardo;
    if (!bernardo || redraw) {
      native.closePreview?.();
      if (target.gallery) target.gallery.suspend();
      else rhidMonthlyReport?.suspend?.();
      if (view.openSignaturePad?.("rhid-monthly-report")) return true;
      rhidSignatureCapture = null;
      return previewRhidPdf(target);
    }
    const loading = { target };
    rhidStampLoading = loading;
    try {
      const signature = await loadBernardoSignature();
      if (!currentRhidPdf(target) || rhidSignatureCapture !== target || rhidStampLoading !== loading) return false;
      rhidStampLoading = null;
      native.closePreview?.();
      rhidMonthlyReport?.suspend?.();
      return await captureRhidPdfSignature(target, signature, true);
    } catch (error) {
      if (currentRhidPdf(target) && rhidStampLoading === loading) {
        rhidStampLoading = null;
        rhidSignatureCapture = null;
        setSessionError(error, "Não foi possível carregar a assinatura de Bernardo.");
        await previewRhidPdf(target);
      }
      return false;
    }
  }

  async function captureRhidPdfSignature(target, signature, bernardo = false) {
    if (!currentRhidPdf(target) || rhidSignatureCapture !== target) return false;
    try {
      const { PDFDocument } = await import("pdf-lib");
      const pdf = await PDFDocument.load(await target.blob.arrayBuffer());
      if (!currentRhidPdf(target) || rhidSignatureCapture !== target) return false;
      const report = target.reports.length > 1 ? target.reports[target.previewPage - 1] : target.reports[0];
      const fieldName = `rhid_${bernardo ? "representative" : "employee"}${target.reports.length > 1 ? `_${report.supplier.id}` : ""}`;
      const widget = pdf.getForm().getField(fieldName).acroField.getWidgets()[0];
      const index = pdf.getPages().findIndex(page => page.ref.toString() === widget.P().toString());
      const page = pdf.getPage(index), box = widget.getRectangle();
      // Fit the existing integrity-aware marker wholly inside the blank field.
      const layout = signatureLayoutGeometry('', {pageWidth:page.getWidth(), pageHeight:page.getHeight(), scale:1, integrity:true});
      const scale = Math.min(box.width, box.height * layout.aspectRatio) / (page.getWidth() * layout.widthRatio);
      rhidSignatureCapture = null;
      signaturePlacementOverride = {
        kind: "report", reportSession: target, representative: bernardo, messageId: newUploadMessageId(),
        stage: "document_signing_waiting_position",
        singleSignature: Boolean(target.gallery),
        document: { id: newUploadMessageId(), fileName: target.fileName, mimeType: "application/pdf", blob: target.blob },
        signature: { id: newUploadMessageId(), fileName: signature.name || "assinatura.png", mimeType: signature.type || "image/png", blob: signature },
        signerName: bernardo ? "BERNARDO NOTINI" : report.supplier.name,
        selection: { page: index + 1, x: (box.x + box.width / 2) / page.getWidth(), y: (box.y + box.height / 2) / page.getHeight(), scale },
      };
      invalidateSignaturePlacement();
      render();
      return true;
    } catch (error) {
      if (currentRhidPdf(target)) {
        rhidSignatureCapture = null;
        setSessionError(error, "Não foi possível preparar o campo de assinatura do relatório.");
        await previewRhidPdf(target);
      }
      return false;
    }
  }

  function signingData(interactive = false) {
    if (rhidSigningData.has(interactive)) return rhidSigningData.get(interactive);
    const signingAccount = account, revision = sessionRevision;
    const tokenProvider = async (scopes, options = {}) => {
      const check = () => {
        options.signal?.throwIfAborted();
        if (stopped || !signingAccount || account !== signingAccount || sessionRevision !== revision) {
          throw new DOMException('Consulta RHID cancelada.', 'AbortError');
        }
      };
      check();
      try {
        const token = await auth.getToken(scopes, options);
        check();
        return token;
      } catch (error) {
        check();
        if (!interactive || error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
        await auth.authorize(scopes, { interaction: 'popup' });
        check();
        const token = await auth.getToken(scopes, options);
        check();
        return token;
      }
    };
    const request = Promise.resolve().then(() => rhidMonthlySigningDataFactory({ tokenProvider }));
    rhidSigningData.set(interactive, request);
    void request.catch(() => {
      if (rhidSigningData.get(interactive) === request) rhidSigningData.delete(interactive);
    });
    return request;
  }

  function rhidSigningCacheKey(month) {
    const accountId = account?.homeAccountId || account?.localAccountId || account?.username || account?.id;
    return accountId ? `energetico:rhid-signing-complete:${encodeURIComponent(String(accountId))}:${month}` : '';
  }

  function rhidSigningCompletedBefore(month) {
    const key = rhidSigningCacheKey(month);
    if (!key) return false;
    try { return globalThis.localStorage?.getItem(key) === '1'; }
    catch { return false; }
  }

  function rememberRhidSigningCompletion(month, rows) {
    const key = rhidSigningCacheKey(month);
    if (!key) return;
    try {
      if (rows.length && rows.every(row => row.original && row.signed)) globalThis.localStorage?.setItem(key, '1');
      else globalThis.localStorage?.removeItem(key);
    } catch { /* SharePoint remains authoritative if local storage is unavailable. */ }
  }

  async function refreshRhidSigningState({ interactive = false } = {}) {
    if (!account || stopped) return [];
    const currentAccount = account, currentRevision = sessionRevision, month = rhidSigningMonth();
    if (rhidSigningRefreshing && rhidSigningRefreshingAccount === currentAccount && rhidSigningRefreshingRevision === currentRevision) {
      if (rhidSigningRefreshingMonth === month) return rhidSigningRefreshing;
      try { await rhidSigningRefreshing; } catch { /* the new month still needs its own read */ }
    }
    if (stopped || account !== currentAccount || sessionRevision !== currentRevision) return [];
    rhidSigningObservedMonth = month;
    const request = Promise.resolve().then(async () => {
      if (stopped || account !== currentAccount || sessionRevision !== currentRevision) return [];
      const data = await signingData(interactive);
      const rows = await data.loadMonth(month);
      if (account === currentAccount && sessionRevision === currentRevision && !stopped && month === rhidSigningMonth()) {
        rememberRhidSigningCompletion(month, rows);
        rhidSigningState = { month, ...rhidSigningButtonState(month, rows) };
        if (!rhidSigningState.mode) rhidSigningState = null;
        render();
      }
      return rows;
    }).finally(() => { if (rhidSigningRefreshing === request) { rhidSigningRefreshing = null; rhidSigningRefreshingMonth = ''; rhidSigningRefreshingAccount = null; rhidSigningRefreshingRevision = -1; } });
    rhidSigningRefreshing = request;
    rhidSigningRefreshingMonth = month;
    rhidSigningRefreshingAccount = currentAccount;
    rhidSigningRefreshingRevision = currentRevision;
    return request;
  }

  function checkRhidSigningMonth(event) {
    if (!account || stopped) return;
    if (event?.type === 'visibilitychange' && globalThis.document?.hidden) return;
    const month = rhidSigningMonth();
    if (month === rhidSigningObservedMonth && event?.type !== 'visibilitychange') return;
    if (month !== rhidSigningObservedMonth) {
      rhidSigningObservedMonth = month;
      rhidSigningState = rhidSigningCompletedBefore(month) ? null : { month, mode: 'generate', pending: 0 };
      render();
    }
    void refreshRhidSigningState().catch(error => {
      if (!stopped && error?.code !== 'AUTH_REQUIRED' && error?.name !== 'AbortError') setSessionError(error, 'Não foi possível consultar os relatórios RHID.');
    });
  }

  function refreshRhidSigningHomeIfVisible() {
    if (!account || stopped || !view.isRhidSigningHomeVisible?.()) return;
    void refreshRhidSigningState().catch(error => {
      if (!stopped && error?.code !== 'AUTH_REQUIRED' && error?.name !== 'AbortError') setSessionError(error, 'Não foi possível consultar os relatórios RHID.');
    });
  }

  function disposeRhidSigningGallery() {
    const gallery = rhidSigningGallery;
    const target = rhidGalleryPdf;
    rhidGalleryPdf = null;
    rhidSigningGallery = null;
    rhidSigningGallerySession?.abort();
    rhidSigningGallerySession = null;
    disposeRhidPdf(target);
    gallery?.destroy?.();
  }

  async function openRhidSigningGallery(month, { signedOnly = false, previewDate = '' } = {}) {
    if (!account || stopped) return false;
    if (rhidSigningGallery) return true;
    if (rhidSigningGalleryOpening) return rhidSigningGalleryOpening;
    const openingAccount = account, openingRevision = sessionRevision, lifetime = new AbortController();
    const current = () => !stopped && account === openingAccount && sessionRevision === openingRevision && !lifetime.signal.aborted;
    const opening = Promise.resolve().then(async () => {
      let gallery;
      try {
        function applyPreviewAdjustments(snapshot, updatedDays) {
          const rowsByDay = new Map();
          for (const row of snapshot.rows) {
            const date = String(row?.DATA_REFERENCIA ?? '').slice(0, 10);
            if (!rowsByDay.has(date)) rowsByDay.set(date, []);
            rowsByDay.get(date).push(row);
          }
          for (const [date, rows] of rowsByDay) {
            rowsByDay.set(date, updatedDays?.get(date)
              ?? withConfirmedAttendanceAdjustments({ date, rows }, date, { acknowledge: !updatedDays }).rows);
          }
          return { ...snapshot, rows: [...rowsByDay.values()].flat() };
        }
        const data = previewDate ? createRhidMonthlyPreviewData({
          endDate: previewDate,
          signatures: rhidPreviewSignatures,
          account: String(openingAccount.username || openingAccount.email || '').trim().toLowerCase(),
          loadSuppliers: async ({ signal }) => {
            const source = await rhidMonthlyDataFactory({
              tokenProvider: async scopes => {
                const token = await auth.getToken(scopes);
                signal?.throwIfAborted();
                return token;
              },
            });
            return source.loadSuppliers({ signal });
          },
          loadAttendance: async (month, { signal }) => {
            const snapshot = await withTimeout(client.getRhidAttendanceMonth(month, { signal }),
              rhidReportTimeoutMs, 'A consulta mensal demorou demais. Tente novamente.');
            return Array.isArray(snapshot?.rows) && Array.isArray(snapshot?.presentDates)
              ? applyPreviewAdjustments(snapshot) : snapshot;
          },
          loadLogo: rhidReportLogoLoader,
        }) : await signingData(true);
        if (!current()) return false;
        let monthlyReport;
        let monthlyRecords = [];
        let validationStore;
        const getValidationStore = () => validationStore ??= Promise.resolve().then(() =>
          rhidInconsistencyValidationsFactory({ tokenProvider: async (scopes, options) => {
            lifetime.signal.throwIfAborted();
            try {
              return await auth.getToken(scopes, options);
            } catch (error) {
              if (error?.code !== 'AUTH_REQUIRED' || !scopes.includes('Sites.ReadWrite.All') || typeof auth.authorize !== 'function') throw error;
              lifetime.signal.throwIfAborted();
              options?.signal?.throwIfAborted();
              await auth.authorize(scopes, { interaction: 'popup' });
              return auth.getToken(scopes, options);
            } finally {
              lifetime.signal.throwIfAborted();
            }
          } }));
        const monthlySummary = report => ({
          counts: report.error || report.comparisonError ? null
            : new Map([...report.monthlyIndex].map(([name, days]) => [name, days?.length ?? null])),
          hours: indexRhidMonthlyHours(monthlyRecords, report, report.monthEnd),
        });
        const pdfPrefix = previewDate ? 'previa-rhid' : 'relatorios-rhid';
        async function openOriginal(record, {
          isCurrent = () => true, canSign = () => record.original && !record.signed && !record.signedAttachment, resolveReturnFocus,
        } = {}, { signNow = false, edit = false } = {}) {
          if (!current() || !isCurrent()) return false;
          const { signal } = lifetime;
          const signedPreview = previewDate && !edit ? record.signedCopy : null;
          const draft = previewDate && !signedPreview ? await data.openUnsigned(record, { signal, reload: edit }) : null;
          const blob = signedPreview?.blob ?? draft?.blob ?? await data.downloadOriginal(record, { signal });
          if (!current() || !isCurrent()) return false;
          const prefix = previewDate ? pdfPrefix : 'rhid-original';
          const target = {
            reports: [record], blob, fileName: `${prefix}-${record.month}-${record.supplier.id}.pdf`,
            account: openingAccount, revision: openingRevision, lifetime, gallery, canSign, resolveReturnFocus,
            signed: Boolean(signedPreview), previewPage: signedPreview?.page,
            async saveSigned(signedBlob, operation) {
              lifetime.signal.throwIfAborted();
              const cancel = () => operation.abort();
              lifetime.signal.addEventListener('abort', cancel, { once: true });
              try {
                if (previewDate) return await data.saveSigned(draft.row, signedBlob, draft.report, target.previewPage, { signal: operation.signal });
                const signedRecord = await data.saveSigned(record, signedBlob, { signal: operation.signal });
                target.signedSource = ({ signal = lifetime.signal } = {}) => data.downloadSigned(signedRecord, { signal });
                return signedRecord;
              } finally {
                lifetime.signal.removeEventListener('abort', cancel);
              }
            },
          };
          rhidGalleryPdf = target;
          return signNow ? startRhidPdfSignature(target) : previewRhidPdf(target);
        }
        gallery = await rhidMonthlySigningGalleryFactory({ document: globalThis.document, data, signal: lifetime.signal, signedOnly, previewDate,
          ...(!signedOnly && {
            loadMonthlySummary: async records => {
              const { signal } = lifetime;
              const { startDate, endDate } = rhidMonthDateBounds(month);
              const report = { month, start: startDate, end: previewDate || endDate, monthEnd: endDate, mode: 'period',
                days: [], directory: [], filters: {}, monthlyIndex: new Map(),
                validationStore: getValidationStore,
                source: Promise.resolve().then(() => attendanceSummaryDataFactory({
                  tokenProvider: async scopes => { signal.throwIfAborted(); return auth.getToken(scopes); },
                })),
              };
              monthlyReport = report;
              monthlyRecords = previewDate ? records : records.filter(record => !record.signed);
              try {
                await loadMonthlyRhidInconsistencies(report, { snapshot: records[0]?.snapshot, signal });
              } catch (error) {
                if (signal.aborted) throw error;
                report.error = error?.message || 'Não foi possível consultar as inconsistências RHID.';
              }
              return monthlySummary(report);
            },
            onOpenInconsistencies: record => {
              if (!current() || !monthlyReport || rhidMascot) return;
              const { name } = record.supplier;
              gallery.suspend();
              rhidMascot = { ...monthlyReport, page: 0, busy: false, saving: false, lifetime: new AbortController(),
                monthlySupplier: { name, key: rhidNameKey(name) },
                returnToMonthlyGallery: report => {
                  if (!current()) return;
                  monthlyReport = { ...report, query: null, monthlySupplier: null, validation: null };
                  if (previewDate && report.snapshot && !report.error) {
                    monthlyRecords = data.updateRows(monthlyRecords, applyPreviewAdjustments(report.snapshot, report.rowsByDay));
                  }
                  gallery.resume(record.id, monthlySummary(report), previewDate ? monthlyRecords : undefined);
                },
              };
              loadRhidMascotDirectory(rhidMascot);
              render();
            },
          }),
          onScanSigned: async (_record, { signal } = {}) => {
            if (previewDate || !current() || signal?.aborted) return [];
            const files = await native.scanDocument({ signal });
            return current() && !signal?.aborted ? files || [] : [];
          },
          onAddSuppliers: async () => {
            if (previewDate || !current()) return;
            disposeRhidSigningGallery();
            await openRhidMonthlyReport({ value: month, signing: true });
          },
          onDownloadAll: async (records, { resolveReturnFocus } = {}) => {
            if (!current()) return;
            if (!native.previewMedia) throw new Error('O visualizador de PDF está indisponível.');
            const pdf = await data.downloadExistingPdfs(records, { signal: lifetime.signal });
            if (!current()) return;
            await native.previewMedia(pdf, `${pdfPrefix}-${month}.pdf`, {
              layout: 'report-pdf', returnLabel: 'Voltar à galeria', resolveReturnFocus,
            });
          },
          onPreviewOriginal: openOriginal,
          onSignDigital: signedOnly ? null : (record, options) => openOriginal(record, options, { signNow: true }),
          onEditSignature: previewDate ? (record, options) => openOriginal(record, options, { edit: true }) : null,
          onPreviewDraft: async (file, { resolveReturnFocus } = {}) => {
            if (current()) {
              await showMedia(file, file.name, { layout: 'report-pdf', returnLabel: 'Voltar à galeria', resolveReturnFocus });
            }
          },
          onPreviewSigned: async (record, { isCurrent = () => true, resolveReturnFocus } = {}) => {
            if (!current() || !isCurrent()) return;
            const pdf = await data.downloadSigned(record, { signal: lifetime.signal });
            if (current() && isCurrent()) {
              await showMedia(pdf, `rhid-assinado-${record.month}-${record.supplier.id}.pdf`, { layout: 'report-pdf', returnLabel: 'Voltar à galeria', resolveReturnFocus });
            }
          },
          onChange: rows => {
            if (!current()) return;
            if (previewDate) {
              monthlyRecords = rows;
              return;
            }
            rememberRhidSigningCompletion(month, rows);
            if (month !== rhidSigningMonth()) return;
            const state = rhidSigningButtonState(month, rows);
            rhidSigningState = state ? { month, ...state } : null;
            render();
          },
          onClose: () => { if (rhidSigningGallery === gallery) disposeRhidSigningGallery(); },
        });
        if (!current()) { gallery.destroy?.(); return false; }
        rhidSigningGallery = gallery;
        rhidSigningGallerySession = lifetime;
        await gallery.open(month);
        return current();
      } catch (error) {
        const shouldReport = current() && error?.name !== 'AbortError';
        if (rhidSigningGallery === gallery) disposeRhidSigningGallery();
        else gallery?.destroy?.();
        if (shouldReport) setSessionError(error, 'Não foi possível abrir a galeria RHID.');
        return false;
      }
    }).finally(() => { if (rhidSigningGalleryOpening === opening) rhidSigningGalleryOpening = null; });
    rhidSigningGalleryOpening = opening;
    return opening;
  }

  async function openRhidMonthlyPreview() {
    if (!account || stopped || flowBusy()) return false;
    const previewDate = rhidDecemberPreviewDate(account);
    return previewDate ? openRhidSigningGallery(previewDate.slice(0, 7), { previewDate }) : false;
  }

  async function openRhidMonthlySigning({ value: month } = {}) {
    if (!account || stopped || flowBusy()) return false;
    const openingAccount = account, openingRevision = sessionRevision;
    const current = () => !stopped && account === openingAccount && sessionRevision === openingRevision;
    const reference = rhidSigningMonth();
    if (month && month !== reference) return false;
    try {
      let rows;
      try {
        rows = await refreshRhidSigningState();
      } catch (error) {
        if (!current() || error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
        rows = await refreshRhidSigningState({ interactive: true });
      }
      if (!current() || reference !== rhidSigningMonth()) return false;
      const state = rhidSigningButtonState(reference, rows);
      if (!state) return false;
      return state.mode === 'gallery' ? openRhidSigningGallery(reference) : openRhidMonthlyReport({ value: reference, signing: true });
    } catch (error) {
      if (current() && error?.name !== 'AbortError') setSessionError(error, 'Não foi possível consultar os relatórios RHID.');
      return false;
    }
  }

  async function openRhidMonthlyReport({ value: month, signing = false } = {}) {
    if (!account || stopped || flowBusy()) return false;
    if (rhidMonthlyOpening) return rhidMonthlyOpening;
    if (rhidMonthlyReport) return true;
    const reportsAccount = account, reportsRevision = sessionRevision;
    const lifetime = new AbortController();
    rhidMonthlySession = lifetime;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || rhidMonthlySession !== lifetime || lifetime.signal.aborted) throw cancelled();
    };
    async function query(operation, options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      const controller = new AbortController(), abort = () => controller.abort();
      lifetime.signal.addEventListener('abort', abort, { once: true });
      options.signal?.addEventListener('abort', abort, { once: true });
      const check = () => { assertSession(); if (controller.signal.aborted) throw cancelled(); };
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      controller.signal.addEventListener('abort', rejectCancelled, { once: true });
      const tokenProvider = async scopes => { check(); const token = await auth.getToken(scopes); check(); return token; };
      try {
        const work = Promise.resolve().then(async () => { check(); const result = await operation({ ...options, signal: controller.signal }, tokenProvider); check(); return result; });
        return await withTimeout(Promise.race([work, cancellation]), rhidReportTimeoutMs, 'A consulta mensal demorou demais. Tente novamente.');
      } finally {
        lifetime.signal.removeEventListener('abort', abort);
        options.signal?.removeEventListener('abort', abort);
        controller.signal.removeEventListener('abort', rejectCancelled);
        controller.abort();
      }
    }
    const data = {
      loadSuppliers: options => query(async (request, tokenProvider) => {
        const source = await rhidMonthlyDataFactory({ tokenProvider });
        assertSession();
        return source.loadSuppliers(request);
      }, options),
      loadMonth: (selectedMonth, options) => query(async request => client.getRhidAttendanceMonth(selectedMonth, { signal: request.signal }), options),
    };
    let cancelOpening;
    const cancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      let panel;
      try {
        assertSession();
        panel = await rhidMonthlyFactory({ data, document: globalThis.document, fixedMonth: signing ? month : '', onClose: disposeRhidMonthlyReport,
          onReport: async (report, { signal, resolveReturnFocus } = {}) => {
            const check = () => { assertSession(); if (signal?.aborted) throw cancelled(); };
            check();
            const { buildRhidMonthlyPdf } = await import('./chat/rhid-monthly-pdf.js');
            check();
            const logoBytes = await rhidReportLogoLoader({ signal: signal || lifetime.signal });
            check();
            if (signing) {
              const records = Array.isArray(report) ? report : [report];
              if (!records.length || month !== rhidSigningMonth() || records.some(entry => entry?.month !== month)) throw new Error('A competência RHID para assinatura mudou. Reabra o relatório.');
              const bounds = rhidMonthDateBounds(month);
              if (records.some(entry => entry.startDate !== bounds.startDate || entry.endDate !== bounds.endDate)) throw new Error('O relatório para assinatura deve abranger o mês completo.');
              const data = await signingData(true);
              const documents = [];
              for (const entry of records) {
                check();
                const pdf = await buildRhidMonthlyPdf(entry, { logoBytes });
                check();
                documents.push({ report: entry, pdf });
              }
              await data.saveOriginals(documents, { signal });
              check();
              await refreshRhidSigningState();
              panel?.close?.();
              await openRhidSigningGallery(records[0].month);
              return;
            }
            const pdf = await buildRhidMonthlyPdf(report, { logoBytes });
            check();
            const reports = Array.isArray(report) ? report : [report];
            const fileName = reports.length > 1 ? `presencas-rhid-${reports[0].month}-fornecedores-${reports.length}.pdf` : `presencas-rhid-${reports[0].month}-fornecedor-${reports[0].supplier.id}.pdf`;
            const target = { report, reports, blob: pdf, fileName,
              account: reportsAccount, revision: reportsRevision, lifetime, signal, resolveReturnFocus, signed: false };
            rhidMonthlyPdf = target;
            await previewRhidPdf(target);
          },
        });
        try { assertSession(); } catch (error) { panel?.destroy?.(); throw error; }
        rhidMonthlyReport = panel;
        await panel.open({ month });
        assertSession();
        return true;
      } catch (error) {
        if (error?.name !== 'AbortError' && rhidMonthlySession === lifetime) setSessionError(error, 'Não foi possível abrir o relatório mensal RHID.');
        if (rhidMonthlySession === lifetime) disposeRhidMonthlyReport();
        return false;
      }
    });
    const request = Promise.race([opening, cancellation]).finally(() => {
      lifetime.signal.removeEventListener('abort', cancelOpening);
      if (rhidMonthlyOpening === request) rhidMonthlyOpening = null;
    });
    rhidMonthlyOpening = request;
    return request;
  }

  function disposeStageProgressReport() {
    const session = stageProgressSession;
    const panel = stageProgressReport;
    stageProgressSession = null;
    stageProgressOpening = null;
    stageProgressReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeSupplierPayrollReport() {
    const session = supplierPayrollReportSession, panel = supplierPayrollReport;
    supplierPayrollReportSession = null;
    supplierPayrollReportOpening = null;
    supplierPayrollReport = null;
    session?.lifetime.abort();
    for (const request of session?.requests || []) request.abort();
    panel?.destroy?.();
  }

  function disposeCommercialReceiptsReport() {
    const session = commercialReceiptsSession;
    const panel = commercialReceiptsReport;
    commercialReceiptsSession = null;
    commercialReceiptsOpening = null;
    commercialReceiptsReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeCommercialMilestonesReport() {
    const session = commercialMilestonesSession;
    const panel = commercialMilestonesReport;
    commercialMilestonesSession = null;
    commercialMilestonesOpening = null;
    commercialMilestonesReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeCommercialDocumentsReport() {
    const session = commercialDocumentsSession;
    const panel = commercialDocumentsReport;
    commercialDocumentsSession = null;
    commercialDocumentsOpening = null;
    commercialDocumentsReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposePaymentProgrammingGallery() {
    paymentProgrammingGallery?.destroy?.();
    paymentProgrammingGallery = null;
  }

  function disposeRecurringExpensesGallery() {
    recurringExpensesGallery?.destroy?.();
    recurringExpensesGallery = null;
  }

  function disposeRegistrationGalleries() {
    ddaPaymentLaunchAbort?.abort();
    ddaPaymentLaunches.clear();
    for (const gallery of registrationGalleries.values()) gallery.destroy?.();
    registrationGalleries.clear();
    registrationGalleryOpenings.clear();
  }

  function disposeSacPathologiesReport() {
    const session = sacPathologiesSession;
    const panel = sacPathologiesReport;
    sacPathologiesSession = null;
    sacPathologiesOpening = null;
    sacPathologiesReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeDepreciationReport() {
    const session = depreciationReportSession;
    const panel = depreciationReport;
    depreciationReportSession = null;
    depreciationReportOpening = null;
    depreciationReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeDocumentControlReport() {
    const session = documentControlReportSession;
    const panel = documentControlReport;
    documentControlReportSession = null;
    documentControlReportOpening = null;
    documentControlReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeTaskAssociationReport() {
    const session = taskAssociationReportSession;
    const panel = taskAssociationReport;
    taskAssociationReportSession = null;
    taskAssociationReportOpening = null;
    taskAssociationReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  function disposeContractorControlReport() {
    const session = contractorControlReportSession;
    const panel = contractorControlReport;
    contractorControlReportSession = null;
    contractorControlReportOpening = null;
    contractorControlReport = null;
    session?.lifetime.abort();
    for (const controller of session?.queries.values() || []) controller.abort();
    panel?.destroy?.();
  }

  function disposeGeneralSummaryReport() {
    const session = generalSummaryReportSession;
    const panel = generalSummaryReport;
    generalSummaryReportSession = null;
    generalSummaryReportOpening = null;
    generalSummaryReport = null;
    session?.lifetime.abort();
    session?.loadController?.abort();
    panel?.destroy?.();
  }

  let hrBenefitPanel = null;
  let assistantDialog = null;
  let codexPanel = null;
  let codexOpening = null;
  let hrBenefitOpening = null;

  const weeklyRechargeProviders = {
    Swile: 'orders',
    Trancid: 'history',
  };
  let weeklyRechargeReminders = null;
  let weeklyPayslipMenu = null;
  let demandsMenu = null;

  function stopDemandsMenu() {
    clearTimeout(demandsMenu?.timer);
    demandsMenu?.request?.abort();
    demandsMenu = null;
  }

  function syncDemandsMenu({ activeFlow, messages }) {
    const poll = latestAssistantPoll(messages);
    if (stopped || !account || sessionStatus !== "authenticated" || activeFlow
      || !isInitialAreaSelectionMenu(poll) || !poll.options?.some(isDemandsAreaOption)) {
      stopDemandsMenu();
      return;
    }
    if (demandsMenu?.revision === sessionRevision) return;
    stopDemandsMenu();
    demandsMenu = { revision: sessionRevision, count: undefined, request: null, timer: null };
    void refreshDemandsMenu();
  }

  async function refreshDemandsMenu() {
    const menu = demandsMenu;
    if (!appInForeground || !menu || menu.request) return;
    clearTimeout(menu.timer);
    const request = menu.request = new AbortController();
    const current = () => !stopped && account && menu.revision === sessionRevision
      && demandsMenu === menu && !request.signal.aborted;
    const assertSession = () => {
      if (!current()) throw new DOMException("Consulta de demandas cancelada.", "AbortError");
    };
    try {
      const data = await tasksGalleryDataFactory({
        assertSession,
        tokenProvider: async (scopes, options) => {
          assertSession();
          const token = await auth.getToken(scopes, options);
          assertSession();
          return token;
        },
      });
      assertSession();
      const count = await data.loadOpenTaskCount?.({ signal: request.signal });
      if (current() && Number.isSafeInteger(count) && count >= 0 && count !== menu.count) {
        menu.count = count;
        render();
      }
    } catch {
      // Preserve the last verified count while the menu is open.
    } finally {
      if (current()) {
        menu.request = null;
        menu.timer = setTimeout(refreshDemandsMenu, DEMANDS_MENU_REFRESH_MS);
        menu.timer.unref?.();
      }
    }
  }

  function stopWeeklyPayslipMenu() {
    clearTimeout(weeklyPayslipMenu?.timer);
    weeklyPayslipMenu?.request?.abort();
    weeklyPayslipMenu = null;
  }

  function syncWeeklyPayslipMenu({ activeFlow, messages }) {
    const swileVisible = weeklyRechargeReminders?.Swile?.visible;
    if (stopped || !account || sessionStatus !== 'authenticated' || activeFlow
        || !showsWeeklyPayslipsInMenu(latestAssistantPoll(messages), swileVisible)) {
      stopWeeklyPayslipMenu();
      return;
    }
    if (weeklyPayslipMenu?.revision === sessionRevision) return;
    stopWeeklyPayslipMenu();
    weeklyPayslipMenu = { revision: sessionRevision, count: null, request: null };
    void refreshWeeklyPayslipMenu();
  }

  async function refreshWeeklyPayslipMenu(restart = false) {
    const menu = weeklyPayslipMenu;
    if (!menu || (menu.request && !restart)) return;
    clearTimeout(menu.timer);
    menu.request?.abort();
    const request = menu.request = new AbortController();
    const current = () => !stopped && account && menu.revision === sessionRevision
      && weeklyPayslipMenu === menu && menu.request === request && !request.signal.aborted;
    const assertSession = () => {
      if (!current()) throw new DOMException('Consulta de holerites cancelada.', 'AbortError');
    };
    try {
      const data = await hrPayrollGalleryDataFactory({
        assertSession,
        tokenProvider: async (scopes, options) => {
          assertSession();
          const token = await auth.getToken(scopes, options);
          assertSession();
          return token;
        },
      });
      assertSession();
      const count = await data.loadWeeklyPendingCount?.({ signal: request.signal });
      if (current() && Number.isSafeInteger(count) && count >= 0 && count !== menu.count) {
        menu.count = count;
        render();
      }
    } catch {
      // Keep the last verified count if the silent SharePoint read fails.
    } finally {
      if (current()) {
        menu.request = null;
        menu.timer = setTimeout(() => {
          if (appInForeground && weeklyPayslipMenu === menu) void refreshWeeklyPayslipMenu();
        }, WEEKLY_PAYSLIP_MENU_REFRESH_MS);
        menu.timer.unref?.();
      }
    }
  }

  function isRhMenu(activeFlow) {
    return activeFlow?.id === 'menu:choosing_action'
      && /\brecursos\s+humanos\b/.test(normalizedChoiceText(activeFlow.title));
  }

  function isWeeklyRechargeMenu({ activeFlow, messages }) {
    const poll = latestAssistantPoll(messages);
    return !activeFlow && isInitialAreaSelectionMenu(poll);
  }

  function stopWeeklyRechargeReminders() {
    for (const provider of Object.keys(weeklyRechargeProviders)) {
      const reminder = weeklyRechargeReminders?.[provider];
      clearTimeout(reminder?.timer);
      reminder?.request?.abort();
    }
    weeklyRechargeReminders = null;
  }

  function syncWeeklyRechargeReminders(state) {
    if (stopped || !account || sessionStatus !== 'authenticated' || !isWeeklyRechargeMenu(state)) {
      stopWeeklyRechargeReminders();
      return;
    }
    if (weeklyRechargeReminders?.revision === sessionRevision) return;
    stopWeeklyRechargeReminders();
    weeklyRechargeReminders = { revision: sessionRevision };
    if (typeof client.swileRequest === 'function') weeklyRechargeReminders.Swile = { visible: false };
    if (typeof client.trancidRechargeRequest === 'function') weeklyRechargeReminders.Trancid = { visible: false };
    refreshWeeklyRechargeReminders();
  }

  function requestHrBenefit(provider, operation, payload, options) {
    return provider === 'Trancid'
      ? client.trancidRechargeRequest(operation, payload, options)
      : client.swileRequest(operation, payload, options);
  }

  function refreshWeeklyRechargeReminders() {
    for (const provider of Object.keys(weeklyRechargeProviders)) void refreshWeeklyRechargeReminder(provider);
  }

  async function refreshWeeklyRechargeReminder(provider, restart = false) {
    const reminder = weeklyRechargeReminders?.[provider];
    if (!reminder || (reminder.request && !restart)) return;
    reminder.request?.abort();
    clearTimeout(reminder.timer);
    const request = new AbortController();
    reminder.request = request;
    const current = () => weeklyRechargeReminders?.[provider] === reminder && reminder.request === request;
    const timeout = setTimeout(() => request.abort(), 25_000);
    timeout.unref?.();
    try {
      const result = await requestHrBenefit(provider, weeklyRechargeProviders[provider],
        { weeklySubmission: true }, { signal: request.signal });
      if (current() && !request.signal.aborted && typeof result?.visible === 'boolean') {
        const changed = reminder.visible !== result.visible;
        reminder.visible = result.visible;
        reminder.gallery = result.gallery === true;
        if (changed) render();
      }
    } catch {
      // Keep the last verified state while the provider is unavailable.
    } finally {
      clearTimeout(timeout);
      if (current()) {
        reminder.request = null;
        reminder.timer = setTimeout(() => { void refreshWeeklyRechargeReminder(provider); }, 60_000);
        reminder.timer.unref?.();
      }
    }
  }

  function disposeHrBenefitPanel() {
    hrBenefitOpening = null;
    hrBenefitPanel?.close();
    hrBenefitPanel = null;
  }

  function disposeCodexPanel() {
    codexOpening = null;
    codexPanel?.close();
    codexPanel = null;
  }

  async function openCodex() {
    if (!account || stopped || sessionStatus !== 'authenticated' || flowBusy()
      || store.getState().activeFlow || typeof client.codexRequest !== 'function') return false;
    if (codexPanel || codexOpening) return true;
    closeGalleryOverlays();
    const owner = account, revision = sessionRevision, opening = {};
    const current = () => !stopped && account === owner && sessionRevision === revision
      && sessionStatus === 'authenticated';
    codexOpening = opening;
    try {
      const { openCodexAgentView } = await import('./ui/codex-agent-view.js');
      if (!current() || codexOpening !== opening) return false;
      codexPanel = openCodexAgentView({
        document: globalThis.document,
        request: (operation, payload, options) => {
          if (!current()) throw new Error('A sessão do Energético foi encerrada.');
          return client.codexRequest(operation, payload, options);
        },
        onClose: () => { codexPanel = null; },
      });
      return true;
    } catch (error) {
      if (current()) setSessionError(error, 'Não foi possível abrir o Codex.');
      return false;
    } finally {
      if (codexOpening === opening) codexOpening = null;
    }
  }

  async function openHrBenefitPanel(provider, gallery = false, { mealRecharge, weekly = false } = {}) {
    const canOpen = () => {
      if (!account || stopped || sessionStatus !== 'authenticated' || flowBusy()) return false;
      const state = store.getState();
      if (weekly) return weeklyRechargeReminders?.[provider]?.visible === true && isWeeklyRechargeMenu(state);
      const { activeFlow, messages } = state;
      if (mealRecharge) return isSupplierPayrollMenu(latestAssistantPoll(messages), activeFlow);
      return !activeFlow || isRhMenu(activeFlow);
    };
    if (!canOpen()) return false;
    if (hrBenefitPanel || hrBenefitOpening) return !mealRecharge;
    closeGalleryOverlays();
    const owner = account, revision = sessionRevision, opening = {};
    hrBenefitOpening = opening;
    const current = () => !stopped && account === owner && sessionRevision === revision && sessionStatus === 'authenticated';
    try {
      if (weekly) await refreshWeeklyRechargeReminder(provider, true);
      const openView = provider === 'Trancid'
        ? (await import('./ui/trancid-recharge-view.js')).openTrancidRechargeView
        : (await import('./ui/swile-view.js')).openSwileView;
      const readProvisionStates = provider === 'Trancid'
        ? (await import('./chat/trancid-provision-status.js')).createTrancidProvisionStatus({
          tokenProvider: async (scopes, options) => {
            if (!current()) throw new Error('A sessão do Energético foi encerrada.');
            const token = await auth.getToken(scopes, options);
            if (!current()) throw new Error('A sessão do Energético foi encerrada.');
            return token;
          },
        }) : undefined;
      if (!current() || hrBenefitOpening !== opening || !canOpen()) return false;
      hrBenefitPanel = openView({
        document: globalThis.document,
        gallery: weekly ? weeklyRechargeReminders[provider].gallery === true : gallery,
        initialGalleryFilter: weekly && provider === 'Swile' ? 'history' : undefined,
        mealItems: mealRecharge?.items,
        readProvisionStates,
        request: async (operation, payload, options) => {
          if (!current()) throw new Error('A sessão do Energético foi encerrada.');
          const result = await requestHrBenefit(provider, operation, payload, options);
          if (current() && operation === 'confirm') void refreshWeeklyRechargeReminder(provider, true);
          return result;
        },
        previewDocument: native.previewMedia && ((blob, fileName, resolveReturnFocus, onClose) =>
          native.previewMedia(blob, fileName, { returnLabel: 'Voltar ao pedido', resolveReturnFocus, onClose })),
        previewDocuments: native.previewMediaCollection && ((items, options) =>
          native.previewMediaCollection(items, { returnLabel: 'Voltar aos pedidos', ...options })),
        closePreview: native.closePreview,
        onClose: handled => {
          hrBenefitPanel = null;
          if (current()) mealRecharge?.onClose(handled);
          if (current()) void refreshWeeklyRechargeReminder(provider);
        },
        onHome: () => { if (current()) return returnToMainMenu(); },
      });
      return true;
    } catch (error) {
      if (current()) setSessionError(error, `Não foi possível abrir a integração ${provider}.`);
      return false;
    } finally {
      if (hrBenefitOpening === opening) hrBenefitOpening = null;
    }
  }

  function closeGalleryOverlays(preserveSacPathologies = false, preserveDepreciationReport = false, preserveDocumentControlReport = false, preserveTaskAssociationReport = false, preserveContractorControlReport = false, preserveGeneral = false) {
    disposeHrBenefitPanel();
    assistantDialog?.dispose();
    assistantDialog = null;
    disposeCodexPanel();
    disposePayrollSheetCreate();
    if (!preserveSacPathologies) disposeSacPathologiesReport();
    if (!preserveDepreciationReport) disposeDepreciationReport();
    if (!preserveDocumentControlReport) disposeDocumentControlReport();
    if (!preserveTaskAssociationReport) disposeTaskAssociationReport();
    if (!preserveContractorControlReport) disposeContractorControlReport();
    if (!preserveGeneral) disposeGeneralSummaryReport();
    for (const gallery of [
      launchGallery,
      ordersGallery,
      tasksGallery,
      paymentLedger,
      trancidReport,
      managementReport,
      cargosTable,
      provisionReport,
      orderValidationReport,
      attendanceSummaryReport,
      stageProgressReport,
      supplierPayrollReport,
      commercialReceiptsReport,
      commercialMilestonesReport,
      commercialDocumentsReport,
      paymentProgrammingGallery,
      recurringExpensesGallery,
      hrPayrollGallery,
      supplierPayroll,
      ...registrationGalleries.values(),
    ]) gallery?.close?.();
  }

  function reportNavigationPanel(action) {
    switch (action) {
      case 'open-tax-guides-report': return registrationGalleries.get('taxGuidesReport');
      case HOLERITE_REPORT_ACTION: return hrPayrollGalleryName === HOLERITE_REPORT_ACTION ? hrPayrollGallery : null;
      case STAGE_GANTT_ACTION: return stageProgressSession?.gantt ? stageProgressReport : null;
      case 'open-dda-report': return registrationGalleries.get('ddaReport');
      case 'open-nfe-report': return registrationGalleries.get('nfeReport');
      case 'open-sicoob-transaction-report': return registrationGalleries.get('sicoobTransactionReport');
      case 'open-provision-report': return provisionReport;
      case 'open-payment-ledger': return paymentLedger;
      case 'open-management-report': return managementReport;
      case 'open-order-validation-report': return orderValidationReport;
      case 'open-document-control-report': return documentControlReport;
      case 'open-task-association-report': return taskAssociationReport;
      case 'open-cargos-table': return cargosTable;
      case 'open-attendance-summary': return attendanceSummaryReport;
      case 'open-stage-progress': return stageProgressSession?.gantt ? null : stageProgressReport;
      case 'open-supplier-payroll-report': return supplierPayrollReport;
      case 'open-trancid-report': return trancidReport;
      case 'open-contractor-control-report': return contractorControlReport;
      case 'open-commercial-receipts': return commercialReceiptsReport;
      case 'open-commercial-milestones': return commercialMilestonesReport;
      case 'open-commercial-documents': return commercialDocumentsReport;
      case 'open-sac-pathologies': return sacPathologiesReport;
      default: return null;
    }
  }

  function decorateControllerReport(panel, action) {
    const root = panel?.element;
    const refresh = event => {
      const button = event.target?.closest?.('button[aria-label^="Atualizar"]');
      if (button && root.contains(button) && !button.disabled) reportSnapshots.invalidate(action);
    };
    root?.addEventListener('click', refresh, true);
    const navigable = decorateReportNavigation(panel, {
      action, onNavigate: target => navigateMascotReport(action, target, decorated),
    });
    const printable = decorateReportPrint(navigable, {
      action, previewMedia: native.previewMedia, closePreview: native.closePreview,
    });
    const decorated = root ? { ...printable, destroy() {
      root?.removeEventListener('click', refresh, true);
      printable.destroy?.();
    } } : printable;
    return decorated;
  }

  async function navigateMascotReport(from, target, originPanel) {
    if (!account || stopped || view.isCamerasOpen?.() || flowBusy() || store.getState().activeFlow || mascotNavigationOpening) return false;
    const neighbors = getReportNeighbors(from);
    if (typeof target !== 'string' || (target !== neighbors.previous && target !== neighbors.next)) return false;
    let sourceRoot;
    if (from === 'open-pending-provisions') {
      if (!pendingProvisionSnapshot || pendingProvisionReminderOpen) return false;
      sourceRoot = globalThis.document?.querySelector('[data-pending-provisions-dialog]:has(.chat-pending-provisions--payments)');
    } else if (from === RHID_MASCOT_ACTION) {
      if (!rhidMascot || rhidMascot.saving) return false;
      sourceRoot = view.getRhidMascotNavigationRoot?.();
      if (!sourceRoot) return false;
    } else {
      const panel = reportNavigationPanel(from);
      if (!panel || (originPanel && panel !== originPanel)) return false;
      if (panel.canNavigate && !panel.canNavigate()) return false;
      sourceRoot = panel.element;
      if (sourceRoot && (!sourceRoot.isConnected || sourceRoot.closest?.('[hidden],[inert],[aria-hidden="true"]'))) return false;
    }
    const navigation = { releaseOrientation: reportOrientationController.beginTransition() };
    mascotNavigationOpening = navigation;
    navigation.releasePresentation = retainReportPresentation(sourceRoot, { onCancel() {
      if (mascotNavigationOpening !== navigation) return;
      cancelMascotOrientationTransition();
      resetMascotNavigationOverlays();
    } });
    let completed = false, released = false, observer;
    const release = (complete = false) => {
      if (released) return;
      released = true;
      observer?.disconnect();
      navigation.releasePresentation({ complete });
      navigation.releaseOrientation();
      if (mascotNavigationOpening === navigation) mascotNavigationOpening = null;
    };
    navigation.release = release;
    const revealDestination = () => {
      if (mascotNavigationOpening !== navigation) return;
      const root = reportNavigationPanel(target)?.element;
      if (root?.isConnected && !root.closest('[hidden],[inert],[aria-hidden="true"]')
        && root.querySelector('.report-navigation-arrow')
        && root.querySelector('[aria-busy="true"], .app-loading')) release(true);
    };
    try {
      resetMascotNavigationOverlays();
      const doc = sourceRoot?.ownerDocument;
      if (doc?.defaultView?.MutationObserver) {
        observer = new doc.defaultView.MutationObserver(revealDestination);
        observer.observe(doc.body, { childList: true, subtree: true, attributes: true,
          attributeFilter: ['hidden', 'inert', 'aria-hidden', 'data-report-action'] });
      }
      const opening = openMascotReport(target);
      revealDestination();
      const result = await opening;
      completed = result && (released || mascotNavigationOpening === navigation);
      return completed;
    } finally {
      release(completed);
    }
  }

  function cancelMascotOrientationTransition() {
    if (mascotNavigationOpening?.release) mascotNavigationOpening.release();
    else {
      mascotNavigationOpening?.releasePresentation?.();
      mascotNavigationOpening?.releaseOrientation();
      mascotNavigationOpening = null;
    }
  }

  function resetMascotNavigationOverlays() {
    if (rhidMascot) {
      disposeRhidMascot();
      view.closeRhidAttendanceAdjustment?.();
      render();
    }
    disposeTrancidReport();
    disposeRhidMonthlyReport();
    // Legacy payment reports do not close other overlays on open. Invalidate
    // both the source and a superseded destination before showing another one.
    galleryOpeningRevision++;
    launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
    paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
    registrationGalleryOpenings.clear();
    closeGalleryOverlays();
    spendingReportsRevision++;
    cargosTableRevision++;
    disposeContractorReports();
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    pendingProvisionSnapshotRevision++;
    pendingProvisionRequest = null;
    pendingProvisionOpenRequest = null;
    pendingProvisionSync = null;
    dismissPendingProvisions();
  }

  function openMascotReport(target) {
    switch (target) {
      case 'open-pending-provisions': return openPendingProvisions();
      case 'open-tax-guides-report': return openRegistrationGallery('taxGuidesReport', 'open-tax-guides-report');
      case RHID_MASCOT_ACTION: return openRhidMascotReport();
      case HOLERITE_REPORT_ACTION: return openHrPayrollGallery('HOLERITE', 'report');
      case STAGE_GANTT_ACTION: return openStageProgress({ gantt: true });
      case 'open-dda-report': return openRegistrationGallery('ddaReport', 'action_dda_report');
      case 'open-nfe-report': return openRegistrationGallery('nfeReport', 'action_nfe_report');
      case 'open-sicoob-transaction-report': return openRegistrationGallery('sicoobTransactionReport', 'action_sicoob_transaction_report');
      case 'open-provision-report': return openPaymentLedger('provision');
      case 'open-payment-ledger': return openPaymentLedger();
      case 'open-management-report': return openPaymentLedger('management');
      case 'open-order-validation-report': return openPaymentLedger('validation');
      case 'open-document-control-report': return openDocumentControlReport();
      case 'open-task-association-report': return openTaskAssociationReport();
      case 'open-cargos-table': return openCargosTable();
      case 'open-attendance-summary': return openAttendanceSummary();
      case 'open-stage-progress': return openStageProgress();
      case 'open-supplier-payroll-report': return openSupplierPayrollReport();
      case 'open-trancid-report': return openTrancidReport();
      case 'open-contractor-control-report': return openContractorControlReport();
      case 'open-commercial-receipts': return openCommercialReceipts();
      case 'open-commercial-milestones': return openCommercialMilestones();
      case 'open-commercial-documents': return openCommercialDocuments();
      case 'open-sac-pathologies': return openSacPathologies();
      default: return false;
    }
  }

  function confirmGalleryAttachmentMenu() {
    return sendText("", "input_continue", {
      allowAttachmentTrayNavigation: true, preserveDraft: true, preserveAttachmentTray: true, silent: true,
      requireAttachmentStagingMenu: true,
    });
  }

  async function newGalleryTrayFiles(files, state, assertSession) {
    const staged = [
      ...state.pendingFiles.map(({ file }) => ({ file, fileName: file?.name, mimeType: file?.type, size: file?.size })),
      ...unsubmittedUserAttachments(state.attachments).filter(item => item.mediaUrl),
    ];
    const additions = [];
    for (const file of files) {
      const matches = staged.filter(item => item.fileName === file.name
        && item.mimeType === file.type && item.size === file.size);
      let identical = false;
      if (matches.length) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        for (const item of matches) {
          const blob = item.file || await withTimeout(client.fetchMedia(item, { maxBytes: file.size }),
            mediaLoadTimeoutMs, "A leitura do anexo da barra demorou mais que o esperado.");
          assertSession();
          const previous = new Uint8Array(await blob.arrayBuffer());
          if (bytes.length === previous.length && bytes.every((byte, index) => byte === previous[index])) {
            identical = true;
            break;
          }
        }
      }
      if (!identical) additions.push(file);
    }
    return additions;
  }

  function galleryAddToTray(assertSession) {
    return async ({ blob, fileName, attachments } = {}) => {
      assertSession();
      const initial = store.getState();
      if (flowBusy()) return false;
      const reuseMenu = isAttachmentStagingSubmenu(initial.activeFlow)
        || (!initial.activeFlow && (initial.attachments.length > 0 || isMainMenuPrompt(latestAssistantPoll(initial.messages)?.question)));
      if (!blob || typeof blob.slice !== "function" || typeof blob.arrayBuffer !== "function") {
        throw new Error("O anexo selecionado não está disponível para adicionar.");
      }
      const FileConstructor = globalThis.File;
      const selected = Array.isArray(attachments) && attachments.length
        ? attachments
        : [{ source: blob, fileName }];
      const files = [];
      for (const item of selected) {
        assertSession();
        const source = item?.source ?? item?.blob ?? blob;
        const attachmentBlob = await (typeof source === 'function' ? source({}) : source);
        assertSession();
        if (!attachmentBlob || typeof attachmentBlob.slice !== "function"
          || typeof attachmentBlob.arrayBuffer !== "function") {
          throw new Error(`O anexo ${String(item?.fileName || "selecionado")} não está disponível para adicionar.`);
        }
        const name = String(item?.fileName || fileName || "anexo");
        const type = String(attachmentBlob.type || "application/octet-stream");
        const file = typeof FileConstructor === "function"
          ? new FileConstructor([attachmentBlob], name, { type })
          : Object.assign(new Blob([attachmentBlob], { type }), { name });
        validateAttachment(file);
        files.push(file);
      }

      if (store.getState().activeFlow !== initial.activeFlow || flowBusy()) return false;
      if (reuseMenu) {
        // A submenu already accepts staged files. Confirm it with the VM
        // before uploading so a draft opened on another device stays separate.
        const synchronized = await confirmGalleryAttachmentMenu();
        if (!synchronized || !await waitForResponseTransition()) return false;
        assertSession();
        const menu = store.getState();
        const additions = await newGalleryTrayFiles(files, menu, assertSession);
        assertSession();
        if (store.getState().activeFlow !== menu.activeFlow || flowBusy()) return false;

        // Keep failed uploads in the tray with their original request IDs.
        // Retrying one file there must never replay the other selected files.
        for (const file of additions) {
          file.uploadMessageId = newUploadMessageId();
          file.galleryTrayUpload = true;
        }
        closeGalleryOverlays();
        if (additions.length) await queueSelectedFiles(() => additions, { preserveFailedFiles: true });
        assertSession();
        return true;
      }

      const returnedToMenu = await sendText("", PORTAL_MAIN_MENU_CONFIRM_ID, { requireMenuResult: true });
      if (!returnedToMenu) return false;
      assertSession();
      closeGalleryOverlays();
      return queueSelectedFiles(() => files);
    };
  }

  function openGalleryMedia(sourceItems, assertSession, previewOptions) {
    assertSession();
    const items = (Array.isArray(sourceItems) ? sourceItems : []).map(item => ({
      ...item,
      fileName: String(item?.fileName || "arquivo"),
      source: item?.source,
    })).filter(item => item.source != null);
    const first = items[0];
    if (!first) return undefined;
    const options = { onAddToTray: galleryAddToTray(assertSession), ...previewOptions };
    if (typeof native.previewMediaCollection === "function") {
      return native.previewMediaCollection(items, options);
    }
    if (typeof native.previewMedia === "function") {
      return native.previewMedia(first.source, first.fileName, options);
    }
    return showMedia(first.source, first.fileName).then(result => {
      previewOptions?.onClose?.();
      return result;
    });
  }

  function ordersGalleryTokenProvider(assertSession, resumeAction = ORDERS_GALLERY_ID, getResumeOptions) {
    const inFlight = new Map();
    return async (scopes, options = {}) => {
      assertSession();
      const forceRefresh = options?.forceRefresh === true;
      const key = JSON.stringify({ scopes: scopes ? [...scopes].sort() : null, forceRefresh });
      if (inFlight.has(key)) return inFlight.get(key);
      const request = Promise.resolve().then(async () => {
        assertSession();
        try {
          const token = await auth.getToken(scopes, forceRefresh ? { forceRefresh: true } : undefined);
          assertSession();
          return token;
        } catch (error) {
          assertSession();
          if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
          await auth.authorize(scopes, { resumeAction, ...getResumeOptions?.() });
          assertSession();
          const token = await auth.getToken(scopes, forceRefresh ? { forceRefresh: true } : undefined);
          assertSession();
          return token;
        }
      });
      inFlight.set(key, request);
      try {
        return await request;
      } finally {
        inFlight.delete(key);
      }
    };
  }

  async function getOrdersGalleryData(assertSession, resumeAction = ORDERS_GALLERY_ID) {
    const cacheKey = String(resumeAction || ORDERS_GALLERY_ID);
    if (ordersGalleryData.has(cacheKey)) return ordersGalleryData.get(cacheKey);
    if (ordersGalleryDataOpening.has(cacheKey)) return ordersGalleryDataOpening.get(cacheKey);
    const opening = Promise.resolve().then(() => ordersGalleryDataFactory({
      tokenProvider: ordersGalleryTokenProvider(assertSession, resumeAction),
    }));
    ordersGalleryDataOpening.set(cacheKey, opening);
    try {
      const data = await opening;
      assertSession();
      if (!data) throw new Error("A consulta de pedidos do SharePoint não está disponível.");
      if (ordersGalleryDataOpening.get(cacheKey) === opening) ordersGalleryData.set(cacheKey, data);
      return data;
    } finally {
      if (ordersGalleryDataOpening.get(cacheKey) === opening) ordersGalleryDataOpening.delete(cacheKey);
    }
  }

  function disposeSupplierPayroll() {
    supplierPayroll?.destroy?.();
    supplierPayroll = null;
    supplierPayrollOpening = null;
    payrollProvision?.destroy?.();
    payrollProvision = null;
    payrollProvisionOpening = null;
  }

  async function openPayrollProvision() {
    if (!account || stopped || flowBusy()) return false;
    const { messages, activeFlow } = store.getState();
    if (!isSupplierPayrollMenu(latestAssistantPoll(messages), activeFlow)) return false;
    if (payrollProvisionOpening) return payrollProvisionOpening;
    const owner = account, revision = sessionRevision;
    const current = () => !stopped && account === owner && sessionRevision === revision;
    const assertSession = () => {
      if (!current()) throw new Error('A sessão de provisão da folha foi encerrada.');
    };
    const opening = (async () => {
      try {
        if (!payrollProvision) {
          const prepareToken = ordersGalleryTokenProvider(assertSession, PAYROLL_PROVISION_REPLY_ID);
          let preparing = true;
          const tokenProvider = async (scopes, options) => {
            assertSession();
            const token = await (preparing ? prepareToken(scopes, options) : auth.getToken(scopes, options));
            assertSession();
            return token;
          };
          const data = await supplierPayrollDataFactory({ tokenProvider, assertSession });
          assertSession();
          await data.prepare?.({ provisions: true });
          assertSession();
          preparing = false;
          const panel = await payrollProvisionFactory({
            data, assertSession, sessionKey: owner.homeAccountId,
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (!current()) { panel.destroy?.(); return false; }
          payrollProvision = panel;
        }
        await payrollProvision.open();
        assertSession();
        return true;
      } catch (error) {
        if (current()) setSessionError(error, 'Não foi possível abrir a provisão da folha.');
        return false;
      }
    })();
    payrollProvisionOpening = opening;
    try { return await opening; }
    finally { if (payrollProvisionOpening === opening) payrollProvisionOpening = null; }
  }

  function disposeMealVoucher() {
    for (const panel of voucherPanels.values()) panel.destroy?.();
    voucherPanels.clear();
    mealVoucherOpening = null;
  }

  function disposePayrollBreakdown() {
    payrollBreakdown?.destroy?.();
    payrollBreakdown = null;
    payrollBreakdownOpening = null;
  }

  async function openPayrollBreakdown() {
    if (!account || stopped || flowBusy()) return false;
    const state = store.getState();
    if (!isPayrollBreakdownMenu(latestAssistantPoll(state.messages))) return false;
    if (payrollBreakdownOpening) return payrollBreakdownOpening;
    const owner = account, revision = sessionRevision;
    let allowAuthorization = true;
    const assertSession = () => {
      if (stopped || account !== owner || sessionRevision !== revision) throw new Error('A sessão de desdobramento da folha foi encerrada.');
    };
    const tokenProvider = async scopes => {
      assertSession();
      try { const token = await auth.getToken(scopes); assertSession(); return token; }
      catch (error) {
        assertSession();
        if (error?.code !== 'AUTH_REQUIRED' || !allowAuthorization || typeof auth.authorize !== 'function') throw error;
        await auth.authorize(scopes, { resumeAction: PAYROLL_BREAKDOWN_REPLY_ID });
        assertSession();
        const token = await auth.getToken(scopes); assertSession(); return token;
      }
    };
    const opening = (async () => {
      try {
        if (!payrollBreakdown) {
          const data = await payrollBreakdownDataFactory({ tokenProvider, assertSession });
          assertSession(); await data.prepare?.(); assertSession(); allowAuthorization = false;
          const panel = await payrollBreakdownFactory({ data, assertSession, sessionKey: owner.homeAccountId, onHome: () => { assertSession(); return returnToMainMenu(); } });
          if (stopped || account !== owner || sessionRevision !== revision) { panel.destroy?.(); return false; }
          payrollBreakdown = panel;
        }
        const opened = await payrollBreakdown.open(); assertSession(); return opened !== false;
      } catch (error) {
        if (!stopped && account === owner && sessionRevision === revision) setSessionError(error, 'Não foi possível abrir o desdobramento da folha.');
        return false;
      }
    })();
    payrollBreakdownOpening = opening;
    try { return await opening; } finally { if (payrollBreakdownOpening === opening) payrollBreakdownOpening = null; }
  }

  async function openMealVoucher(voucherType = 'meal') {
    if (!account || stopped || flowBusy()) return false;
    const state = store.getState();
    if (!isSupplierPayrollMenu(latestAssistantPoll(state.messages), state.activeFlow)) return false;
    if (mealVoucherOpening) return mealVoucherOpening.voucherType === voucherType && mealVoucherOpening.promise;
    const voucher = VOUCHER_TYPES[voucherType];
    const resumeAction = voucherType === 'transport' ? TRANSPORT_VOUCHER_REPLY_ID : MEAL_VOUCHER_REPLY_ID;
    const owner = account, revision = sessionRevision;
    let allowAuthorization = true;
    const assertSession = () => {
      if (stopped || account !== owner || sessionRevision !== revision) throw new Error(`A sessão de ${voucher.name} foi encerrada.`);
    };
    const tokenProvider = async scopes => {
      assertSession();
      try { return await auth.getToken(scopes); }
      catch (error) {
        if (error?.code !== 'AUTH_REQUIRED' || !allowAuthorization || typeof auth.authorize !== 'function') throw error;
        await auth.authorize(scopes, { resumeAction });
        assertSession();
        return auth.getToken(scopes);
      }
    };
    const opening = (async () => {
      try {
        let panel = voucherPanels.get(voucherType);
        if (!panel) {
          const data = await mealVoucherDataFactory({ tokenProvider, assertSession, voucherType });
          assertSession();
          await data.prepare?.();
          assertSession();
          allowAuthorization = false;
          const attachmentTray = createMealVoucherTray({store,assertSession,
            pickFiles:()=>queueSelectedFiles(()=>native.pickDocuments(),{preserveFailedFiles:true}),
            capture:()=>capturePhotoOrScan({preserveFailedFiles:true}),
            open:openFile, remove:(id,kind)=>kind === 'pending' ? removeFile(id) : removeAttachment(id,{confirm:false}),
            load:loadAttachment, deleteAttachment:(id, options)=>client.deleteAttachment(id, options),
          });
          panel = await mealVoucherFactory({ data, assertSession, attachmentTray, sessionKey: owner.homeAccountId, voucherType,
            onSwileRecharge: voucherType === 'meal' ? (items, onClose) => { assertSession(); return openHrBenefitPanel('Swile', false, { mealRecharge: { items, onClose } }); } : undefined,
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (stopped || account !== owner || sessionRevision !== revision) { panel.destroy?.(); return false; }
          voucherPanels.set(voucherType, panel);
        }
        for (const other of voucherPanels.values()) if (other !== panel) other.close?.();
        await panel.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === owner && sessionRevision === revision) setSessionError(error, `Não foi possível abrir o lançamento de ${voucher.name}.`);
        return false;
      }
    })();
    const request = { voucherType, promise: opening };
    mealVoucherOpening = request;
    try { return await opening; } finally { if (mealVoucherOpening === request) mealVoucherOpening = null; }
  }

  function payrollReceiptTrayAccess(assertSession) {
    const receiptTray = () => {
      assertSession();
      const current = store.getState();
      return [
        ...current.attachments.map(item => ({ ...item, receiptId: `attachment:${item.id}` })),
        ...current.pendingFiles.filter(item => item.status !== "failed" && !item.hideFromAttachmentTray)
          .map(item => ({ ...item, fileName: item.file.name, receiptId: `pending:${item.id}` })),
      ];
    };
    return {
      getReceiptAttachments: () => receiptTray().map(item => ({
        id: item.receiptId, fileName: item.fileName, source: item.file || item.mediaUrl,
      })),
      pickReceiptAttachments: async kind => {
        assertSession();
        if (!["photo", "file"].includes(kind)) throw new Error("Tipo de comprovante inválido.");
        const picker = kind === "photo" ? native.pickPhotos : native.pickDocuments;
        if (typeof picker !== "function") throw new Error("A busca de comprovantes não está disponível neste dispositivo.");
        const selected = await picker.call(native);
        assertSession();
        return Array.from(selected || [], file => {
          const type = String(file.type || "").split(";", 1)[0].trim().toLowerCase();
          // Providers without MIME metadata use a generic blob type. As with
          // tray downloads, validate these files by their supported extension.
          if (!["application/octet-stream", "binary/octet-stream"].includes(type)) return file;
          return new File([file], file.name, { type: "", lastModified: Number(file.lastModified) || 0 });
        });
      },
      readReceiptAttachment: async (fileId, reference) => {
        assertSession();
        const find = () => receiptTray().find(item => item.receiptId === String(fileId));
        const item = find();
        if (!item) throw new Error("Este comprovante não está mais na bandeja de anexos.");
        if (reference && (reference.fileName !== item.fileName || reference.source !== (item.file || item.mediaUrl)))
          throw new Error("Este comprovante foi alterado na bandeja de anexos. Abra a seleção novamente.");
        const blob = await loadAttachment(item);
        assertSession();
        const current = find();
        if (!current || current.fileName !== item.fileName || current.file !== item.file
          || current.mediaUrl !== item.mediaUrl) throw new Error("Este comprovante foi alterado ou removido da bandeja de anexos.");
        const normalizeType = value => String(value || "").split(";", 1)[0].trim().toLowerCase();
        const specificType = value => !["", "application/octet-stream", "binary/octet-stream"].includes(value);
        const downloadedType = normalizeType(blob.type), metadataType = normalizeType(item.mimeType || item.file?.type);
        return new File([blob], item.fileName, {
          type: specificType(downloadedType) ? downloadedType : specificType(metadataType) ? metadataType : "",
          lastModified: Number(item.file?.lastModified) || 0,
        });
      },
    };
  }

  async function openSupplierPayroll() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    const state = store.getState();
    if (!isSupplierPayrollMenu(latestAssistantPoll(state.messages), state.activeFlow)) return false;
    if (supplierPayrollOpening) return supplierPayrollOpening;
    const payrollAccount = account;
    const payrollRevision = sessionRevision;
    let allowAuthorization = true;
    const assertSession = () => {
      if (stopped || account !== payrollAccount || sessionRevision !== payrollRevision) throw new Error("A sessão da folha de pagamento foi encerrada.");
    };
    const tokenProvider = async scopes => {
      assertSession();
      let token;
      try { token = await auth.getToken(scopes); }
      catch (error) {
        assertSession();
        if (error?.code !== "AUTH_REQUIRED" || !allowAuthorization || typeof auth.authorize !== "function") throw error;
        await auth.authorize(scopes, { resumeAction: PAYROLL_LAUNCH_REPLY_ID });
        assertSession();
        token = await auth.getToken(scopes);
      }
      assertSession();
      return token;
    };
    const opening = (async () => {
      try {
        if (!supplierPayroll) {
          const data = await supplierPayrollDataFactory({
            tokenProvider,
            assertSession,
          });
          assertSession();
          await data.prepare?.({ weekly: true });
          assertSession();
          allowAuthorization = false;
          const panel = await supplierPayrollFactory({
            data,
            assertSession,
            ...payrollReceiptTrayAccess(assertSession),
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (stopped || account !== payrollAccount || sessionRevision !== payrollRevision) { panel.destroy?.(); return false; }
          supplierPayroll = panel;
        }
        await supplierPayroll.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === payrollAccount && sessionRevision === payrollRevision) setSessionError(error, "Não foi possível abrir a folha de pagamento.");
        return false;
      }
    })();
    supplierPayrollOpening = opening;
    try { return await opening; }
    finally { if (supplierPayrollOpening === opening) supplierPayrollOpening = null; }
  }

  function disposeHrPayrollGallery() {
    disposePayrollSheetCreate();
    if (weeklyPayslipSignatureCapture) {
      weeklyPayslipSignatureCapture = null;
      view.cancelSignaturePad?.();
    }
    if (signaturePlacementOverride?.kind === 'weekly-payslip') invalidateSignaturePlacement({ clearOverride: true });
    hrPayrollGallery?.destroy?.();
    hrPayrollGallery = null;
    hrPayrollGalleryName = "";
    hrPayrollGalleryData = null;
  }

  function galleryOpeningGuard(openingAccount) {
    const navigationRevision = galleryOpeningRevision, openingSessionRevision = sessionRevision;
    return () => !stopped && account === openingAccount && sessionRevision === openingSessionRevision
      && galleryOpeningRevision === navigationRevision;
  }

  function galleryCreationHandler(galleryId, assertSession) {
    const action = GALLERY_CREATION_ACTIONS[galleryId];
    if (!action) throw new Error("O fluxo de criação desta galeria não foi identificado.");
    // Cached galleries survive report navigation; only account lifetime expires
    // their creation callback. The UI separately guards closed/destroyed panels.
    const creationAccount = account, creationRevision = sessionRevision;
    return async () => {
      if (stopped || account !== creationAccount || sessionRevision !== creationRevision || flowBusy()) return false;
      assertSession();
      const panel = REGISTRATION_GALLERY_KIND[galleryId]
        ? registrationGalleries.get(REGISTRATION_GALLERY_KIND[galleryId])
        : { [LAUNCH_GALLERY_ID]: launchGallery, [ORDERS_GALLERY_ID]: ordersGallery,
          [TASKS_GALLERY_ID]: tasksGallery, [PAYMENT_PROGRAMMING_GALLERY_ID]: paymentProgrammingGallery,
          [RECURRING_EXPENSES_GALLERY_ID]: recurringExpensesGallery }[galleryId];
      const openOptions = panel && registrationGalleryOpenOptions.get(panel);
      const result = await sendText(action[1], action[0]);
      const flow = store.getState().activeFlow;
      if (result && panel && flow && account === creationAccount && sessionRevision === creationRevision && !stopped) {
        galleryCreationReturn = { panel, openOptions, account, revision: sessionRevision,
          contexts: [{ id: flow.id, contextId: flow.contextId }] };
      }
      return result;
    };
  }

  function galleryContextMatches(flow, context) {
    return Boolean(flow && context && flow.id === context.id
      && String(flow.contextId || '') === String(context.contextId || ''));
  }

  function reconcileGalleryCreationReturn(previous, active, replyId, poll, result) {
    const origin = galleryCreationReturn;
    if (!origin) return;
    const contexts = origin.contexts, current = contexts.at(-1);
    if (origin.account !== account || origin.revision !== sessionRevision || stopped
      || !galleryContextMatches(previous, current)) { galleryCreationReturn = null; return; }
    const selected = poll?.options?.find(option => [option.reply, option.id].includes(replyId));
    const ordinaryReply = !replyId || Boolean(selected) || ['input_continue', 'filter_query', 'filter_clear', 'refresh_options'].includes(replyId);
    const back = replyId === NAVIGATION_BACK_ID;
    const completed = hasCompletedSubmission(result);
    const registered = result.results?.some(item => item?.financial_catalog_registered === true
      || Object.entries(item || {}).some(([key, value]) => /^embedded_.*_registered$/.test(key) && value === true));
    const parent = contexts.findIndex(context => context.id === active?.id);
    // A child may restore a suspended parent with updated registered fields.
    if (parent >= 0 && parent < contexts.length - 1 && (back || ordinaryReply)
      && (galleryContextMatches(active, contexts[parent]) || completed || registered)) {
      contexts.splice(parent + 1);
      contexts[parent] = { id: active.id, contextId: active.contextId };
      return;
    }
    if (completed) { galleryCreationReturn = null; return; }
    if (galleryContextMatches(active, current)) return;
    // Backend contextId hashes include answers and step: retain only confirmed
    // answers/current controls or Back within this exact owned flow.
    if (active?.id === current.id && active.contextId && (back || ordinaryReply)) {
      contexts[contexts.length - 1] = { id: active.id, contextId: active.contextId };
      return;
    }
    const choice = String(selected?.id || '').match(/^choice:([^:]+):(.+)$/);
    const rawReply = String(selected?.reply || replyId || '').replace(/^choice:[^:]+:/, '');
    const target = selected && GALLERY_EMBEDDED_REGISTRATIONS.find(([replies, parents, , steps]) => replies.includes(rawReply)
        && parents.includes(previous.id) && (!steps || steps.includes(choice?.[1] || poll.databaseFilterKey)))?.[2];
    if (target && active?.id === target && active.contextId && contexts.length < 8) {
      contexts.push({ id: active.id, contextId: active.contextId });
      return;
    }
    // Only Back leaving the root may consume the return point in its caller.
    if (!back || contexts.length !== 1) galleryCreationReturn = null;
  }

  async function returnToPreviousFlowStep(command) {
    const origin = galleryCreationReturn;
    const ownsCurrent = origin && origin.account === account && origin.revision === sessionRevision
      && galleryContextMatches(store.getState().activeFlow, origin.contexts.at(-1));
    const canRestore = ownsCurrent && origin.contexts.length === 1;
    if (!ownsCurrent) galleryCreationReturn = null;
    // Back keeps step navigation; leaving the flow abandons it directly.
    const result = await sendText(command.label, command.replyId, {
      allowAttachmentTrayNavigation: true,
      exitLegacyTransfer: true,
      preservePendingFiles: true,
    });
    if (result && canRestore && galleryCreationReturn === origin && !stopped
      && account === origin.account && sessionRevision === origin.revision
      && !galleryContextMatches(store.getState().activeFlow, origin.contexts[0])) {
      galleryCreationReturn = null;
      closeGalleryOverlays();
      try {
        if (await origin.panel.open(origin.openOptions) === false) return false;
      } catch (error) {
        setSessionError(error, 'Não foi possível retornar à galeria.');
        return false;
      }
    }
    return result;
  }

  function disposePayrollSheetCreate() {
    payrollSheetCreateRevision++;
    payrollSheetCreateOpening = null;
    const panel = payrollSheetCreate;
    payrollSheetCreate = null;
    panel?.destroy?.();
  }

  function payrollSheetAttemptsFor(creationAccount) {
    const key = creationAccount.homeAccountId || creationAccount.localAccountId
      || creationAccount.username || creationAccount.id || creationAccount;
    if (!payrollSheetAttemptsByAccount.has(key)) payrollSheetAttemptsByAccount.set(key, new Map());
    return payrollSheetAttemptsByAccount.get(key);
  }

  async function openPayrollSheetCreate() {
    if (!account || stopped || flowBusy()) return false;
    if (payrollSheetCreateOpening) return payrollSheetCreateOpening;
    if (payrollSheetCreate) return payrollSheetCreate.open();
    closeGalleryOverlays();
    const creationAccount = account, creationSession = sessionRevision;
    const revision = payrollSheetCreateRevision;
    const current = () => !stopped && account === creationAccount && sessionRevision === creationSession
      && revision === payrollSheetCreateRevision;
    const assertSession = () => { if (!current()) throw new Error('A sessão do cadastro de folha foi encerrada.'); };
    const opening = Promise.resolve().then(async () => {
      let panel;
      try {
        const data = await hrPayrollGalleryDataFactory({
          tokenProvider: ordersGalleryTokenProvider(assertSession, 'action_hr_create_idfolha'), assertSession,
          sheetCreationAttempts: payrollSheetAttemptsFor(creationAccount),
        });
        assertSession();
        panel = await payrollSheetCreateFactory({
          loadOptions: async options => { assertSession(); const result = await data.loadSheetOptions(options); assertSession(); return result; },
          save: async (draft, options) => { assertSession(); const result = await data.saveSheet(draft, options); assertSession(); return result; },
          onSaved: () => {},
          onClose: () => {
            if (payrollSheetCreate !== panel || !current()) return;
            disposePayrollSheetCreate();
            void openHrPayrollGallery('IDFOLHA');
          },
          onAbandon: () => {
            if (payrollSheetCreate !== panel || !current()) return;
            disposePayrollSheetCreate();
            return returnToMainMenu();
          },
        });
        if (!current()) { panel?.destroy?.(); return false; }
        payrollSheetCreate = panel;
        await panel.open();
        return current();
      } catch (error) {
        if (current()) setSessionError(error, 'Não foi possível abrir o cadastro de folha.');
        if (payrollSheetCreate === panel) disposePayrollSheetCreate();
        else panel?.destroy?.();
        return false;
      } finally {
        if (payrollSheetCreateOpening === opening) payrollSheetCreateOpening = null;
      }
    });
    payrollSheetCreateOpening = opening;
    return opening;
  }

  async function openHrPayrollGallery(gallery, presentation = "gallery") {
    const isReport = gallery === "HOLERITE" && presentation === "report";
    const weekly = gallery === "HOLERITE" && presentation === "weekly";
    const accounting = gallery === "HOLERITE" && presentation === "accounting";
    const panelName = accounting ? ACCOUNTING_PAYSLIPS_ACTION
      : weekly ? WEEKLY_PAYSLIPS_ACTION : isReport ? HOLERITE_REPORT_ACTION : gallery;
    const payslipPlace = isReport ? "ao relatório" : "à galeria";
    if (!["IDFOLHA", "FOLHAPGTO", "HOLERITE"].includes(gallery) || !account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (hrPayrollGalleryOpening) return hrPayrollGalleryOpening;
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const gallerySession = sessionRevision;
    const assertSession = () => {
      if (stopped || account !== galleryAccount || sessionRevision !== gallerySession) throw new Error("A sessão da galeria foi encerrada.");
    };
    const opening = Promise.resolve().then(async () => {
      try {
        if (hrPayrollGalleryName !== panelName) {
          disposeHrPayrollGallery();
          const isPayslip = gallery === "HOLERITE";
          const resumeAction = accounting || weekly || isReport ? panelName : isPayslip ? "action_hr_gallery_holerite"
            : gallery === "IDFOLHA" ? "action_hr_gallery_idfolha" : "action_hr_gallery_folhapgto";
          const galleryToken = ordersGalleryTokenProvider(assertSession, resumeAction);
          const data = await hrPayrollGalleryDataFactory({
            tokenProvider: galleryToken,
            assertSession,
            ...(accounting ? { accounting } : {}),
            createLockedPayment: async fields => {
              assertSession();
              const result = await client.launchGalleryRequest('payroll_legacy_link', { fields });
              assertSession();
              return result;
            },
          });
          if (!openingIsCurrent()) return false;
          assertSession();
          if (typeof data?.loadPage !== "function"
            || (gallery === "IDFOLHA" && typeof data?.loadPaymentsForPayrollId !== "function")
            || (isPayslip && !accounting && typeof data?.downloadPayslip !== "function")
            || (accounting && !['listSignedPayslips', 'downloadSignedPayslip', 'uploadSignedPayslips'].every(name => typeof data[name] === 'function'))) {
            throw new Error("A consulta das listas de folha do SharePoint não está disponível.");
          }
          hrPayrollGalleryData = data;
          let panel;
          let payslipPreview = null;
          function closePayslip() {
            if (!payslipPreview) return;
            payslipPreview.abort();
            payslipPreview = null;
            native.closePreview?.();
          }
          async function previewPayslip(source, fileName, { signal, resolveReturnFocus, loadErrorMessage,
            row, onSigned, signedOnly = false, onSign, signLabel } = {}) {
            assertSession();
            if (payslipPreview || signal?.aborted || hrPayrollGallery !== panel) return;
            const preview = payslipPreview = new AbortController();
            const cancel = () => { if (payslipPreview === preview) closePayslip(); };
            signal?.addEventListener('abort', cancel, { once: true });
            const release = () => {
              if (payslipPreview === preview) payslipPreview = null;
              preview.abort();
              signal?.removeEventListener('abort', cancel);
            };
            const bindSource = (load, collection = false) => async options => {
              assertSession();
              const viewer = options?.signal;
              // Moving within a collection cancels just the current file.
              const read = collection ? new AbortController() : preview;
              const abort = () => read.abort(viewer.reason);
              const cancelRead = () => read.abort(preview.signal.reason);
              if (collection) {
                if (preview.signal.aborted) cancelRead();
                else preview.signal.addEventListener('abort', cancelRead, { once: true });
              }
              if (viewer?.aborted) abort();
              else viewer?.addEventListener('abort', abort, { once: true });
              try {
                read.signal.throwIfAborted();
                return await load({ ...options, signal: read.signal });
              } finally {
                viewer?.removeEventListener('abort', abort);
                if (collection) preview.signal.removeEventListener('abort', cancelRead);
              }
            };
            const settings = { onClose: release, returnLabel: `Voltar ${payslipPlace} de holerites`, resolveReturnFocus, loadErrorMessage,
              ...(onSign ? { onSign, signLabel } : {}),
              ...(isReport ? { layout: 'payslip-report-pdf' } : {}) };
            let usingCollection = false;
            try {
              if (row && typeof data.listSignedPayslips === 'function' && typeof data.downloadSignedPayslip === 'function') {
                const previewFiles = signedOnly && typeof data.listPayslipPreviewFiles === 'function'
                  && typeof data.downloadPayslipAttachment === 'function'
                  ? await data.listPayslipPreviewFiles(row, { signal: preview.signal }) : null;
                const files = previewFiles ? previewFiles.filter(file => file.signed)
                  : await data.listSignedPayslips(row, { signal: preview.signal });
                assertSession();
                preview.signal.throwIfAborted();
                onSigned?.(files.length > 0);
                if (files.length) {
                  const sorted = [...files].sort((a, b) => (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0));
                  const otherFiles = previewFiles ? previewFiles.filter(file => !file.signed)
                    .sort((a, b) => Number(a.name.endsWith('.json')) - Number(b.name.endsWith('.json'))
                      || (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0)) : [];
                  if (typeof native.previewMediaCollection !== 'function' || (signedOnly && sorted.length + otherFiles.length === 1)) {
                    const [first] = sorted;
                    await showMedia(bindSource(options => data.downloadSignedPayslip(row, first, options)), first.name, settings);
                    return;
                  }
                  usingCollection = true;
                  const items = sorted.map((file, index) => ({
                    fileName: file.name,
                    label: sorted.length === 1 ? 'Assinado' : `Assinado ${index + 1} de ${sorted.length}`,
                    source: bindSource(options => data.downloadSignedPayslip(row, file, options), true),
                  }));
                  for (const file of otherFiles) {
                    const proof = /^Holerite-\d+-WhatsApp-[a-z0-9]+\.(pdf|json)$/i.exec(file.name);
                    items.push({ fileName: file.name,
                      label: proof ? (proof[1].toLowerCase() === 'pdf' ? 'Comprovante WhatsApp' : 'Registro criptográfico') : file.label || file.name,
                      source: bindSource(options => data.downloadPayslipAttachment(row, file, options), true),
                    });
                  }
                  if (!signedOnly) items.push({ fileName, label: 'Modelo', source: bindSource(source, true) });
                  await native.previewMediaCollection(items, { ...settings, signal: preview.signal });
                  return;
                }
              }
              if (signedOnly) throw new Error('Não há via assinada disponível para este holerite.');
              await showMedia(bindSource(source), fileName, settings);
            } catch (error) {
              const cancelled = preview.signal.aborted;
              release();
              if (!cancelled) throw error;
            } finally {
              if (!native.previewMedia && !usingCollection) release();
            }
          }
          panel = await hrPayrollGalleryFactory({
            gallery, presentation,
            ...(isPayslip ? {
              ...(isReport && typeof data.loadBlankPayslipSuppliers === 'function' && typeof data.downloadBlankPayslips === 'function' ? {
                loadBlankPayslipSuppliers: async options => {
                  assertSession();
                  const suppliers = await data.loadBlankPayslipSuppliers(options);
                  assertSession();
                  return suppliers;
                },
                openBlankPayslips: (suppliers, options) => {
                  if (typeof native.previewMedia !== 'function') throw new Error('O visualizador de PDFs não está disponível.');
                  return previewPayslip(sourceOptions => data.downloadBlankPayslips(suppliers, sourceOptions), 'Holerites-em-branco.pdf', {
                    ...options,
                    loadErrorMessage: 'Não foi possível preparar os holerites em branco. Volte à seleção de fornecedores e tente novamente.',
                  });
                },
              } : {}),
              ...(['loadPayslipSuppliers', 'loadPayslipPayments', 'createPayslip'].every(name => typeof data[name] === 'function') ? {
                loadPayslipSuppliers: async options => {
                  await galleryToken(['Sites.ReadWrite.All']);
                  options.signal?.throwIfAborted();
                  await galleryToken([`https://${SHAREPOINT_SITES.personal.host}/AllSites.Write`]);
                  options.signal?.throwIfAborted();
                  return data.loadPayslipSuppliers(options);
                },
                loadPayslipPayments: (id, options) => data.loadPayslipPayments(id, options),
                createPayslip: (draft, options) => data.createPayslip(draft, options),
              } : {}),
              listSignedPayslips: typeof data.listSignedPayslips === 'function'
                ? (row, options) => data.listSignedPayslips(row, options) : undefined,
              ...(weekly && ['loadPayslipContact', 'loadPayslipContacts', 'savePayslipContact']
                .every(name => typeof data[name] === 'function') ? {
                loadPayslipContact: (row, options) => data.loadPayslipContact(row, options),
                loadPayslipContacts: (rows, options) => data.loadPayslipContacts(rows, options),
                savePayslipContact: (row, kind, input, previous, options) =>
                  data.savePayslipContact(row, kind, input, previous, options),
              } : {}),
              ...(weekly && typeof data.deleteSignedPayslip === 'function'
                ? { deleteSignedPayslip: (row, file, options) => data.deleteSignedPayslip(row, file, options) } : {}),
              ...(typeof data.uploadSignedPayslips === 'function' && typeof data.listSignedPayslips === 'function'
                && typeof data.downloadSignedPayslip === 'function' ? {
                pickSignedPayslip: async (source, { signal } = {}) => {
                  assertSession();
                  if (signal?.aborted || hrPayrollGallery !== panel) return [];
                  const picker = { files: native.pickDocuments, scan: native.scanDocument,
                    photos: native.pickPhotos, camera: native.capturePhoto }[source];
                  if (typeof picker !== 'function') throw new Error('Esta opção não está disponível neste dispositivo.');
                  const files = await picker.call(native);
                  assertSession();
                  return signal?.aborted || hrPayrollGallery !== panel ? [] : files;
                },
                uploadSignedPayslips: (row, files, options) => data.uploadSignedPayslips(row, files, weekly ? { ...options, weekly } : options),
                openSignedPayslip: async (row, file, { signal, onClose, returnLabel, editorAttachment } = {}) => {
                  assertSession();
                  if (payslipPreview || signal?.aborted || hrPayrollGallery !== panel) { onClose?.(); return; }
                  const preview = payslipPreview = new AbortController();
                  const abort = () => { preview.abort(signal.reason); native.closePreview?.(); };
                  signal?.addEventListener('abort', abort, { once: true });
                  const release = () => {
                    if (payslipPreview === preview) payslipPreview = null;
                    preview.abort();
                    signal?.removeEventListener('abort', abort);
                    onClose?.();
                  };
                  try {
                    await showMedia(async options => {
                      const viewer = options?.signal;
                      const cancel = () => preview.abort(viewer.reason);
                      if (viewer?.aborted) cancel();
                      else viewer?.addEventListener('abort', cancel, { once: true });
                      try {
                        const download = editorAttachment && typeof data.downloadPayslipAttachment === 'function'
                          ? data.downloadPayslipAttachment : data.downloadSignedPayslip;
                        return await download(row, file, { ...options, signal: preview.signal });
                      }
                      finally { viewer?.removeEventListener('abort', cancel); }
                    },
                      file.label || file.name, { onClose: release, returnLabel: returnLabel || 'Voltar às vias assinadas',
                        ...(isReport ? { layout: 'payslip-report-pdf' } : {}) });
                  } catch (error) {
                    const cancelled = preview.signal.aborted;
                    release();
                    if (!cancelled) throw error;
                  }
                  finally { if (!native.previewMedia) release(); }
                },
              } : {}),
              ...(typeof data.loadPayslipEditor === 'function' && typeof data.savePayslipEditor === 'function' ? {
                loadPayslipEditor: (row, options) => data.loadPayslipEditor(row, options),
                savePayslipEditor: (row, context, draft, options) => data.savePayslipEditor(row, context, draft, options),
              } : {}),
              ...(weekly && ['loadDigitalPayslip', 'saveDigitalPayslip', 'downloadDigitalPayslip', 'saveSignedDigitalPayslip']
                .every(name => typeof data[name] === 'function') ? {
                payslipWhatsAppStatus: (row, sha256, options) =>
                  client.payslipWhatsApp('status', { payslipId: String(row.id), sha256 }, options),
                loadDigitalPayslip: (row, options) => data.loadDigitalPayslip(row, options),
                saveDigitalPayslip: (row, pdf, lines, options) => data.saveDigitalPayslip(row, pdf, lines, options),
                openDigitalPayslip: (row, pdf, { onSigned, resolveReturnFocus, onLegacySign }) => {
                  if (!native.previewMedia) throw new Error('O visualizador de PDFs não está disponível.');
                  let requiresUpgrade = false;
                  const target = {
                    payslipId: String(row.id),
                    isCurrent: () => openingIsCurrent() && hrPayrollGallery === panel,
                    setSigning: signing => panel.setSigning?.(signing),
                    closePreview: closePayslip,
                    resolveReturnFocus,
                    save: (blob, options) => data.saveSignedDigitalPayslip(row, pdf, blob, options),
                    onSigned,
                    confirmWhatsApp: (recordId, sha256) => {
                      const payload = { payslipId: target.payslipId, recordId };
                      panel.confirmPayslipWhatsApp?.(row, {
                        resolveReturnFocus,
                        contact: options => client.payslipWhatsApp('contact', payload, options),
                        send: (phone, options) => client.payslipWhatsApp('send', { ...payload, phone }, options),
                        follow: options => client.followPayslipWhatsApp({ payslipId: target.payslipId, sha256 }, options),
                        emailContact: options => client.payslipEmail('contact', payload, options),
                        sendEmail: (email, options) => client.payslipEmail('send', { ...payload, email }, options),
                      });
                    },
                    preview: () => previewPayslip(async options => {
                      const loaded = await data.downloadDigitalPayslip(row, pdf, { ...options, forPreview: Boolean(onLegacySign) });
                      pdf = loaded.pdf;
                      requiresUpgrade = loaded.requiresUpgrade;
                      target.signerName = loaded.supplier;
                      target.signatureSelection = loaded.signatureSelection;
                      return loaded.blob;
                    },
                      `Holerite-${row.id}.pdf`, { resolveReturnFocus, signLabel: '✍️ Assinar holerite',
                        onSign: context => {
                          if (!requiresUpgrade) return startWeeklyPayslipSignature(target, context);
                          if (!target.isCurrent()) return false;
                          closePayslip();
                          return onLegacySign();
                        },
                        loadErrorMessage: error => error?.message || 'Não foi possível abrir o PDF salvo.' }),
                  };
                  return target.preview();
                },
              } : {}),
              waiveWeeklyPayslip: weekly && typeof data.waiveWeeklyPayslip === 'function'
                ? (row, options) => data.waiveWeeklyPayslip(row, options) : undefined,
              savePayslipAccountingMonth: typeof data.savePayslipAccountingMonth === 'function'
                ? (row, value, options) => data.savePayslipAccountingMonth(row, value, options) : undefined,
              openDatePayslips: typeof data.downloadPayslipsByDate === 'function' ? async (date, options) => {
                if (typeof native.previewMedia !== 'function') throw new Error('O visualizador de PDFs não está disponível.');
                return previewPayslip(sourceOptions => data.downloadPayslipsByDate(date, { ...sourceOptions, separateThirteenth: isReport }), `Holerites-${date}.pdf`, {
                  ...options,
                  loadErrorMessage: `Não foi possível preparar os holerites desta data. Volte ${payslipPlace} e tente novamente.`,
                });
              } : undefined,
              openDateSignedPayslips: isReport && typeof data.downloadSignedPayslipsByDate === 'function' ? (date, options) =>
                previewPayslip(sourceOptions => data.downloadSignedPayslipsByDate(date, { ...sourceOptions, separateThirteenth: true, filters: options?.filters }), `Holerites-assinados-${date}.pdf`, {
                  ...options,
                  loadErrorMessage: error => ['NO_SIGNED_PAYSLIPS', 'SIGNED_PAYSLIP_PDF_ERROR'].includes(error?.code)
                    ? error.message
                    : 'Não foi possível reunir todas as vias assinadas deste grupo. Volte ao relatório e tente novamente.',
                }) : undefined,
              openPayslip: accounting ? undefined : (row, options) => previewPayslip(sourceOptions => data.downloadPayslip(row, sourceOptions), row.pdfFileName, {
                ...options, row,
              }),
              closePayslip,
            } : {}),
            ...(gallery === 'IDFOLHA' ? payrollReceiptTrayAccess(assertSession) : {}),
            onCreate: gallery === 'IDFOLHA' ? () => { assertSession(); return openPayrollSheetCreate(); } : undefined,
            loadPaymentOptions: gallery === 'FOLHAPGTO' ? async options => {
              assertSession();const result=await data.loadPaymentOptions(options);assertSession();return result;
            } : undefined,
            savePayment: gallery === 'FOLHAPGTO' ? async (draft, options) => {
              assertSession();const result=await data.savePayment(draft,options);assertSession();return result;
            } : undefined,
            loadEditor: async (id, options = {}) => {
              assertSession();
              const result = await data.loadEditor(gallery, id, options);
              assertSession();
              return result;
            },
            saveEditor: async (context, fields, options) => {
              assertSession();
              const result = await data.saveEditor(context, fields, options);
              assertSession();
              return result;
            },
            deleteItem: async (id, options = {}) => {
              assertSession();
              const result = await data.deleteItem(gallery, id, options);
              assertSession();
              return result;
            },
            request: async (selectedGallery, page, pageSize, cursor, options) => {
              assertSession();
              const result = options && typeof hrPayrollGalleryData.loadFilteredPage === 'function'
                ? await hrPayrollGalleryData.loadFilteredPage(selectedGallery, {page,pageSize,...options})
                : await hrPayrollGalleryData.loadPage(selectedGallery, { page, pageSize, cursor, ...options });
              assertSession();
              return result;
            },
            requestReport: gallery === "IDFOLHA"
              ? async (id, options = {}) => {
                assertSession();
                const rows = await hrPayrollGalleryData.loadPaymentsForPayrollId(id, options);
                assertSession();
                return rows;
              }
              : undefined,
            invalidateRelatedReports: () => {
              assertSession();
              data.invalidateRelatedReports?.();
              invalidateGalleryReportSources();
            },
            onHome: isReport ? undefined : () => {
              assertSession();
              return returnToMainMenu();
            },
            onClose: () => {
              if (hrPayrollGallery === panel) {
                panel?.destroy?.();
                hrPayrollGallery = null;
                hrPayrollGalleryName = "";
                hrPayrollGalleryData = null;
                if (hrPayrollGalleryOpening === opening) hrPayrollGalleryOpening = null;
                if (weekly) void refreshWeeklyPayslipMenu(true);
              }
            },
          });
          if (!openingIsCurrent()) { panel?.destroy?.(); return false; }
          if (isReport) panel = decorateReportNavigation(panel, {
            action: HOLERITE_REPORT_ACTION,
            onNavigate: target => navigateMascotReport(HOLERITE_REPORT_ACTION, target, panel),
          });
          hrPayrollGallery = panel;
          hrPayrollGalleryName = panelName;
        }
        const panel = hrPayrollGallery;
        await panel.open();
        return openingIsCurrent() && hrPayrollGallery === panel;
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, isReport ? "Não foi possível abrir o relatório de holerites." : "Não foi possível abrir a galeria de folha.");
        return false;
      } finally {
        if (hrPayrollGalleryOpening === opening) hrPayrollGalleryOpening = null;
      }
    });
    hrPayrollGalleryOpening = opening;
    return opening;
  }

  async function openLaunchGallery() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (launchGalleryOpening) return launchGalleryOpening;
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const assertSession = () => {
      if (stopped || account !== galleryAccount) throw new Error("A sessão da galeria foi encerrada.");
    };
    const opening = Promise.resolve().then(async () => {
      try {
        if (!launchGallery) {
          const panel = await launchGalleryFactory({
            invalidateRelatedReports: async () => {
              assertSession();
              const data = await getOrdersGalleryData(assertSession, LAUNCH_GALLERY_ID);
              data.invalidateRelatedReports?.();
              invalidateGalleryReportSources();
              assertSession();
            },
            loadOrderSnapshot: async ({ id, signal, onProgress } = {}) => {
              assertSession();
              const data = await getOrdersGalleryData(assertSession, LAUNCH_GALLERY_ID);
              if (id != null) {
                if (typeof data.loadItem !== "function") throw new Error("A consulta pontual do pedido no SharePoint não está disponível.");
                const item = await data.loadItem(id, { signal, onProgress });
                assertSession();
                return { listName: "NOTASPENDENTES", rows: item ? [item] : [] };
              }
              if (typeof data.loadSnapshot !== "function") throw new Error("A consulta de pedidos do SharePoint não está disponível.");
              const snapshot = await data.loadSnapshot({ signal, onProgress });
              assertSession();
              return snapshot;
            },
            loadLaunchGroup: async (groupId, { signal, onProgress } = {}) => {
              assertSession();
              const data = await getOrdersGalleryData(assertSession, LAUNCH_GALLERY_ID);
              if (typeof data.loadLaunchGroup !== "function") throw new Error("A consulta filtrada de LANCAMENTOS não está disponível.");
              const rows = await data.loadLaunchGroup(groupId, { signal, onProgress });
              assertSession();
              return rows;
            },
            request: async (operation, payload, options) => {
              assertSession();
              const result = await client.launchGalleryRequest(operation, payload, options);
              assertSession();
              return result;
            },
            upload: async (id, file, options) => {
              assertSession();
              const result = await client.uploadLaunchGalleryFile(id, file, options);
              assertSession();
              return result;
            },
            openMedia: descriptor => {
              assertSession();
              return showMedia(options => client.fetchMedia(descriptor, options), descriptor.fileName || "arquivo", {
                onAddToTray: galleryAddToTray(assertSession),
              });
            },
            openMediaCollection: descriptors => {
              assertSession();
              const items = (Array.isArray(descriptors) ? descriptors : []).map(descriptor => ({
                ...descriptor,
                source: options => client.fetchMedia(descriptor, options),
              }));
              return openGalleryMedia(items, assertSession);
            },
            loadMediaPreview: async (descriptor, { signal } = {}) => {
              assertSession();
              const blob = await fetchMediaWithTimeout(descriptor, "a prévia do anexo", signal);
              if (signal?.aborted) return null;
              assertSession();
              return createMediaThumbnail(blob, descriptor.fileName || "imagem");
            },
            captureSignature: () => {
              assertSession();
              gallerySignatureResolve?.(null);
              return new Promise(resolve => {
                gallerySignatureResolve = resolve;
                if (!view.openSignaturePad?.("launch-gallery")) {
                  gallerySignatureResolve = null;
                  resolve(null);
                }
              });
            },
            onCreate: galleryCreationHandler(LAUNCH_GALLERY_ID, assertSession),
            onClose: () => { gallerySignatureResolve?.(null); gallerySignatureResolve = null; },
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (!openingIsCurrent()) { panel.destroy?.(); return false; }
          launchGallery = panel;
        }
        await launchGallery.open();
        return openingIsCurrent();
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, "Não foi possível abrir a galeria.");
        return false;
      } finally {
        if (launchGalleryOpening === opening) launchGalleryOpening = null;
      }
    });
    launchGalleryOpening = opening;
    return opening;
  }

  async function openOrdersGallery() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (ordersGalleryOpening) return ordersGalleryOpening;
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const assertSession = () => {
      if (stopped || account !== galleryAccount) throw new Error("A sessão da Galeria de Pedidos foi encerrada.");
    };
    const opening = Promise.resolve().then(async () => {
      try {
        if (!ordersGallery) {
          const data = await getOrdersGalleryData(assertSession);
          if (!openingIsCurrent()) return false;
          assertSession();
          const panel = await ordersGalleryFactory({
            data,
            invalidateRelatedReports: () => { assertSession(); invalidateGalleryReportSources(); },
            openMediaCollection: items => openGalleryMedia(items, assertSession),
            onCreate: galleryCreationHandler(ORDERS_GALLERY_ID, assertSession),
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (!openingIsCurrent()) { panel.destroy?.(); return false; }
          ordersGallery = panel;
        }
        await ordersGallery.open();
        return openingIsCurrent();
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, "Não foi possível abrir a Galeria de Pedidos.");
        return false;
      } finally {
        if (ordersGalleryOpening === opening) ordersGalleryOpening = null;
      }
    });
    ordersGalleryOpening = opening;
    return opening;
  }

  async function openTasksGallery() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (tasksGalleryOpening) return tasksGalleryOpening;
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const assertSession = () => {
      if (stopped || account !== galleryAccount) throw new Error("A sessão da Galeria de Tarefas foi encerrada.");
    };
    const opening = Promise.resolve().then(async () => {
      try {
        if (!tasksGallery) {
          const data = await tasksGalleryDataFactory({ tokenProvider: scopes => {
            assertSession();
            return auth.getToken(scopes).catch(async error => {
              if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
              await auth.authorize(scopes, { resumeAction: TASKS_GALLERY_ID });
              assertSession();
              return auth.getToken(scopes);
            });
          } });
          if (!openingIsCurrent()) return false;
          assertSession();
          const panel = await tasksGalleryFactory({
            data,
            openMediaCollection: items => openGalleryMedia(items, assertSession),
            onHome: () => { assertSession(); return returnToMainMenu(); },
            onCreate: galleryCreationHandler(TASKS_GALLERY_ID, assertSession),
          });
          if (!openingIsCurrent()) { panel.destroy?.(); return false; }
          tasksGallery = panel;
        }
        await tasksGallery.open();
        return openingIsCurrent();
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, "Não foi possível abrir a Galeria de Tarefas.");
        return false;
      } finally {
        if (tasksGalleryOpening === opening) tasksGalleryOpening = null;
      }
    });
    tasksGalleryOpening = opening;
    return opening;
  }

  async function openPaymentLedger(kind = 'payments') {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    const validation = kind === 'validation';
    if (validation && store.getState().activeFlow) return false;
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    const provision = kind === 'provision';
    const management = kind === 'management';
    const opening = validation ? orderValidationReportOpening : provision ? provisionReportOpening : management ? managementReportOpening : paymentLedgerOpening;
    if (opening) return opening;
    const reportId = validation ? ORDER_VALIDATION_REPORT_ID : provision ? PROVISION_REPORT_ID : management ? MANAGEMENT_REPORT_ID : PAYMENT_LEDGER_ID;
    const method = validation ? 'loadOrderValidationSnapshot' : provision ? 'loadProvisionReportSnapshot' : management ? 'loadSnapshot' : 'loadPaymentsSnapshot';
    const ledger = method === 'loadPaymentsSnapshot';
    const opensReportAttachments = ledger || validation;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const openingRevision = spendingReportsRevision;
    let requestSignal, requestGeneration = 0;
    const assertSession = () => {
      if (openingRevision !== spendingReportsRevision) throw new DOMException('Consulta cancelada.', 'AbortError');
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision) throw new Error('A sessão do relatório foi encerrada.');
    };
    const request = Promise.resolve().then(async () => {
      try {
        let report = validation ? orderValidationReport : provision ? provisionReport : management ? managementReport : paymentLedger;
        if (!report) {
          const tokenProvider = (scopes, { signal = requestSignal, interactive = true } = {}) => {
            assertSession();
            const generation = requestGeneration;
            const assertRequest = () => {
              assertSession();
              if (signal?.aborted || generation !== requestGeneration) throw new DOMException('Consulta cancelada.', 'AbortError');
            };
            assertRequest();
            return auth.getToken(scopes).then(token => { assertRequest(); return token; }).catch(async error => {
              assertRequest();
              if (!interactive || error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
              const attachmentPopup = opensReportAttachments && scopes?.some(scope => scope.endsWith('/AllSites.Read'));
              await auth.authorize(scopes, { resumeAction: reportId, ...(attachmentPopup ? { interaction: 'popup' } : {}) });
              assertRequest(); const token = await auth.getToken(scopes); assertRequest(); return token;
            });
          };
          const source = await paymentLedgerDataFactory({ tokenProvider });
          const assertDeletionSession = () => {
            assertSession();
            if (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== reportsAccount.homeAccountId) {
              throw new DOMException('A sessão do relatório foi alterada.', 'AbortError');
            }
          };
          let deletionSource;
          async function getDeletionSource() {
            assertDeletionSession();
            deletionSource ??= pendingProvisionAttachmentsDataFactory({
              sourceKind: 'provision-description', assertSession: assertDeletionSession,
              tokenProvider: ordersGalleryTokenProvider(assertDeletionSession, reportId, () => ({ interaction: 'popup' })),
            }).catch(error => {
              deletionSource = null;
              throw error;
            });
            const deletion = await deletionSource;
            assertDeletionSession();
            return deletion;
          }
          const data = { async [method](options = {}) {
            assertSession();
            requestSignal = options.signal; requestGeneration++;
            const signal = requestSignal, generation = requestGeneration;
            const assertQuery = () => {
              assertSession();
              if (signal?.aborted || generation !== requestGeneration) throw new DOMException('Consulta cancelada.', 'AbortError');
            };
            assertQuery();
            try {
              const action = validation ? 'open-order-validation-report' : provision ? 'open-provision-report'
                : management ? 'open-management-report' : 'open-payment-ledger';
              const snapshot = await cachedReportSource(action, source, assertQuery)[method](options);
              assertQuery();
              return snapshot;
            } catch (error) {
              assertQuery();
              throw error;
            }
          }, ...(ledger && typeof source.listPaymentLedgerAttachments === 'function' ? {
            async listPaymentLedgerAttachments(kind, id, options) {
              assertSession();
              return source.listPaymentLedgerAttachments(kind, id, options);
            },
          } : {}),
          ...(validation && typeof source.listOrderPdfs === 'function' ? {
            async listOrderPdfs(id, options) {
              assertSession();
              return source.listOrderPdfs(id, options);
            },
          } : {}), ...(provision ? {
            listProvisionReportAttachments: source.listProvisionReportAttachments,
            downloadProvisionReportAttachment: source.downloadProvisionReportAttachment,
            async previewDeletion(id) {
              const deletion = await getDeletionSource();
              return deletion.previewDeletion(id);
            },
            async deleteDescription(context, options) {
              const deletion = await getDeletionSource();
              return deletion.deleteDescription(context, options);
            },
            async loadProvisionReportDdas({ signal } = {}) {
              const assertDdaQuery = () => {
                assertSession();
                signal?.throwIfAborted();
              };
              assertDdaQuery();
              const dda = await registrationGalleryDataFactory({
                kind: 'dda', assertSession: assertDdaQuery,
                accountKey: reportsAccount.homeAccountId || reportsAccount.localAccountId || reportsAccount.idTokenClaims?.oid || '',
                userEmail: reportsAccount.username || reportsAccount.email || '',
                tokenProvider: ordersGalleryTokenProvider(assertDdaQuery, reportId, () => ({ interaction: 'popup' })),
              });
              assertDdaQuery();
              const result = await dda.loadSnapshot({ signal, refresh: true });
              assertDdaQuery();
              return normalizeDdaReportRows(result);
            },
            async syncRecurringProvisions({ signal } = {}) {
            assertSession();
            if (typeof client.refreshRecurringProvisions !== 'function' || typeof client.getRecurringProvisionRefreshStatus !== 'function') {
              throw new Error('A sincronização de despesas recorrentes está indisponível nesta sessão.');
            }
            const assertSync = () => {
              assertSession();
              if (signal?.aborted) throw new DOMException('Sincronização cancelada.', 'AbortError');
            };
            const delay = () => new Promise((resolve, reject) => {
              const timer = setTimeout(() => { signal?.removeEventListener('abort', cancelled); resolve(); }, 4000);
              const cancelled = () => { clearTimeout(timer); reject(new DOMException('Sincronização cancelada.', 'AbortError')); };
              signal?.addEventListener('abort', cancelled, { once: true });
            });
            assertSync();
            const started = await client.refreshRecurringProvisions({ signal });
            assertSync();
            let status = started;
            for (let attempt = 0; status?.status === 'running' && attempt < 300; attempt++) {
              if (attempt > 0) await delay();
              assertSync();
              status = await client.getRecurringProvisionRefreshStatus(started.requestId, { signal });
            }
            assertSync();
            if (status?.status !== 'completed') {
              throw new Error(status?.status === 'failed'
                ? 'O fluxo de provisões falhou. Nenhum resultado novo foi confirmado.'
                : 'A conclusão do fluxo de provisões não foi confirmada. Tente atualizar novamente mais tarde.');
            }
            invalidateGalleryReportSources();
          } } : {}) };
          assertSession();
          if (validation && (flowBusy() || store.getState().activeFlow)) return false;
          const factory = validation ? orderValidationReportFactory : provision ? provisionReportFactory : management ? managementReportFactory : paymentLedgerFactory;
          const action = validation ? 'open-order-validation-report' : provision ? 'open-provision-report'
            : management ? 'open-management-report' : 'open-payment-ledger';
          const panel = decorateControllerReport(await factory({ data, document: globalThis.document,
            ...(provision ? { onSettleProvision: ({ id, sourceKind }) => {
              assertSession();
              return startProvisionSettlement(id, sourceKind, { closeSourceReport: () => report?.close?.() });
            } } : {}),
            ...(opensReportAttachments || provision ? { openMediaCollection: (items, options) => openGalleryMedia(items, assertSession, options) } : {}),
          }), action);
          if (openingRevision !== spendingReportsRevision || stopped || account !== reportsAccount || sessionRevision !== reportsRevision
            || (validation && (flowBusy() || store.getState().activeFlow))) { panel.destroy?.(); return false; }
          report = panel;
          if (validation) orderValidationReport = panel;
          else if (provision) provisionReport = panel;
          else if (management) managementReport = panel;
          else paymentLedger = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (openingRevision === spendingReportsRevision && !stopped && account === reportsAccount && sessionRevision === reportsRevision
          && !(validation && error?.name === 'AbortError')) setSessionError(error, validation ? 'Não foi possível abrir o relatório de validação de pedidos.' : provision ? 'Não foi possível abrir o relatório de provisões.' : management ? 'Não foi possível abrir o resumo gerencial de gastos.' : 'Não foi possível abrir o relatório de pagamentos.');
        return false;
      } finally {
        if (validation && orderValidationReportOpening === request) orderValidationReportOpening = null;
        else if (provision && provisionReportOpening === request) provisionReportOpening = null;
        else if (management && managementReportOpening === request) managementReportOpening = null;
        else if (!validation && !provision && !management && paymentLedgerOpening === request) paymentLedgerOpening = null;
      }
    });
    if (validation) orderValidationReportOpening = request;
    else if (provision) provisionReportOpening = request;
    else if (management) managementReportOpening = request;
    else paymentLedgerOpening = request;
    return request;
  }

  async function openCargosTable() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    const opening = cargosTableOpening;
    if (opening) return opening;
    const reportId = CARGOS_TABLE_ID;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const openingRevision = cargosTableRevision;
    let requestSignal, requestGeneration = 0;
    const assertSession = () => {
      if (openingRevision !== cargosTableRevision) throw new DOMException('Consulta substituída.', 'AbortError');
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision) throw new Error('A sessão do relatório foi encerrada.');
      if (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== reportsAccount.homeAccountId) {
        throw new DOMException('Consulta cancelada.', 'AbortError');
      }
    };
    const request = Promise.resolve().then(async () => {
      try {
        let report = cargosTable;
        if (!report) {
          const tokenProvider = scopes => {
            assertSession();
            const signal = requestSignal, generation = requestGeneration;
            const assertRequest = () => {
              assertSession();
              if (signal?.aborted || generation !== requestGeneration) throw new DOMException('Consulta cancelada.', 'AbortError');
            };
            return auth.getToken(scopes).then(token => { assertRequest(); return token; }).catch(async error => {
              assertRequest();
              if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
              await auth.authorize(scopes, { resumeAction: reportId });
              assertRequest(); const token = await auth.getToken(scopes); assertRequest(); return token;
            });
          };
          const source = await cargosDataFactory({ tokenProvider });
          async function runQuery(options, read) {
            assertSession();
            requestSignal = options.signal; requestGeneration++;
            const signal = requestSignal, generation = requestGeneration;
            const assertQuery = () => {
              assertSession();
              if (signal?.aborted || generation !== requestGeneration) throw new DOMException('Consulta cancelada.', 'AbortError');
            };
            assertQuery();
            const result = await read(assertQuery);
            assertQuery();
            return result;
          }
          const data = {
            loadSnapshot: (options = {}) => runQuery(options, assertQuery => cachedReportSource('open-cargos-table', source, assertQuery).loadSnapshot(options)),
            loadAssignments: (options = {}) => runQuery(options, () => source.loadAssignments(options)),
          };
          assertSession();
          const factory = cargosFactory;
          const panel = decorateControllerReport(await factory({ data, document: globalThis.document }), 'open-cargos-table');
          if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
            || openingRevision !== cargosTableRevision) { panel.destroy?.(); return false; }
          report = panel;
          cargosTable = panel;
        }
        assertSession();
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && openingRevision === cargosTableRevision) setSessionError(error, 'Não foi possível abrir a tabela de cargos.');
        return false;
      } finally {
        if (cargosTableOpening === request) cargosTableOpening = null;
      }
    });
    cargosTableOpening = request;
    return request;
  }

  async function openAttendanceSummary() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (attendanceSummaryOpening) return attendanceSummaryOpening;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = attendanceSummarySession || {
      lifetime: new AbortController(), loadController: null, generation: 0,
    };
    attendanceSummarySession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || attendanceSummarySession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    async function runSupplierAction(method, args, { signal: callerSignal } = {}) {
      const action = new AbortController();
      const { signal } = action;
      const parentSignals = [session.lifetime.signal, callerSignal].filter(Boolean);
      const cancel = () => action.abort();
      const assertAction = () => {
        assertSession();
        if (signal.aborted || parentSignals.some(parent => parent.aborted) || (typeof auth.getAccount === 'function'
          && auth.getAccount()?.homeAccountId !== reportsAccount.homeAccountId)) throw cancelled();
      };
      assertAction();
      for (const parent of parentSignals) parent.addEventListener('abort', cancel, { once: true });
      const tokenProvider = ordersGalleryTokenProvider(assertAction, ATTENDANCE_SUMMARY_ID);
      const writing = method === 'saveSupplierLinks';
      if (writing) invalidateGalleryReportSources();
      try {
        // Consent can redirect to Microsoft. Request it before the user enters a draft.
        if (!writing) await tokenProvider(['Sites.ReadWrite.All']);
        assertAction();
        const source = await attendanceSummaryDataFactory({ tokenProvider });
        assertAction();
        const result = await source[method](...args, { signal });
        assertAction();
        return result;
      } finally {
        for (const parent of parentSignals) parent.removeEventListener('abort', cancel);
        if (writing && attendanceSummarySession === session) invalidateGalleryReportSources();
      }
    }
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async scopes => {
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          await auth.authorize(scopes, { resumeAction: ATTENDANCE_SUMMARY_ID });
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-attendance-summary', await attendanceSummaryDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    }, loadSupplierEditor(id, options) {
      return runSupplierAction('loadSupplierEditor', [id], options);
    }, saveSupplierLinks(editor, links, options) {
      return runSupplierAction('saveSupplierLinks', [editor, links], options);
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = attendanceSummaryReport;
        if (!report) {
          const panel = decorateControllerReport(await attendanceSummaryFactory({ data, document: globalThis.document }), 'open-attendance-summary');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          attendanceSummaryReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && attendanceSummarySession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o resumo de presença.');
        }
        if (attendanceSummarySession === session && !attendanceSummaryReport) disposeAttendanceSummaryReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (attendanceSummaryOpening === request) attendanceSummaryOpening = null;
    });
    attendanceSummaryOpening = request;
    return request;
  }
  async function openSupplierPayrollReport() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    if (supplierPayrollReportOpening) return supplierPayrollReportOpening;
    if (!supplierPayrollReportSession) resetMascotNavigationOverlays();
    const reportsAccount = account, reportsRevision = sessionRevision;
    const session = supplierPayrollReportSession || {
      lifetime: new AbortController(), requests: new Set(), source: null, authorization: null,
    };
    supplierPayrollReportSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== reportsAccount.homeAccountId)
        || supplierPayrollReportSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const tokenProvider = async (_scopes, { signal } = {}) => {
      assertSession();
      // Capture existing readers; a newly opened query cannot revive an old
      // token/consent continuation after all of its readers were cancelled.
      const readers = [...session.requests].filter(request => !request.signal.aborted);
      const assertReaders = () => { assertSession(); if (signal?.aborted || !readers.some(request => session.requests.has(request) && !request.signal.aborted)) throw cancelled(); };
      assertReaders();
      try {
        const token = await auth.getToken(SUPPLIER_PAYROLL_REPORT_SCOPES);
        assertReaders(); return token;
      } catch (error) {
        assertReaders();
        if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
        if (!session.authorization) {
          const grant = Promise.resolve().then(() => { assertReaders(); return auth.authorize(SUPPLIER_PAYROLL_REPORT_SCOPES, { resumeAction: SUPPLIER_PAYROLL_REPORT_ID }); });
          session.authorization = grant;
          void grant.finally(() => { if (session.authorization === grant) session.authorization = null; }).catch(() => {});
        }
        await session.authorization; assertReaders();
        const token = await auth.getToken(SUPPLIER_PAYROLL_REPORT_SCOPES);
        assertReaders(); return token;
      }
    };
    async function query(method, args, options = {}) {
      assertSession(); if (options.signal?.aborted) throw cancelled();
      const controller = new AbortController(), signal = controller.signal;
      session.requests.add(controller);
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      session.lifetime.signal.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      const assertQuery = () => { assertSession(); if (signal.aborted) throw cancelled(); };
      const request = async () => {
        assertQuery();
        if (!supplierPayrollSessionSource) {
          const retained = { tokenProvider, source: null, snapshotLoaded: false, priming: null };
          supplierPayrollSessionSource = retained;
          retained.source = Promise.resolve().then(() => {
            assertQuery();
            return supplierPayrollReportDataFactory({ tokenProvider: (scopes, options = {}) => {
              // Capture the current provider once. Token/consent continuations
              // keep that request's reader/session guards across panel changes.
              if (options.signal?.aborted || stopped || account !== reportsAccount
                || sessionRevision !== reportsRevision) throw cancelled();
              const provider = retained.tokenProvider;
              return provider(scopes, options);
            } });
          });
          void retained.source.catch(() => {
            if (supplierPayrollSessionSource === retained) supplierPayrollSessionSource = null;
          });
        }
        supplierPayrollSessionSource.tokenProvider = tokenProvider;
        const retained = supplierPayrollSessionSource;
        session.source = retained.source;
        const source = cachedReportSource('open-supplier-payroll-report', await session.source, assertQuery); assertQuery();
        while (method !== 'loadSnapshot' && !retained.snapshotLoaded) {
          // A mutation discards the source's private sheet/payment links too.
          // Coalesce initialization for concurrently expanded groups.
          if (!retained.priming) {
            const priming = source.loadSnapshot({ ...options, signal }).then(() => {
              if (supplierPayrollSessionSource !== retained) throw cancelled();
              retained.snapshotLoaded = true;
            }).finally(() => { if (retained.priming === priming) retained.priming = null; });
            retained.priming = priming;
          }
          try { await retained.priming; }
          catch (error) {
            assertQuery();
            if (supplierPayrollSessionSource !== retained || error?.name !== 'AbortError') throw error;
            // Another group's cancellation must not cancel this live reader.
            // Re-enter the shared prime instead of racing independent retries.
          }
          assertQuery();
        }
        const result = await source[method](...args, { ...options, signal }); assertQuery();
        if (method === 'loadSnapshot') retained.snapshotLoaded = true;
        return result;
      };
      try { return await Promise.race([request(), cancellation]); }
      finally {
        session.requests.delete(controller);
        options.signal?.removeEventListener('abort', abort);
        session.lifetime.signal.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
      }
    }
    const data = {
      loadSnapshot: options => query('loadSnapshot', [], options),
      loadPaymentsForPayrollIds: (ids, options) => query('loadPaymentsForPayrollIds', [ids], options),
    };
    // Editing asks for write consent only when a form is opened. Report reads
    // retain their independent read-only service and cancellation boundaries.
    let paymentEditorSource, launchEditorSource;
    const editorTokenProvider = ordersGalleryTokenProvider(assertSession, SUPPLIER_PAYROLL_REPORT_ID);
    async function editorSource(kind) {
      assertSession();
      if (kind === 'payment') {
        paymentEditorSource ||= Promise.resolve().then(() => { assertSession(); return hrPayrollGalleryDataFactory({tokenProvider:editorTokenProvider,assertSession}); });
        try { const source = await paymentEditorSource; assertSession(); return source; }
        catch (error) { paymentEditorSource = null; throw error; }
      }
      launchEditorSource ||= Promise.resolve().then(() => { assertSession(); return ordersGalleryDataFactory({tokenProvider:editorTokenProvider,assertSession,listName:'LANCAMENTOS',listAliases:['LANCAMENTOS','LANÇAMENTOS']}); });
      try { const source = await launchEditorSource; assertSession(); return source; }
      catch (error) { launchEditorSource = null; throw error; }
    }
    async function editorRequest(kind, options = {}, operation) {
      assertSession();if(options.signal?.aborted)throw cancelled();
      const request = new AbortController(), abort = () => request.abort();
      session.requests.add(request);session.lifetime.signal.addEventListener('abort',abort,{once:true});
      options.signal?.addEventListener('abort',abort,{once:true});
      try {
        const source=await editorSource(kind);assertSession();if(request.signal.aborted)throw cancelled();
        const result=await operation(source,{...options,signal:request.signal});
        assertSession();if(request.signal.aborted)throw cancelled();return result;
      } finally {
        session.requests.delete(request);session.lifetime.signal.removeEventListener('abort',abort);
        options.signal?.removeEventListener('abort',abort);
      }
    }
    const loadReportEditor=(kind,id,options)=>editorRequest(kind,options,(source,bound)=>kind==='payment'?source.loadEditor('FOLHAPGTO',id,bound):source.loadEditor(id,bound));
    const saveReportEditor=(kind,context,fields,options)=>editorRequest(kind,options,(source,bound)=>source.saveEditor(context,fields,bound));
    let cancelOpening;
    const cancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = supplierPayrollReport;
        if (!report) {
          const panel = decorateControllerReport(await supplierPayrollReportFactory({ data, document: globalThis.document,
            loadEditor:(id,options)=>loadReportEditor('payment',id,options),
            saveEditor:(context,fields,options)=>saveReportEditor('payment',context,fields,options),
            loadLaunchEditor:(id,options)=>loadReportEditor('launch',id,options),
            saveLaunchEditor:(context,fields,options)=>saveReportEditor('launch',context,fields,options),
            exportMedia:typeof native.exportMedia==='function'?async(blob,name)=>{assertSession();const result=await native.exportMedia(blob,name);assertSession();return result;}:undefined,
            onClose: () => { if (supplierPayrollReportSession === session) disposeSupplierPayrollReport(); },
          }), 'open-supplier-payroll-report');
          try { assertSession(); } catch (error) { panel?.destroy?.(); throw error; }
          supplierPayrollReport = report = panel;
        }
        await report.open(); assertSession(); return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && supplierPayrollReportSession === session && error?.name !== 'AbortError') setSessionError(error, 'Não foi possível abrir as folhas de pagamento.');
        if (supplierPayrollReportSession === session && !supplierPayrollReport) disposeSupplierPayrollReport();
        return false;
      }
    });
    const request = Promise.race([opening, cancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (supplierPayrollReportOpening === request) supplierPayrollReportOpening = null;
    });
    supplierPayrollReportOpening = request; return request;
  }

  async function openStageProgress({ finishDraft, gantt = false } = {}) {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (stageProgressSession && stageProgressSession.gantt !== gantt) disposeStageProgressReport();
    if (stageProgressOpening) return stageProgressOpening;
    const resumeAction = gantt ? STAGE_GANTT_ACTION : STAGE_PROGRESS_ID;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = stageProgressSession || {
      gantt, lifetime: new AbortController(), loadController: null, generation: 0,
    };
    stageProgressSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || stageProgressSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    async function runStageAction(method, args, { signal: externalSignal, ...sourceOptions } = {}) {
      const controller = new AbortController();
      const signals = [session.lifetime.signal, externalSignal].filter(Boolean);
      const cancel = () => controller.abort();
      const assertAction = () => {
        assertSession();
        if (controller.signal.aborted || signals.some(signal => signal.aborted)
          || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== reportsAccount.homeAccountId)) {
          throw cancelled();
        }
      };
      assertAction();
      for (const signal of signals) signal.addEventListener('abort', cancel, { once: true });
      const finalizingStage = method === 'finalizeStage';
      const starting = method === 'startStage' || method === 'startActivity';
      const changingDates = starting || finalizingStage || method === 'finalizeActivity';
      const changingVisibility = method === 'setStageVisibility';
      const writing = changingDates || changingVisibility;
      const resumeOptions = changingDates ? { stageFinishDraft: { id: args[0], date: args[1],
        ...(finalizingStage || method === 'startStage' ? { kind: 'stage' } : {}),
        ...(starting ? { operation: 'start' } : {}),
      } } : changingVisibility ? { interaction: 'popup' } : undefined;
      const getToken = ordersGalleryTokenProvider(assertAction, resumeAction, () => resumeOptions);
      const writeScopes = ['Sites.ReadWrite.All'];
      try {
        // Complete consent before checking dependencies or starting the immediate visibility update.
        const stageWriteToken = finalizingStage || changingVisibility ? await getToken(writeScopes) : null;
        const tokenProvider = async scopes => {
          assertAction();
          if (writing && scopes?.includes('Sites.ReadWrite.All')) return stageWriteToken || getToken(writeScopes);
          return getToken(STAGE_PROGRESS_SCOPES);
        };
        const cost = method === 'loadCostSnapshot';
        const source = await (cost ? paymentLedgerDataFactory : stageProgressDataFactory)({ tokenProvider });
        assertAction();
        const result = await source[cost ? 'loadSnapshot' : method](...args, { ...sourceOptions, signal: controller.signal });
        assertAction();
        return result;
      } finally {
        for (const signal of signals) signal.removeEventListener('abort', cancel);
        if (writing && stageProgressSession === session) invalidateGalleryReportSources();
      }
    }
    const data = { async loadSnapshot({ refresh, ...options } = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      if (refresh) reportSnapshots.invalidate('open-stage-progress');
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const acquireToken = async () => {
        const scopes = STAGE_PROGRESS_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          await auth.authorize(scopes, { resumeAction });
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      let pendingToken;
      const tokenProvider = () => {
        assertQuery();
        // Both SharePoint lists can request consent at the same time.
        pendingToken ??= acquireToken().finally(() => { pendingToken = null; });
        return pendingToken;
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-stage-progress', await stageProgressDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    }, loadLatestAssignmentDate(id, { signal } = {}) {
      return runStageAction('loadLatestAssignmentDate', [id], { signal });
    }, finalizeActivity(id, date, options) {
      return runStageAction('finalizeActivity', [id, date], options);
    }, finalizeStage(id, date, options) {
      return runStageAction('finalizeStage', [id, date], options);
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = stageProgressReport;
        if (!report) {
          const document = globalThis.document;
          const panel = gantt
            ? decorateControllerReport(await ganttFactory({ data: { loadSnapshot: data.loadSnapshot,
              setStageVisibility: (id, visibility, options) => runStageAction('setStageVisibility', [id, visibility], options),
              startActivity: (id, date, options) => runStageAction('startActivity', [id, date], options),
              startStage: (id, date, options) => runStageAction('startStage', [id, date], options),
              finalizeActivity: data.finalizeActivity, finalizeStage: data.finalizeStage,
              loadAssignments: (selection, options) => runStageAction('loadGanttAssignments', [selection], options),
              loadCostSnapshot: options => runStageAction('loadCostSnapshot', [], { ...options, reportNumber: 9 }),
            }, document, onCreateDemonstrative: (id, { isCurrent }) => sendText(
              'Cadastrar demonstrativo de etapa', `gantt_create_demonstrative:${id}`, {
                isCurrent: () => isCurrent() && stageProgressSession === session && account === reportsAccount
                  && sessionRevision === reportsRevision && !stopped && !flowBusy() && !store.getState().activeFlow,
              },
            ) }), STAGE_GANTT_ACTION)
            : decorateControllerReport(await stageProgressFactory({ data, document }), 'open-stage-progress');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          stageProgressReport = report = panel;
        }
        await report.open({ finishDraft });
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && stageProgressSession === session && error?.name !== 'AbortError') {
          setSessionError(error, gantt ? 'Não foi possível abrir o GANTT.' : 'Não foi possível abrir o progresso das etapas.');
        }
        if (stageProgressSession === session && !stageProgressReport) disposeStageProgressReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (stageProgressOpening === request) stageProgressOpening = null;
    });
    stageProgressOpening = request;
    return request;
  }

  async function openCommercialReceipts() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (commercialReceiptsOpening) return commercialReceiptsOpening;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = commercialReceiptsSession || {
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    commercialReceiptsSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || commercialReceiptsSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = COMMERCIAL_RECEIPTS_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: COMMERCIAL_RECEIPTS_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-commercial-receipts', await commercialReceiptsDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = commercialReceiptsReport;
        if (!report) {
          const panel = decorateControllerReport(await commercialReceiptsViewFactory({ data, document: globalThis.document }), 'open-commercial-receipts');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          commercialReceiptsReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && commercialReceiptsSession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir os recebimentos comerciais.');
        }
        if (commercialReceiptsSession === session && !commercialReceiptsReport) disposeCommercialReceiptsReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (commercialReceiptsOpening === request) commercialReceiptsOpening = null;
    });
    commercialReceiptsOpening = request;
    return request;
  }

  async function openCommercialMilestones() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (commercialMilestonesOpening) return commercialMilestonesOpening;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = commercialMilestonesSession || {
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    commercialMilestonesSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || commercialMilestonesSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = COMMERCIAL_MILESTONES_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: COMMERCIAL_MILESTONES_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-commercial-milestones', await commercialMilestonesDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = commercialMilestonesReport;
        if (!report) {
          const panel = decorateControllerReport(await commercialMilestonesViewFactory({ data, document: globalThis.document }), 'open-commercial-milestones');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          commercialMilestonesReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && commercialMilestonesSession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir os marcos comerciais.');
        }
        if (commercialMilestonesSession === session && !commercialMilestonesReport) disposeCommercialMilestonesReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (commercialMilestonesOpening === request) commercialMilestonesOpening = null;
    });
    commercialMilestonesOpening = request;
    return request;
  }

  async function openCommercialDocuments() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (commercialDocumentsOpening) return commercialDocumentsOpening;
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = commercialDocumentsSession || {
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    commercialDocumentsSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || commercialDocumentsSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = COMMERCIAL_DOCUMENTS_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: COMMERCIAL_DOCUMENTS_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-commercial-documents', await commercialDocumentsDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = commercialDocumentsReport;
        if (!report) {
          const panel = decorateControllerReport(await commercialDocumentsViewFactory({ data, document: globalThis.document }), 'open-commercial-documents');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          commercialDocumentsReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && commercialDocumentsSession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir os documentos comerciais.');
        }
        if (commercialDocumentsSession === session && !commercialDocumentsReport) disposeCommercialDocumentsReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (commercialDocumentsOpening === request) commercialDocumentsOpening = null;
    });
    commercialDocumentsOpening = request;
    return request;
  }

  async function openSacPathologies() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (sacPathologiesOpening) return sacPathologiesOpening;
    cargosTableRevision++;
    cargosTableOpening = null;
    cargosTable?.destroy?.();
    cargosTable = null;
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    closeGalleryOverlays(true);
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = sacPathologiesSession || {
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    sacPathologiesSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || sacPathologiesSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = SAC_PATHOLOGIES_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: SAC_PATHOLOGIES_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-sac-pathologies', await sacPathologiesDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = sacPathologiesReport;
        if (!report) {
          const panel = decorateControllerReport(await sacPathologiesViewFactory({ data, document: globalThis.document }), 'open-sac-pathologies');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          sacPathologiesReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && sacPathologiesSession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o acompanhamento de patologias.');
        }
        if (sacPathologiesSession === session && !sacPathologiesReport) disposeSacPathologiesReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (sacPathologiesOpening === request) sacPathologiesOpening = null;
    });
    sacPathologiesOpening = request;
    return request;
  }

  async function openDepreciationReport() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    if (depreciationReportOpening) return depreciationReportOpening;
    galleryOpeningRevision++;
    launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
    paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
    registrationGalleryOpenings.clear();
    // A pending factory has no panel for closeGalleryOverlays to close. Invalidate
    // its request and destroy cached views so a later open gets a fresh session.
    spendingReportsRevision++;
    paymentLedgerOpening = managementReportOpening = provisionReportOpening = orderValidationReportOpening = null;
    for (const report of [paymentLedger, managementReport, provisionReport, orderValidationReport]) report?.destroy?.();
    paymentLedger = managementReport = provisionReport = orderValidationReport = null;
    cargosTableRevision++;
    cargosTableOpening = null;
    cargosTable?.destroy?.();
    cargosTable = null;
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    closeGalleryOverlays(false, true);
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = depreciationReportSession || {
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    depreciationReportSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || depreciationReportSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const data = {
      loadSnapshot: (options = {}) => queryReport('loadSnapshot', options),
      loadAssetReport: (id, options = {}) => queryReport('loadAssetReport', options, id),
    };
    async function queryReport(method, options, id) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = DEPRECIATION_REPORT_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: DEPRECIATION_REPORT_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-depreciation-report', await depreciationReportDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = method === 'loadAssetReport'
            ? await source.loadAssetReport(id, { ...options, signal })
            : await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    }
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = depreciationReport;
        if (!report) {
          const panel = decorateControllerReport(await depreciationReportViewFactory({ data, document: globalThis.document }), 'open-depreciation-report');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          depreciationReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && depreciationReportSession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o relatório de depreciação.');
        }
        if (depreciationReportSession === session && !depreciationReport) disposeDepreciationReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (depreciationReportOpening === request) depreciationReportOpening = null;
    });
    depreciationReportOpening = request;
    return request;
  }

  async function openDocumentControlReport() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    if (documentControlReportOpening) return documentControlReportOpening;
    galleryOpeningRevision++;
    launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
    paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
    registrationGalleryOpenings.clear();
    // A pending factory has no panel for closeGalleryOverlays to close. Invalidate
    // its request and destroy cached views so a later open gets a fresh session.
    spendingReportsRevision++;
    paymentLedgerOpening = managementReportOpening = provisionReportOpening = orderValidationReportOpening = null;
    for (const report of [paymentLedger, managementReport, provisionReport, orderValidationReport]) report?.destroy?.();
    paymentLedger = managementReport = provisionReport = orderValidationReport = null;
    cargosTableRevision++;
    cargosTableOpening = null;
    cargosTable?.destroy?.();
    cargosTable = null;
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    closeGalleryOverlays(false, false, true);
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const session = documentControlReportSession || {
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    documentControlReportSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || documentControlReportSession !== session || session.lifetime.signal.aborted
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const assertAttachmentSession = signal => {
      assertSession();
      if (signal.aborted) throw cancelled();
    };
    const attachments = {
      previewAttachments: typeof native.previewMediaCollection !== 'function' ? undefined
        : async (listId, id, options) => {
          const { signal } = options;
          const assertCurrent = () => assertAttachmentSession(signal);
          assertCurrent();
          const tokenProvider = ordersGalleryTokenProvider(assertCurrent, DOCUMENT_CONTROL_REPORT_ID, () => ({ interaction: 'popup' }));
          const source = await documentControlReportDataFactory({ tokenProvider });
          assertCurrent();
          const items = await source.loadAttachmentCollection(listId, id, { signal });
          assertCurrent();
          if (!items.length) return false;
          await native.previewMediaCollection(items, {
            ...options, loadErrorMessage: 'Não foi possível carregar o anexo do SharePoint.',
          });
          return true;
        },
      async hasPermission({ signal }) {
        assertAttachmentSession(signal);
        try {
          await auth.getToken(DOCUMENT_CONTROL_ATTACHMENT_SCOPES);
          assertAttachmentSession(signal);
          return true;
        } catch (error) {
          assertAttachmentSession(signal);
          if (error?.code !== 'AUTH_REQUIRED') throw error;
          return false;
        }
      },
      async authorize({ signal }) {
        assertAttachmentSession(signal);
        await auth.authorize(DOCUMENT_CONTROL_ATTACHMENT_SCOPES, { resumeAction: DOCUMENT_CONTROL_REPORT_ID });
        assertAttachmentSession(signal);
        return this.hasPermission({ signal });
      },
      async pickAttachments(source, { signal }) {
        assertAttachmentSession(signal);
        const picker = { camera: native.capturePhoto, scan: native.scanDocument,
          photos: native.pickPhotos, files: native.pickDocuments }[source];
        if (typeof picker !== 'function') throw new Error('Esta opção não está disponível neste dispositivo.');
        const files = await picker.call(native, { signal, desktopCamera: true });
        assertSession();
        return signal.aborted ? [] : files;
      },
      async uploadAttachments(listId, id, files, { signal }) {
        const tokenProvider = async scopes => {
          assertAttachmentSession(signal);
          const token = await auth.getToken(scopes);
          assertAttachmentSession(signal);
          return token;
        };
        assertAttachmentSession(signal);
        const source = observeReportMutations(await documentControlReportDataFactory({ tokenProvider }));
        assertAttachmentSession(signal);
        return source.uploadAttachments(listId, id, files, { signal });
      },
    };
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = DOCUMENT_CONTROL_REPORT_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: DOCUMENT_CONTROL_REPORT_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-document-control-report',
            await documentControlReportDataFactory({ tokenProvider, includeAttachmentTarget: true }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = documentControlReport;
        if (!report) {
          const panel = decorateControllerReport(await documentControlReportViewFactory({ data, attachments, document: globalThis.document }), 'open-document-control-report');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          documentControlReport = report = panel;
        }
        await report.open();
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && documentControlReportSession === session && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o controle documental.');
        }
        if (documentControlReportSession === session && !documentControlReport) disposeDocumentControlReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (documentControlReportOpening === request) documentControlReportOpening = null;
    });
    documentControlReportOpening = request;
    return request;
  }

  async function openTaskAssociationReport({ finishDraft } = {}) {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    if (taskAssociationReportSession && taskAssociationReportSession.origin !== globalThis.location?.origin) disposeTaskAssociationReport();
    if (taskAssociationReportOpening) return taskAssociationReportOpening;
    galleryOpeningRevision++;
    launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
    paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
    registrationGalleryOpenings.clear();
    // A pending factory has no panel for closeGalleryOverlays to close. Invalidate
    // its request and destroy cached views so a later open gets a fresh session.
    spendingReportsRevision++;
    paymentLedgerOpening = managementReportOpening = provisionReportOpening = orderValidationReportOpening = null;
    for (const report of [paymentLedger, managementReport, provisionReport, orderValidationReport]) report?.destroy?.();
    paymentLedger = managementReport = provisionReport = orderValidationReport = null;
    cargosTableRevision++;
    cargosTableOpening = null;
    cargosTable?.destroy?.();
    cargosTable = null;
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    closeGalleryOverlays(false, false, false, true);
    const reportsAccount = account;
    const reportsRevision = sessionRevision;
    const reportsOrigin = globalThis.location?.origin;
    const session = taskAssociationReportSession || {
      origin: reportsOrigin,
      lifetime: new AbortController(), loadController: null, generation: 0, authorization: null,
    };
    taskAssociationReportSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== reportsAccount || sessionRevision !== reportsRevision
        || taskAssociationReportSession !== session || session.lifetime.signal.aborted
        || globalThis.location?.origin !== reportsOrigin
        || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    const data = { async loadSnapshot(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController();
      session.loadController = controller;
      const generation = ++session.generation;
      const signal = controller.signal;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || generation !== session.generation) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      // Each source owns this request's token provider. A source that resumes
      // after replacement must never borrow the replacement's credentials.
      const tokenProvider = async () => {
        const scopes = TASK_ASSOCIATION_REPORT_SCOPES;
        assertQuery();
        try {
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        } catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: TASK_ASSOCIATION_REPORT_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes);
          assertQuery();
          return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-task-association-report', await taskAssociationReportDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const snapshot = await source.loadSnapshot({ ...options, signal });
          assertQuery();
          return snapshot;
        } catch (error) {
          assertQuery();
          throw error;
        }
      };
      try {
        return await Promise.race([load(), cancellation]);
      } finally {
        options.signal?.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    }, async listPdfAttachments(listId, id, { signal, interactive } = {}) {
      const assertRead = requestSignal => {
        assertSession();
        if (signal?.aborted || requestSignal?.aborted) throw cancelled();
      };
      const authorize = ordersGalleryTokenProvider(assertRead, TASK_ASSOCIATION_REPORT_ID, () => ({ interaction: 'popup' }));
      assertRead();
      const source = await taskAssociationReportDataFactory({ async tokenProvider(scopes, options = {}) {
        assertRead(options.signal);
        const token = await (interactive && options.interactive ? authorize(scopes) : auth.getToken(scopes));
        assertRead(options.signal);
        return token;
      } });
      assertRead();
      const files = await source.listPdfAttachments(listId, id, { signal, interactive });
      assertRead();
      return files;
    }, async finalizeTask(id, completionDate, { expectedTask, signal } = {}) {
      const controller = new AbortController();
      const signals = [session.lifetime.signal, signal].filter(Boolean);
      const abort = () => controller.abort();
      const assertAction = () => {
        assertSession();
        if (controller.signal.aborted || signal?.aborted || (typeof auth.getAccount === 'function'
          && auth.getAccount()?.homeAccountId !== reportsAccount.homeAccountId)) throw cancelled();
      };
      assertAction();
      for (const sourceSignal of signals) sourceSignal.addEventListener('abort', abort, { once: true });
      const tokenProvider = ordersGalleryTokenProvider(assertAction, TASK_ASSOCIATION_REPORT_ID, () => ({
        taskFinishDraft: { id, date: completionDate },
      }));
      try {
        // Obtain write consent before checking the current item and its version.
        const writeToken = await tokenProvider([...TASK_ASSOCIATION_REPORT_SCOPES, 'Sites.ReadWrite.All']);
        const source = await taskAssociationReportDataFactory({ tokenProvider() {
          assertAction();
          return writeToken;
        } });
        assertAction();
        const saved = await source.finalizeTask(id, completionDate, { expectedTask, signal: controller.signal });
        assertAction();
        return saved;
      } finally {
        for (const sourceSignal of signals) sourceSignal.removeEventListener('abort', abort);
        if (taskAssociationReportSession === session) invalidateGalleryReportSources();
      }
    } };
    let cancelOpening;
    const openingCancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = taskAssociationReport;
        if (!report) {
          const panel = decorateControllerReport(await taskAssociationReportViewFactory({
            data, document: globalThis.document,
            openMediaCollection: (items, options) => openGalleryMedia(items, assertSession, options),
          }), 'open-task-association-report');
          try { assertSession(); }
          catch (error) { panel?.destroy?.(); throw error; }
          taskAssociationReport = report = panel;
        }
        await report.open({ finishDraft });
        assertSession();
        return true;
      } catch (error) {
        if (!stopped && account === reportsAccount && sessionRevision === reportsRevision
          && taskAssociationReportSession === session && globalThis.location?.origin === reportsOrigin && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o relatório de associação de tarefas.');
        }
        if (taskAssociationReportSession === session
          && (!taskAssociationReport || globalThis.location?.origin !== reportsOrigin)) disposeTaskAssociationReport();
        return false;
      }
    });
    const request = Promise.race([opening, openingCancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (taskAssociationReportOpening === request) taskAssociationReportOpening = null;
    });
    taskAssociationReportOpening = request;
    return request;
  }

  async function openContractorControlReport() {
    if (!account || stopped || flowBusy() || store.getState().activeFlow) return false;
    if (contractorControlReportSession?.origin !== globalThis.location?.origin) disposeContractorControlReport();
    if (contractorControlReportOpening) return contractorControlReportOpening;
    galleryOpeningRevision++;
    launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
    paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
    registrationGalleryOpenings.clear();
    spendingReportsRevision++;
    paymentLedgerOpening = managementReportOpening = provisionReportOpening = orderValidationReportOpening = null;
    for (const report of [paymentLedger, managementReport, provisionReport, orderValidationReport]) report?.destroy?.();
    paymentLedger = managementReport = provisionReport = orderValidationReport = null;
    cargosTableRevision++; cargosTableOpening = null; cargosTable?.destroy?.(); cargosTable = null;
    disposeAttendanceSummaryReport(); disposeStageProgressReport(); disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport(); disposeCommercialMilestonesReport(); disposeCommercialDocumentsReport();
    closeGalleryOverlays(false, false, false, false, true);
    const ownerAccount = account, ownerRevision = sessionRevision, ownerOrigin = globalThis.location?.origin;
    const session = contractorControlReportSession || {
      origin: ownerOrigin, lifetime: new AbortController(), queries: new Map(), authorization: null,
    };
    contractorControlReportSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || account !== ownerAccount || sessionRevision !== ownerRevision
        || contractorControlReportSession !== session || session.lifetime.signal.aborted
        || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== ownerAccount.homeAccountId)
        || globalThis.location?.origin !== ownerOrigin || flowBusy() || store.getState().activeFlow) throw cancelled();
    };
    async function query(method, id, options = {}, payment) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.queries.get(method)?.abort();
      // A refreshed overview invalidates linked details as well.
      if (method === 'loadOverview') {
        session.queries.get('loadDetails')?.abort();
        session.queries.get('loadPendingPayments')?.abort();
        session.queries.get('loadMeasurementSummaries')?.abort();
      }
      const controller = new AbortController(), signal = controller.signal;
      session.queries.set(method, controller);
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || session.queries.get(method) !== controller) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      session.lifetime.signal.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      const tokenProvider = async (requested = []) => {
        const scopes = payment && requested.some(scope => scope === 'Sites.Manage.All' || scope === 'Sites.ReadWrite.All')
          ? requested : ['Sites.Read.All'];
        assertQuery();
        try { const token = await auth.getToken(scopes); assertQuery(); return token; }
        catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertQuery();
              return auth.authorize(scopes, payment ? { interaction: 'popup' } : { resumeAction: CONTRACTOR_CONTROL_REPORT_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes); assertQuery(); return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const rawSource = await contractorControlReportDataFactory({ tokenProvider });
          assertQuery();
          if (payment) {
            const possiblyCommitted = method === 'linkLaunch' || method === 'linkOrder' ||
              method === 'createPaymentLines' || method === 'unlinkOrderLaunch' || method === 'linkProvision' ||
              method === 'assignOrderToPartial' || method === 'finishPartialMeasurement' || method === 'savePartialMeasurementNotes' ||
              method === 'savePartialEstimatedValue' || method === 'saveContractField';
            let result;
            try {
              result = await rawSource[method](id, ...payment, { ...options, signal });
            } finally {
              if (possiblyCommitted) invalidateGalleryReportSources();
            }
            assertQuery();
            if (!possiblyCommitted) invalidateGalleryReportSources();
            void refreshContractorMenuAlert({ replace: true });
            return result;
          }
          // Provision settlement can happen outside this session. Read the latest measurements.
          const fresh = options.fresh || (method==='loadDetails' && options.measurementOrders);
          const source = fresh ? rawSource : cachedReportSource('open-contractor-control-report', rawSource, assertQuery);
          const result = method === 'loadDetails'
            ? await source.loadDetails(id, { ...options, signal })
            : await source[method]({ ...options, signal, includeOrderMeasurements: method === 'loadOverview' });
          assertQuery(); return result;
        } catch (error) { assertQuery(); throw error; }
      };
      try { return await Promise.race([load(), cancellation]); }
      finally {
        options.signal?.removeEventListener('abort', abort);
        session.lifetime.signal.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.queries.get(method) === controller) session.queries.delete(method);
      }
    }
    async function attachmentSource(signal, attachmentPermission, interactive=true) {
      const assertCurrent = () => { assertSession(); signal?.throwIfAborted(); };
      assertCurrent();
      const tokenProvider = interactive ? ordersGalleryTokenProvider(assertCurrent, CONTRACTOR_CONTROL_REPORT_ID, () => ({ interaction: 'popup' }))
        : async (scopes, {forceRefresh}={})=>{
          assertCurrent();
          const token = await auth.getToken(scopes,forceRefresh ? {forceRefresh:true} : undefined);
          assertCurrent();
          return token;
        };
      const permission = attachmentPermission === 'write' ? 'Write' : 'Read';
      await tokenProvider([`https://${SHAREPOINT_SITES.personal.host}/AllSites.${permission}`]);
      const source = await contractorControlReportDataFactory({tokenProvider,attachmentPermission});
      assertCurrent();
      return source;
    }
    const previewContractorAttachments = method => typeof native.previewMediaCollection === 'function'
      ? async (id, orderId, options) => {
        const source = await attachmentSource(options.signal,'read');
        const items = await source[method](id, orderId, {signal:options.signal});
        assertSession();
        options.signal.throwIfAborted();
        if (!items.length) return false;
        await native.previewMediaCollection(items, {
          ...options, layout: 'contractor-report-pdf', returnLabel: 'Voltar', loadErrorMessage: 'Não foi possível abrir o arquivo do SharePoint.',
        });
        return true;
      } : undefined;
    const uploadContractorAttachments = method => async (id, itemId, files) => {
      const signal = session.lifetime.signal;
      const source = await attachmentSource(signal,'write');
      try {
        return await source[method](id, itemId, files, {signal});
      } finally {
        invalidateGalleryReportSources();
      }
    };
    const data = {
      loadOverview: options => query('loadOverview', null, options),
      loadDetails: (id, options) => query('loadDetails', id, options),
      loadPendingPayments: options => query('loadPendingPayments', null, options),
      async loadOrderPdfAvailability(orderIds,{signal,interactive=false}={}) {
        const source = await attachmentSource(signal,'read',interactive);
        return source.loadOrderPdfAvailability(orderIds,{signal,interactive});
      },
      uploadOrderAttachments: uploadContractorAttachments('uploadOrderAttachments'),
      previewOrderAttachments: previewContractorAttachments('loadOrderAttachments'),
      uploadPartialMeasurementAttachments: uploadContractorAttachments('uploadPartialMeasurementAttachments'),
      previewPartialMeasurementAttachments: previewContractorAttachments('loadPartialMeasurementAttachments'),
      previewDocumentAttachments: previewContractorAttachments('loadDocumentAttachments'),
      saveContractField: (id, field, expected, value, options) => query('saveContractField', id, options, [field, expected, value]),
      async manageContractDocument(id, field, documentId, operation, details, {signal}={}) {
        const source = await attachmentSource(signal, operation === 'list' ? 'read' : 'write');
        try {
          return await source.manageContractDocument(id, field, documentId, operation, details, {signal});
        } finally {
          if (operation !== 'list') invalidateGalleryReportSources();
        }
      },
      async previewContractDocumentFile(id, documentId, name, options) {
        if (typeof native.previewMediaCollection !== 'function') return false;
        const source = await attachmentSource(options.signal,'read');
        const items = (await source.loadDocumentAttachments(id,documentId,{signal:options.signal})).filter(item=>item.fileName===name);
        if (!items.length) return false;
        await native.previewMediaCollection(items, {...options, returnLabel:'Voltar aos anexos', layout:'contractor-report-pdf'});
        return true;
      },
      linkLaunch: (id, launchId, options) => query('linkLaunch', id, options, [launchId]),
      discardPayment: (id, paymentId, options) => query('discardPayment', id, options, [paymentId]),
      createPaymentLines: (id, paymentId, lines, options) => query('createPaymentLines', id, options, [paymentId, lines]),
      loadMeasurementSummaries: options => query('loadMeasurementSummaries', null, options),
      saveOrderMeasurement: (id, orderId, description, options) => query('saveOrderMeasurement', id, options, [orderId, description]),
      assignOrderToPartial: (id, orderId, options) => query('assignOrderToPartial', id, options, [orderId]),
      finishPartialMeasurement: (id, measurementId, endDate, options) => query('finishPartialMeasurement', id, options, [measurementId, endDate]),
      savePartialMeasurementNotes: (id, measurementId, notes, options) => query('savePartialMeasurementNotes', id, options, [measurementId, notes]),
      savePartialEstimatedValue: (id, measurementId, value, options) => query('savePartialEstimatedValue', id, options, [measurementId, value]),
      linkOrder: (id, orderId, options) => query('linkOrder', id, options, [orderId]),
      loadExternalProvisions: options => query('loadExternalProvisions', null, options),
      linkProvision: (id, provisionId, options) => query('linkProvision', id, options, [provisionId]),
      unlinkOrderLaunch: (id, orderId, launchId, options) => query('unlinkOrderLaunch', id, options, [orderId, launchId]),
    };
    let cancelOpening;
    const cancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = contractorControlReport;
        if (!report) {
          const panel = decorateControllerReport(await contractorControlReportViewFactory({
            data, document: globalThis.document,
            onClose: () => { if (contractorControlReportSession === session) disposeContractorControlReport(); },
          }), 'open-contractor-control-report');
          try { assertSession(); } catch (error) { panel?.destroy?.(); throw error; }
          contractorControlReport = report = panel;
        }
        await report.open(); assertSession(); return true;
      } catch (error) {
        if (!stopped && account === ownerAccount && sessionRevision === ownerRevision
          && contractorControlReportSession === session && globalThis.location?.origin === ownerOrigin && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o controle de empreiteiros.');
        }
        if (contractorControlReportSession === session && (!contractorControlReport || globalThis.location?.origin !== ownerOrigin)) disposeContractorControlReport();
        return false;
      }
    });
    const request = Promise.race([opening, cancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (contractorControlReportOpening === request) contractorControlReportOpening = null;
    });
    contractorControlReportOpening = request; return request;
  }

  async function openGeneralSummaryReport() {
    if (!account || sessionStatus !== 'authenticated' || stopped || flowBusy() || store.getState().activeFlow) return false;
    const ownerAccount = account, ownerRevision = sessionRevision;
    const ownerIdentity = account.homeAccountId, ownerOrigin = globalThis.location?.origin;
    if (generalSummaryReportSession && (generalSummaryReportSession.origin !== ownerOrigin
      || generalSummaryReportSession.account !== ownerAccount || generalSummaryReportSession.revision !== ownerRevision
      || generalSummaryReportSession.identity !== ownerIdentity)) disposeGeneralSummaryReport();
    if (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== ownerIdentity) {
      disposeGeneralSummaryReport(); return false;
    }
    if (generalSummaryReportOpening) return generalSummaryReportOpening;
    galleryOpeningRevision++;
    launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
    paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
    registrationGalleryOpenings.clear();
    spendingReportsRevision++;
    paymentLedgerOpening = managementReportOpening = provisionReportOpening = orderValidationReportOpening = null;
    for (const report of [paymentLedger, managementReport, provisionReport, orderValidationReport]) report?.destroy?.();
    paymentLedger = managementReport = provisionReport = orderValidationReport = null;
    cargosTableRevision++; cargosTableOpening = null; cargosTable?.destroy?.(); cargosTable = null;
    disposeAttendanceSummaryReport(); disposeStageProgressReport(); disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport(); disposeCommercialMilestonesReport(); disposeCommercialDocumentsReport();
    closeGalleryOverlays(false, false, false, false, false, true);
    const session = generalSummaryReportSession || {
      account: ownerAccount, revision: ownerRevision, identity: ownerIdentity, origin: ownerOrigin,
      lifetime: new AbortController(), loadController: null, authorization: null,
    };
    generalSummaryReportSession = session;
    const cancelled = () => new DOMException('Consulta cancelada.', 'AbortError');
    const assertSession = () => {
      if (stopped || sessionStatus !== 'authenticated' || account !== ownerAccount
        || account.homeAccountId !== ownerIdentity || sessionRevision !== ownerRevision
        || generalSummaryReportSession !== session || session.lifetime.signal.aborted
        || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== ownerIdentity)
        || globalThis.location?.origin !== ownerOrigin || flowBusy() || store.getState().activeFlow) {
        if (generalSummaryReportSession === session) disposeGeneralSummaryReport();
        throw cancelled();
      }
    };
    async function loadReport(options = {}) {
      assertSession();
      if (options.signal?.aborted) throw cancelled();
      session.loadController?.abort();
      const controller = new AbortController(), signal = controller.signal;
      session.loadController = controller;
      const assertQuery = () => {
        assertSession();
        if (signal.aborted || session.loadController !== controller) throw cancelled();
      };
      const abort = () => controller.abort();
      options.signal?.addEventListener('abort', abort, { once: true });
      session.lifetime.signal.addEventListener('abort', abort, { once: true });
      let rejectCancelled;
      const cancellation = new Promise((_, reject) => { rejectCancelled = () => reject(cancelled()); });
      signal.addEventListener('abort', rejectCancelled, { once: true });
      const tokenProvider = async () => {
        const scopes = ['Sites.Read.All'];
        assertQuery();
        try { const token = await auth.getToken(scopes); assertQuery(); return token; }
        catch (error) {
          assertQuery();
          if (error?.code !== 'AUTH_REQUIRED' || typeof auth.authorize !== 'function') throw error;
          if (!session.authorization) {
            const authorization = Promise.resolve().then(() => {
              assertSession();
              if (!session.loadController || session.loadController.signal.aborted) throw cancelled();
              return auth.authorize(scopes, { resumeAction: GENERAL_SUMMARY_REPORT_ID });
            });
            session.authorization = authorization;
            void authorization.finally(() => {
              if (session.authorization === authorization) session.authorization = null;
            }).catch(() => {});
          }
          await session.authorization;
          assertQuery();
          const token = await auth.getToken(scopes); assertQuery(); return token;
        }
      };
      const load = async () => {
        try {
          assertQuery();
          const source = cachedReportSource('open-general-summary-report', await generalSummaryReportDataFactory({ tokenProvider }), assertQuery);
          assertQuery();
          const result = await source.loadReport({ ...options, signal });
          assertQuery(); return result;
        } catch (error) { assertQuery(); throw error; }
      };
      try { return await Promise.race([load(), cancellation]); }
      finally {
        options.signal?.removeEventListener('abort', abort);
        session.lifetime.signal.removeEventListener('abort', abort);
        signal.removeEventListener('abort', rejectCancelled);
        if (session.loadController === controller) session.loadController = null;
      }
    }
    const data = { loadReport };
    let cancelOpening;
    const cancellation = new Promise(resolve => { cancelOpening = () => resolve(false); });
    session.lifetime.signal.addEventListener('abort', cancelOpening, { once: true });
    const opening = Promise.resolve().then(async () => {
      try {
        assertSession();
        let report = generalSummaryReport;
        if (!report) {
          const panel = await generalSummaryReportViewFactory({
            data, document: globalThis.document,
            onClose: () => { if (generalSummaryReportSession === session) disposeGeneralSummaryReport(); },
            onHome: () => {
              // The view closes first, so its report session is already disposed.
              if (stopped || sessionStatus !== 'authenticated' || account !== ownerAccount
                || account.homeAccountId !== ownerIdentity || sessionRevision !== ownerRevision
                || globalThis.location?.origin !== ownerOrigin
                || (typeof auth.getAccount === 'function' && auth.getAccount()?.homeAccountId !== ownerIdentity)
                || flowBusy() || store.getState().activeFlow) return false;
              return returnToMainMenu();
            },
          });
          try { assertSession(); } catch (error) { panel?.destroy?.(); throw error; }
          generalSummaryReport = report = decorateControllerReport(panel, 'open-general-summary-report');
        }
        await report.open(); assertSession(); return true;
      } catch (error) {
        if (!stopped && account === ownerAccount && sessionRevision === ownerRevision
          && generalSummaryReportSession === session && globalThis.location?.origin === ownerOrigin && error?.name !== 'AbortError') {
          setSessionError(error, 'Não foi possível abrir o resumo geral.');
        }
        if (generalSummaryReportSession === session) disposeGeneralSummaryReport();
        return false;
      }
    });
    const request = Promise.race([opening, cancellation]).finally(() => {
      session.lifetime.signal.removeEventListener('abort', cancelOpening);
      if (generalSummaryReportOpening === request) generalSummaryReportOpening = null;
    });
    generalSummaryReportOpening = request; return request;
  }

  async function openPaymentProgrammingGallery() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (paymentProgrammingGalleryOpening) return paymentProgrammingGalleryOpening;
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const assertSession = () => {
      if (stopped || account !== galleryAccount) throw new Error("A sessão da Galeria de Programação de Pagamentos foi encerrada.");
    };
    const opening = Promise.resolve().then(async () => {
      try {
        if (!paymentProgrammingGallery) {
          const data = await paymentProgrammingGalleryDataFactory({ assertSession, tokenProvider: scopes => {
            assertSession();
            return auth.getToken(scopes).catch(async error => {
              if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
              await auth.authorize(scopes, { resumeAction: PAYMENT_PROGRAMMING_GALLERY_ID });
              assertSession();
              return auth.getToken(scopes);
            });
          } });
          if (!openingIsCurrent()) return false;
          assertSession();
          const panel = await paymentProgrammingGalleryFactory({
            data,
            openMediaCollection: items => openGalleryMedia(items, assertSession),
            onCreate: galleryCreationHandler(PAYMENT_PROGRAMMING_GALLERY_ID, assertSession),
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (!openingIsCurrent()) { panel.destroy?.(); return false; }
          paymentProgrammingGallery = panel;
        }
        await paymentProgrammingGallery.open();
        return openingIsCurrent();
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, "Não foi possível abrir a Galeria de Programação de Pagamentos.");
        return false;
      } finally {
        if (paymentProgrammingGalleryOpening === opening) paymentProgrammingGalleryOpening = null;
      }
    });
    paymentProgrammingGalleryOpening = opening;
    return opening;
  }

  async function openRecurringExpensesGallery() {
    if (!account || stopped || flowBusy()) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (recurringExpensesGalleryOpening) return recurringExpensesGalleryOpening;
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const assertSession = () => {
      if (stopped || account !== galleryAccount) throw new Error("A sessão da Galeria de Despesas Recorrentes foi encerrada.");
    };
    const opening = Promise.resolve().then(async () => {
      try {
        if (!recurringExpensesGallery) {
          const data = await recurringExpensesGalleryDataFactory({ tokenProvider: scopes => {
            assertSession();
            return auth.getToken(scopes).catch(async error => {
              if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
              await auth.authorize(scopes, { resumeAction: RECURRING_EXPENSES_GALLERY_ID });
              assertSession();
              return auth.getToken(scopes);
            });
          } });
          if (!openingIsCurrent()) return false;
          assertSession();
          const panel = await recurringExpensesGalleryFactory({
            data,
            openMediaCollection: items => openGalleryMedia(items, assertSession),
            onCreate: galleryCreationHandler(RECURRING_EXPENSES_GALLERY_ID, assertSession),
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (!openingIsCurrent()) { panel.destroy?.(); return false; }
          recurringExpensesGallery = panel;
        }
        await recurringExpensesGallery.open();
        return openingIsCurrent();
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, "Não foi possível abrir a Galeria de Despesas Recorrentes.");
        return false;
      } finally {
        if (recurringExpensesGalleryOpening === opening) recurringExpensesGalleryOpening = null;
      }
    });
    recurringExpensesGalleryOpening = opening;
    return opening;
  }

  function ddaPaymentLaunchHandler(data, assertSession, {
    flowId = 'launch', replyId = 'action_launch', text = 'EFETUAR LANÇAMENTO', fromReport = false,
  } = {}) {
    return async ({ itemId, key, signal } = {}) => {
      assertSession();
      if (signal?.aborted || ddaPaymentLaunchAbort || flowBusy()) return false;
      const owner = account, revision = sessionRevision, interaction = ddaReminderInteraction;
      const lifetime = new AbortController();
      const current = () => !stopped && account === owner && sessionRevision === revision
        && interaction === ddaReminderInteraction && !signal?.aborted && !lifetime.signal.aborted;
      const assertCurrent = () => {
        assertSession();
        if (!current()) throw new DOMException('Transferência cancelada.', 'AbortError');
      };
      let textOperation;
      const cancel = () => lifetime.abort();
      lifetime.signal.addEventListener('abort', () => {
        if (!stopped && account === owner && sessionRevision === revision
          && textOperation && store.getState().activeText === textOperation) {
          store.failText(textOperation, new Error('Transferência cancelada.'));
        }
      }, { once: true });
      signal?.addEventListener('abort', cancel, { once: true });
      ddaPaymentLaunchAbort = lifetime;
      const action = fromReport ? `dda_create_provision:${itemId}:${key}` : replyId;
      const identity = `${action}:${itemId}:${key}`;
      try {
        assertCurrent();
        let entry = ddaPaymentLaunches.get(identity);
        const activeFlow = store.getState().activeFlow;
        if (entry?.flow && !galleryContextMatches(activeFlow, entry.flow)) {
          if (!fromReport || activeFlow) return false;
          ddaPaymentLaunches.delete(identity);
          entry = null;
        }
        if (!entry) {
          const originalFlow = store.getState().activeFlow;
          const files = await loadDdaPaymentLaunchFiles(data, { itemId, key, signal, cancellationSignal: lifetime.signal, assertCurrent });
          assertCurrent();
          if (store.getState().activeFlow !== originalFlow) return false;
          entry = { files, flow: null, queued: false, uploaded: new Map() };
          ddaPaymentLaunches.set(identity, entry);
        }
        if (!entry.flow) {
          const started = await sendText(text, action, {
            allowAttachmentTrayNavigation: true, preserveDraft: true, preserveAttachmentTray: true,
            cancelSignal: lifetime.signal, expectedFlowId: flowId, isCurrent: current,
            ...(fromReport ? { expectedResultStatus: 'dda_provision_started' } : {}),
            onRequest: () => { textOperation = store.getState().activeText; },
          });
          assertCurrent();
          if (!started || !await waitForResponseTransition() || !current()
            || store.getState().activeFlow?.id !== flowId) return false;
          entry.flow = store.getState().activeFlow;
        }
        assertCurrent();
        if (!entry.queued) {
          store.queueFiles(entry.files);
          entry.queued = true;
        }
        for (const file of entry.files) {
          assertCurrent();
          if (!galleryContextMatches(store.getState().activeFlow, entry.flow)) return false;
          const confirmedId = entry.uploaded.get(file);
          if (confirmedId) {
            if (!store.getState().attachments.some(item => item.id === confirmedId)) return false;
            continue;
          }
          const pending = store.getState().pendingFiles.find(item => item.file === file);
          if (!pending) return false; // Explicitly removed files must not reappear on retry.
          const previousAttachments = store.getState().attachments;
          const sent = await uploadFile(pending.id, { preserveFailedFiles: true,
            signal: lifetime.signal, isCurrent: current, preserveAttachmentTray: true });
          assertCurrent();
          if (!await waitForResponseTransition() || !current() || store.getState().activeFlow?.id !== flowId) return false;
          entry.flow = store.getState().activeFlow;
          const reconciled = reconcileDdaLaunchAttachments(previousAttachments, store.getState().attachments);
          for (const [uploadedFile, id] of entry.uploaded) {
            const renewed = reconciled.renewals.get(String(id));
            if (renewed) entry.uploaded.set(uploadedFile, renewed.id);
          }
          if (!sent) return false;
          const added = reconciled.added.find(item => item.fileName === file.name);
          if (!added) return false;
          entry.uploaded.set(file, added.id);
        }
        assertCurrent();
        if (store.getState().activeFlow?.id !== flowId
          || [...entry.uploaded.values()].some(id => !store.getState().attachments.some(item => item.id === id))) return false;
        // UI consumes success before closing the dialog and its outer panel;
        // closing either here would abort the signal before success is accepted.
        return true;
      } finally {
        signal?.removeEventListener('abort', cancel);
        if (ddaPaymentLaunchAbort === lifetime) ddaPaymentLaunchAbort = null;
      }
    };
  }

  async function openRegistrationGallery(kind, replyId, openOptions = {}) {
    if (openOptions.automatic && !openOptions.isCurrent?.()) return false;
    if (!account || stopped || flowBusy()) return false;
    const isDdaReport = kind === "ddaReport";
    const isNfeReport = kind === "nfeReport";
    const isSicoobTransactionReport = kind === "sicoobTransactionReport";
    const isTaxGuidesReport = kind === 'taxGuidesReport';
    const sourceKind = isDdaReport ? "dda" : isNfeReport ? "notas_fiscais_sefaz"
      : isSicoobTransactionReport ? "financial_movement" : isTaxGuidesReport ? 'taxGuides' : kind;
    const reportAction = isDdaReport ? 'open-dda-report' : isNfeReport ? 'open-nfe-report'
      : isSicoobTransactionReport ? 'open-sicoob-transaction-report' : isTaxGuidesReport ? 'open-tax-guides-report' : '';
    const isGalleryMenu = ['assetMenu', 'registrationMenu'].includes(sourceKind);
    const isSupplyCatalog = ['supplier', 'account', 'materialType', 'unitOfMeasure', 'branch'].includes(sourceKind);
    if (reportAction && store.getState().activeFlow) return false;
    disposeSupplierPayrollReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    if (registrationGalleryOpenings.has(kind)) {
      const pending = registrationGalleryOpenings.get(kind);
      if (!isDdaReport || openOptions.automatic) return pending;
      // A manual click cancels automatic eligibility but must retain its own
      // intent after the shared factory finishes constructing the panel.
      const owner = account, revision = sessionRevision, interaction = ddaReminderInteraction;
      await pending;
      if (stopped || account !== owner || sessionRevision !== revision || ddaReminderInteraction !== interaction) return false;
      return openRegistrationGallery(kind, replyId, openOptions);
    }
    if (isGalleryMenu || isNfeReport || isSicoobTransactionReport || isTaxGuidesReport) {
      // Opening a new destination supersedes earlier gallery requests, even
      // when its transport has not settled after the panel was closed.
      galleryOpeningRevision++;
      registrationGalleryOpenings.clear();
      closeGalleryOverlays();
    } else if (isDdaReport) closeGalleryOverlays();
    const galleryAccount = account;
    const openingIsCurrent = galleryOpeningGuard(galleryAccount);
    const galleryRevision = sessionRevision;
    const assertSession = () => {
      if (stopped || account !== galleryAccount || sessionRevision !== galleryRevision) throw new Error("A sessão da galeria de cadastros foi encerrada.");
    };
    const opening = (async () => {
      try {
        if (!registrationGalleries.has(kind)) {
          const catalogToken = isSupplyCatalog ? ordersGalleryTokenProvider(assertSession, replyId, () => {
            const currentOptions = registrationGalleryOpenOptions.get(registrationGalleries.get(kind)) ?? openOptions;
            if (currentOptions.fromGalleryMenu === 'registrationMenu') return { returnToRegistrationMenu: true };
          }) : null;
          const data = isGalleryMenu ? null : await registrationGalleryDataFactory({ kind: sourceKind,assertSession, accountKey: galleryAccount.homeAccountId || galleryAccount.localAccountId || galleryAccount.idTokenClaims?.oid || "", userEmail: galleryAccount.username || galleryAccount.email || "", tokenProvider: async (scopes, { signal, forceRefresh = false } = {}) => {
            if (catalogToken) {
              signal?.throwIfAborted();
              const token = await catalogToken(scopes, { forceRefresh });
              signal?.throwIfAborted();
              return token;
            }
            assertSession();
            const token = await auth.getToken(scopes, forceRefresh ? { forceRefresh: true } : undefined).catch(async error => {
              if (error?.code !== "AUTH_REQUIRED" || typeof auth.authorize !== "function") throw error;
              assertSession();
              signal?.throwIfAborted();
              await auth.authorize(scopes, { resumeAction: replyId });
              assertSession();
              return auth.getToken(scopes);
            });
            assertSession();
            return token;
          } });
          if (!openingIsCurrent()) return false;
          assertSession();
          const factory = isDdaReport ? ddaReportFactory : isNfeReport ? nfeReportFactory
            : isSicoobTransactionReport ? sicoobTransactionReportFactory : registrationGalleryFactory;
          if (isNfeReport) {
            pendingProposalInvoices.clear();
            for (const entry of await proposalAttachmentStore.list()) {
              if (entry.account === proposalAccountKey(galleryAccount)) pendingProposalInvoices.add(entry.invoice);
            }
            assertSession();
          }
          const panel = await factory({
            kind: sourceKind,
            data: sourceKind === 'taxGuides' ? {
              ...data,
              async loadSnapshot(options) {
                const version = ++taxGuidesReadVersion;
                const snapshot = await data.loadSnapshot(options);
                options?.signal?.throwIfAborted();
                assertSession();
                updateTaxGuidesMenuAlert(snapshot, version);
                return snapshot;
              },
              ...(typeof data.saveEditor === 'function' ? {
                async saveEditor(context, fields, options) {
                  try {
                    return await data.saveEditor(context, fields, options);
                  } finally {
                    // A status write may succeed before an attachment or the response fails.
                    if (Object.hasOwn(fields ?? {}, 'STATUS') && account === galleryAccount && sessionRevision === galleryRevision) {
                      cancelTaxGuidesMenuRead();
                      void refreshTaxGuidesMenuAlert();
                    }
                  }
                },
              } : {}),
            } : data,
            ...(isTaxGuidesReport ? { presentation: 'report',
              async pickAttachments(source, { signal } = {}) {
                assertSession();signal?.throwIfAborted();
                const picker={camera:native.capturePhoto,scan:native.scanDocument,files:native.pickDocuments,photos:native.pickPhotos}[source];
                if(typeof picker!=='function')throw new Error('Esta opção não está disponível neste dispositivo.');
                const files=await picker.call(native,{signal,desktopCamera:true});
                assertSession();signal?.throwIfAborted();return files;
              },
            } : {}),
            ...(isGalleryMenu ? { onSelect: async target => {
              assertSession();
              const canOpenTarget = sourceKind === 'assetMenu'
                ? ['asset', 'assetLaunches'].includes(target)
                : REGISTRATION_GALLERY_CHOICES.some(([kind]) => kind === target);
              if (!canOpenTarget || flowBusy()) return false;
              registrationGalleries.get(kind)?.close();
              const targetReply = Object.keys(REGISTRATION_GALLERY_KIND).find(reply => REGISTRATION_GALLERY_KIND[reply] === target);
              const selectionRevision = galleryOpeningRevision;
              const opened = await openRegistrationGallery(target, targetReply, { fromGalleryMenu: kind });
              if (!opened && !stopped && account === galleryAccount && sessionRevision === galleryRevision
                && galleryOpeningRevision === selectionRevision) {
                await openRegistrationGallery(kind, replyId, { error: 'Não foi possível abrir a galeria. Tente novamente.' });
              }
              return opened;
            } } : {}),
            ...(!isDdaReport && sourceKind === 'dda' ? {
              refreshBank: options => refreshDdaBank(client, { ...options, assertSession }),
            } : {}),
            ...(sourceKind === 'dda' ? {
              syncMonitor: ensureFinancialSync('dda'),
              ...(typeof client.scheduleDdaPayment === 'function' ? {
                scheduleDevice: native.ddaDeviceApproval ? 'native' : 'desktop',
                schedulePayment: createDdaDeviceScheduler({
                  approval: native.ddaDeviceApproval,
                  assertSession,
                  request: async (operation, payload, options) => {
                    if (operation === 'authenticate') {
                      if (typeof auth.reauthenticate !== 'function') throw new Error('Atualize o aplicativo para autenticar este agendamento.');
                      const idToken = await auth.reauthenticate(payload.nonce);
                      options?.signal?.throwIfAborted();
                      assertSession();
                      payload = { authorization: payload.authorization, idToken };
                    }
                    return client.scheduleDdaPayment(operation, payload, options);
                  },
                }),
              } : {}),
            } : {}),
            ...(!isDdaReport && sourceKind === 'dda' ? {
              confirmPayment: async options => { assertSession(); const receipt = await client.confirmDdaPayment(options); assertSession(); return receipt; },
              onStartLaunch: ddaPaymentLaunchHandler(data, assertSession),
              onStartProvision: ddaPaymentLaunchHandler(data, assertSession, {
                flowId: 'payment', replyId: 'action_payment', text: 'CRIAR UMA PROVISÃO DE PAGAMENTO',
              }),
            } : {}),
            ...(sourceKind === 'notas_fiscais_sefaz' ? {
              syncMonitor: ensureFinancialSync('fiscal'),
              proposalAttachments: {
                hasPending:row => pendingProposalInvoices.has(String(row.key || row.id)),
                async activate(row) { assertSession(); await updateProposalShareDestination({ account:proposalAccountKey(galleryAccount), invoice:String(row.key || row.id) }); },
                deactivate:() => updateProposalShareDestination(null),
                async load(row) { assertSession(); return proposalAttachmentStore.load(proposalAccountKey(galleryAccount),String(row.key || row.id)); },
                async save(row, files) {
                  assertSession();
                  const invoice = String(row.key || row.id);
                  await proposalAttachmentStore.save(proposalAccountKey(galleryAccount), invoice, files);
                  if (files.length) pendingProposalInvoices.add(invoice); else pendingProposalInvoices.delete(invoice);
                },
                async pick(source, { signal } = {}) {
                  assertSession();
                  signal?.throwIfAborted();
                  const picker = { camera:native.capturePhoto, photos:native.pickPhotos,
                    scan:native.scanDocument, files:native.pickDocuments }[source];
                  if (typeof picker !== 'function') throw new Error('Esta opção não está disponível neste dispositivo.');
                  const files = await picker.call(native, { signal, desktopCamera:true });
                  assertSession(); signal?.throwIfAborted();
                  return files;
                },
                async open(file) { assertSession(); await showMedia(file, file.name, {returnLabel:'Voltar à proposta'}); },
                discard:discardConfirmedSharedItem,
              },
            } : {}),
            ...(sourceKind === 'financial_movement' ? { syncMonitor: ensureFinancialSync('sicoob') } : {}),
            ...((isDdaReport || isNfeReport) && typeof client[isDdaReport ? 'getDdaRefreshPending' : 'getSefazRefreshPending'] === 'function' ? {
              loadLatestUpdate: async options => {
                assertSession();
                const pending = await (isDdaReport ? client.getDdaRefreshPending(options) : client.getSefazRefreshPending(options));
                assertSession();
                const lastSuccessfulAt = Math.max(
                  confirmedFinancialTimestamp(pending.lastReportUpdateUtc) ?? -Infinity,
                  confirmedFinancialTimestamp(pending.lastSuccessfulUtc) ?? -Infinity,
                );
                if (!isDdaReport) return lastSuccessfulAt;
                const attempt = pending.lastReportAttempt;
                const completedAt = confirmedFinancialTimestamp(attempt?.completedUtc);
                return { lastSuccessfulAt, latestAttempt: completedAt === null ? null : { status:attempt.status, completedAt } };
              },
            } : {}),
            ...(isSicoobTransactionReport && typeof client.getSicoobLatestAttempt === 'function' ? {
              loadLatestAttempt: async options => {
                assertSession();
                const attempt = await client.getSicoobLatestAttempt(options);
                assertSession();
                return attempt;
              },
            } : {}),
            ...((isDdaReport || isSicoobTransactionReport) && typeof client.getSicoobBalance === 'function' ? {
              loadBalance: async options => {
                assertSession();
                const balance = await client.getSicoobBalance(options);
                assertSession();
                return balance;
              },
            } : {}),
            ...(isDdaReport ? {
              onClose: () => ddaAutoReminder.dismiss(),
              onStartProvision: ddaPaymentLaunchHandler(data, assertSession, {
                flowId: 'payment', text: 'CRIAR UMA PROVISÃO DE PAGAMENTO', fromReport: true,
              }),
              onRowsChange: (rows, change) => {
                assertSession();
                // A reminder started before a report save must not restore the old color.
                ddaMenuVersion++;
                updateDdaMenuRows(rows, change);
                if (change && enableDdaMenuAlert) {
                  abortDdaMenuRequest();
                  refreshDdaMenuAlert();
                }
              },
              onStartSettlement: id => {
                assertSession();
                const panel = registrationGalleries.get(kind);
                if (!/^[1-9]\d*$/.test(id) || !panel || panel.element?.hidden) return false;
                return startProvisionSettlement(id, 'provision-description', { closeSourceReport: () => panel.close() });
              },
            } : {}),
            ...(isSicoobTransactionReport ? {
              onClose: () => registrationGalleryOpenings.delete(kind),
              onLinkageChange: (pending, { changed } = {}) => {
                assertSession();
                if (!enableSicoobMenuAlert) return;
                if (changed) {
                  cancelSicoobMenuRead();
                  if (pending) updateSicoobMenuAlert(true);
                }
                // The report can be older than a complete linkage read after a bank sync.
                refreshSicoobMenuAlert();
              },
            } : {}),
            ...(GALLERY_CREATION_ACTIONS[replyId] ? { onCreate: galleryCreationHandler(replyId, assertSession) } : {}),
            ...(isSupplyCatalog || ["taxGuides", "financial_movement", "notas_fiscais_sefaz", "dda", "presenceDescriptions", "provisionDescription", "documents", "asset", "assetFunction", "assetProduct", "assetGroup", "workDiary", "quotes", "contracts", "contractLines", "measurements", "measurementLines", "stageDemonstratives", "constructionStages", "recurringTasks", "delegatedTasks"].includes(sourceKind) ? {
              openMediaCollection: (items, previewOptions) => {
                assertSession();
                const collection = (Array.isArray(items) ? items : []).map(item => ({
                  fileName: String(item?.fileName || "arquivo"),
                  source: item?.source,
                })).filter(item => item.source != null);
                return openGalleryMedia(collection, assertSession, previewOptions);
              },
            } : {}),
            onHome: () => { assertSession(); return returnToMainMenu(); },
          });
          if (!openingIsCurrent()) { panel.destroy?.(); return false; }
          registrationGalleries.set(kind, reportAction ? decorateControllerReport(panel, reportAction) : panel);
        }
        if (openOptions.automatic && !openOptions.isCurrent?.()) return false;
        const panel = registrationGalleries.get(kind);
        const panelOpenOptions = { ...openOptions,
          ...(openOptions.fromAssetMenu ? { onBack: () => { assertSession(); return openRegistrationGallery('assetMenu', 'action_asset_hub'); } } : {}),
          ...(openOptions.fromGalleryMenu ? { onBack: () => { assertSession(); return openRegistrationGallery(openOptions.fromGalleryMenu, openOptions.fromGalleryMenu === 'assetMenu' ? 'action_asset_hub' : 'action_registration_hub'); } } : {}),
        };
        registrationGalleryOpenOptions.set(panel, panelOpenOptions);
        await panel.open(panelOpenOptions);
        if ((openOptions.automatic || isSicoobTransactionReport) && panel.element?.hidden) return false;
        return openingIsCurrent();
      } catch (error) {
        if (openingIsCurrent()) setSessionError(error, "Não foi possível abrir a galeria de cadastros.");
        return false;
      } finally {
        if (registrationGalleryOpenings.get(kind) === opening) registrationGalleryOpenings.delete(kind);
      }
    })();
    registrationGalleryOpenings.set(kind, opening);
    return opening;
  }

  async function openRequestedProvisionPdf(result, replyId, isCurrent) {
    const category = ({
      pending_payment_provisions_due: 'VENCIDAS / VENCEM HOJE',
      pending_payment_provisions_future: 'A VENCER',
    })[replyId];
    if (!category) return;
    // Only this response's generated report can open automatically. Restored
    // history, attachment snapshots and unrelated PDFs remain opt-in.
    const reports = (result.messages || []).filter(message => message?.mediaUrl
      && message.caption === `PROVISÕES PGTO — ${category}`);
    const report = reports.find(message => message.type === 'document'
      && (message.mimeType === 'application/pdf' || /\.pdf$/i.test(message.fileName || '')));
    // Do not drop pages based on MIME headers. The renderer checks the bytes;
    // an unsupported/corrupt page fails the whole PDF instead of truncating it.
    const imagePages = reports.filter(message => message.type === 'image');
    if ((!report && !imagePages.length) || !isCurrent()) return;
    try {
      let blob, fileName;
      if (report) {
        blob = await client.fetchMedia(report);
        fileName = report.fileName || 'provisoes.pdf';
      } else {
        const pages = [];
        for (const page of imagePages) {
          if (!isCurrent()) return;
          pages.push(await client.fetchMedia(page));
        }
        if (!isCurrent()) return;
        const { buildProvisionImageReportPdf } = await import('./chat/provision-report-pdf.js');
        blob = await buildProvisionImageReportPdf(pages);
        fileName = replyId === 'pending_payment_provisions_due' ? 'provisoes-vencidas-vencem-hoje.pdf' : 'provisoes-a-vencer.pdf';
      }
      // Download first: a delayed file must not open over a newer conversation,
      // after sign-out, or after the app controller has been stopped.
      if (isCurrent()) await showMedia(blob, fileName, { layout: 'report-pdf' });
    } catch (error) {
      if (isCurrent()) setSessionError(error, 'Não foi possível abrir o PDF. Toque no cartão do relatório para tentar novamente.');
    }
  }

  async function sendText(text = store.getState().draft, replyId, behavior = {}) {
    if (!account || stopped || flowBusy() || (recoveryAccountId && !recoveryVerified)) return false;
    const sendingAccount = account;
    const sendingRevision = sessionRevision;
    let retryingAutomaticExit = false;
    if (behavior.autoDiscardExit === true && pendingAutomaticExit) {
      if (pendingAutomaticExit.account === account && pendingAutomaticExit.sessionRevision === sessionRevision) {
        retryingAutomaticExit = true;
        text = pendingAutomaticExit.label;
        replyId = pendingAutomaticExit.replyId;
        behavior = { ...behavior, requireMenuResult: true };
      } else {
        pendingAutomaticExit = null;
      }
    }
    const continuingWithoutAttachment = String(replyId || "").trim().toLowerCase() === "input_continue";
    const pendingError = pendingAttachmentGuard();
    if (pendingError && !continuingWithoutAttachment && behavior.autoDiscardExit !== true
      && behavior.allowAttachmentTrayNavigation !== true) {
      setSessionError(new Error(pendingError));
      return false;
    }
    if (!continuingWithoutAttachment && behavior.autoDiscardExit !== true
      && behavior.allowAttachmentTrayNavigation !== true) {
      const attachmentVerification = verifyAttachmentSnapshotBeforeSubmit();
      if (attachmentVerification !== true) {
        // Reserve the current answer before yielding to attachment verification.
        // A second submit could otherwise answer the next question with the same draft.
        verifyingTextAttachments = true;
        try {
          if (!await attachmentVerification) return false;
        } finally {
          verifyingTextAttachments = false;
        }
        if (stopped || account !== sendingAccount || sessionRevision !== sendingRevision || flowBusy()) return false;
      }
    }
    // Attachment verification may have yielded while the pending-note popup was closed.
    if (behavior.isCurrent?.() === false) return false;
    cancelAttachmentReminder();
    cancelResponseTransition();
    cancelCompletionMenu();
    sessionError = null;
    const editingSignature = replyId === DOCUMENT_SIGNING_EDIT_SIGNATURE_ID;
    const positioningSignature = String(replyId || "").startsWith("document_signing_position_point:");
    const previousState = store.getState();
    const previousAssistantPollSnapshot = currentAssistantPollSnapshot;
    syncEpiDeliverySnapshot(previousState.activeFlow);
    const previousPoll = (behavior.epiFinalizeStep === true || epiFinalizeProgress?.phase === "quantity")
      ? currentAssistantPoll() || latestAssistantPoll(previousState.messages)
      : latestAssistantPoll(previousState.messages);
    const resumedEpiQuantity = previousState.activeFlow?.epiDelivery?.stage === "document_signing_epi_quantity";
    const epiFinalizeAdvanceRetry = Boolean(
      epiFinalizeProgress?.phase === "advance"
      && String(replyId || "") === epiFinalizeProgress.advanceReplyId
    );
    if (epiFinalizeProgress?.phase === "advance" && !epiFinalizeAdvanceRetry && behavior.autoDiscardExit !== true
      && replyId !== NAVIGATION_BACK_ID) {
      setSessionError(new Error("Escolha SIM para continuar os EPIs selecionados antes de finalizar."));
      return false;
    }
    const epiFinalizeQuantityRetry = Boolean(
      behavior.epiFinalizeStep !== true
      && epiFinalizeProgress?.phase === "quantity"
      && documentSigningFlow(previousState.activeFlow)
      && isEpiQuantityQuestion(previousPoll)
    );
    const epiQuantityAnswer = Boolean(
      behavior.autoDiscardExit !== true
      && replyId !== NAVIGATION_BACK_ID
      && (pendingEpiButtonProduct || epiFinalizeQuantityRetry || resumedEpiQuantity)
      && documentSigningFlow(previousState.activeFlow)
      && isEpiQuantityQuestion(previousPoll)
    );
    const epiQuantityProduct = epiQuantityAnswer
      ? pendingEpiButtonProduct || epiDeliveryProduct(previousState.activeFlow?.epiDelivery?.pendingProduct)
      : null;
    const epiQuantityValue = String(text || replyId || "");
    if (epiQuantityAnswer && !epiQuantityPdfCompatible(epiQuantityValue)) {
      setSessionError(new Error(
        "Quantidade fora dos limites aceitos pelo PDF (até 15 dígitos inteiros e 6 casas decimais).",
      ));
      return false;
    }
    const submissionText = normalizePartialDateSubmission(text, previousState.messages);
    const validatedPresenceDate = latestPresenceValidationDate(previousState.messages);
    if (validatedPresenceDate) lastPresenceValidationDate = validatedPresenceDate;
    const pendingDateOption = /^pending_attendance_date:\d+$/.test(String(replyId || ''))
      ? previousPoll?.options?.find(option => String(option?.reply || option?.id) === replyId)
      : null;
    const selectedPendingDate = presenceDateKey(pendingDateOption?.date || pendingDateOption?.label);
    if (selectedPendingDate) lastPresenceValidationDate = selectedPendingDate;
    let operation;
    let epiAdvanceError = null;
    let paymentProvisionAutoReplyError = null;
    let remoteResponseReceived = false;
    let automaticExitDiscarded = false;
    const trackingDiary = isDiaryAttachmentFinalization(previousState.activeFlow,
      latestAssistantPoll(previousState.messages), submissionText, replyId);
    const progressAbort = trackingDiary ? new AbortController() : null;
    const genericProgress = trackingDiary ? null : beginOperationProgress();
    if (trackingDiary) {
      clearDiaryAttachmentProgress();
      diaryProgressAbort = progressAbort;
      diaryAttachmentProgress = { percent: 0, status: "running", stage: "starting" };
    }
    try {
      if (editingSignature) {
        signaturePlacementEditPending = true;
        invalidateSignaturePlacement({ clearOverride: true });
      }
      attachmentRevision += 1;
      currentAssistantPollSnapshot = null;
      operation = store.beginText(submissionText, {
        allowEmpty: replyId === PORTAL_MAIN_MENU_CONFIRM_ID
          || replyId === EPI_ORDER_BLANK_REPLY_ID
          || replyId === EPI_SUPPLIER_DOCUMENT_BLANK_REPLY_ID
          || /^description_review_parent_(?:begin:[1-9]\d*:(?:[1-9]\d*(?:,[1-9]\d*)*)?|refresh:[1-9]\d*:[a-f0-9]{32})$/i.test(String(replyId || ''))
          || continuingWithoutAttachment,
        // A second date (or a selected LOG row) must replace the previous
        // report instead of leaving an older day's table visible underneath.
        replaceAuditReport: Boolean(previousState.messages?.some?.(message => (
          message?.type === "poll"
            ? String(message.question || message.prompt || "").toLocaleLowerCase("pt-BR").includes("log de ações")
              || (Array.isArray(message.options) && message.options.some(option => String(option?.reply || option?.id || "").startsWith("audit_log_row:")))
            : /log\s+de\s+a[cç][oõ]es/i.test(String(message?.caption || message?.text || ""))
        ))),
        silent: behavior.silent === true || behavior.epiFinalizeStep === true,
        preserveDraft: behavior.preserveDraft === true,
      });
      // An accepted chat request owns navigation; slow gallery factories from
      // the screen being left must not appear over the resulting conversation.
      galleryOpeningRevision++;
      launchGalleryOpening = ordersGalleryOpening = tasksGalleryOpening = null;
      paymentProgrammingGalleryOpening = recurringExpensesGalleryOpening = hrPayrollGalleryOpening = null;
      registrationGalleryOpenings.clear();
      behavior.onRequest?.();
      let result = preparePresenceResult(await waitForDdaPaymentLaunch(client.sendText({
        text: operation.text,
        ...(trackingDiary ? {
          progressSignal: progressAbort.signal,
          onProgress: value => {
            if (progressAbort.signal.aborted || stopped || account !== sendingAccount
                || sessionRevision !== sendingRevision || store.getState().activeText?.id !== operation.id
                || typeof value?.percent !== "number" || !Number.isFinite(value.percent)
                || value.percent < 0 || value.percent > 100) return;
            const percent = Math.max(diaryAttachmentProgress?.percent || 0, Math.floor(value.percent));
            if (diaryAttachmentProgress?.percent !== percent) {
              diaryAttachmentProgress = { percent, status: value.status, stage: value.stage };
              render();
            }
          },
        } : {}),
        ...(replyId ? { replyId } : {}),
        ...([PORTAL_MAIN_MENU_CONFIRM_ID, 'abandon_construction_diary', 'diary_partial_save_no',
          'portal_draft_exit_discard', 'portal_draft_exit_save'].includes(replyId)
          && unsubmittedUserAttachments(previousState.attachments).length ? {
            homeAttachmentIds: unsubmittedUserAttachments(previousState.attachments).map(item => item.id),
            expectedContextId: String(previousState.activeFlow?.contextId || ''),
          } : {}),
      }, genericProgress?.options), behavior.cancelSignal));
      remoteResponseReceived = true;
      if (stopped || account !== sendingAccount || sessionRevision !== sendingRevision) return false;
      if (behavior.cancelSignal && behavior.isCurrent?.() === false) return false;
      if ((behavior.expectedFlowId && result.activeFlow?.id !== behavior.expectedFlowId)
        || (behavior.expectedResultStatus && result.results?.[0]?.status !== behavior.expectedResultStatus)) {
        throw new Error('A VM não confirmou o início do lançamento. Tente novamente.');
      }
      if (behavior.requireAttachmentStagingMenu
        && !isAttachmentStagingSubmenu(result.activeFlow)
        && !(result.activeFlow === null && isMenuResult(result))) {
        throw new Error("A VM está em outro fluxo. Confira a conversa antes de adicionar os anexos.");
      }
      if (behavior.preserveAttachmentTray === true) {
        result = { ...result, attachments: reconcileDdaLaunchAttachments(previousState.attachments, result.attachments).attachments };
      }
      if (trackingDiary && diaryAttachmentProgress?.percent === 100) {
        await paintDiaryCompletion();
        if (stopped || account !== sendingAccount || sessionRevision !== sendingRevision) return false;
      }
      if ((behavior.autoDiscardExit === true || behavior.exitLegacyTransfer === true) && result.legacyTransferPrompt) {
        behavior = { ...behavior, autoDiscardExit: true };
        result = preparePresenceResult(await client.sendText({ text: "", replyId: PORTAL_MAIN_MENU_CONFIRM_ID }, genericProgress?.options));
        if (stopped || account !== sendingAccount || sessionRevision !== sendingRevision) return false;
      }
      if (behavior.autoDiscardExit === true && isDraftExitConfirmation(latestAssistantPoll(result.messages))) {
        const discardReplyId = "portal_draft_exit_discard";
        const discardOptions = (latestAssistantPoll(result.messages)?.options || []).filter(option =>
          String(option?.reply || option?.id || "").trim() === discardReplyId);
        if (discardOptions.length !== 1) throw new Error("Não foi possível abandonar o fluxo. Tente novamente.");
        pendingAutomaticExit = {
          account,
          sessionRevision,
          flowId: String(previousState.activeFlow?.id || ""),
          contextId: String(previousState.activeFlow?.contextId || ""),
          label: String(discardOptions[0].label || "SIM, ABANDONAR"),
          replyId: discardReplyId,
          preservePendingFiles: behavior.preservePendingFiles === true,
        };
        automaticExitDiscarded = true;
        result = preparePresenceResult(await client.sendText({
          text: pendingAutomaticExit.label,
          replyId: pendingAutomaticExit.replyId,
        }, genericProgress?.options));
        if (stopped || account !== sendingAccount || sessionRevision !== sendingRevision) return false;
      }
      result = recommendEffectivePaymentDate(previousPoll, submissionText, replyId, result);
      result = preserveDatabaseFilterRegistrationOptions([previousPoll], result);
      const blankPaymentFormOption = paymentProvisionBlankFormOption(
        result,
        result.activeFlow || previousState.activeFlow,
      );
      if (blankPaymentFormOption) {
        const paymentFormResult = result;
        try {
          result = preparePresenceResult(await client.sendText({
            replyId: blankPaymentFormOption.replyId,
            omitText: true,
          }, genericProgress?.options));
          result = preserveDatabaseFilterRegistrationOptions([previousPoll], result);
        } catch (error) {
          paymentProvisionAutoReplyError = error;
          result = paymentProvisionSyncNotice(paymentFormResult);
        }
      }
      const quantityResult = result;
      const retryingLastCheckboxQuantity = epiFinalizeQuantityRetry
        && epiFinalizeProgress.index === epiFinalizeProgress.products.length - 1;
      const lineDecision = behavior.skipLineAdditionAdvance === true || retryingLastCheckboxQuantity
        ? null
        : lineAdditionDecision(result, result.activeFlow || previousState.activeFlow);
      if (lineDecision?.advanceOption) {
        legacyDocumentLineFinalizeOption = lineDecision.finalizeOption;
        const advanceOption = lineDecision.advanceOption;
        let advancedResult;
        try {
          advancedResult = preparePresenceResult(await client.sendText({
            text: String(advanceOption.label || advanceOption.title || "SIM"),
            ...(advanceOption.reply || advanceOption.id ? { replyId: String(advanceOption.reply || advanceOption.id) } : {}),
          }, genericProgress?.options));
        } catch (error) {
          if (behavior.epiFinalizeStep === true && epiQuantityAnswer && epiFinalizeProgress) {
            epiAdvanceError = error;
            epiFinalizeProgress.phase = "advance";
            epiFinalizeProgress.advanceReplyId = String(advanceOption.reply || advanceOption.id || "yes");
            result = quantityResult;
          } else {
            throw error;
          }
        }
        if (!epiAdvanceError && epiQuantityAnswer && lineDecision.finalizeOption && isEmptyEpiProductCatalog(advancedResult)) {
          const returnedToMore = preparePresenceResult(await client.sendText({
            text: "↩️ RETORNAR À PERGUNTA ANTERIOR",
            replyId: NAVIGATION_BACK_ID,
          }, genericProgress?.options));
          const recoveredFinalizeOption = currentLineDecisionOption(
            returnedToMore.messages,
            returnedToMore.activeFlow || previousState.activeFlow,
          );
          if (recoveredFinalizeOption) {
            epiDirectFinalizeOption = lineDecision.finalizeOption;
            const emptyProductPoll = {
              type: "poll",
              question: "🦺 NÃO HÁ OUTROS PRODUTOS EPI. FINALIZE PARA GERAR O PDF.",
              databaseFilterKey: "document_signing_epi_product",
              options: [{
                id: DOCUMENT_LINE_FINALIZE_ID,
                reply: DOCUMENT_LINE_FINALIZE_ID,
                label: "✅ FINALIZAR",
                legacyDocumentLineFinalize: true,
              }],
            };
            result = {
              ...returnedToMore,
              messages: [...(returnedToMore.messages || []), emptyProductPoll],
            };
          } else {
            result = returnedToMore;
          }
        } else if (!epiAdvanceError) {
          result = advancedResult;
        }
        writeDocumentLineSelection(
          account,
          result.activeFlow || previousState.activeFlow,
          latestDocumentProductKind(result.messages) || latestDocumentProductKind(previousState.messages),
          legacyDocumentLineFinalizeOption,
        );
      }
      if (legacyDocumentLineFinalizeOption) result = withLegacyDocumentLineFinalize(result);
      // A generated-document edit uses a local override while the VM flow is
      // no longer active. Drop that override before confirming the response;
      // otherwise the synchronous store render reopens the old editor and
      // hides the newly generated document.
      if (positioningSignature) invalidateSignaturePlacement({ clearOverride: true });
      attachmentRevision += 1;
      const menuResult = isMenuResult(result);
      const automaticExitManaged = behavior.autoDiscardExit === true;
      if (behavior.autoDiscardExit === true && menuResult) pendingAutomaticExit = null;
      if (behavior.autoDiscardExit === true && !menuResult && (automaticExitDiscarded || retryingAutomaticExit)) pendingAutomaticExit = null;
      const summaryStatus = result.results?.find(item => ["flow_summary", "no_active_flow", "flow_summary_failed"].includes(item.status))?.status;
      if (summaryStatus) {
        const confirmed = store.confirmText(operation, { ...result, readOnlySummary: true });
        if (!confirmed) return false;
        rememberCurrentAssistantPoll(result, result.messages);
        const image = result.messages.find(item => item.type === "image" && item.mediaUrl);
        if (summaryStatus === "flow_summary" && image) {
          try {
            await showMedia(options => client.fetchMedia(image, options), image.fileName || "Resumo do fluxo.png", { layout: "flow-summary" });
          } catch (error) {
            if (!stopped && account) setSessionError(error, "Não foi possível abrir o resumo.");
          }
        } else {
          setSessionError(new Error(result.messages.find(item => item.type === "text")?.text || "Não foi possível gerar o resumo."));
        }
        return confirmed && (behavior.requireMenuResult !== true || menuResult);
      }
      const preserveInactivityAttachment = (result.preserveTransferredAttachmentTray === true || behavior.preserveAttachmentTray === true || result.started_new_flow_with_inactivity_attachment === true)
        && Array.isArray(result.attachments) && result.attachments.length > 0
        && !hasCompletedSubmission(result);
      const effectiveResult = menuResult
        ? { ...result, activeFlow: null, resetConversation: true,
          attachments: preserveInactivityAttachment ? result.attachments : [],
          ...(preserveInactivityAttachment ? { preserveTransferredAttachmentTray: true } : {}) }
        : result;
      if (menuResult) {
        lastPresenceValidationDate = "";
        clearLegacyDocumentLineSelection();
        clearEpiProductSelection();
      }
      const hideEpiFinalizeResponse = behavior.epiFinalizeStep === true
        && Boolean(epiFinalizeProgress)
        && epiFinalizeProgress?.phase !== "finalize"
        && !epiAdvanceError;
      // Automatic batch prompts remain in the controller snapshot for routing,
      // but their intermediate screens do not enter the visible conversation.
      const presentationResult = hideEpiFinalizeResponse
        ? { ...effectiveResult, messages: [] }
        : effectiveResult;
      const staged = stagedResponse(presentationResult);
      const confirmed = store.confirmText(operation, staged?.immediate || presentationResult);
      let resumeEpiFinalize = false;
      if (confirmed) {
        const active = store.getState().activeFlow;
        if (previousState.activeFlow?.id === STAGE_DEMONSTRATIVE_FLOW && hasCompletedSubmission(effectiveResult)) {
          invalidateGalleryReportSources();
        }
        reconcileGalleryCreationReturn(previousState.activeFlow, active, replyId, previousPoll, effectiveResult);
        if (hasPostedDocumentContinuation(effectiveResult, previousState.activeFlow, replyId || operation.text)) {
          // The VM verified this row and started the next one. Retire only
          // those references; new files and pending uploads belong to the next
          // document, while late snapshots must not resurrect the posted files.
          for (const item of previousState.attachments) {
            store.removeAttachment(item.id, { dismissFromSnapshots: true });
          }
        }
        if (automaticExitManaged && menuResult) {
          pendingHomeExit = null;
          store.setDraft("");
          for (const file of store.getState().pendingFiles) {
            if (file.hideFromAttachmentTray === true) store.discardFile(file.id);
          }
        }
        if (epiQuantityAnswer && epiQuantityProduct && !isEpiQuantityQuestion(latestAssistantPoll(effectiveResult.messages))) {
          const key = epiDescriptionKey(epiQuantityProduct.description);
          if (key) {
            epiButtonItems.set(key, { ...epiQuantityProduct, quantity: epiQuantityValue });
            for (const [id, product] of epiSelectedProducts) {
              if (epiDescriptionKey(product.description) === key) epiSelectedProducts.delete(id);
            }
          }
          if (pendingEpiButtonProduct === epiQuantityProduct) pendingEpiButtonProduct = null;
        }
        if (epiFinalizeAdvanceRetry && epiFinalizeProgress) {
          epiFinalizeProgress.index += 1;
          epiFinalizeProgress.phase = epiFinalizeProgress.index < epiFinalizeProgress.products.length
            ? "select"
            : "finalize";
          delete epiFinalizeProgress.advanceReplyId;
          resumeEpiFinalize = true;
        }
        if (epiFinalizeQuantityRetry && epiFinalizeProgress) {
          epiFinalizeProgress.index += 1;
          epiFinalizeProgress.phase = epiFinalizeProgress.index < epiFinalizeProgress.products.length
            ? "select"
            : "finalize";
          resumeEpiFinalize = true;
        }
        syncEpiDeliverySnapshot(effectiveResult.activeFlow);
        if (epiAdvanceError) sessionError = errorMessage(epiAdvanceError, "Não foi possível avançar para o próximo EPI.");
        rememberCurrentAssistantPoll(effectiveResult, staged?.nextMessages || effectiveResult.messages);
        hydrateMediaPreviews();
        reconcileSavedFlow(effectiveResult, previousState);
        recoveryUncertain = Boolean(paymentProvisionAutoReplyError);
        recoveryPreview = null;
        if (paymentProvisionAutoReplyError) {
          sessionError = "Não foi possível confirmar o avanço automático da provisão. Toque em Retomar conversa para sincronizar antes de continuar.";
        }
        persistRecovery();
        render();
        if (staged) scheduleResponseTransition(staged.nextMessages);
        scheduleCompletionMenu(effectiveResult);
        const previewTransition = responseTransitionRevision;
        await openRequestedProvisionPdf(effectiveResult, replyId, () =>
          !stopped && account === sendingAccount && sessionRevision === sendingRevision
          && responseTransitionRevision === previewTransition);
        if (resumeEpiFinalize) await finalizeEpiProductSelection();
      }
      if (confirmed && (behavior.requireMenuResult === true || automaticExitDiscarded) && !menuResult) {
        setSessionError(new Error("A VM não confirmou o retorno ao menu principal. Tente novamente."));
        return false;
      }
      const succeeded = confirmed && !epiAdvanceError && (behavior.requireMenuResult !== true || menuResult);
      if (succeeded) behavior.onConfirmedResult?.(effectiveResult);
      if (succeeded) completeOperationProgress(genericProgress, result);
      return succeeded;
    } catch (error) {
      // Preserve the hidden step so a failed automatic answer can be retried
      // against the same VM question instead of a stale visible poll.
      if (!remoteResponseReceived && behavior.epiFinalizeStep === true && previousAssistantPollSnapshot) {
        currentAssistantPollSnapshot = previousAssistantPollSnapshot;
      }
      if (operation && store.getState().activeText?.id === operation.id
        && (error?.code === "NETWORK_UNCERTAIN" || automaticExitDiscarded || retryingAutomaticExit)) recoveryUncertain = true;
      if (!stopped && account === sendingAccount && sessionRevision === sendingRevision) {
      }
      if (operation) store.failText(operation, error);
      else setSessionError(error, "Não foi possível enviar a mensagem.");
      return false;
    } finally {
      if (genericProgress) { clearOperationProgress(genericProgress); if (!stopped) render(); }
      if (trackingDiary && diaryProgressAbort === progressAbort) {
        clearDiaryAttachmentProgress();
        if (!stopped) render();
      }
      if (editingSignature) {
        signaturePlacementEditPending = false;
        if (!stopped) render();
      }
    }
  }

  async function finalizeEpiProductSelection() {
    if (!epiFinalizeProgress) {
      const selected = [];
      const seen = epiCommittedItemKeys();
      for (const product of epiSelectedProducts.values()) {
        const key = epiDescriptionKey(product.description);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        selected.push(product);
      }
      if (!selected.length) return null;
      if (selected.length + epiCommittedItemCount() > 100) {
        setSessionError(new Error("O comprovante aceita no máximo 100 itens."));
        return false;
      }
      epiFinalizeProgress = { products: selected, index: 0, phase: "select" };
    }

    const progress = epiFinalizeProgress;
    while (progress.index < progress.products.length) {
      const product = progress.products[progress.index];
      if (progress.phase === "select") {
        const chosen = await sendText(product.label, product.replyId, { epiFinalizeStep: true });
        if (!chosen) return false;
        progress.phase = "quantity";
      }
      const isLast = progress.index === progress.products.length - 1;
      const quantitySent = await sendText("1", undefined, {
        skipLineAdditionAdvance: isLast,
        epiFinalizeStep: true,
      });
      if (!quantitySent) return false;
      progress.index += 1;
      progress.phase = progress.index < progress.products.length ? "select" : "finalize";
    }

    if (progress.phase === "finalize") {
      const state = store.getState();
      const currentPoll = currentAssistantPoll();
      const finalizeOption = currentLineDecisionOption(
        currentPoll ? [currentPoll] : state.messages,
        currentAssistantActiveFlow() || state.activeFlow,
      );
      if (!finalizeOption) {
        setSessionError(new Error("Não foi possível concluir a seleção de EPI. Tente novamente."));
        return false;
      }
      const finalized = await sendText(
        String(finalizeOption.label || finalizeOption.title || "❌ NÃO"),
        String(finalizeOption.reply || finalizeOption.id || ""),
        { skipLineAdditionAdvance: true, epiFinalizeStep: true },
      );
      if (finalized) {
        clearLegacyDocumentLineSelection();
        clearEpiProductSelection();
      }
      return finalized;
    }
    return false;
  }

  async function finalizeDocumentLines() {
    const state = store.getState();
    const option = currentDocumentLineFinalizeOption(state.messages);
    if (option?.legacyDocumentLineFinalize === true && epiDirectFinalizeOption) {
      const finalized = await sendText(
        String(epiDirectFinalizeOption.label || epiDirectFinalizeOption.title || "❌ NÃO"),
        String(epiDirectFinalizeOption.reply || epiDirectFinalizeOption.id || ""),
        { skipLineAdditionAdvance: true },
      );
      if (finalized) {
        clearLegacyDocumentLineSelection();
        clearEpiProductSelection();
      }
      return finalized;
    }
    if (epiFinalizeProgress || (documentProductPollKind(latestAssistantPoll(state.messages)) === "epi" && epiSelectedProducts.size)) {
      const checkboxFinalized = await finalizeEpiProductSelection();
      if (checkboxFinalized !== null) return checkboxFinalized;
    }
    if (option?.legacyDocumentLineFinalize !== true || !legacyDocumentLineFinalizeOption) {
      const finalized = await sendText(
        String(option?.label || option?.title || "✅ FINALIZAR"),
        String(option?.reply || option?.id || DOCUMENT_LINE_FINALIZE_ID),
      );
      if (finalized) {
        clearLegacyDocumentLineSelection();
        clearEpiProductSelection();
      }
      return finalized;
    }
    const returnedToDecision = await sendText(
      "↩️ RETORNAR À PERGUNTA ANTERIOR",
      NAVIGATION_BACK_ID,
      { silent: true, preserveDraft: true, skipLineAdditionAdvance: true },
    );
    if (!returnedToDecision) return false;
    const currentState = store.getState();
    const finalizeOption = currentLineDecisionOption(currentState.messages, currentState.activeFlow);
    if (!finalizeOption) {
      setSessionError(new Error("Não foi possível finalizar a seleção de produtos. Tente novamente."));
      return false;
    }
    const finalized = await sendText(
      String(finalizeOption.label || finalizeOption.title || "NÃO"),
      String(finalizeOption.reply || finalizeOption.id || ""),
      { skipLineAdditionAdvance: true },
    );
    if (finalized) {
      clearLegacyDocumentLineSelection();
      clearEpiProductSelection();
    }
    return finalized;
  }

  function reopenGeneratedSignature(command = {}) {
    if (!account || stopped || flowBusy()) return false;
    const state = store.getState();
    const messageId = String(command?.messageId || "").trim();
    const candidates = messageId
      ? state.messages.filter(message => String(message?.id || "") === messageId)
      : [...state.messages].reverse();
    const message = candidates.find(item => {
      const edit = item?.signatureEdit || item?.signature_edit;
      return item?.type === "document"
        && edit?.document?.mediaUrl
        && edit?.signature?.mediaUrl;
    });
    const edit = message?.signatureEdit || message?.signature_edit;
    if (!message || !edit?.document?.mediaUrl || !edit?.signature?.mediaUrl) {
      // A final signed-document card can outlive the active VM flow.  Sending
      // the old command in that state makes the VM interpret it as a fresh
      // navigation request and drops the user at the main menu.  Only retain
      // the legacy command while a signing flow is still active; otherwise
      // keep the current conversation visible and report the missing source.
      if (state.activeFlow?.id === "document_signing") {
        return sendText("Redimensionar assinatura", DOCUMENT_SIGNING_REOPEN_LAST_ID);
      }
      setSessionError(new Error("A fonte do documento assinado não está disponível para redimensionamento."));
      return false;
    }
    const document = {
      ...edit.document,
      id: String(edit.document.id || edit.document.mediaUrl),
      fileName: String(edit.document.fileName || "documento.pdf"),
    };
    const signature = {
      ...edit.signature,
      id: String(edit.signature.id || edit.signature.mediaUrl),
      fileName: String(edit.signature.fileName || "assinatura.png"),
    };
    signaturePlacementOverride = {
      messageId: String(message.id),
      stage: "document_signing_waiting_position",
      document,
      signature,
      signerName: String(
        edit.signerName || edit.signer_name || message.signerName
          || account.displayName || account.name || "USUÁRIO",
      ).trim() || "USUÁRIO",
      signedAt: edit.signedAt || edit.signed_at || message.signedAt || null,
      selection: edit.selection || edit.position || null,
    };
    cancelCompletionMenu();
    cancelAttachmentReminder();
    sessionError = null;
    signaturePlacementGeneration += 1;
    signaturePlacementLoad = null;
    signaturePlacementData = null;
    render();
    return true;
  }

  async function uploadFile(fileId, {preserveFailedFiles = false, signal, isCurrent = () => true, preserveAttachmentTray = false} = {}) {
    if (signal?.aborted || !isCurrent()) return false;
    if (!account || stopped || flowBusy() || (recoveryAccountId && !recoveryVerified)) return false;
    cancelAttachmentReminder();
    cancelResponseTransition();
    const uploadAccount = account;
    const uploadRevision = sessionRevision;
    const item = store.getState().pendingFiles.find(candidate => candidate.id === fileId);
    if (!item) return false;
    if (item.file.galleryTrayUpload === true) {
      const flow = store.getState().activeFlow;
      if (flow && !isAttachmentStagingSubmenu(flow)) {
        store.markFileError(fileId, new Error("Volte ao menu para enviar este anexo."));
        return false;
      }
      preserveFailedFiles = true;
      preserveAttachmentTray = true;
    }
    const previousAttachments = store.getState().attachments;
    // Menu recovery can already contain an upload whose response was lost.
    // Compare a replay of the same request against its original baseline.
    if (item.file.galleryTrayUpload === true && !galleryUploadBaselines.has(item.file)) {
      galleryUploadBaselines.set(item.file, previousAttachments);
    }
    const confirmationBaseline = galleryUploadBaselines.get(item.file) || previousAttachments;
    const previousAttachmentCount = confirmationBaseline.length;
    const uploadReturnPoint = captureAttachmentCompressionReturnPoint();
    cancelCompletionMenu();
    sessionError = null;
    let operation;
    const abort = new AbortController();
    const cancelUpload = () => {
      abort.abort();
      if (!stopped && account === uploadAccount && sessionRevision === uploadRevision
        && store.getState().pendingFiles.some(candidate => candidate.operationId === operation?.id)) {
        store.markFileError(fileId, new Error('Transferência cancelada. Tente novamente.'));
      }
    };
    signal?.addEventListener('abort', cancelUpload, { once: true });
    const currentUpload = () => !stopped && account === uploadAccount
      && sessionRevision === uploadRevision && !abort.signal.aborted && isCurrent();
    try {
      attachmentUploadAbort = abort;
      attachmentUploadProgress = { fileId, percent: 0 };
      attachmentRevision += 1;
      currentAssistantPollSnapshot = null;
      operation = store.beginFile(fileId);
      const cachedResult = item.file.confirmedResult;
      if (cachedResult && (cachedResult.status !== "processed" || !Array.isArray(cachedResult.messages))) {
        throw new Error("A confirmação armazenada do anexo é inválida.");
      }
      let result = cachedResult || await waitForDdaPaymentLaunch(client.sendFile(item.file, {
        progressSignal: abort.signal,
        onProgress: value => {
          if (!currentUpload() || !store.getState().pendingFiles.some(candidate => candidate.operationId === operation?.id)
              || typeof value?.percent !== 'number' || !Number.isFinite(value.percent) || value.percent < 0 || value.percent > 100) return;
          // The response and, if necessary, its attachment snapshot still
          // have to be accepted before this operation can display 100%.
          const percent = Math.min(99, Math.floor(value.percent));
          if (attachmentUploadProgress?.percent !== percent) {
            attachmentUploadProgress = { fileId, percent };
            render();
          }
        },
      }), abort.signal);
      if (!currentUpload()) return false;
      if (preserveAttachmentTray) {
        const confirmsUpload = attachments => {
          const added = reconcileDdaLaunchAttachments(confirmationBaseline, attachments).added;
          return added.filter(attachment => attachment.fileName === item.file.name
            && attachment.mimeType === item.file.type).length === 1;
        };
        // Only the original response or a real VM snapshot can confirm this
        // file. A preservation merge of old files is never upload evidence.
        if (!confirmsUpload(result.attachments)) {
          const synchronized = await syncAttachmentSnapshotAfterUpload(uploadAccount, {
            minimumCount: previousAttachmentCount + 1, isCurrent: currentUpload,
            acceptAttachments: confirmsUpload,
          });
          if (!currentUpload()) return false;
          if (!synchronized) throw new Error('A VM não confirmou este anexo. Tente novamente; o arquivo foi mantido na bandeja.');
          result = { ...result, attachments: store.getState().attachments };
        }
      }
      attachmentRevision += 1;
      const menuResult = isMenuResult(result) && (item.file.galleryTrayUpload !== true
        || result.resetConversation === true || result.returned_to_main_menu === true);
      const responseResult = menuResult
        ? { ...result, activeFlow: null, resetConversation: true, attachments: [] }
        : result;
      const effectiveResult = withUploadedSignaturePlacementSources(preserveAttachmentTray && !menuResult
        ? { ...responseResult, attachments: reconcileDdaLaunchAttachments(previousAttachments, responseResult.attachments).attachments }
        : responseResult, item);
      const staged = stagedResponse(effectiveResult);
      const confirmed = store.confirmFile(operation, staged?.immediate || effectiveResult);
      if (confirmed) {
        galleryUploadBaselines.delete(item.file);
        rememberCurrentAssistantPoll(effectiveResult, staged?.nextMessages || effectiveResult.messages);
        hydrateMediaPreviews();
        recoveryUncertain = false;
        persistRecovery();
        const hasRemoteAttachmentSnapshot = Array.isArray(effectiveResult.attachments)
          && effectiveResult.attachments.some(attachment => attachment?.id && attachment?.mediaUrl);
        const uploadCompleted = menuResult || effectiveResult?.resetConversation === true
          || effectiveResult?.returned_to_main_menu === true
          || (Array.isArray(effectiveResult?.results) && effectiveResult.results.some(item => {
            const status = String(item?.status || "").trim().toLowerCase();
            return status === "completed"
              || status.endsWith("_completed")
              || status === "document_signed";
          }));
        if (uploadCompleted) {
          // A completed upload belongs to the posted message/document, not to
          // the next flow. Clear any attachment snapshot that the VM echoed
          // back so a stale posted file cannot reappear in the tray.
          cancelAttachmentReminder();
          store.syncAttachments([]);
        }
        // Fluxos que terminam o envio (como assinatura de documentos) limpam
        // os anexos na VM de propósito. Nesses casos uma nova consulta deve
        // retornar zero itens e não pode ser tratada como upload falho.
        if (!hasRemoteAttachmentSnapshot && !uploadCompleted
          && typeof client.getAttachments === "function") {
          const synchronized = await syncAttachmentSnapshotAfterUpload(uploadAccount, {
            minimumCount: previousAttachmentCount + 1,
            isCurrent: currentUpload,
          });
          if (!currentUpload()) return false;
          if (!synchronized) {
            const confirmationError = new Error(
              "A VM não confirmou este anexo. Ele foi mantido como falho para tentar novamente; o formulário está bloqueado até confirmar ou remover o arquivo.",
            );
            store.revertFileConfirmation(operation, confirmationError);
            setSessionError(confirmationError);
            return false;
          }
        }
        if (!effectiveResult.error && !effectiveResult.results?.some(item => /error|fail|paused|invalid|unavailable|reupload/i.test(String(item?.status || '')))) {
          attachmentUploadProgress = { fileId, percent: 100 };
          render();
          await paintDiaryCompletion();
          if (!currentUpload()) return false;
        }
        attachmentUploadProgress = null;
        render();
        if (!uploadCompleted && attachmentReminderDetails()) scheduleAttachmentReminder();
        else cancelAttachmentReminder();
        // Compression is an explicit tray action; upload size never opens it.
        if (staged) scheduleResponseTransition(staged.nextMessages);
        else if (!uploadCompleted && uploadReturnPoint && effectiveResult.messages?.length === 1
          && isTransientSuccessMessage(effectiveResult.messages[0])
          && !/[?？]|\b(?:qual|quando|informe|digite|selecione|escolha|deseja|envie)\b/iu.test(effectiveResult.messages[0].text || '')
          && Boolean(uploadReturnPoint.activeFlow) === Boolean(store.getState().activeFlow)
          && !isDifferentActiveFlow(uploadReturnPoint.activeFlow, store.getState().activeFlow)) {
          // A receipt is not the answer to the still-open form. Keep that
          // question available for a later manual action, without resending it.
          const messages = [...effectiveResult.messages, uploadReturnPoint.message];
          store.replaceCurrentResponse(messages);
          rememberCurrentAssistantPoll(effectiveResult, messages);
        }
        scheduleCompletionMenu(effectiveResult);
      }
      if (confirmed && item.sourceId) {
        try {
          await discardConfirmedSharedItem(item.sourceId);
        } catch (error) {
          setSessionError(error, "O anexo foi enviado, mas a cópia compartilhada não pôde ser limpa.");
        }
      }
      return confirmed;
    } catch (error) {
      if (!currentUpload()) return false;
      if (operation && store.getState().pendingFiles.some(item => item.operationId === operation.id)
        && error?.code === "NETWORK_UNCERTAIN") recoveryUncertain = true;
      if (operation && preserveFailedFiles) store.markFileError(fileId,error);
      else if (operation) store.failFile(operation, error);
      else setSessionError(error, "Não foi possível enviar o arquivo.");
      return false;
    } finally {
      signal?.removeEventListener('abort', cancelUpload);
      if (attachmentUploadAbort === abort) {
        clearAttachmentUploadProgress();
        if (!stopped && account === uploadAccount && sessionRevision === uploadRevision) render();
      }
    }
  }

  function processFiles(fileIds, {preserveFailedFiles = false} = {}) {
    const ids = [...fileIds];
    const queuedAccount = account;
    const queuedRevision = sessionRevision;
    const currentQueue = () => !stopped && account && account === queuedAccount && sessionRevision === queuedRevision;
    uploadQueue = uploadQueue.then(async () => {
      const failures = [];
      let allUploaded = true;
      for (const id of ids) {
        while (currentQueue() && (needsConversationRecovery() || flowBusy())) {
          await new Promise(resolve => idleWaiters.add(resolve));
        }
        if (!currentQueue()) return false;
        const pending = store.getState().pendingFiles.find(item => item.id === id);
        if (!pending) continue;
        let uploaded = false;
        try {
          if (isConstructionDiaryFlow(store.getState().activeFlow) && isAudioFile(pending.file)) {
            if (typeof client.transcribeAudio !== "function") {
              throw new Error("A transcrição de arquivos de áudio ainda não está disponível na VM.");
            }
            const transcript = audioTranscriptionText(await client.transcribeAudio(pending.file));
            const draftParts = [store.getState().draft, transcript].filter(Boolean);
            store.setDraft(normalizeConstructionDiaryText(draftParts.join("\n")));
            store.discardFile(id);
            if (pending.sourceId) {
              try {
                await discardConfirmedSharedItem(pending.sourceId);
              } catch (error) {
                setSessionError(error, "O áudio foi transcrito, mas a cópia compartilhada não pôde ser limpa.");
              }
            }
            uploaded = true;
          } else {
            uploaded = await uploadFile(id,{preserveFailedFiles});
          }
        } catch (error) {
          if (isConstructionDiaryFlow(store.getState().activeFlow) && isAudioFile(pending.file)) {
            store.markFileError?.(id, error);
          }
          sessionError = errorMessage(error, "Não foi possível transcrever o arquivo de áudio.");
          render();
        }
        if (!uploaded) {
          allUploaded = false;
          const failure = store.getState().error || sessionError;
          if (preserveFailedFiles && currentQueue()) {
            let retained = store.getState().pendingFiles.find(item=>item.id === id);
            if (!retained) {
              const known = new Set(store.getState().pendingFiles.map(item=>item.id));
              store.queueFiles([pending.file],{hideFromAttachmentTray:pending.hideFromAttachmentTray === true});
              retained = store.getState().pendingFiles.find(item=>!known.has(item.id));
            }
            if (retained) store.markFileError(retained.id,new Error(`O anexo ${pending.file.name} foi mantido na barra. Tente novamente ou remova-o. ${failure || 'Envio não confirmado.'}`));
          }
          if (failure) failures.push(String(failure));
        }
      }
      // A later successful upload clears the store's transient error. Keep
      // the failure banner from this batch visible so the user is told which
      // attachment was removed even when other files continue successfully.
      if (failures.length && !stopped && account === queuedAccount) {
        sessionError = failures.join(" ");
        render();
      }
      return allUploaded && failures.length === 0;
    });
    return uploadQueue;
  }

  let cameraSelectionBusy = false;
  async function capturePhotoOrScan(options = {}) {
    if (cameraSelectionBusy || stopped || !account) return false;
    cameraSelectionBusy = true;
    const captureAccount = account;
    const captureRevision = sessionRevision;
    try {
      return await queueSelectedFiles(async () => {
        const mode = typeof view.chooseCaptureMode === 'function' ? await view.chooseCaptureMode() : 'photo';
        if (stopped || account !== captureAccount || sessionRevision !== captureRevision || !['gallery','photo','scan'].includes(mode)) return [];
        if (mode === 'gallery') return native.pickPhotos();
        return mode === 'scan' ? native.scanDocument() : native.capturePhoto();
      },options);
    } finally { cameraSelectionBusy = false; }
  }

  async function queueSelectedFiles(selector, options = {}) {
    if (recoveryAccountId && !recoveryVerified) return false;
    cancelAttachmentReminder();
    cancelCompletionMenu();
    const selectionAccount = account;
    const selectionRevision = sessionRevision;
    const currentSelection = () => !stopped && account && account === selectionAccount && sessionRevision === selectionRevision;
    sessionError = null;
    render();
    try {
      const knownIds = new Set(store.getState().pendingFiles.map(item => item.id));
      const files = await selector();
      if (!currentSelection()) return false;
      store.queueFiles(files, options);
      const newIds = store.getState().pendingFiles
        .filter(item => !knownIds.has(item.id))
        .map(item => item.id);
      return processFiles(newIds,options);
    } catch (error) {
      if (currentSelection()) setSessionError(error, "Não foi possível adicionar o anexo.");
      return false;
    }
  }

  async function discardConfirmedSharedItem(sourceId) {
    // A read already in progress can still return the native copy until removal finishes.
    ignoredSharedIds.add(sourceId);
    const duplicate = store.getState().pendingFiles.find(item => item.sourceId === sourceId);
    if (duplicate) store.discardFile(duplicate.id);
    await native.discardSharedItem(sourceId);
  }

  async function importSharedFiles() {
    if (sharedImportInFlight) return sharedImportInFlight;
    sharedImportAccount = account;
    sharedImportInFlight = importSharedFilesOnce();
    try {
      return await sharedImportInFlight;
    } finally {
      sharedImportInFlight = null;
      sharedImportAccount = undefined;
    }
  }

  async function importSharedFilesOnce() {
    const importAccount = account;
    const importRevision = sessionRevision;
    const preAuthenticationImport = importAccount == null;
    const proposalReceiver = registrationGalleries.get('nfeReport')?.captureAttachmentReceiver?.();
    const stillCurrent = () => !stopped && (preAuthenticationImport
      || (account === importAccount && sessionRevision === importRevision));
    try {
      const files = await withTimeout(native.importSharedItems(), SHARED_IMPORT_TIMEOUT_MS,
        "A leitura dos anexos compartilhados demorou mais que o esperado.");
      if (!stillCurrent()) {
        for (const file of files || []) {
          const sourceId = String(file?.sourceId || "").trim();
          if (sourceId && !file.proposalDestination) ignoredSharedIds.add(sourceId);
        }
        return [];
      }
      const currentFiles = (files || []).filter(file => {
        const sourceId = String(file?.sourceId || "").trim();
        return !sourceId || !ignoredSharedIds.has(sourceId);
      });
      const owned = await proposalAttachmentStore.list();
      if (!stillCurrent()) return [];
      const ownedIds = new Set(owned.flatMap(entry=>entry.files.map(file=>file.sourceId)).filter(Boolean));
      const generalIds = new Set(store.getState().pendingFiles.map(file=>file.sourceId).filter(Boolean));
      const general = [], proposed = [];
      for (const file of currentFiles) {
        let destination = file.proposalDestination;
        if (typeof destination === 'string') {
          try { destination = JSON.parse(destination); } catch { throw new Error('O destino de um anexo compartilhado está inválido.'); }
        }
        if (generalIds.has(file.sourceId)) { general.push(file); continue; }
        if (ownedIds.has(file.sourceId)) continue;
        if (proposalReceiver && (!destination || destination.account === proposalAccountKey(importAccount)
          && destination.invoice === proposalReceiver.invoiceKey)) { proposed.push(file); continue; }
        if (destination) {
          if (typeof destination.account !== 'string' || !destination.account || typeof destination.invoice !== 'string' || !destination.invoice) {
            throw new Error('O destino de um anexo compartilhado está inválido.');
          }
          const retained = await proposalAttachmentStore.load(destination.account,destination.invoice);
          if (!retained.some(item=>item.sourceId === file.sourceId)) retained.push(file);
          await proposalAttachmentStore.save(destination.account,destination.invoice,retained);
          if (destination.account === proposalAccountKey(importAccount)) pendingProposalInvoices.add(destination.invoice);
          continue;
        }
        general.push(file);
      }
      if (proposalReceiver) {
        await proposalReceiver(proposed);
        for (const file of proposed) if (file.sourceId) ignoredSharedIds.add(String(file.sourceId));
      }
      store.replaceImportedFiles(general);
      return store.getState().pendingFiles
        .filter(item => item.sourceId && item.status !== "sending")
        .map(item => item.id);
    } catch (error) {
      if (stillCurrent()) setSessionError(error, "Não foi possível ler os itens compartilhados.");
      return [];
    } finally {
      proposalReceiver?.cancel?.();
    }
  }

  async function signIn() {
    disposeRhidSigningGallery();
    rhidSigningData.clear();
    rhidSigningState = null;
    rhidSigningObservedMonth = '';
    cameraStatusNotifications.stop();
    disposeHrBenefitPanel();
    assistantDialog?.dispose();
    assistantDialog = null;
    disposeCodexPanel();
    resetDdaMenuAlert();
    resetSicoobMenuAlert();
    resetTaxGuidesMenuAlert();
    resetContractorMenuAlert();
    disposeDdaSyncSession();
    disposeSefazSyncSession();
    ddaAutoReminder.reset();
    disposeTrancidReport();
    clearAttachmentUploadProgress();
    attachmentActionBusy = false;
    attachmentCompressionReturnPoint = null;
    const signInRevision = ++sessionRevision;
    clearDiaryFieldVisits();
    clearAttendanceRhidBadges();
    reportSnapshots.reset();
    supplierPayrollSessionSource = null;
    disposeRhidMonthlyReport();
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    pendingNoteLaunchProgress = null;
    pendingNoteLaunchNeedsResync = false;
    pendingNoteLaunchOrderId = "";
    pendingNoteLaunchFailed = false;
    sessionStatus = "initializing";
    sessionError = null;
    render();
    try {
      const signedInAccount = await withTimeout(auth.signIn(), signInTimeoutMs,
        "O login Microsoft demorou mais que o esperado. Tente novamente.");
      if (stopped || sessionRevision !== signInRevision) return false;
      const accountKey = value => value?.homeAccountId || value?.localAccountId || value?.username || value?.id || value;
      if (account && (!signedInAccount || accountKey(account) !== accountKey(signedInAccount))) {
        clearEpiProductSelection();
      }
      account = signedInAccount;
      if (!account) {
        clearEpiProductSelection();
        sessionStatus = "signed-out";
        render();
        return false;
      }
      lastPresenceValidationDate = "";
      legacyDocumentLineFinalizeOption = null;
      sessionStatus = "authenticated";
      const signingMonth = rhidSigningMonth();
      rhidSigningState = rhidSigningCompletedBefore(signingMonth) ? null : { month: signingMonth, mode: 'generate', pending: 0 };
      pendingProvisionLastAutoShownAt = null;
      pendingNotesSessionDismissed = false;
      pendingConstructionDiarySnapshot = null;
      pendingConstructionDiarySessionDismissed = false;
      pendingConstructionDiaryFillingId = "";
      pendingConstructionDiaryError = "";
      pendingConstructionDiaryRequest = null;
      pendingConstructionDiaryData = null;
      clearPendingProvisionAttachmentState({ clearData: true });
      pendingProvisionSharePointAuthorization = null;
      openRecovery();
      render();
      if (!(await restoreSessionConversation())) return false;
      await refreshPendingProvisionSnapshot();
      await refreshPendingConstructionDiaries();
      await refreshPendingNotesSnapshot();
      // A shared file may have arrived before the user authenticated. Read
      // the native inbox now that the account is known, then process it with
      // the same upload path as files selected inside the app.
      let importedIds = [];
      if (sharedImportInFlight && sharedImportAccount === null) {
        // A pre-authentication read may belong to the share intent that opened
        // the app. Do not make login wait for a slow Android content provider;
        // process its files when that read eventually completes.
        const pendingImport = sharedImportInFlight;
        pendingImport.then(ids => {
          if (!stopped && account === signedInAccount && sessionRevision === signInRevision) {
            void processFiles(ids);
          }
        }).catch(() => {});
      } else if (!sharedImportInFlight) {
        importedIds = await importSharedFiles();
      }
      const pendingIds = store.getState().pendingFiles
        .filter(item => item.status !== "sending")
        .map(item => item.id);
      const uploads = processFiles([...new Set([...importedIds, ...pendingIds])]);
      if (!needsConversationRecovery()) await uploads;
      const resumedShares = sharedResumeRequested ? resumeSharedFiles() : null;
      if (resumedShares && !needsConversationRecovery()) await resumedShares;
      void ddaAutoReminder.refresh();
      refreshRhidSigningHomeIfVisible();
      return true;
    } catch (error) {
      if (stopped || sessionRevision !== signInRevision) return false;
      // A timeout must release both the JavaScript coalescing promise and the
      // native browser transaction. Otherwise a retry can attach to a call
      // whose callback has already been lost in the Android lifecycle.
      try { await withTimeout(auth.cancelSignIn?.(), 2_000, ""); } catch { /* best effort */ }
      clearEpiProductSelection();
      account = null;
      sessionStatus = "signed-out";
      setSessionError(error, "Não foi possível entrar com a Microsoft.");
      return false;
    }
  }

  function cameraPreviewAccountKey() {
    return account?.homeAccountId || account?.localAccountId || account?.idTokenClaims?.oid;
  }

  function startCameraStatusNotificationsIfEnabled() {
    const key = cameraPreviewAccountKey();
    if (!account || stopped || sessionStatus !== "authenticated" || !key || !cameraStatusAlertsEnabled(key)) return false;
    return cameraStatusNotifications.start(key);
  }

  async function restoreSessionConversation(options) {
    const revision = sessionRevision;
    initialConversationRevision = revision;
    try {
      await continueConversation(options);
    } finally {
      if (initialConversationRevision === revision) initialConversationRevision = null;
    }
    if (stopped || sessionRevision !== revision) return false;
    if (appInForeground && !globalThis.document?.hidden) {
      startCameraStatusNotificationsIfEnabled();
      refreshDdaMenuAlert();
      void refreshTaxGuidesMenuAlert();
      void refreshContractorMenuAlert();
      resumeDdaSync();
      resumeSefazSync();
    }
    return true;
  }

  function openCameras() {
    if (!account || stopped || !client.listCameraChannels) return false;
    const owner = account;
    const revision = sessionRevision;
    const accountKey = cameraPreviewAccountKey();
    let opened = false;
    try {
      opened = view.openCameras?.({
        accountKey,
        initialTab: 'visuals',
        list: client.listCameraChannels,
        addCamera: client.addCamera,
        listYooseeCameras: client.listYooseeCameras,
        importYooseeCamera: client.importYooseeCamera,
        deleteCamera: client.deleteCamera,
        listVisuals: client.listCameraVisuals,
        createVisual: client.createCameraVisual,
        importVisual: client.importCameraVisual,
        renameVisual: client.renameCameraVisual,
        deleteVisual: client.deleteCameraVisual,
        editVisualCameras: client.editCameraVisualCameras,
        listTags: client.listCameraTags,
        createTag: client.createCameraTag,
        assignTag: client.assignCameraTag,
        start: client.startCameraPlayback,
        prepareGrid: client.prepareCameraGrid,
        renewLive: client.renewCameraPlayback,
        playbackIsGone: client.cameraPlaybackIsGone,
        move: client.moveCamera,
        listRecordings: client.listCameraRecordings,
        playRecording: client.playCameraRecording,
      }) ?? false;
    } catch { return false; }
    if (!opened) return false;
    // Invalidate report requests that started before Cameras took over.
    cancelMascotOrientationTransition();
    resetMascotNavigationOverlays();
    try {
      const request = native.requestCameraStatusNotificationPermission?.();
      Promise.resolve(request).then(granted => {
        if (!granted || stopped || account !== owner || sessionRevision !== revision || !accountKey) return;
        setCameraStatusAlertsEnabled(accountKey, true);
        cameraStatusNotifications.start(accountKey);
      }).catch(() => {});
    } catch { /* Opening cameras remains available when notifications are unsupported. */ }
    return true;
  }

  async function signOut() {
    stopWeeklyPayslipMenu();
    stopDemandsMenu();
    disposeRhidSigningGallery();
    rhidSigningData.clear();
    rhidSigningState = null;
    rhidSigningObservedMonth = '';
    cameraStatusNotifications.stop();
    view.closeCameras?.();
    view.clearCameraPreviews?.(cameraPreviewAccountKey());
    cancelMascotOrientationTransition();
    disposeHrBenefitPanel();
    assistantDialog?.dispose();
    assistantDialog = null;
    disposeCodexPanel();
    resetDdaMenuAlert();
    resetSicoobMenuAlert();
    resetTaxGuidesMenuAlert();
    resetContractorMenuAlert();
    provisionSettlementParent.destroy();
    galleryCreationReturn = null;
    disposeDdaSyncSession();
    disposeSefazSyncSession();
    ddaAutoReminder.reset();
    disposeTrancidReport();
    clearOperationProgress();
    clearAttachmentUploadProgress();
    attachmentActionBusy = false;
    attachmentCompressionReturnPoint = null;
    clearDiaryAttachmentProgress();
    clearDiaryFieldVisits();
    clearAttendanceRhidBadges();
    disposeRhidMonthlyReport();
    disposeRhidMascot();
    pendingAutomaticExit = null;
    rhidAttendanceReportPreviousSnapshot = null;
    rhidAttendanceReportRequests.clear();
    view.closeRhidAttendanceReport?.({ render: false });
    disposeLaunchGallery();
    disposeOrdersGallery();
    disposeTasksGallery();
    disposeContractorReports();
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    disposePaymentProgrammingGallery();
    disposeRecurringExpensesGallery();
    disposeRegistrationGalleries();
    disposeHrPayrollGallery();
    disposeSupplierPayroll();
    disposeMealVoucher();
    disposePayrollBreakdown();
    sessionRevision += 1;
    attendanceIrregularitySource = null;
    reportSnapshots.reset();
    supplierPayrollSessionSource = null;
    sharedResumeRequested = false;
    cancelFlowReminder();
    cancelAttachmentReminder();
    cancelScheduledPendingProvisionReminder();
    cancelCompletionMenu();
    cancelResponseTransition();
    const cleared = recoveryAccountId ? recovery.clear(recoveryAccountId) : true;
    recoveryAccountId = null;
    recoveryPreview = null;
    recoveryReference = null;
    olderReferences = [];
    recoveryUncertain = false;
    recoveryWarning = null;
    pendingProvisionSnapshot = null;
    pendingProvisionMenuDueDate = "";
    pendingNotesSnapshot = null;
    pendingNotesSessionDismissed = false;
    pendingConstructionDiarySnapshot = null;
    pendingConstructionDiarySessionDismissed = false;
    pendingConstructionDiaryFillingId = "";
    pendingConstructionDiaryError = "";
    pendingConstructionDiaryRequest = null;
    pendingConstructionDiaryData = null;
    pendingNoteLaunchOrderId = "";
    pendingNoteLaunchFailed = false;
    pendingNoteLaunchNeedsResync = false;
    pendingNoteLaunchProgress = null;
    currentAssistantPollSnapshot = null;
    pendingProvisionSettlementPaymentId = "";
    pendingProvisionSettlementPresentation = null;
    pendingProvisionReminderOpen = false;
    pendingProvisionReminderError = "";
    pendingProvisionRequest = null;
    pendingProvisionSnapshotRevision += 1;
    pendingProvisionOpenRequest = null;
    pendingProvisionLastAutoShownAt = null;
    pendingProvisionSync = null;
    pendingProvisionEveDismissals = null;
    clearPendingProvisionAttachmentState({ clearData: true });
    pendingProvisionSharePointAuthorization = null;
    lastPresenceValidationDate = "";
    clearLegacyDocumentLineSelection();
    clearEpiProductSelection();
    pendingHomeExit = null;
    signaturePlacementEditPending = false;
    invalidateSignaturePlacement({ clearOverride: true });
    account = null;
    attachmentRevision += 1;
    native.closePreview?.();
    sessionStatus = "signed-out";
    sessionError = cleared === false ? "A sessão foi encerrada, mas o aparelho bloqueou a limpeza da prévia local. Limpe os dados deste site se estiver usando um aparelho compartilhado." : null;
    store.clearSession();
    render();
    try {
      await auth.signOut();
      return true;
    } catch (error) {
      setSessionError(error, "Não foi possível sair da conta.");
      return false;
    }
  }

  async function openMedia(messageId) {
    if (!account || stopped) return false;
    const message = store.getState().messages.find(item => item.id === messageId);
    if (!message) {
      setSessionError(new Error("O arquivo solicitado não está mais na conversa."));
      return false;
    }
    try {
      await showMedia(options => client.fetchMedia(message, options), message.fileName || message.caption || "arquivo");
      return true;
    } catch (error) {
      setSessionError(error, "Não foi possível abrir o arquivo.");
      return false;
    }
  }

  async function refreshAttachments({ silent = false, force = false } = {}) {
    if (!account || stopped || typeof client.getAttachments !== "function") return false;
    const state = store.getState();
    if (!force && flowBusy()) return false;
    const lastMessage = state.messages.at?.(-1) || state.messages[state.messages.length - 1];
    const lastMessageText = lastMessage?.question || lastMessage?.prompt || lastMessage?.text || "";
    if (!force && !state.activeFlow && isMainMenuPrompt(lastMessageText)) {
      // Menu navigation does not consume unsubmitted files. Posting responses
      // already reconcile the tray; foreground events must not clear it.
      return true;
    }
    if (snapshotPending) return snapshotPending;
    const revision = attachmentRevision;
    const snapshotAccount = account;
    snapshotPending = (async () => {
      try {
        const attachments = await client.getAttachments();
        if (stopped || account !== snapshotAccount || attachmentRevision !== revision) return false;
        const synced = store.syncAttachments(force ? attachments
          : reconcileDdaLaunchAttachments(unsubmittedUserAttachments(store.getState().attachments), attachments).attachments);
        hydrateMediaPreviews();
        return synced;
      } catch (error) {
        if (!silent && !stopped && account === snapshotAccount && attachmentRevision === revision) {
          setSessionError(error, "Não foi possível atualizar os anexos.");
        }
        return false;
      } finally {
        snapshotPending = null;
      }
    })();
    return snapshotPending;
  }

  function formatDatePickerValue(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
  }

  function resumeSharedFiles() {
    if (stopped) return Promise.resolve(false);
    sharedResumeRequested = true;
    if (starting || sessionStatus === "initializing") return Promise.resolve(false);
    if (sharedResume) return sharedResume;
    // Coalesce events in this turn, but re-read if another activation arrives
    // while an import or upload is in flight: it can contain new shared files.
    sharedResume = Promise.resolve().then(async () => {
      while (sharedResumeRequested && !stopped && !starting && sessionStatus !== "initializing") {
        sharedResumeRequested = false;
        const resumeAccount = account;
        const resumeRevision = sessionRevision;
        const hadPreAuthenticationImport = sharedImportInFlight && sharedImportAccount === null;
        const ids = await importSharedFiles();
        if (stopped || account !== resumeAccount || sessionRevision !== resumeRevision) continue;
        if (account) await processFiles(ids);
        // If activation overlapped the non-blocking cold-start read, perform
        // one fresh read after it settles so a newly shared item is not hidden
        // behind the earlier empty result.
        if (hadPreAuthenticationImport && !stopped) sharedResumeRequested = true;
      }
      return true;
    }).finally(() => { sharedResume = null; });
    return sharedResume;
  }

  async function syncAttachmentSnapshotAfterUpload(snapshotAccount = account, { minimumCount = 0, isCurrent = () => true, acceptAttachments = () => true } = {}) {
    if (!isCurrent() || !snapshotAccount || stopped || account !== snapshotAccount || typeof client.getAttachments !== "function") return false;
    // A large upload can be acknowledged before the attachment index is
    // visible to the follow-up snapshot request. Keep the form open while
    // that local VM state catches up instead of marking a confirmed file as
    // failed after only half a second.
    const retryDelays = [250, 500, 1000, 1500];
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      if (!isCurrent()) return false;
      try {
        const attachments = await client.getAttachments();
        if (!isCurrent() || stopped || account !== snapshotAccount) return false;
        const confirmed = (Array.isArray(attachments) ? attachments : [])
          .filter(item => item?.id && item?.mediaUrl);
        if (confirmed.length >= minimumCount && acceptAttachments(confirmed)) {
          attachmentRevision += 1;
          store.syncAttachments(attachments);
          hydrateMediaPreviews();
          return true;
        }
      } catch {
        // Uma resposta transitória da VM não confirma o upload; tente mais
        // duas vezes antes de devolver o arquivo para retry.
      }
      if (attempt < retryDelays.length) {
        await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]));
      }
    }
    return false;
  }

  async function showMedia(source, fileName, previewOptions) {
    if (previewOptions?.layout == null && /^resumo-.+\.png$/i.test(String(fileName))) {
      previewOptions = { ...previewOptions, layout: "flow-summary" };
    }
    if (native.previewMedia) return native.previewMedia(source, fileName, previewOptions);
    const previewAccount = account;
    const blob = await (typeof source === 'function' ? source({}) : source);
    if (!stopped && account === previewAccount) return native.exportMedia(blob, fileName);
  }

  async function loadAttachment(item, options) {
    if (item.file) return item.file;
    try {
      return await client.fetchMedia(item, options);
    } catch (error) {
      if (error?.status !== 404) throw error;
      const refreshed = await refreshAttachments({ silent: true, force: true });
      const current = refreshed && store.getState().attachments.find(candidate => candidate.id === item.id);
      if (!current) throw new Error("Este anexo não está mais disponível no fluxo atual. Feche a prévia para voltar ao chat.");
      return client.fetchMedia(current, options);
    }
  }

  function startWeeklyPayslipSignature(target, document) {
    if (!target.isCurrent() || attachmentSigningBusy || weeklyPayslipSignatureCapture || signaturePlacementOverride) return false;
    weeklyPayslipSignatureCapture = { target, document };
    target.closePreview();
    target.setSigning(true);
    if (view.openSignaturePad?.('weekly-payslip')) return true;
    weeklyPayslipSignatureCapture = null;
    target.setSigning(false);
    return target.preview();
  }

  function normalizedSignaturePoint(rawPoint) {
    const page = Number(rawPoint?.page);
    const x = Number(rawPoint?.x);
    const y = Number(rawPoint?.y);
    const scale = Number(rawPoint?.scale ?? 0.5);
    if (!Number.isInteger(page) || page < 1
      || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1
      || !Number.isFinite(scale) || scale < 0.2 || scale > 2) return null;
    return { page, x, y, scale };
  }

  function signedPdfFileName(value) {
    const name = String(value || "documento.pdf").trim() || "documento.pdf";
    return /\.pdf$/i.test(name) ? name.replace(/\.pdf$/i, "-assinado.pdf") : `${name}-assinado.pdf`;
  }

  async function beginAttachmentSignature(fileId, signatureFile) {
    if (!account || stopped || attachmentSigningBusy) return false;
    const item = store.getState().attachments.find(candidate => String(candidate.id) === String(fileId));
    const isPdf = String(item?.mimeType || "").toLowerCase() === "application/pdf"
      || /\.pdf$/i.test(String(item?.fileName || ""));
    if (!item || !isPdf) {
      setSessionError(new Error("Selecione um documento PDF da bandeja para inserir a assinatura."));
      return false;
    }

    const signingAccount = account;
    attachmentSigningBusy = true;
    sessionError = null;
    render();
    try {
      const documentBlob = await loadAttachment(item);
      if (stopped || account !== signingAccount) return false;
      if (!documentBlob || typeof documentBlob.arrayBuffer !== "function") {
        throw new Error("O documento escolhido não pôde ser preparado para assinatura.");
      }
      const signatureId = `local-signature:${item.id}:${Number(signatureFile.lastModified) || Date.now()}`;
      signaturePlacementOverride = {
        kind: "attachment",
        targetAttachmentId: String(item.id),
        preserveSource: item.existing === true || item.readOnly === true || item.origin === "existing",
        messageId: `attachment:${item.id}`,
        stage: "document_signing_waiting_position",
        document: {
          ...item,
          id: String(item.id),
          fileName: String(item.fileName || "documento.pdf"),
          mimeType: "application/pdf",
          blob: documentBlob,
        },
        signature: {
          id: signatureId,
          fileName: String(signatureFile.name || "assinatura-desenhada.png"),
          mimeType: String(signatureFile.type || "image/png"),
          blob: signatureFile,
        },
        signerName: String(item.signerName || (
          /^pending_document/.test(String(store.getState().activeFlow?.id || ""))
            ? "SIGNATÁRIO" : account.displayName || account.name || "USUÁRIO"
        )).trim() || "SIGNATÁRIO",
        signedAt: new Date().toISOString(),
        uploadMessageId: newUploadMessageId(),
      };
      invalidateSignaturePlacement();
      render();
      return true;
    } catch (error) {
      if (!stopped && account === signingAccount) {
        invalidateSignaturePlacement({ clearOverride: true });
        setSessionError(error, "Não foi possível abrir o PDF para posicionar a assinatura.");
      }
      return false;
    } finally {
      attachmentSigningBusy = false;
      if (!stopped && account === signingAccount) render();
    }
  }

  async function completeAttachmentSignature(rawPoint, stampInput = null) {
    const request = signaturePlacementRequest();
    const placement = localPlacementForRequest(request);
    const point = normalizedSignaturePoint(rawPoint);
    if (!account || stopped || attachmentSigningBusy
      || !["attachment", "document", "report", "weekly-payslip"].includes(placement?.kind) || !point) return false;
    const stamp = request.singleSignature ? null : stampInput || signaturePlacementStamp;

    const signingAccount = account;
    const previousPlacementData = signaturePlacementData;
    const signingGeneration = signaturePlacementGeneration;
    const stillCurrent = () => !stopped && account === signingAccount
      && (signaturePlacementOverride === placement || request?.key === signaturePlacementRequest()?.key)
      && signaturePlacementGeneration === signingGeneration
      && (placement.kind !== "report" || currentRhidPdf(placement.reportSession))
      && (placement.kind !== 'weekly-payslip' || placement.payslip.isCurrent());
    attachmentSigningBusy = true;
    const progress = beginOperationProgress("Assinando documento…");
    const signingProgress = createAcquisitionProgress({ onProgress: progress.task.report, isCurrent: stillCurrent },
      ['pdf', 'integrity', 'published']);
    const completeProgress = () => {
      signingProgress.step('published'); progress.task.acquired(); progress.task.complete();
    };
    sessionError = null;
    if (signaturePlacementData) signaturePlacementData = { ...signaturePlacementData, status: "signing" };
    render();
    try {
      const evidence = placement.signatureEvidence || previousPlacementData?.signatureEvidence;
      if (!evidence?.id || typeof client.confirmSignatureEvidence !== "function") {
        throw new Error("O registro de integridade deve estar pronto antes de confirmar a assinatura.");
      }
      const attemptKey = JSON.stringify([point, stamp?.point || null]);
      const previousAttempt = previousPlacementData?.signedAttempt;
      if (previousAttempt && previousAttempt.key !== attemptKey) {
        throw new Error("Este PDF já possui um registro de confirmação. Toque em Editar assinatura para criar outra versão.");
      }
      const signedBlob = previousAttempt?.blob || await signPdfAttachment({
        documentBlob: placement.document.blob,
        documentFileName: placement.document.fileName,
        signatureBlob: placement.signature.blob,
        point,
        ...(stamp?.blob && stamp?.point
          ? { stampBlob: stamp.blob, stampPoint: stamp.point }
          : {}),
        signerName: placement.signerName,
        signedAt: evidence.signedAt,
        integrityId: evidence.id,
        verificationUrl: evidence.verificationUrl || "",
        signatureLocation: evidence.location,
        onProgress: signingProgress.forward('pdf'),
        signal: progress.abort.signal,
      });
      if (!stillCurrent()) return false;
      if (!signedBlob || typeof signedBlob.arrayBuffer !== "function") {
        throw new Error("O PDF assinado não foi gerado corretamente.");
      }
      signingProgress.step('pdf');
      const fileName = signedPdfFileName(placement.document.fileName);
      if (previousPlacementData) previousPlacementData.signedAttempt = { key: attemptKey, blob: signedBlob };
      const confirmation = await client.confirmSignatureEvidence({ recordId: evidence.id, documentBlob: signedBlob, fileName });
      if (!stillCurrent()) return false;
      signingProgress.step('integrity');
      if (placement.kind === 'weekly-payslip') {
        const target = placement.payslip;
        await target.save(signedBlob, { signal: progress.abort.signal, finalSha256: confirmation.finalSha256 });
        if (!stillCurrent()) return false;
        invalidateSignaturePlacement({ clearOverride: true });
        target.setSigning(false);
        target.onSigned?.();
        render();
        target.resolveReturnFocus?.()?.focus({ preventScroll: true });
        completeProgress();
        target.confirmWhatsApp(evidence.id, confirmation?.finalSha256);
        return true;
      }
      if (placement.kind === "report") {
        const target = placement.reportSession;
        let signedRecord;
        if (target.saveSigned) {
          target.previewPage = point.page;
          signedRecord = await target.saveSigned(signedBlob, progress.abort);
          if (!stillCurrent()) return false;
        }
        target.blob = signedBlob;
        target.signed = true;
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        await previewRhidPdf(target, signedRecord);
        completeProgress();
        return true;
      }
      if (placement.kind === "document" && !store.getState().activeFlow) {
        if (!confirmation?.mediaUrl) throw new Error("O servidor não devolveu a prévia do PDF confirmado.");
        store.ingestRemoteMessages([{
          id: `signature-evidence:${evidence.id}`, type: "document", fileName,
          mimeType: "application/pdf", mediaUrl: confirmation.mediaUrl,
          caption: "DOCUMENTO ASSINADO", signatureEdit: {
            document: request.document, signature: request.signature,
            signerName: placement.signerName, signedAt: evidence.signedAt,
          },
        }], { activeFlow: null, resetConversation: false });
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        completeProgress();
        return true;
      }
      const FileCtor = globalThis.File;
      const signedFile = typeof FileCtor === "function"
        ? new FileCtor([signedBlob], fileName, { type: "application/pdf", lastModified: Date.now() })
        : Object.assign(signedBlob, { name: fileName, lastModified: Date.now() });
      Object.defineProperty(signedFile, "uploadMessageId", {
        value: placement.uploadMessageId,
        configurable: true,
      });

      // New source PDFs are replaced in the staged tray. An existing
      // SharePoint PDF stays read-only; show its signed copy so the user
      // can review and submit it with the pending document.
      const uploaded = await queueSelectedFiles(() => [signedFile], {
        hideFromAttachmentTray: placement.preserveSource !== true,
      });
      if (!uploaded) throw new Error("O PDF assinado foi preservado para nova tentativa, mas ainda não foi confirmado pela VM.");

      const targetId = String(placement.targetAttachmentId || "");
      // In the document-signing workflow the source PDF remains necessary for
      // "voltar e ajustar assinatura" and the generated payment/EPI preview
      // is a separate workflow artifact. Removing the source here used to
      // make the backend fall back to the generic "envie um PDF" stage.
      if (shouldRemoveSignedSource(targetId, placement.preserveSource)) {
        const currentSource = await resolveCurrentAttachment(targetId, placement.document);
        if (currentSource) {
          const removed = await removeAttachment(currentSource.id, { confirm: false, allowBusy: true });
          if (!removed && store.getState().attachments.some(item => String(item.id) === String(currentSource.id))) {
            sessionError = "O PDF assinado foi adicionado, mas o documento original não pôde ser retirado da bandeja.";
          }
        } else {
          const indistinguishableSources = store.getState().attachments.filter(item => (
            item.fileName === placement.document.fileName
            && item.mimeType === placement.document.mimeType
          ));
          if (indistinguishableSources.length > 0) {
            sessionError = "O PDF assinado foi adicionado, mas o original não pôde ser identificado entre arquivos iguais. Os originais idênticos foram preservados para evitar excluir o documento errado.";
          }
        }
      }
      invalidateSignaturePlacement({ clearOverride: true });
      render();
      completeProgress();
      return true;
    } catch (error) {
      if (!stopped && account === signingAccount) {
        signaturePlacementData = previousPlacementData
          ? { ...previousPlacementData, error: error?.message || "Não foi possível confirmar o PDF assinado. Tente novamente." }
          : previousPlacementData;
        setSessionError(error, "Não foi possível gerar e adicionar o PDF assinado.");
      }
      return false;
    } finally {
      clearOperationProgress(progress);
      attachmentSigningBusy = false;
      if (!stopped && account === signingAccount) render();
    }
  }

  async function openFile(fileId) {
    if (!account || stopped) return false;
    const state = store.getState();
    const item = state.pendingFiles.find(file => file.id === fileId)
      || state.attachments.find(file => file.id === fileId);
    if (!item) return false;
    try {
      const name = item.fileName || item.file?.name || 'arquivo';
      const appendable = /^(application\/pdf|image\/)/i.test(item.mimeType || item.file?.type || '')
        || /\.(pdf|jpe?g|png|webp|heic|heif|avif|bmp|tiff?)$/i.test(name);
      await showMedia(options => loadAttachment(item, options), name, {
        ...(appendable && !item.readOnly && !item.existing && typeof client.replaceAttachment === 'function'
          ? { onAppendPages: trayPageAppender(item) } : {}),
      });
      return true;
    } catch (error) {
      if (!stopped && account) setSessionError(error, "Não foi possível visualizar o anexo.");
      return false;
    }
  }

  function trayPageAppender(initialItem) {
    let target = initialItem, pendingAttempt = null;
    const owner = account, revision = sessionRevision, flow = store.getState().activeFlow;
    // A refreshed display title is not a new attachment scope. Keep the title
    // fallback only for legacy flows without either stable identifier.
    const scopeKeys = flow && (flow.id != null || flow.contextId != null) ? ['id', 'contextId'] : ['title'];
    const flowScope = scopeKeys.filter(key => flow?.[key] != null)
      .map(key => [key, String(flow[key]).trim()]);
    return async (mode, { blob, fileName, signal, onProgress } = {}) => {
      const current = () => {
        const nextFlow = store.getState().activeFlow;
        return !stopped && account === owner && sessionRevision === revision && !signal?.aborted
          && Boolean(flow) === Boolean(nextFlow)
          && flowScope.every(([key, value]) => nextFlow?.[key] != null && String(nextFlow[key]).trim() === value);
      };
      if (!current()) {
        if (stopped || account !== owner || sessionRevision !== revision || signal?.aborted) return null;
        throw Object.assign(new Error('O fluxo deste anexo mudou. Feche esta prévia e abra o anexo novamente na bandeja para acrescentar páginas.'),
          { code: 'ATTACHMENT_PREVIEW_STALE' });
      }
      if (flowBusy() || attachmentSigningBusy) throw new Error('Aguarde a operação atual antes de acrescentar páginas.');
      if (!['files', 'camera'].includes(mode)) return null;
      if (store.getState().pendingFiles.some(item => item.id === target.id)) {
        throw new Error('Aguarde a confirmação do envio deste anexo e abra-o novamente para acrescentar páginas.');
      }
      const acquisition = createAcquisitionProgress({ signal, onProgress, isCurrent: current },
        ['selected', 'synchronized', 'hashed', 'composed', 'replaced']);
      attachmentActionBusy = true;
      attachmentRevision += 1;
      sessionError = null;
      render();
      try {
        if (!pendingAttempt) {
          let files;
          if (mode === 'files') files = await native.pickDocuments();
          else {
            const choice = typeof view.chooseCaptureMode === 'function' ? await view.chooseCaptureMode() : 'photo';
            if (!current() || !['gallery', 'photo', 'scan'].includes(choice)) return null;
            files = await (choice === 'gallery' ? native.pickPhotos()
              : choice === 'scan' ? native.scanDocument() : native.capturePhoto());
          }
          if (!current() || !files?.length) return null;
          acquisition.step('selected');
          // Only the open target's exact identity is writable. A homonym with
          // identical bytes is still a different attachment, not a replacement.
          await refreshAttachments({ silent: true, force: true });
          const resolved = store.getState().attachments.find(item => item.id === target.id);
          if (!current()) return null;
          if (!resolved || resolved.readOnly || resolved.existing || !/^[a-f0-9]{64}$/.test(resolved.id)) {
            throw new Error('O anexo foi alterado ou é somente leitura. Atualize a bandeja e abra-o novamente.');
          }
          acquisition.step('synchronized');
          const originalBytes = await blob.arrayBuffer();
          const hash = await globalThis.crypto.subtle.digest('SHA-256', originalBytes);
          if (!current()) return null;
          acquisition.step('hashed');
          const { appendAttachmentPdf } = await import('./web/append-attachment-pdf.js');
          const pdf = await appendAttachmentPdf(blob, fileName, files, { signal,
            onProgress: value => { if (current()) acquisition.units('composed', Number(value?.percent ?? value), 100, 'etapas'); } });
          if (!current()) return null;
          pendingAttempt = { targetId: resolved.id, file: pdf, requestId: globalThis.crypto.randomUUID(),
            expectedSha256: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') };
        }
        const attempt = pendingAttempt;
        if (!current()) return null;
        // A retry reuses the already prepared, hashed PDF and its idempotency key.
        for (const stage of ['selected', 'synchronized', 'hashed', 'composed']) acquisition.step(stage);
        const result = await client.replaceAttachment(attempt.targetId, attempt.file, {
          requestId: attempt.requestId, expectedSha256: attempt.expectedSha256, progressSignal: signal,
          onProgress: value => { if (current()) acquisition.units('replaced', value.percent, 100, 'etapas de envio'); },
        });
        if (!current()) return null;
        target = result.replacement;
        store.syncAttachments(result.attachments);
        pendingAttempt = null;
        hydrateMediaPreviews();
        acquisition.step('replaced');
        return { blob: attempt.file, fileName: attempt.file.name };
      } finally {
        if (!stopped && account === owner && sessionRevision === revision) {
          attachmentActionBusy = false;
          attachmentRevision += 1;
          render();
        }
      }
    };
  }

  async function shareAttachment(fileId) {
    if (!account || stopped) return false;
    const shareAccount = account;
    const state = store.getState();
    const item = state.pendingFiles.find(file => file.id === fileId)
      || state.attachments.find(file => file.id === fileId);
    if (!item) return false;
    try {
      const blob = await loadAttachment(item);
      if (stopped || account !== shareAccount) return false;
      const result = await native.exportMedia(blob, item.fileName || item.file?.name || "arquivo");
      return result !== null;
    } catch (error) {
      if (error?.name === "AbortError") return false;
      if (!stopped && account === shareAccount) setSessionError(error, "Não foi possível encaminhar o anexo.");
      return false;
    }
  }

  async function removeFile(fileId) {
    const item = store.getState().pendingFiles.find(candidate => candidate.id === fileId);
    if (!item || item.status === "sending") return false;
    try {
      cancelAttachmentReminder();
      if (item.sourceId) await native.discardSharedItem(item.sourceId);
      if (item.status === "failed" && sessionError && (
        sessionError === pendingAttachmentGuard() || item.error?.includes(sessionError)
      )) sessionError = null;
      return store.discardFile(fileId);
    } catch (error) {
      setSessionError(error, "Não foi possível remover o anexo.");
      return false;
    }
  }

  async function removeAttachment(fileId, { confirm = true, allowBusy = false } = {}) {
    if (!account || stopped || (!allowBusy && flowBusy()) || typeof client.deleteAttachment !== "function") return false;
    const item = store.getState().attachments.find(candidate => candidate.id === fileId);
    if (!item) return false;
    if (confirm && typeof globalThis.confirm === "function"
      && !globalThis.confirm(`Excluir o anexo “${item.fileName || "arquivo"}” deste fluxo?`)) return false;
    cancelAttachmentReminder();
    cancelCompletionMenu();
    sessionError = null;
    const removalAccount = account;
    attachmentRevision += 1;
    try {
      const result = await client.deleteAttachment(item.id);
      if (stopped || account !== removalAccount) return false;
      attachmentRevision += 1;
      store.removeAttachment(item.id);
      if (Array.isArray(result?.attachments)) store.syncAttachments(result.attachments);
      hydrateMediaPreviews();
      render();
      return true;
    } catch (error) {
      if (!stopped && account === removalAccount) setSessionError(error, "Não foi possível excluir o anexo.");
      return false;
    }
  }

  async function removeAllAttachments() {
    if (!account || stopped || flowBusy() || typeof client.deleteAllAttachments !== "function") return false;
    const state = store.getState();
    const hasNewAttachment = state.attachments.some(item => item?.existing !== true
      && item?.readOnly !== true && item?.origin !== "existing");
    if (state.activeFlow?.allowBulkAttachmentDelete !== true || !hasNewAttachment) return false;
    if (typeof globalThis.confirm === "function"
      && !globalThis.confirm("TEM CERTEZA QUE DESEJA DELETAR TODOS OS ANEXOS DESSE FLUXO?")) return false;
    cancelAttachmentReminder();
    cancelCompletionMenu();
    sessionError = null;
    const actionAccount = account;
    const progress = beginOperationProgress("Eliminando anexos…");
    attachmentActionBusy = true;
    attachmentRevision += 1;
    render();
    try {
      const result = await client.deleteAllAttachments(progress.options);
      if (stopped || account !== actionAccount) return false;
      store.ingestRemoteMessages(result?.messages, { ...result, resetConversation: false, attachments: result?.attachments || [] });
      rememberCurrentAssistantPoll(result, result?.messages);
      if (Array.isArray(result?.attachments)) store.syncAttachments(result.attachments);
      hydrateMediaPreviews();
      completeOperationProgress(progress, result);
      return true;
    } catch (error) {
      if (!stopped && account === actionAccount) setSessionError(error, "Não foi possível eliminar os anexos.");
      return false;
    } finally {
      clearOperationProgress(progress);
      attachmentActionBusy = false;
      attachmentRevision += 1;
      if (!stopped) render();
    }
  }

  async function resolveCurrentAttachment(fileId, reference = null) {
    const previous = reference || store.getState().attachments.find(candidate => candidate.id === fileId);
    if (!previous) return null;
    // The VM derives the public id from the current flow revision. A response
    // that omitted attachments could leave the UI with an id from the prior
    // revision, so refresh before actions that mutate a retained file.
    await refreshAttachments({ silent: true, force: true });
    const current = store.getState().attachments;
    const exact = current.find(candidate => candidate.id === fileId);
    if (exact) return exact;
    const sameFile = current.filter(candidate => (
      candidate.fileName === previous.fileName
      && candidate.mimeType === previous.mimeType
      && Number(candidate.size) === Number(previous.size)
    ));
    if (sameFile.length === 1) return sameFile[0];
    // Some VM paths recalculate the displayed size while retaining the same
    // file. If the name/type identify a single current file, it is safe to
    // use that refreshed entry even when its metadata size changed slightly.
    const sameNamedType = current.filter(candidate => (
      candidate.fileName === previous.fileName && candidate.mimeType === previous.mimeType
    ));
    return sameNamedType.length === 1 ? sameNamedType[0] : null;
  }

  function captureAttachmentCompressionReturnPoint(fallback = null) {
    const state = store.getState();
    const poll = latestAssistantPoll(state.messages) || currentAssistantPoll();
    if (hasAttachmentCompressionChoice([poll])) return attachmentCompressionReturnPoint;
    if (poll) return { message: poll, activeFlow: state.activeFlow };
    if (fallback && Boolean(fallback.activeFlow) === Boolean(state.activeFlow)
      && !isDifferentActiveFlow(fallback.activeFlow, state.activeFlow)) return fallback;
    const message = [...state.messages].reverse().find(item => item?.role !== "user" && item?.type === "text");
    return message ? { message, activeFlow: state.activeFlow } : null;
  }

  function ingestAttachmentCompressionResult(result) {
    const messages = Array.isArray(result.messages) ? result.messages : [];
    const pending = hasAttachmentCompressionChoice(messages);
    const returnPoint = attachmentCompressionReturnPoint;
    const currentFlow = store.getState().activeFlow;
    const nextFlow = Object.hasOwn(result, "activeFlow") ? result.activeFlow : currentFlow;
    // Compression is a side action: its text-only receipt must not replace
    // the unanswered form prompt. Never replay input_continue to recover it,
    // since that could submit the form instead of merely displaying it.
    const restore = !pending && returnPoint && !isMenuResult(result) && !hasCompletedSubmission(result)
      && !messages.some(message => message?.role !== "user" && message?.type === "poll")
      && Boolean(returnPoint.activeFlow) === Boolean(currentFlow)
      && Boolean(returnPoint.activeFlow) === Boolean(nextFlow)
      && !isDifferentActiveFlow(returnPoint.activeFlow, currentFlow)
      && !isDifferentActiveFlow(returnPoint.activeFlow, nextFlow);
    const responseMessages = restore ? [...messages, returnPoint.message] : messages;
    store.ingestRemoteMessages(responseMessages, result);
    rememberCurrentAssistantPoll(result, responseMessages);
    if (!pending) attachmentCompressionReturnPoint = null;
    hydrateMediaPreviews();
  }

  async function compressAttachment(fileId, returnPoint = null) {
    if (!account || stopped || flowBusy() || typeof client.compressAttachment !== "function") return false;
    const actionAccount = account, actionRevision = sessionRevision;
    const currentCompression = () => !stopped && account === actionAccount && sessionRevision === actionRevision;
    const item = await resolveCurrentAttachment(fileId);
    if (!item || !currentCompression()) return false;
    cancelAttachmentReminder();
    cancelCompletionMenu();
    sessionError = null;
    const progress = beginOperationProgress("Compactando anexo…");
    attachmentActionBusy = true;
    attachmentRevision += 1;
    render();
    try {
      attachmentCompressionReturnPoint = captureAttachmentCompressionReturnPoint(returnPoint);
      currentAssistantPollSnapshot = null;
      const result = attachCompressionPreview(await client.compressAttachment(item.id, progress.options), item);
      if (!currentCompression()) return false;
      ingestAttachmentCompressionResult(result);
      completeOperationProgress(progress, result);
      return true;
    } catch (error) {
      if (currentCompression()) setSessionError(error, "Não foi possível comprimir o anexo.");
      return false;
    } finally {
      clearOperationProgress(progress);
      if (currentCompression()) {
        attachmentActionBusy = false;
        attachmentRevision += 1;
        render();
      }
    }
  }

  async function chooseAttachmentCompression(choice) {
    if (!account || stopped || flowBusy() || typeof client.chooseAttachmentCompression !== "function") return false;
    cancelAttachmentReminder();
    cancelCompletionMenu();
    sessionError = null;
    const actionAccount = account, actionRevision = sessionRevision;
    const currentChoice = () => !stopped && account === actionAccount && sessionRevision === actionRevision;
    const progress = beginOperationProgress("Confirmando versão do anexo…");
    attachmentActionBusy = true;
    attachmentRevision += 1;
    render();
    try {
      currentAssistantPollSnapshot = null;
      const result = await client.chooseAttachmentCompression(choice, progress.options);
      if (!currentChoice()) return false;
      ingestAttachmentCompressionResult(result);
      completeOperationProgress(progress, result);
      return true;
    } catch (error) {
      if (currentChoice()) setSessionError(error, "Não foi possível concluir a escolha do anexo.");
      return false;
    } finally {
      clearOperationProgress(progress);
      if (currentChoice()) {
        attachmentActionBusy = false;
        attachmentRevision += 1;
        render();
      }
    }
  }

  function bind(type, handler) {
    unsubscribeCommands.push(view.on(type, command => {
      if (pendingProvisionSettlementPaymentId && type !== "sign-out") return false;
      // Camera controls live in the modal. Ignore menu commands behind it.
      if (view.isCamerasOpen?.() && (type.startsWith('open-') || type === 'select-reply' || type === 'opensacpathologies')) return false;
      if (type.startsWith('open-') || ['select-reply','send-text','finish-flow','navigate-mascot-report','draft-changed','fill-pending-construction-diary','launch-pending-note'].includes(type)) {
        ddaPaymentLaunchAbort?.abort();
        ddaReminderInteraction++;
      }
      if (type.startsWith('open-') || ['select-reply', 'send-text', 'finish-flow'].includes(type)) {
        const pendingReports = [
          ['nfeReport', 'open-nfe-report', 'action_nfe_report'],
          ['sicoobTransactionReport', 'open-sicoob-transaction-report', 'action_sicoob_transaction_report'],
        ].filter(([kind, action, reply]) => registrationGalleryOpenings.has(kind) && type !== action && command?.replyId !== reply);
        if (pendingReports.length) {
          galleryOpeningRevision++;
          registrationGalleryOpenings.clear();
          for (const [kind] of pendingReports) registrationGalleries.get(kind)?.close();
        }
      }
      if (trancidReportSession && type.startsWith('open-') && type !== 'open-trancid-report') disposeTrancidReport();
      if (type === 'open-dda-report' || command?.replyId === 'action_dda_report') ddaAutoReminder.reset();
      if ((payrollSheetCreate || payrollSheetCreateOpening)
        && (type.startsWith('open-') || type === 'select-reply' || type === 'send-text'
          || type === 'finish-flow' || type === 'navigate-mascot-report')
        && command?.replyId !== 'action_hr_create_idfolha') disposePayrollSheetCreate();
      if (mascotNavigationOpening && (type.startsWith('open-') || type === 'opensacpathologies'
        || ['select-reply','sign-in','confirm-sign-out','send-text','finish-flow'].includes(type))) {
        cancelMascotOrientationTransition();
        resetMascotNavigationOverlays();
      }
      if ([
        "open-media", "open-file", "open-pending-provisions", "open-pending-provision-attachment",
        "resize-signature", "signature-placement-edit", "pick-files", "pick-pending-provision-attachments",
        "capture-photo", "pick-photos", "pick-document-files",
        "open-rhid-attendance-today", "rhid-attendance-report-today", "rhid-presence-validate-open", "rhid-day-validation-open", "attendance-validation-hours",
      ].includes(type)) {
        disposeDepreciationReport();
        disposeDocumentControlReport();
        disposeTaskAssociationReport();
        disposeContractorControlReport();
        disposeGeneralSummaryReport();
      }
      if (rhidAttendanceReportRequests.size > 0
        && ["select-reply", "send-text", "date-selected", "show-summary", "finish-flow"].includes(type)) {
        rhidAttendanceReportNavigationRevision += 1;
      }
      if (rhidMonthlySession && ["select-reply", "send-text", "date-selected", "finish-flow"].includes(type)) disposeRhidMonthlyReport();
      return handler(command);
    }));
  }

  function removeSavedHolidayPresences(messageId, date, ids) {
    const poll = latestAssistantPoll();
    if (!ids.size || poll?.id !== messageId || !isPendingAttendancePoll(poll)) return;
    const options = poll.options.filter(option => {
      const context = attendanceRhidOptionContext(option, poll);
      return context?.date !== date || !ids.has(context.presenceId);
    });
    if (options.length !== poll.options.length) {
      store.replaceMessage(poll.id, { ...poll, options, presenceDateKey: attendanceValidationDate(poll) });
    }
  }

  function assertAttendanceIrregularityBatch(guard, batch) {
    guard.assertSession();
    const poll = latestAssistantPoll();
    if (!batch || guard.batch !== batch || poll?.id !== batch.messageId || !isPendingAttendancePoll(poll) || flowBusy()) {
      throw new Error('Abra novamente a lista de presenças desta data.');
    }
  }

  async function readAttendanceIrregularityBatchReport(date) {
    const report = await withTimeout(client.getRhidAttendanceReport(date, { includeRegistration: true }),
      rhidReportTimeoutMs, 'Não foi possível consultar o RHID nesta data.');
    if (report?.date !== date || !Array.isArray(report.rows)) {
      throw new Error('O RHID não confirmou as batidas da data.');
    }
    return withConfirmedAttendanceAdjustments(report, date);
  }

  function bindCommands() {
    bind('attendance-irregularity-read', async command => getAttendanceIrregularitySource().read(command));
    bind('delete-attendance', async ({ id, date, name, messageId }) => {
      const poll = latestAssistantPoll();
      const record = poll?.options.map(option => pendingAttendanceDeletionContext(option, poll)).find(item => item?.id === id);
      if (!record || record.date !== date || record.name !== name || poll.id !== messageId || flowBusy()) {
        throw new Error('Abra a lista atual de presenças antes de excluir.');
      }
      const source = getAttendanceIrregularitySource(), guard = attendanceIrregularitySource;
      if (guard.deleting) throw new Error('Aguarde a exclusão em andamento.');
      guard.deleting = true;
      try {
        await source.remove(record);
        guard.assertSession();
        guard.deletedIds.add(id);
        reportSnapshots.invalidate();
        clearAttendanceRhidBadges(record.date, { preserveConfirmed: true });
        if (currentAssistantPollSnapshot) {
          currentAssistantPollSnapshot.poll = withoutDeletedAttendance(currentAssistantPollSnapshot.poll, guard.deletedIds);
        }
        const current = latestAssistantPoll();
        const updated = withoutDeletedAttendance(current, guard.deletedIds);
        if (updated !== current) store.replaceMessage(current.id, updated);
      } finally {
        guard.deleting = false;
      }
    });
    bind('attendance-irregularity-save', async ({ offerBatch, ...command }) => {
      const source = getAttendanceIrregularitySource(), guard = attendanceIrregularitySource;
      const originalPoll = latestAssistantPoll();
      const records = offerBatch && isPendingAttendancePoll(originalPoll)
        ? originalPoll.options.filter(option => !option.disabled).map(option => attendanceRhidOptionContext(option, originalPoll))
        : [];
      const canOffer = records.some(record => record?.presenceId === String(command.id) && record.date === command.date);
      const saved = await source.save(command);
      guard.assertSession();
      if (!saved || String(saved.id) !== String(command.id) || saved.date !== command.date || saved.skipped) return saved;
      if (saved.presence === 'AUSENTE') {
        removeSavedHolidayPresences(originalPoll?.id, saved.date, new Set([String(saved.id)]));
      }
      if (canOffer && originalPoll.id === latestAssistantPoll()?.id) {
        guard.batch = { messageId: originalPoll.id, date: saved.date, id: String(saved.id),
          explanation: command.explanation.trim(), targets: null, busy: false };
        return { ...saved, batchAvailable: true };
      }
      return saved;
    });
    bind('attendance-irregularity-batch-preview', async ({ id, date }) => {
      const source = getAttendanceIrregularitySource(), guard = attendanceIrregularitySource;
      const batch = guard.batch;
      assertAttendanceIrregularityBatch(guard, batch);
      if (batch.id !== id || batch.date !== date || batch.busy) throw new Error('A justificativa deste lote mudou.');
      const records = (await source.listUnjustified({ date })).filter(record => record.id !== id);
      assertAttendanceIrregularityBatch(guard, batch);
      if (!records.length) { guard.batch = null; return 0; }
      const report = await readAttendanceIrregularityBatchReport(date);
      assertAttendanceIrregularityBatch(guard, batch);
      batch.targets = records.filter(record => canCopyAttendanceIrregularity(record, report, batch.explanation));
      if (!batch.targets.length) guard.batch = null;
      return batch.targets.length;
    });
    bind('attendance-irregularity-batch-discard', ({ id, date }) => {
      const batch = attendanceIrregularitySource?.batch;
      if (batch?.id === id && batch.date === date && !batch.busy) attendanceIrregularitySource.batch = null;
    });
    bind('attendance-irregularity-batch-apply', async ({ id, date }) => {
      const source = getAttendanceIrregularitySource(), guard = attendanceIrregularitySource;
      const batch = guard.batch;
      assertAttendanceIrregularityBatch(guard, batch);
      if (batch.id !== id || batch.date !== date || !batch.targets?.length || batch.busy) {
        throw new Error('A justificativa deste lote mudou.');
      }
      batch.busy = true;
      const failed = [], holidayIds = new Set();
      let savedCount = 0, skippedCount = 0;
      try {
        const report = await readAttendanceIrregularityBatchReport(date);
        for (const record of batch.targets) {
          assertAttendanceIrregularityBatch(guard, batch);
          if (!canCopyAttendanceIrregularity(record, report, batch.explanation)) {
            skippedCount += 1;
            continue;
          }
          try {
            const saved = await source.save({ id: record.id, date, explanation: batch.explanation, pendingSupplier: record.name });
            if (saved?.id !== record.id || saved.date !== date) throw new Error('A gravação não foi confirmada.');
            if (saved.skipped) skippedCount += 1;
            else {
              savedCount += 1;
              if (saved.presence === 'AUSENTE') holidayIds.add(record.id);
            }
          } catch {
            failed.push(record);
          }
        }
        assertAttendanceIrregularityBatch(guard, batch);
        removeSavedHolidayPresences(batch.messageId, date, holidayIds);
        batch.targets = failed;
        if (!failed.length) guard.batch = null;
        return { savedCount, skippedCount, remaining: failed.map(record => record.name) };
      } finally {
        batch.busy = false;
      }
    });
    bind("draft-changed", command => {
      if (recoveryUncertain) return;
      draftEditRevision += 1;
      cancelCompletionMenu();
      store.setDraft(command.value);
    });
    bind("database-filter-changed", scheduleDatabaseFilter);
    bind("epi-product-selection-changed", updateEpiProductSelection);
    bind("epi-product-select-all", updateEpiProductSelectionBatch);
    bind("recover-draft", recoverDraft);
    bind("dismiss-recovery", () => {
      recoveryPreview = null;
      recoveryReference = olderReferences[0] || null;
      olderReferences = olderReferences.slice(1);
      persistRecovery(); render();
    });
    bind("send-text", () => {
      const text = store.getState().draft;
      const command = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (/^(?:(?:ir|va|vai|voltar|volte|retornar|retorne)(?: para| ao)? |quero (?:ir|voltar)(?: para| ao)? )?(?:o )?menu(?: principal| inicial)?[.!]?$/i.test(command)) {
        return returnToMainMenu();
      }
      const filter = latestDatabaseFilter(store.getState().messages);
      if (filter?.message.acceptsCustomText === true) cancelDatabaseFilter();
      return sendText(store.getState().draft,
        filter && filter.message.acceptsCustomText !== true ? "filter_query" : undefined);
    });
    bind("date-selected", command => {
      const formatted = formatDatePickerValue(command.value);
      return formatted ? sendText(formatted) : false;
    });
    bind("select-reply", command => {
      if (/^attendance_copy(?:_skip)?:/.test(String(command.replyId || ''))) {
        const state = store.getState();
        const poll = latestAssistantPoll(state.messages);
        if (state.activeFlow?.id !== 'attendance_validation' || poll?.id !== command.messageId) return false;
        const offer = (poll.detail_table || poll.detailTable)?.copy_offer;
        const parts = String(command.replyId).split(':');
        if (!offer || parts[1] !== offer.token) return false;
        if (parts[0] === 'attendance_copy') {
          const ids = (parts[2] || '').split(',');
          const allowed = new Set((offer.targets || []).map(target => String(target.id)));
          if (parts.length !== 3 || !ids.length || ids.some(id => !allowed.has(id)) || new Set(ids).size !== ids.length) return false;
        } else if (parts[0] !== 'attendance_copy_skip' || parts.length !== 2) return false;
        return sendText(command.label, command.replyId, { silent: true, preserveDraft: true });
      }
      if (String(command.replyId || '').startsWith('attendance_inline:')) {
        const state = store.getState();
        const poll = latestAssistantPoll(state.messages);
        if (state.activeFlow?.id !== 'attendance_validation' || poll?.id !== command.messageId) return false;
        const table = poll.detail_table || poll.detailTable;
        const choice = table?.kind === 'presence' && table.rows?.flatMap(row => Array.isArray(row)
          ? row.flatMap(cell => Array.isArray(cell?.editor?.options) ? cell.editor.options : []) : [])
          .find(option => option.value === command.replyId && typeof option.label === 'string');
        return choice ? sendText(choice.label, command.replyId, { silent: true, preserveDraft: true }) : false;
      }
      if (String(command.replyId || '').startsWith('description_review_parent_begin:')) return provisionSettlementParent.begin(command.replyId);
      if (command.replyId === PAYROLL_LAUNCH_REPLY_ID) return openSupplierPayroll();
      if (command.replyId === MEAL_VOUCHER_REPLY_ID) return openMealVoucher();
      if (command.replyId === TRANSPORT_VOUCHER_REPLY_ID) return openMealVoucher('transport');
      if (command.replyId === PAYROLL_PROVISION_REPLY_ID) return openPayrollProvision();
      if (command.replyId === PAYROLL_BREAKDOWN_REPLY_ID) return openPayrollBreakdown();
      if (/^pending_document_delete:\d+$/i.test(String(command.replyId || ""))) return false;
      if (command.replyId === NAVIGATION_BACK_ID) {
        const latestPoll = latestAssistantPoll(store.getState().messages);
        const table = latestPoll?.detail_table || latestPoll?.detailTable;
        if (table?.kind === "rhid_attendance" && rhidAttendanceReportPreviousSnapshot?.messages?.length) {
          const previous = rhidAttendanceReportPreviousSnapshot;
          rhidAttendanceReportPreviousSnapshot = null;
          return store.restoreSnapshot(previous);
        }
        return returnToPreviousFlowStep(command);
      }
      if (command.replyId === POWERBI_DASHBOARD_REPLY_ID) return openPowerBiDashboard();
      if (command.replyId === 'action_codex') return openCodex();
      if (command.replyId === "action_cameras") {
        return openCameras();
      }
      if (REGISTRATION_GALLERY_KIND[command.replyId]) return openRegistrationGallery(REGISTRATION_GALLERY_KIND[command.replyId], command.replyId);
      if (command.replyId === LAUNCH_GALLERY_ID) return openLaunchGallery();
      if (command.replyId === ORDERS_GALLERY_ID) return openOrdersGallery();
      if (command.replyId === TASKS_GALLERY_ID) return openTasksGallery();
      if (["action_contractor_reports", "home-pending-supplier-payments-report"].includes(command.replyId)) return false;
      if (command.replyId === PAYMENT_LEDGER_ID) return openPaymentLedger();
      if (command.replyId === CARGOS_TABLE_ID) return openCargosTable();
      if (command.replyId === MANAGEMENT_REPORT_ID) return openPaymentLedger('management');
      if (command.replyId === PROVISION_REPORT_ID) return openPaymentLedger('provision');
      if (command.replyId === ORDER_VALIDATION_REPORT_ID) return openPaymentLedger('validation');
      if (command.replyId === CARGOS_TABLE_ID) return openCargosTable();
      if (command.replyId === ATTENDANCE_SUMMARY_ID) return openAttendanceSummary();
      if (command.replyId === STAGE_PROGRESS_ID) return openStageProgress();
      if (command.replyId === SUPPLIER_PAYROLL_REPORT_ID) return openSupplierPayrollReport();
      if (command.replyId === COMMERCIAL_RECEIPTS_ID) return openCommercialReceipts();
      if (command.replyId === COMMERCIAL_MILESTONES_ID) return openCommercialMilestones();
      if (command.replyId === COMMERCIAL_DOCUMENTS_ID) return openCommercialDocuments();
      if (command.replyId === SAC_PATHOLOGIES_ID) return openSacPathologies();
      if (command.replyId === DEPRECIATION_REPORT_ID) return openDepreciationReport();
      if (command.replyId === DOCUMENT_CONTROL_REPORT_ID) return openDocumentControlReport();
      if (command.replyId === TASK_ASSOCIATION_REPORT_ID) return openTaskAssociationReport();
      if (command.replyId === CONTRACTOR_CONTROL_REPORT_ID) return openContractorControlReport();
      if (command.replyId === GENERAL_SUMMARY_REPORT_ID) return openGeneralSummaryReport();
      if (command.replyId === PAYMENT_PROGRAMMING_GALLERY_ID) return openPaymentProgrammingGallery();
      if (command.replyId === RECURRING_EXPENSES_GALLERY_ID) return openRecurringExpensesGallery();
      if (command.replyId === "action_hr_gallery_idfolha") return openHrPayrollGallery("IDFOLHA");
      if (command.replyId === "action_hr_create_idfolha") return openPayrollSheetCreate();
      if (command.replyId === "action_hr_gallery_folhapgto") return openHrPayrollGallery("FOLHAPGTO");
      if (command.replyId === "action_hr_gallery_holerite") return openHrPayrollGallery("HOLERITE");
      if (command.replyId === WEEKLY_PAYSLIPS_ACTION) return openHrPayrollGallery("HOLERITE", "weekly");
      if (command.replyId === ACCOUNTING_PAYSLIPS_ACTION) return openHrPayrollGallery("HOLERITE", "accounting");
      if (command.replyId === 'action_hr_swile') return openHrBenefitPanel('Swile');
      if (command.replyId === 'action_hr_swile_reminder' || command.replyId === 'action_hr_trancid_reminder') {
        const provider = command.replyId === 'action_hr_swile_reminder' ? 'Swile' : 'Trancid';
        return openHrBenefitPanel(provider, false, { weekly: true });
      }
      if (command.replyId === 'action_hr_swile_gallery') return openHrBenefitPanel('Swile', true);
      if (command.replyId === 'action_hr_trancid') return openHrBenefitPanel('Trancid');
      if (command.replyId === 'action_hr_trancid_gallery') return openHrBenefitPanel('Trancid', true);
      const state = store.getState();
      syncEpiDeliverySnapshot(state.activeFlow);
      if ([EPI_ORDER_BLANK_REPLY_ID, EPI_SUPPLIER_DOCUMENT_BLANK_REPLY_ID].includes(command.replyId)) {
        const poll = latestAssistantPoll(state.messages);
        const optionIsCurrent = (poll?.options || []).some(option => [
          option?.id,
          option?.reply,
          option?.replyId,
        ].some(value => String(value || "") === command.replyId));
        if (!documentSigningFlow(state.activeFlow) || !optionIsCurrent) return false;
        return sendText("", command.replyId, { silent: true });
      }
      if (command.replyId === "document_signing_epi") clearEpiProductSelection();
      if (command.replyId === DOCUMENT_LINE_FINALIZE_ID) return finalizeDocumentLines();
      const currentPoll = latestAssistantPoll(state.messages);
      const observationOption = currentPoll?.options.find(option =>
        String(option?.reply || option?.id || "") === command.replyId);
      if (state.activeFlow?.id === "launch"
        && /deseja fazer alguma observacao/.test(normalizedChoiceText(currentPoll?.question || currentPoll?.prompt))
        && /(?:^|\s)sim$/.test(normalizedChoiceText(observationOption?.label || observationOption?.title))
        && String(state.draft || "").trim()) {
        // Direct text is already accepted here. Do not send the SIM reply ID:
        // it would discard this answer and ask for the observation again.
        return sendText(state.draft);
      }
      if (documentSigningFlow(state.activeFlow) && documentProductPollKind(currentPoll) === "epi") {
        const productOption = currentPoll.options.find(option => epiOptionMatchesReply(option, command.replyId));
        if (productOption) {
          const product = epiProductDetails(productOption);
          const key = epiDescriptionKey(product.description);
          if (key && epiCommittedItemKeys().has(key)) {
            setSessionError(new Error("Este produto já foi incluído; o PDF não aceita descrições repetidas."));
            return false;
          }
          if (key && !epiSelectedProducts.has(product.id)
            && epiSelectedProducts.size + epiCommittedItemCount() >= 100) {
            setSessionError(new Error("O comprovante aceita no máximo 100 itens."));
            return false;
          }
          pendingEpiButtonProduct = product;
        }
      }
      if (command.replyId === PRESENCE_OTHER_DATES_REPLY_ID) {
        const pending = [...state.messages].reverse().find(message => (
          Array.isArray(message?.presenceDateAllOptions)
          && message?.presenceDateExpanded !== true
        ));
        if (!pending) return false;
        lastPresenceValidationDate = "";
        return store.replaceCurrentResponse([expandPresenceDatesMessage(pending)]);
      }
      if (command.replyId === 'pending_attendance_other_date') lastPresenceValidationDate = '';
      const pendingDocumentDelete = String(command.replyId || "").match(/^pending_document_delete_confirmed:(\d+)$/i);
      if (pendingDocumentDelete) {
        if (flowBusy()) return false;
        return sendText(command.label || `Documento ${pendingDocumentDelete[1]}`, command.replyId);
      }
      if (command.replyId?.startsWith("attachment_compression_")) {
        return chooseAttachmentCompression(command.replyId);
      }
      if (command.replyId === "navigation_main_menu" || /^portal_transfer_/.test(String(command.replyId || ""))) {
        rhidAttendanceReportPreviousSnapshot = null;
        const revision = sessionRevision, interaction = ddaReminderInteraction;
        const returning = returnToMainMenu();
        if (!returning || !enableDdaReminders) return returning;
        return returning.then(async sent => {
          if (sent && await waitForResponseTransition()
            && revision === sessionRevision && interaction === ddaReminderInteraction) void ddaAutoReminder.refresh();
          return sent;
        });
      }
      if (command.replyId === "attachment_upload_skip") {
        discardExpiredTemporaryAttachment();
        return sendText("", "input_continue");
      }
      if (latestDatabaseFilter(state.messages)) {
        cancelDatabaseFilter({ resetLast: true });
        store.setDraft("");
      }
      return sendText(command.label, command.replyId);
    });
    bind("ask-assistant", () => {
      if (!account || stopped || sessionStatus !== 'authenticated') return false;
      assistantDialog ??= createAssistantDialog(client.askAssistant);
      assistantDialog.open();
      return true;
    });
    bind("show-summary", () => sendText("resumo", "flow_summary"));
    bind("finish-flow", async () => {
      if (flowBusy() || finishingFlow) return false;
      const state = store.getState();
      const poll = latestAssistantPoll(state.messages);
      const diaryAttachments = isDiaryAttachmentPrompt(poll, state.activeFlow);
      const finishOption = diaryAttachments || isDocumentAttachmentPrompt(poll, state.activeFlow)
        ? attachmentFinishOption(poll) : null;
      if (finishOption?.disabled === true) return false;
      finishingFlow = true;
      try {
        const sent = await sendText(
          finishOption ? String(finishOption.label || finishOption.title || "FINALIZAR") : "FINALIZAR",
          finishOption ? String(finishOption.reply || finishOption.replyId || finishOption.id) : undefined,
        );
        const next = store.getState();
        if (sent && diaryAttachments && isDiaryAttachmentPrompt(latestAssistantPoll(next.messages), next.activeFlow)) {
          setSessionError(new Error("A VM não avançou para a junção dos anexos. Os anexos foram preservados; retome a conversa antes de tentar novamente."));
          return false;
        }
        return sent;
      } finally {
        finishingFlow = false;
      }
    });
    bind("edit-launch-line", command => sendText(command.label, command.replyId));
    bind("delete-launch-line", command => {
      if (flowBusy()) return;
      if (typeof globalThis.confirm === "function" && !globalThis.confirm(`${command.label}? Esta linha será retirada do lançamento em andamento.`)) return;
      return sendText(command.label, command.replyId);
    });
    bind("transfer-attachments", returnToMainMenu);
    bind("capture-photo", capturePhotoOrScan);
    bind("pick-photos", () => queueSelectedFiles(() => native.pickPhotos()));
    bind("pick-document-files", () => queueSelectedFiles(() => native.pickDocuments()));
    bind("files-dropped", command => queueSelectedFiles(() => command.files));
    bind("signature-captured", async command => {
      const file = command?.file;
      if (!file || typeof file !== "object") return false;
      if (file.signatureTrace && store.getState().activeFlow?.id === "document_signing") {
        const capturedAccount = account;
        const inkSha256 = await signatureInkHash(file);
        if (stopped || account !== capturedAccount) return false;
        pendingLiveSignatureCapture = { account, inkSha256, trace: file.signatureTrace };
      }
      if (command.fileId === "rhid-monthly-report") {
        return captureRhidPdfSignature(rhidSignatureCapture, file, rhidSignatureBernardo);
      }
      if (command.fileId === 'weekly-payslip') {
        const capture = weeklyPayslipSignatureCapture;
        weeklyPayslipSignatureCapture = null;
        if (!capture?.target.isCurrent()) return false;
        signaturePlacementOverride = {
          kind: 'weekly-payslip', payslip: capture.target, messageId: newUploadMessageId(),
          stage: 'document_signing_waiting_position',
          signerName: capture.target.signerName,
          selection: capture.target.signatureSelection,
          document: { id: `weekly-payslip:${capture.target.payslipId}`, fileName: capture.document.fileName,
            mimeType: 'application/pdf', blob: capture.document.blob },
          signature: { id: newUploadMessageId(), fileName: file.name || 'assinatura.png',
            mimeType: file.type || 'image/png', blob: file },
        };
        invalidateSignaturePlacement();
        render();
        return true;
      }
      if (command.fileId === "signature-local-document") {
        const source = localSignatureEditSource;
        localSignatureEditSource = null;
        if (!source || source.account !== account || stopped) return false;
        signaturePlacementEditPending = false;
        signaturePlacementOverride = {
          ...source.placement, kind: "document", messageId: `local-edit:${newUploadMessageId()}`,
          signature: { id: newUploadMessageId(), fileName: file.name, mimeType: file.type, blob: file },
          signedAt: null, signatureEvidence: null, uploadMessageId: newUploadMessageId(),
        };
        invalidateSignaturePlacement();
        render();
        return true;
      }
      if (command.fileId === "launch-gallery") {
        gallerySignatureResolve?.(file);
        gallerySignatureResolve = null;
        return true;
      }
      if (command?.fileId && store.getState().activeFlow?.id !== "document_signing") {
        return beginAttachmentSignature(command.fileId, file);
      }
      return queueSelectedFiles(() => [file], { hideFromAttachmentTray: true });
    });
    bind("signature-cancelled", command => {
      if (command.fileId === 'weekly-payslip') {
        const target = weeklyPayslipSignatureCapture?.target;
        weeklyPayslipSignatureCapture = null;
        target?.setSigning(false);
        return target?.preview();
      }
      if (command.fileId === "rhid-monthly-report") {
        const target = rhidSignatureCapture;
        rhidSignatureCapture = null;
        return previewRhidPdf(target);
      }
      if (command.fileId === "signature-local-document") {
        const source = localSignatureEditSource;
        localSignatureEditSource = null;
        if (source?.account === account && !stopped) {
          signaturePlacementOverride = source.placement;
          invalidateSignaturePlacement();
          render();
        }
        return;
      }
      if (command.fileId !== "launch-gallery") return;
      gallerySignatureResolve?.(null);
      gallerySignatureResolve = null;
    });
    bind("signature-placement-position", command => {
      if (flowBusy()) return false;
      const point = normalizedSignaturePoint(command?.point);
      if (!point) return false;
      const commandStamp = command?.stampBlob && command?.stampPoint
        ? { blob: command.stampBlob, point: normalizedSignaturePoint(command.stampPoint) }
        : null;
      const stamp = commandStamp?.point ? commandStamp : signaturePlacementStamp;
      if (stamp?.point) {
        const request = signaturePlacementRequest();
        if (localPlacementForRequest(request)) return completeAttachmentSignature(point, stamp);
        setSessionError(new Error("Este PDF ainda não está disponível localmente para receber a assinatura de Bernardo."));
        return false;
      }
      if (localPlacementForRequest(signaturePlacementRequest())) return completeAttachmentSignature(point, stamp);
      setSessionError(new Error("Aguarde o carregamento do PDF e do registro de integridade antes de confirmar a assinatura."));
      return false;
    });
    bind("signature-placement-edit", () => {
      if (flowBusy()) return false;
      if (signaturePlacementOverride?.kind === 'weekly-payslip') {
        const { payslip, document } = signaturePlacementOverride;
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        return startWeeklyPayslipSignature(payslip, document);
      }
      if (signaturePlacementOverride?.kind === "report") {
        const target = signaturePlacementOverride.reportSession;
        const representative = signaturePlacementOverride.representative;
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        return startRhidPdfSignature(target, representative, true);
      }
      if (!store.getState().activeFlow) {
        const placement = localPlacementForRequest(signaturePlacementRequest());
        if (!placement) return false;
        localSignatureEditSource = { account, placement };
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        const opened = view.openSignaturePad?.("signature-local-document") ?? false;
        if (!opened) localSignatureEditSource = null;
        return opened;
      }
      if (signaturePlacementOverride?.kind === "attachment") {
        const fileId = signaturePlacementOverride.targetAttachmentId;
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        return view.openSignaturePad?.(fileId) ?? false;
      }
      return sendText("Editar assinatura", DOCUMENT_SIGNING_EDIT_SIGNATURE_ID);
    });
    bind("signature-placement-stamp", command => {
      const stampPoint = normalizedSignaturePoint(command?.stampPoint);
      const stampBlob = command?.stampBlob;
      const request = signaturePlacementRequest();
      if (!stampBlob || typeof stampBlob.arrayBuffer !== "function" || !stampPoint || !request || request.singleSignature) return false;
      signaturePlacementStamp = { key: request.key, blob: stampBlob, point: stampPoint };
      return true;
    });
    bind("resize-signature", command => reopenGeneratedSignature(command));
    bind("signature-placement-close", () => {
      if (signaturePlacementOverride) {
        if (attachmentSigningBusy) return false;
        const report = signaturePlacementOverride.kind === "report" ? signaturePlacementOverride.reportSession : null;
        const payslip = signaturePlacementOverride.kind === 'weekly-payslip' ? signaturePlacementOverride.payslip : null;
        invalidateSignaturePlacement({ clearOverride: true });
        render();
        if (payslip) {
          payslip.setSigning(false);
          return payslip.preview();
        }
        if (report) return previewRhidPdf(report);
        return true;
      }
      return sendText("Voltar", DOCUMENT_SIGNING_POSITION_BACK_ID);
    });
    // Keep the command available to native hosts that emit the legacy event
    // directly; the visible clip button now opens the source chooser first.
    bind("pick-files", () => queueSelectedFiles(() => native.pickDocuments()));
    bind("retry-file", async command => {
      const item = store.getState().pendingFiles.find(file => file.id === command.fileId);
      if (item?.file.galleryTrayUpload === true && !await confirmGalleryAttachmentMenu()) return false;
      return processFiles([command.fileId], { preserveFailedFiles: item?.status === "failed" });
    });
    bind("remove-file", command => removeFile(command.fileId));
    bind("remove-attachment", command => removeAttachment(command.fileId));
    bind("delete-all-attachments", () => removeAllAttachments());
    bind("compress-attachment", command => compressAttachment(command.fileId));
    bind("open-media", command => openMedia(command.messageId));
    bind("open-file", command => openFile(command.fileId));
    bind("share-attachment", command => shareAttachment(command.fileId));
    bind("close-pending-provisions", closePendingProvisions);
    bind("open-dda-report", () => openRegistrationGallery("ddaReport", "action_dda_report"));
    bind("open-nfe-report", () => openRegistrationGallery("nfeReport", "action_nfe_report"));
    bind("open-sicoob-transaction-report", () => openRegistrationGallery("sicoobTransactionReport", "action_sicoob_transaction_report"));
    bind("open-pending-provisions", openPendingProvisions);
    bind("sync-pending-provisions", synchronizePendingProvisions);
    bind('print-pending-provisions', () => {
      if (!account || stopped || flowBusy() || !pendingProvisionSnapshot || pendingProvisionReminderOpen) return false;
      const selector = '.chat-pending-provisions--payments:not(.chat-pending-construction-diaries)';
      const root = globalThis.document?.querySelector(selector);
      if (!root || !root.isConnected || root.closest('[hidden]')) return false;
      const snapshot = pendingProvisionSnapshot;
      const resolveRoot = () => pendingProvisionSnapshot === snapshot && !pendingProvisionReminderOpen
        ? globalThis.document?.querySelector(selector) : null;
      const onClose = preserveReportPdfReturn(root, { resolveRoot });
      root.querySelector('[data-action="print-pending-provisions"]')?.focus({ preventScroll: true });
      try {
        return Promise.resolve(openFilteredReportPdf(root, {
          action: 'open-pending-provisions', previewMedia: native.previewMedia, onClose,
          resolveReturnFocus: () => resolveRoot()?.querySelector('[data-action="print-pending-provisions"]'),
        })).then(() => true).catch(() => false);
      } catch { return false; }
    });
    bind('navigate-mascot-report', command => {
      if (command?.direction !== 'next' && command?.direction !== 'previous') return false;
      return navigateMascotReport(command.from, getReportNeighbors(command.from)[command.direction]);
    });
    bind('open-payment-ledger', () => openPaymentLedger());
    bind('open-cargos-table', openCargosTable);
    bind('open-management-report', () => openPaymentLedger('management'));
    bind('open-provision-report', () => openPaymentLedger('provision'));
    bind('open-order-validation-report', () => openPaymentLedger('validation'));
    bind('open-cargos-table', openCargosTable);
    bind('open-attendance-summary', openAttendanceSummary);
  bind('open-stage-progress', openStageProgress);
  bind(STAGE_GANTT_ACTION, () => openStageProgress({ gantt: true }));
  bind('open-supplier-payroll-report', openSupplierPayrollReport);
    bind('open-trancid-report', openTrancidReport);
    bind('open-commercial-receipts', openCommercialReceipts);
    bind('open-commercial-milestones', openCommercialMilestones);
    bind('open-commercial-documents', openCommercialDocuments);
    bind('opensacpathologies', openSacPathologies);
    bind('open-sac-pathologies', openSacPathologies);
    bind('open-depreciation-report', openDepreciationReport);
    bind('open-document-control-report', openDocumentControlReport);
    bind('open-task-association-report', openTaskAssociationReport);
    bind('open-contractor-control-report', openContractorControlReport);
    bind('open-general-summary-report', openGeneralSummaryReport);
    bind(HOLERITE_REPORT_ACTION, () => openHrPayrollGallery('HOLERITE', 'report'));
    bind('open-tax-guides-report', () => openRegistrationGallery('taxGuidesReport', 'open-tax-guides-report'));
    bind("dismiss-pending-provisions", () => dismissPendingProvisions({ userDismissal: true }));
    bind("dismiss-pending-notes", dismissPendingNotes);
    bind("dismiss-pending-construction-diaries", dismissPendingConstructionDiaries);
    bind("fill-pending-construction-diary", command => fillPendingConstructionDiary(command.diaryId));
    bind("launch-pending-note", command => launchPendingNote(command.orderId));
    bind("cancel-pending-provisions-reminder", cancelPendingProvisionReminderChoice);
    bind("pending-provisions-reminder-choice", command => choosePendingProvisionReminder(command.value));
    bind("edit-pending-provision-due-date", command => editPendingProvisionDueDate(command.paymentId));
    bind("cancel-pending-provision-date-edit", cancelPendingProvisionDateEdit);
    bind("save-pending-provision-due-date", command => savePendingProvisionDueDate(command.paymentId, command.value));
    bind('request-pending-provision-deletion', command => requestPendingProvisionDeletion(command.paymentId));
    bind('cancel-pending-provision-deletion', cancelPendingProvisionDeletion);
    bind('confirm-pending-provision-deletion', command => confirmPendingProvisionDeletion(command.paymentId));
    bind("settle-pending-provision", command => settlePendingProvision(command.paymentId));
    bind('open-pending-provision-link', command => openPendingProvisionLink(command.paymentId));
    bind('close-pending-provision-link', () => closePendingProvisionLink());
    bind('resume-pending-provision-link', command => resumePendingProvisionLink(command.paymentId, command.value));
    bind('lookup-pending-provision-launch', command => runPendingProvisionLink(command.value));
    bind('confirm-pending-provision-link', command => runPendingProvisionLink(command.value, true));
    bind("toggle-pending-provision-attachments", command => togglePendingProvisionAttachments(command.paymentId));
    bind("retry-pending-provision-attachments", command => retryPendingProvisionAttachments(command.paymentId));
    bind("open-pending-provision-attachment", command => openPendingProvisionAttachment(command.paymentId, command.fileName));
    bind("share-pending-provision-attachment", command => sharePendingProvisionAttachment(command.paymentId, command.fileName));
    bind("pick-pending-provision-attachments", command => pickPendingProvisionAttachments(command.paymentId, command.value));
    bind("cancel-pending-provision-uploads", command => cancelPendingProvisionUploads(command.paymentId));
    bind("remove-pending-provision-upload", command => removePendingProvisionUpload(command.paymentId, command.uploadId));
    bind("send-pending-provision-attachments", command => sendPendingProvisionAttachments(command.paymentId));
    bind("rhid-attendance-report-generate", command => generateRhidAttendanceReport(command.value, {
      replaceMessageId: command.messageId || "",
    }));
    bind("open-rhid-monthly-report", openRhidMonthlyReport);
    bind("open-rhid-monthly-preview", openRhidMonthlyPreview);
    bind("open-rhid-monthly-signing", openRhidMonthlySigning);
    bind("open-rhid-signed-gallery", () => flowBusy() ? false : openRhidSigningGallery(rhidSigningMonth(), { signedOnly:true }));
    bind(RHID_MASCOT_ACTION, openRhidMascotReport);
    bind('rhid-mascot-authorize', authorizeRhidMascotComparison);
    bind('rhid-inconsistency-validate', startRhidInconsistencyValidation);
    bind('rhid-inconsistency-confirm', confirmRhidInconsistencyValidation);
    bind('rhid-inconsistency-cancel', () => {
      if (!rhidMascot?.validation || rhidMascot.saving) return false;
      rhidMascot.validation = null;
      render();
      return true;
    });
    bind('close-rhid-mascot-report', () => {
      if (!rhidMascot || rhidMascot.saving) return false;
      const report = rhidMascot;
      disposeRhidMascot();
      view.closeRhidAttendanceAdjustment?.();
      render();
      report.returnToMonthlyGallery?.(report);
      return true;
    });
    bind('rhid-mascot-today', () => {
      const today = provisionDateKey();
      return loadRhidMascotPeriod(today, today, 'day');
    });
    bind('rhid-mascot-day', ({ value }) => {
      if (rhidMascot?.mode !== 'day') return false;
      const day = shiftRhidReportDate(rhidMascot.start, Number(value));
      return isValidRhidReportDate(day) ? loadRhidMascotPeriod(day, day, 'day') : false;
    });
    bind('rhid-mascot-period', () => {
      const today = provisionDateKey();
      return loadRhidMascotPeriod(`${today.slice(0, 7)}-01`, today, 'period');
    });
    bind('rhid-mascot-apply', ({ start, end }) => loadRhidMascotPeriod(start, end, 'period'));
    bind('rhid-mascot-reload', () => {
      if (!rhidMascot || rhidMascot.validation) return false;
      return rhidMascot.monthlySupplier ? reloadMonthlyRhidInconsistencies(rhidMascot)
        : loadRhidMascotPeriod(rhidMascot.start, rhidMascot.end, rhidMascot.mode);
    });
    bind('rhid-mascot-filter', ({ field, value }) => {
      if (!rhidMascot || !Object.hasOwn(rhidMascotFilters, field)) return false;
      rhidMascot.filters = { ...rhidMascot.filters, [field]: value };
      rhidMascot.page = 0;
      render();
      return true;
    });
    bind('rhid-mascot-page', ({ value }) => {
      if (!rhidMascot || rhidMascot.busy || !['-1', '1'].includes(value)) return false;
      const page = rhidMascot.page + Number(value);
      if (page < 0 || page * rhidMascotPageSize >= visibleRhidMascotDays(rhidMascot).length) return false;
      rhidMascot.page = page;
      render();
      return true;
    });
    bind("rhid-attendance-report-today", command => generateRhidAttendanceReport(command.value));
    bind("attendance-validation-hours", command => {
      if (!account || stopped || flowBusy()) return false;
      const poll = latestAssistantPoll(store.getState().messages);
      const date = attendanceValidationDate(poll);
      if (!date || !command.messageId || String(poll.id) !== String(command.messageId)) return false;
      const pending = rhidAttendanceReportRequests.get("new-report");
      if (pending) return pending;
      if (view.openRhidAttendanceToday?.({ date }) === false) return false;
      return generateRhidAttendanceReport(date);
    });
    bind("open-rhid-attendance-today", () => {
      if (!account || stopped || flowBusy()) return false;
      const pending = rhidAttendanceReportRequests.get("new-report");
      if (pending) return pending;
      const date = provisionDateKey();
      if (view.openRhidAttendanceToday?.({ date }) === false) return false;
      return generateRhidAttendanceReport(date);
    });
    bind("rhid-refresh", refreshRhidAttendance);
    bind("rhid-attendance-report-navigate", navigateRhidAttendanceReport);
    bind("rhid-presence-validate-open", startRhidPendingValidation);
    bind("rhid-day-validation-open", startRhidDayValidation);
    bind("rhid-attendance-month-load", loadRhidAttendanceMonth);
    bind("rhid-attendance-adjust-save", saveRhidAttendanceAdjustment);
    bind('rhid-attendance-adjust-delete', payload => saveRhidAttendanceAdjustment({ ...payload, remove: true }));
    bind("share-rhid-attendance-report", command => shareRhidAttendanceReport(command.messageId));
    bind("sign-in", signIn);
    bind("sign-out", signOut);
    bind("retry-session", () => (account
      ? continueConversation({ dismissUnavailableAttachments: true, allowMicrosoftRenewal: true })
      : signIn()));
  }

  function registerResumeListener(startRevision) {
    try {
      // Register in the background. Some Android WebViews can delay installing
      // an App listener; that must not prevent the login screen from becoming
      // usable.
      const registration = native.onResume?.(() => {
        handleForeground();
        return resumeSharedFiles();
      }, handleBackground);
      void withTimeout(registration, RESUME_LISTENER_TIMEOUT_MS,
        "A inscrição para acompanhar o aplicativo demorou mais que o esperado.")
        .then(dispose => {
          if (stopped) dispose?.();
          else unsubscribeResume = dispose;
        })
        .catch(error => {
          if (!stopped && sessionRevision === startRevision) {
            setSessionError(error, "Não foi possível acompanhar os arquivos compartilhados. Feche e abra o aplicativo para recebê-los.");
          }
        });
    } catch (error) {
      if (!stopped && sessionRevision === startRevision) {
        setSessionError(error, "Não foi possível acompanhar os arquivos compartilhados. Feche e abra o aplicativo para recebê-los.");
      }
    }
  }

  async function start() {
    if (started) return;
    reportSnapshots.reset();
    unsubscribeReportMutations = subscribeDataMutations(() => {
      reportSnapshots.invalidate();
      supplierPayrollSessionSource = null;
    });
    started = true;
    stopped = false;
    starting = true;
    const startRevision = sessionRevision;
    bindCommands();
    unsubscribeRecovery = recovery?.subscribe?.(ok => {
      recoveryWarning = ok ? null : storageWarning;
      if (!stopped) render();
    });
    unsubscribeStore = store.subscribe(() => {
      provisionSettlementParent.sync();
      if (trancidReportSession && (flowBusy() || store.getState().activeFlow)) disposeTrancidReport();
      if (attendanceSummarySession && (flowBusy() || store.getState().activeFlow)) disposeAttendanceSummaryReport();
      if (stageProgressSession && (flowBusy() || store.getState().activeFlow)) disposeStageProgressReport();
      if (supplierPayrollReportSession && (flowBusy() || store.getState().activeFlow)) disposeSupplierPayrollReport();
      if (commercialReceiptsSession && (flowBusy() || store.getState().activeFlow)) disposeCommercialReceiptsReport();
      if (commercialMilestonesSession && (flowBusy() || store.getState().activeFlow)) disposeCommercialMilestonesReport();
      if (commercialDocumentsSession && (flowBusy() || store.getState().activeFlow)) disposeCommercialDocumentsReport();
      if (sacPathologiesSession && (flowBusy() || store.getState().activeFlow)) disposeSacPathologiesReport();
      if (depreciationReportSession && (flowBusy() || store.getState().activeFlow)) disposeDepreciationReport();
      if (documentControlReportSession && (flowBusy() || store.getState().activeFlow)) disposeDocumentControlReport();
      if (taskAssociationReportSession && (flowBusy() || store.getState().activeFlow)) disposeTaskAssociationReport();
      if (contractorControlReportSession && (flowBusy() || store.getState().activeFlow)) disposeContractorControlReport();
      if (generalSummaryReportSession && (flowBusy() || store.getState().activeFlow)) disposeGeneralSummaryReport();
      persistRecovery();
      render();
      if (globalThis.document?.visibilityState !== "hidden") armFlowReminder();
    });
    render();
    registerResumeListener(startRevision);

    if (stopped || sessionRevision !== startRevision) { starting = false; return; }
    try {
      const initializedAccount = await withTimeout(auth.initialize(), initializeTimeoutMs,
        "A verificação da sessão Microsoft demorou mais que o esperado.");
      if (stopped || sessionRevision !== startRevision) { starting = false; return; }
      account = initializedAccount;
    } catch (error) {
      if (stopped || sessionRevision !== startRevision) { starting = false; return; }
      // The controller timeout only detaches from the promise. Explicitly
      // release the authentication service so the next tap can retry the
      // native initialization instead of waiting on the expired call.
      try { await withTimeout(auth.cancelSignIn?.(), 2_000, ""); } catch { /* best effort */ }
      account = null;
      sessionError = errorMessage(error, "Não foi possível verificar a sessão Microsoft.");
    }

    sessionStatus = account ? "authenticated" : "signed-out";
    rhidSigningData.clear();
    const signingMonth = rhidSigningMonth();
    rhidSigningState = account && !rhidSigningCompletedBefore(signingMonth) ? { month: signingMonth, mode: 'generate', pending: 0 } : null;
    rhidSigningObservedMonth = rhidSigningMonth();
    if (!rhidSigningDateTimer) rhidSigningDateTimer = globalThis.setInterval(checkRhidSigningMonth, 60_000);
    rhidSigningDateTimer?.unref?.();
    globalThis.document?.addEventListener?.('visibilitychange', checkRhidSigningMonth);
    pendingProvisionLastAutoShownAt = null;
    pendingNotesSessionDismissed = false;
    pendingConstructionDiarySnapshot = null;
    pendingConstructionDiarySessionDismissed = false;
    pendingConstructionDiaryFillingId = "";
    pendingConstructionDiaryError = "";
    pendingConstructionDiaryRequest = null;
    pendingConstructionDiaryData = null;
    clearPendingProvisionAttachmentState({ clearData: true });
    pendingProvisionSharePointAuthorization = null;
    openRecovery();
    render();
    const sharedFileIdsPromise = importSharedFiles();
    if (account) {
      if (!(await restoreSessionConversation({ checkDiaryEvidence: startupNeedsDiaryEvidenceCheck() }))) {
        starting = false;
        return;
      }
      await refreshPendingProvisionSnapshot();
      await refreshPendingConstructionDiaries();
      await refreshPendingNotesSnapshot();
      const sharedFileIds = await sharedFileIdsPromise;
      // Keep startup responsive while the native share queue awaits VM verification.
      const uploads = processFiles(sharedFileIds);
      if (!needsConversationRecovery()) await uploads;
    } else {
      // Keep importing a file shared before authentication, but never hold the
      // login screen on native storage or a slow content provider.
      void sharedFileIdsPromise;
    }
    starting = false;
    const resumedShares = sharedResumeRequested ? resumeSharedFiles() : null;
    if (resumedShares && !needsConversationRecovery()) await resumedShares;
    const pendingAction = account ? auth.consumePendingAction?.() : null;
    if (view.isCamerasOpen?.()) return;
    if (pendingAction === PAYROLL_LAUNCH_REPLY_ID) await openSupplierPayroll();
    else if (pendingAction === MEAL_VOUCHER_REPLY_ID) await openMealVoucher();
    else if (pendingAction === TRANSPORT_VOUCHER_REPLY_ID) await openMealVoucher('transport');
    else if (pendingAction === PAYROLL_PROVISION_REPLY_ID) await openPayrollProvision();
    else if (pendingAction === PAYROLL_BREAKDOWN_REPLY_ID) await openPayrollBreakdown();
    else if (pendingAction === LAUNCH_GALLERY_ID) await openLaunchGallery();
    else if (pendingAction === ORDERS_GALLERY_ID) await openOrdersGallery();
    else if (pendingAction === TASKS_GALLERY_ID) await openTasksGallery();
    else if (pendingAction === PAYMENT_LEDGER_ID) await openPaymentLedger();
    else if (pendingAction === CARGOS_TABLE_ID) await openCargosTable();
    else if (pendingAction === MANAGEMENT_REPORT_ID) await openPaymentLedger('management');
    else if (pendingAction === PROVISION_REPORT_ID) await openPaymentLedger('provision');
    else if (pendingAction === ORDER_VALIDATION_REPORT_ID) await openPaymentLedger('validation');
    else if (pendingAction === CARGOS_TABLE_ID) await openCargosTable();
    else if (pendingAction === ATTENDANCE_SUMMARY_ID) await openAttendanceSummary();
    else if (pendingAction === RHID_MASCOT_ACTION) await openRhidMascotReport();
    else if (pendingAction === STAGE_GANTT_ACTION) await openStageProgress({ gantt: true, finishDraft: auth.consumePendingStageFinish?.() });
    else if (pendingAction === STAGE_PROGRESS_ID) await openStageProgress({ finishDraft: auth.consumePendingStageFinish?.() });
    else if (pendingAction === SUPPLIER_PAYROLL_REPORT_ID) await openSupplierPayrollReport();
    else if (pendingAction === COMMERCIAL_RECEIPTS_ID) await openCommercialReceipts();
    else if (pendingAction === COMMERCIAL_MILESTONES_ID) await openCommercialMilestones();
    else if (pendingAction === COMMERCIAL_DOCUMENTS_ID) await openCommercialDocuments();
    else if (pendingAction === SAC_PATHOLOGIES_ID) await openSacPathologies();
    else if (pendingAction === DEPRECIATION_REPORT_ID) await openDepreciationReport();
    else if (pendingAction === DOCUMENT_CONTROL_REPORT_ID) await openDocumentControlReport();
    else if (pendingAction === TASK_ASSOCIATION_REPORT_ID) await openTaskAssociationReport({ finishDraft: auth.consumePendingTaskFinish?.() });
    else if (pendingAction === CONTRACTOR_CONTROL_REPORT_ID) await openContractorControlReport();
    else if (pendingAction === GENERAL_SUMMARY_REPORT_ID) await openGeneralSummaryReport();
    else if (pendingAction === PAYMENT_PROGRAMMING_GALLERY_ID) await openPaymentProgrammingGallery();
    else if (pendingAction === RECURRING_EXPENSES_GALLERY_ID) await openRecurringExpensesGallery();
    else if (pendingAction === POWERBI_DASHBOARD_REPLY_ID) await openPowerBiDashboard();
    else if (pendingAction === "action_hr_gallery_idfolha") await openHrPayrollGallery("IDFOLHA");
    else if (pendingAction === "action_hr_create_idfolha") await openPayrollSheetCreate();
    else if (pendingAction === "action_hr_gallery_folhapgto") await openHrPayrollGallery("FOLHAPGTO");
    else if (pendingAction === "action_hr_gallery_holerite") await openHrPayrollGallery("HOLERITE");
    else if (pendingAction === HOLERITE_REPORT_ACTION) await openHrPayrollGallery("HOLERITE", "report");
    else if (pendingAction === WEEKLY_PAYSLIPS_ACTION) await openHrPayrollGallery("HOLERITE", "weekly");
    else if (pendingAction === ACCOUNTING_PAYSLIPS_ACTION) await openHrPayrollGallery("HOLERITE", "accounting");
    else if (pendingAction === 'open-tax-guides-report') await openRegistrationGallery('taxGuidesReport', 'open-tax-guides-report');
    else if (REGISTRATION_GALLERY_KIND[pendingAction]) {
      const openOptions = auth.consumePendingRegistrationMenuReturn?.() ? { fromGalleryMenu: 'registrationMenu' } : {};
      await openRegistrationGallery(REGISTRATION_GALLERY_KIND[pendingAction], pendingAction, openOptions);
    }
    if (!pendingAction) void ddaAutoReminder.refresh();
    refreshRhidSigningHomeIfVisible();
  }

  function stop() {
    if (rhidSigningDateTimer) globalThis.clearInterval(rhidSigningDateTimer);
    rhidSigningDateTimer = null;
    globalThis.document?.removeEventListener?.('visibilitychange', checkRhidSigningMonth);
    disposeRhidSigningGallery();
    rhidSigningData.clear();
    rhidSigningState = null;
    cameraStatusNotifications.stop();
    view.closeCameras?.();
    cancelMascotOrientationTransition();
    stopWeeklyRechargeReminders();
    stopWeeklyPayslipMenu();
    stopDemandsMenu();
    resetDdaMenuAlert();
    resetSicoobMenuAlert();
    resetTaxGuidesMenuAlert();
    resetContractorMenuAlert();
    provisionSettlementParent.destroy();
    galleryCreationReturn = null;
    disposeDdaSyncSession();
    disposeSefazSyncSession();
    ddaAutoReminder.reset();
    disposeTrancidReport();
    disposeHrBenefitPanel();
    assistantDialog?.dispose();
    assistantDialog = null;
    disposeCodexPanel();
    clearOperationProgress();
    clearAttachmentUploadProgress();
    attachmentCompressionReturnPoint = null;
    clearDiaryAttachmentProgress();
    clearDiaryFieldVisits();
    attendanceIrregularitySource = null;
    recentDiaryActivitiesAbort?.abort();
    recentDiaryActivitiesAbort = null;
    clearAttendanceRhidBadges();
    reportSnapshots.reset();
    unsubscribeReportMutations?.();
    supplierPayrollSessionSource = null;
    unsubscribeReportMutations = null;
    pendingLiveSignatureCapture = null;
    disposeRhidMonthlyReport();
    disposeRhidMascot();
    pendingAutomaticExit = null;
    rhidAttendanceReportPreviousSnapshot = null;
    pendingNoteLaunchProgress = null;
    pendingNoteLaunchNeedsResync = false;
    pendingProvisionSettlementPaymentId = "";
    pendingProvisionSettlementPresentation = null;
    disposeLaunchGallery();
    disposeOrdersGallery();
    disposeTasksGallery();
    disposeContractorReports();
    disposeAttendanceSummaryReport();
    disposeStageProgressReport();
    disposeSupplierPayrollReport();
    disposeCommercialReceiptsReport();
    disposeCommercialMilestonesReport();
    disposeCommercialDocumentsReport();
    disposeSacPathologiesReport();
    disposeDepreciationReport();
    disposeDocumentControlReport();
    disposeTaskAssociationReport();
    disposeContractorControlReport();
    disposeGeneralSummaryReport();
    disposePaymentProgrammingGallery();
    disposeRecurringExpensesGallery();
    disposeRegistrationGalleries();
    disposeHrPayrollGallery();
    disposeSupplierPayroll();
    disposeMealVoucher();
    disposePayrollBreakdown();
    flushRecovery();
    cancelFlowReminder();
    cancelAttachmentReminder();
    pendingProvisionReminderRevision += 1;
    if (pendingProvisionReminderTimer !== null) clearTimeout(pendingProvisionReminderTimer);
    pendingProvisionReminderTimer = null;
    clearPendingProvisionAttachmentState({ clearData: true });
    cancelCompletionMenu();
    cancelResponseTransition();
    cancelDatabaseFilter({ resetLast: true });
    stopped = true;
    pendingProvisionSnapshotRevision += 1;
    pendingProvisionRequest = null;
    pendingProvisionOpenRequest = null;
    sharedResumeRequested = false;
    idleWaiters.forEach(resolve => resolve());
    idleWaiters.clear();
    attachmentRevision += 1;
    previewUrls.forEach(url => URL.revokeObjectURL(url));
    previewUrls.clear();
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = null;
    previewAbort?.abort();
    previewQueue.clear();
    previewLoading.clear();
    signaturePlacementGeneration += 1;
    signaturePlacementLoad = null;
    signaturePlacementData = null;
    signaturePlacementOverride = null;
    signaturePlacementEditPending = false;
    localSignatureEditSource = null;
    native.closePreview?.();
    unsubscribeStore?.();
    unsubscribeStore = null;
    unsubscribeRecovery?.();
    unsubscribeRecovery = null;
    unsubscribeResume?.();
    unsubscribeResume = null;
    unsubscribeCommands.splice(0).forEach(unsubscribe => unsubscribe?.());
    view.destroy?.();
  }

  return Object.freeze({
    start,
    stop,
    sendText,
    uploadFile,
    refreshAttachments,
    flushRecovery,
    handleBackground,
    handleForeground,
  });
}
