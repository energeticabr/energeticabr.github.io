import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 8 });
const money = amount => currency.format(amount).replace(/\s/g, " ");
const dateLabel = date => date.split("-").reverse().join("/");
const ink = rgb(0.08, 0.17, 0.22);
const brand = rgb(0.03, 0.32, 0.39);
const light = rgb(0.93, 0.96, 0.97);
const rule = rgb(0.67, 0.75, 0.78);

function displayText(value, font) {
  return [...String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim()].map(character => {
    try { font.encodeText(character); return character; }
    catch { return "?"; }
  }).join("");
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
    const height = singleCopy ? Math.max(310, 257 + (payslip.lines?.length ?? 0) * 17) : 842;
    drawHoleritePage(document.addPage([595, height]), payslip, { regular, bold, logo, logoSize, singleCopy });
    onPage?.(index + 1);
  }
  return document.save();
}

function drawHoleritePage(page, { supplier, date, week, lines = [], total, blank }, { regular, bold, logo, logoSize, singleCopy }) {
  const margin = 30;
  const right = 565;
  function text(value, x, y, { size = 10, width, font = regular, color = ink } = {}) {
    let label = displayText(value, font);
    while (width && font.widthOfTextAtSize(label, size) > width && size > 7) size -= 0.5;
    if (width && font.widthOfTextAtSize(label, size) > width) {
      while (label && font.widthOfTextAtSize(label + "…", size) > width) label = label.slice(0, -1);
      label += "…";
    }
    page.drawText(label, { x, y, size, font, color });
  }
  function line(x1, x2, y, color = rule) {
    page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.6, color });
  }
  function copy(top, caption, signature = top - 348) {
    page.drawImage(logo, { x: margin, y: top + 6 - logoSize.height / 2, ...logoSize });
    text("HOLERITE SEMANAL", margin + 101, top, { size: 18, font: bold, color: brand });
    text(caption, 382, top + 2, { width: 183, font: bold, size: 9 });
    text(supplier.label, margin, top - 23, { font: bold, size: 13, width: right - margin });
    text(supplier.branch, margin, top - 38, { width: right - margin, size: 9 });
    const dates = top - 53;
    if (blank) {
      text("Semana", margin, dates, { size: 9 });
      line(67, 145, dates - 2);
      text("a", 150, dates, { size: 9 });
      line(160, 238, dates - 2);
      text("Data da folha", 382, dates, { size: 9 });
      line(443, right, dates - 2);
    } else {
      text("Semana " + dateLabel(week.start) + " a " + dateLabel(week.end), margin, dates, { size: 9 });
      text("Data da folha  " + dateLabel(date), 382, dates, { size: 9 });
    }

    const columns = [37, 195, 245, 333, 421];
    const widths = [151, 44, 81, 81, 137];
    const head = top - 76;
    page.drawRectangle({ x: margin, y: head - 6, width: right - margin, height: 19, color: light });
    ["Rubrica", "Qtd.", "Valor unitário", "Subtotal", "Forma de pgto."].forEach((label, index) =>
      text(label, columns[index], head, { font: bold, size: 9 }));
    lines.forEach((entry, row) => {
      const y = head - 21 - row * 17;
      const cells = [entry.label, quantity.format(entry.quantity), money(entry.unitValue),
        money(entry.total), entry.formaPgto || "—"];
      cells.forEach((value, index) => text(value, columns[index], y,
        { size: 9, width: index === 0 && entry.freight ? 78 : widths[index] }));
      if (entry.freight) text("Frete " + money(entry.freight), columns[0] + 83, y, { size: 8, width: 68 });
      line(margin, right, y - 5);
    });
    if (blank) {
      const rowCount = 8, spacing = 23;
      const tableBottom = head - 6 - rowCount * spacing;
      for (let row = 0; row <= rowCount; row++) line(margin, right, head - 6 - row * spacing);
      for (const x of [margin, ...columns.slice(1).map(column => column - 7), right]) {
        page.drawLine({ start: { x, y: head - 6 }, end: { x, y: tableBottom }, thickness: 0.6, color: rule });
      }
      text("Total", margin, tableBottom - 24, { size: 11, font: bold });
      line(65, 174, tableBottom - 25);
    } else {
      const totals = head - 22 - lines.length * 17;
      text("Total  " + money(total), margin, totals, { size: 11, font: bold, width: 174 });
    }

    line(margin, 271, signature, ink);
    line(323, right, signature, ink);
    text("Assinatura do responsável pela empresa", margin, signature - 14, { size: 9 });
    text("Assinatura do funcionário", 323, signature - 14, { size: 9 });
  }
  if (singleCopy) {
    copy(page.getHeight() - 40, "VIA ÚNICA", 55);
    return;
  }
  copy(802, "1ª VIA — EMPRESA");
  page.drawLine({ start: { x: margin, y: 421 }, end: { x: right, y: 421 }, thickness: 0.7, dashArray: [4, 4], color: rule });
  copy(396, "2ª VIA — FUNCIONÁRIO");
}
