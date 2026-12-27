function cells(line) {
  const row = line.trim();
  const values = [];
  let start = 0;
  for (const { 0: delimiter, index } of row.matchAll(/\\\||\|/g)) {
    if (delimiter !== '|') continue;
    if (index > 0) values.push(row.slice(start, index));
    start = index + 1;
  }
  if (!start) return [];
  if (start < row.length) values.push(row.slice(start));
  return values.map(cell => cell.trim().replace(/\\\|/g, '|').replace(/<br\s*\/?\s*>/gi, '\n'));
}

export function tableSections(answer) {
  const sections = [];
  const lines = answer.split(/\r?\n/);
  let prose = [];
  function flushProse() {
    const text = prose.join('\n').trim();
    if (text) sections.push({ text });
    prose = [];
  }

  for (let index = 0; index < lines.length; index++) {
    const headers = cells(lines[index]);
    const separator = cells(lines[index + 1] ?? '');
    if (!headers.length || separator.length !== headers.length || !separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
      prose.push(lines[index]);
      continue;
    }
    const rows = [];
    let next = index + 2;
    for (; next < lines.length; next++) {
      const row = cells(lines[next]);
      if (row.length !== headers.length) break;
      rows.push(row);
    }
    if (!rows.length) {
      prose.push(lines[index]);
      continue;
    }
    flushProse();
    sections.push({ headers, rows });
    index = next - 1;
  }
  flushProse();
  return sections;
}

const padding = 14;
const lineHeight = 30;
const bodyFont = '22px sans-serif';
const headerFont = 'bold 22px sans-serif';
const linesPerPage = 38;

function wrap(text, context, width) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? line + ' ' + word : word;
      if (context.measureText(candidate).width <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (line && context.measureText(line + character).width > width) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function* tableImages({ headers, rows }) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (headers.length > 32) throw new Error('Tabela larga demais para uma imagem.');
  const maxWidth = Math.min(340, Math.floor(2020 / headers.length));
  context.font = headerFont;
  const widths = headers.map(header => Math.min(maxWidth, Math.max(90, Math.ceil(context.measureText(header).width + 2 * padding))));
  context.font = bodyFont;
  for (const row of rows) {
    row.forEach((cell, index) => {
      if (widths[index] >= maxWidth) return;
      widths[index] = Math.min(maxWidth, Math.max(widths[index], Math.ceil(context.measureText(cell).width + 2 * padding)));
    });
  }

  const wrapRow = (row, font) => {
    context.font = font;
    return row.map((cell, index) => wrap(cell, context, widths[index] - 2 * padding));
  };
  const header = wrapRow(headers, headerFont);
  const rowHeight = cells => Math.max(...cells.map(cell => cell.length)) * lineHeight + 2 * padding;
  const width = widths.reduce((sum, cellWidth) => sum + cellWidth, 0);
  const headerHeight = rowHeight(header);
  const pageHeight = linesPerPage * lineHeight;
  let page = [];
  let height = 0;

  function renderPage() {
    canvas.width = width + 2;
    canvas.height = headerHeight + height + 2;
    let y = 1;
    [header, ...page].forEach((row, rowIndex) => {
      const cellHeight = rowHeight(row);
      let x = 1;
      context.font = rowIndex === 0 ? headerFont : bodyFont;
      row.forEach((cell, index) => {
        const cellWidth = widths[index];
        context.fillStyle = rowIndex === 0 ? '#075465' : rowIndex % 2 ? '#ffffff' : '#f0f6f6';
        context.fillRect(x, y, cellWidth, cellHeight);
        context.strokeStyle = '#73949a';
        context.lineWidth = 2;
        context.strokeRect(x, y, cellWidth, cellHeight);
        context.fillStyle = rowIndex === 0 ? '#ffffff' : '#102f39';
        cell.forEach((line, lineIndex) => {
          context.fillText(line, x + padding, y + padding + 23 + lineIndex * lineHeight);
        });
        x += cellWidth;
      });
      y += cellHeight;
    });
    return canvas.toDataURL('image/png');
  }

  for (const row of rows) {
    const wrapped = wrapRow(row, bodyFont);
    const lineCount = Math.max(...wrapped.map(cell => cell.length));
    for (let start = 0; start < lineCount; start += linesPerPage - 1) {
      const part = wrapped.map(cell => cell.slice(start, start + linesPerPage - 1));
      const size = rowHeight(part);
      if (page.length && height + size > pageHeight) {
        yield renderPage();
        page = [];
        height = 0;
      }
      page.push(part);
      height += size;
    }
  }
  if (page.length) yield renderPage();
}
