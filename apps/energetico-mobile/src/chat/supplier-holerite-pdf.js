import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatPayslipCpf, weeklyPayslipPageSize, weeklyPayslipSignatureLine } from "./weekly-payslip-signature.js";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 8 });
const money = amount => currency.format(amount).replace(/\s/g, " ");
const dateLabel = date => date.split("-").reverse().join("/");
const ink = rgb(0.08, 0.17, 0.22);
const brand = rgb(0.03, 0.32, 0.39);
const light = rgb(0.93, 0.96, 0.97);
const rule = rgb(0.67, 0.75, 0.78);
const fullPageLayout = {
  title: 22, name: 18, detail: 11, cell: 11, total: 15, signatureLabel: 11,
  nameOffset: 65, branchOffset: 91, dateOffset: 131, tableOffset: 180,
  headerBelow: 11, headerHeight: 29, firstRowOffset: 43, rowHeight: 40,
  rowBelow: 13, totalOffset: 36, signatureLabelOffset: 19,
};
const halfPageLayout = {
  title: 18, name: 13, detail: 9, cell: 9, total: 11, signatureLabel: 9,
  nameOffset: 23, branchOffset: 38, dateOffset: 53, tableOffset: 76,
  headerBelow: 6, headerHeight: 19, firstRowOffset: 21, rowHeight: 17,
  rowBelow: 5, totalOffset: 22, signatureLabelOffset: 14,
};

function displayText(value, font) {
  return [...String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim()].map(character => {
    try { font.encodeText(character); return character; }
    catch { return "?"; }
  }).join("");
}

function wrapText(value, font, size, width) {
  const lines = [];
  let remaining = value;
  while (remaining) {
    let end = remaining.length;
    while (font.widthOfTextAtSize(remaining.slice(0, end), size) > width) end--;
    if (end < remaining.length) {
      const space = remaining.lastIndexOf(' ', end);
      if (space > 0) end = space;
    }
    lines.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  return lines;
}

export function buildSupplierHoleritePdf(payslip, options) {
  return buildHoleriteDocument([payslip], options);
}

export function buildBlankSupplierHoleritesPdf(suppliers, options) {
  return buildHoleriteDocument(suppliers.map(supplier => ({ supplier, blank: true })), options);
}

async function buildHoleriteDocument(payslips, { logoBytes, signal, onPage, singleCopy = false }) {
  signal?.throwIfAborted();
  const document = await PDFDocument.create();
  document.setTitle(payslips[0]?.blank ? "Holerites em branco" : "Holerite semanal");
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const logo = await document.embedPng(logoBytes);
  const logoSize = logo.scaleToFit(88, 30);
  for (const [index, payslip] of payslips.entries()) {
    signal?.throwIfAborted();
    drawHoleritePage(document.addPage(weeklyPayslipPageSize), payslip, { regular, bold, logo, logoSize, singleCopy });
    onPage?.(index + 1);
  }
  return document.save();
}

function drawHoleritePage(page, { supplier, date, week, lines = [], total, blank }, { regular, bold, logo, logoSize, singleCopy }) {
  const margin = 30;
  const right = 565;
  const layout = singleCopy ? fullPageLayout : halfPageLayout;
  function text(value, x, y, { size = 10, width, font = regular, color = ink, centered = false } = {}) {
    let label = displayText(value, font);
    while (width && font.widthOfTextAtSize(label, size) > width && size > 7) size -= 0.5;
    if (width && font.widthOfTextAtSize(label, size) > width) {
      while (label && font.widthOfTextAtSize(label + "…", size) > width) label = label.slice(0, -1);
      label += "…";
    }
    page.drawText(label, { x: centered ? x - font.widthOfTextAtSize(label, size) / 2 : x, y, size, font, color });
  }
  function line(x1, x2, y, color = rule) {
    page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.6, color });
  }
  function copy(top, caption, signature = top - 348) {
    page.drawImage(logo, { x: margin, y: top + 6 - logoSize.height / 2, ...logoSize });
    text("HOLERITE SEMANAL", margin + 101, top, { size: layout.title, font: bold, color: brand });
    text(caption, 382, top + 2, { width: 183, font: bold, size: layout.detail });
    text(supplier.label, margin, top - layout.nameOffset, { font: bold, size: layout.name, width: right - margin });
    text(supplier.branch, margin, top - layout.branchOffset, { width: right - margin, size: layout.detail });
    const dates = top - layout.dateOffset;
    if (blank) {
      text("Semana", margin, dates, { size: 9 });
      line(67, 145, dates - 2);
      text("a", 150, dates, { size: 9 });
      line(160, 238, dates - 2);
      text("Data da folha", 382, dates, { size: 9 });
      line(443, right, dates - 2);
    } else {
      text("Semana " + dateLabel(week.start) + " a " + dateLabel(week.end), margin, dates, { size: layout.detail });
      text("Data da folha  " + dateLabel(date), 382, dates, { size: layout.detail });
    }

    const columns = singleCopy ? [37, 160, 199, 290, 375] : [37, 278, 350, 465];
    const widths = singleCopy ? [116, 32, 84, 78, 183] : [234, 65, 108, 93];
    const head = top - layout.tableOffset;
    const headerBottom = head - layout.headerBelow;
    page.drawRectangle({ x: margin, y: headerBottom, width: right - margin, height: layout.headerHeight, color: light });
    const headings = ["Rubrica", "Qtd.", "Valor unitário", "Subtotal"];
    if (singleCopy) headings.push("Obs.");
    headings.forEach((label, index) =>
      text(label, columns[index], head, { font: bold, size: layout.cell }));
    lines.forEach((entry, row) => {
      const y = head - layout.firstRowOffset - row * layout.rowHeight;
      const cells = [entry.label, quantity.format(entry.quantity), money(entry.unitValue), money(entry.total)];
      cells.forEach((value, index) => text(value, columns[index], y,
        { size: layout.cell, width: !singleCopy && index === 0 && entry.freight ? 145 : widths[index] }));
      if (entry.freight) {
        text("Frete " + money(entry.freight), singleCopy ? columns[0] : columns[0] + 153,
          singleCopy ? y - 11 : y, { size: layout.cell - 2, width: singleCopy ? widths[0] : 81 });
      }
      if (singleCopy && entry.observation) {
        const observation = displayText(entry.observation, regular);
        let size = 10;
        let wrapped = wrapText(observation, regular, size, widths[4]);
        while ((wrapped.length - 1) * (size + 1) > 26) {
          size -= 0.5;
          wrapped = wrapText(observation, regular, size, widths[4]);
        }
        const firstY = y + 2 + (wrapped.length - 1) * (size + 1) / 2;
        wrapped.forEach((label, index) => text(label, columns[4], firstY - index * (size + 1), { size }));
      }
      line(margin, right, y - layout.rowBelow);
    });
    if (blank) {
      const rowCount = 8, spacing = 23;
      const blankBottom = headerBottom - rowCount * spacing;
      for (let row = 0; row <= rowCount; row++) line(margin, right, headerBottom - row * spacing);
      for (const x of [margin, ...columns.slice(1).map(column => column - 7), right]) {
        page.drawLine({ start: { x, y: headerBottom }, end: { x, y: blankBottom }, thickness: 0.6, color: rule });
      }
      text("Total", margin, blankBottom - 24, { size: 11, font: bold });
      line(65, 174, blankBottom - 25);
    } else {
      const totals = head - lines.length * layout.rowHeight - layout.totalOffset;
      text("Total  " + money(total), margin, totals, { size: layout.total, font: bold, width: 174 });
    }

    if (singleCopy) {
      const center = page.getWidth() / 2;
      const signatureWidth = 280;
      line(center - signatureWidth / 2, center + signatureWidth / 2, signature, ink);
      text(supplier.label, center, signature - layout.signatureLabelOffset,
        { size: layout.signatureLabel, width: signatureWidth, font: bold, centered: true });
      text("CPF: " + formatPayslipCpf(supplier.cpf), center, signature - layout.signatureLabelOffset - 16,
        { size: layout.signatureLabel, centered: true });
      return;
    }
    line(margin, 271, signature, ink);
    line(323, right, signature, ink);
    text("Assinatura do responsável pela empresa", margin, signature - layout.signatureLabelOffset, { size: layout.signatureLabel });
    text("Assinatura do funcionário", 323, signature - layout.signatureLabelOffset, { size: layout.signatureLabel });
  }
  if (singleCopy) {
    copy(page.getHeight() - 57, "VIA ÚNICA", weeklyPayslipSignatureLine);
    return;
  }
  copy(802, "1ª VIA — EMPRESA");
  page.drawLine({ start: { x: margin, y: 421 }, end: { x: right, y: 421 }, thickness: 0.7, dashArray: [4, 4], color: rule });
  copy(396, "2ª VIA — FUNCIONÁRIO");
}
