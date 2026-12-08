# RHID Download All PDFs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `Baixar todos` beside `Adicionar fornecedores` and download one PDF containing only existing originals and signed attachments for the suppliers listed in the current RHID gallery.

**Architecture:** The gallery passes its loaded rows to the RHID data service. The data service selects only rows whose existing-file flags are true, downloads and copies their pages in gallery order, and returns one Blob. The app controller exports it through the existing cross-platform download port.

**Tech Stack:** JavaScript ES modules, `pdf-lib`, existing SharePoint attachment repository, `native.exportMedia`, Vite, Capacitor.

**Spec:** `docs/superpowers/specs/2026-12-08-rhid-download-all-pdfs-design.md`

## Global Constraints

- Only rows already loaded into the monthly gallery may be included.
- Include `original` and `signedAttachment` only when their current row flags are true.
- Preserve gallery order, with original before signed attachment for each supplier.
- Do not write RHID records or attachments to SharePoint.
- Use `native.exportMedia` with `{ download: true, signal }` for platform-specific saving.
- Preserve all `SIGNATURE_GESTURE_LOCK` blocks.

## Review Focus

- No existing PDFs: disable the button and do not generate an empty PDF.
- Original only, signed only, or both: include exactly the available file(s).
- A file disappears or is corrupt after listing: stop and report an error without exporting a partial PDF.
- Export is canceled: keep the gallery open and restore its normal controls.
- Narrow viewport: keep the actions readable and wrap them when they do not fit side by side.

---

### Task 1: Add RHID bulk PDF download

**Files:**
- Modify: `apps/energetico-mobile/src/ui/rhid-monthly-signing-view.js`
- Modify: `apps/energetico-mobile/src/chat/rhid-monthly-signing-data.js`
- Modify: `apps/energetico-mobile/tests/rhid-monthly-signing-data.test.mjs`
- Modify: `apps/energetico-mobile/src/app-controller.js`
- Modify: `apps/energetico-mobile/src/styles.css`

**Interfaces:**
- UI consumes `onDownloadAll(rows)` and current row flags.
- Data service produces `downloadExistingPdfs(rows, { signal }) -> Promise<Blob>`.
- Controller consumes that Blob and calls `native.exportMedia(blob, filename, { download: true, signal })`.

- [x] Add the adjacent button, disabled state, busy state, and error/status messaging in the gallery.
- [x] Add data-service selection and merging of existing PDFs only; abort the export if a listed file fails to download or parse.
- [x] Cover ordering, existing-file filtering, and the no-existing-file case in the RHID data tests.
- [x] Wire controller export under the existing session and abort guards.
- [x] Add a responsive flex layout for the two header actions.
- [x] Run the signature gesture guard, the impact-selected existing tests, and web/PWA builds; inspect the resulting diff and confirm protected files are unchanged.
