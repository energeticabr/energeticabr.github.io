# RHID Monthly Signing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate and track one monthly RHID PDF per supplier through signature upload.

**Architecture:** Personal SharePoint list with unique supplier-month key and PDF attachments. Existing monthly report popup generates individual PDFs; menu state and a new gallery use the same repository.

**Tech Stack:** JavaScript, Microsoft Graph/SharePoint REST repository, pdf-lib, Vite/Capacitor.

**Spec:** `docs/superpowers/specs/2026-12-07-rhid-assinaturas-mensais-design.md`

## Global Constraints

- Preserve all `SIGNATURE_GESTURE_LOCK` blocks.
- Use `America/Sao_Paulo` to select the reference month.
- November 2026 is available immediately in December for tests.
- Publish the same verified revision to web, Android internal and TestFlight.

## Review Focus

- Repeated generation after a lost response must find the existing row and original PDF.
- Partial list reads must not hide pending documents.
- A failed signed upload must leave the item pending.
- A supplier inactive after popup open must not be generated.
- December/January crossing must select the correct previous month.

---

### Task 1: Provision storage and repository

**Files:** Create `src/chat/rhid-monthly-signing-data.js`; test `tests/rhid-monthly-signing-data.test.mjs`.

- [x] Create list and unique Title column; verify its schema.
- [x] Write failing tests for pagination, duplicate generation and interrupted uploads.
- [x] Implement list/attachment operations and status derivation.
- [x] Run focused tests and commit.

### Task 2: Menu and gallery

**Files:** Modify `src/ui/chat-view.js`, `src/app-controller.js`, `src/styles.css`; create `src/ui/rhid-monthly-signing-view.js`; test UI and controller.

- [x] Write failing tests for day 1, December 2026 and completed month.
- [x] Add red menu button, gallery and upload actions.
- [x] Connect account-aware refresh and generation of individual PDFs.
- [x] Run focused tests and commit.

### Task 3: Validate and publish

- [ ] Run signature guard, impacted tests, PWA/mobile builds and CI.
- [x] Confirm live SharePoint schema, unique key and attachment capability without creating fictitious HR records.
- [ ] Merge on current main, then verify Pages, Google Play internal and TestFlight for the containing revision.
