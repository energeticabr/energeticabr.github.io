import { buildProvisionPerformance } from '../chat/provision-performance-model.js';
import { formatReportDate, formatReportMoney } from '../chat/contractor-report-model.js';
import { provisionDayOffset } from '../chat/pending-provision-dates.js';

const MODES = { overview: 'Visão geral', dda: 'DDAs a pagar', withoutDda: 'Provisões sem DDA' };
const HORIZONS = ['Restante desta semana', 'Próximos 30 dias', 'Próximos 60 dias', 'Próximos 90 dias'];
const PROVISION_SERIES = [
  { key: 'linked', label: 'Com DDA vinculado' },
  { key: 'unlinked', label: 'Sem DDA vinculado' },
];
const SINGLE_SERIES = [{ key: '', label: '' }];
const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const countFormatter = new Intl.NumberFormat('pt-BR');
const showMoney = amount => amount == null ? 'Incompleto' : formatReportMoney(amount);
const showDate = date => date ? formatReportDate(date) : 'Sem vencimento';
const showMonth = month => month ? monthFormatter.format(new Date(`${month}-01T12:00:00Z`)) : 'Sem vencimento';
const showWeek = start => `${formatReportDate(start).slice(0, 5)} a ${formatReportDate(provisionDayOffset(start, 6))}`;

export function createProvisionPerformanceView({ root, reportPanel, id, loadDdas }) {
  const doc = root.ownerDocument;
  function make(tag, className = '', text) {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, className = 'pr-performance-button') {
    const node = make('button', className, text);
    node.type = 'button';
    return node;
  }

  const backdrop = make('div', 'pr-performance-backdrop');
  backdrop.hidden = true;
  backdrop.dataset.reportScreenOnly = '';
  const dialog = make('section', 'pr-performance-dialog');
  dialog.id = id;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', `${id}-title`);
  const title = make('h2', '', 'Desempenho das provisões');
  title.id = `${id}-title`;
  const closeButton = button('Fechar');
  closeButton.setAttribute('aria-label', 'Fechar gráficos de provisões');
  const header = make('header', 'pr-performance-header');
  header.append(title, closeButton);
  const switcher = make('div', 'pr-performance-switcher');
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Visões dos gráficos');
  const buttons = Object.entries(MODES).map(([value, label]) => {
    const control = button(label);
    control.addEventListener('click', () => {
      if (mode === value) return;
      mode = value;
      render();
      scroll.scrollTop = 0;
    });
    switcher.append(control);
    return [value, control];
  });
  const scroll = make('div', 'pr-performance-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Indicadores e gráficos de provisões');
  dialog.append(header, switcher, scroll);
  backdrop.append(dialog);
  root.append(backdrop);

  let trigger, context, controller, result, mode;
  function card(label, value, detail, tone = '') {
    const node = make('div', 'pr-performance-metric');
    if (tone) node.dataset.tone = tone;
    node.append(make('span', '', label), make('strong', '', showMoney(value)), make('small', '', detail));
    return node;
  }

  function chart(titleText, groups, { label = key => key, metric = 'amount', series = SINGLE_SERIES, tone = 'total' } = {}) {
    const section = make('section', 'pr-performance-chart');
    section.append(make('h3', '', titleText));
    if (!groups.length) {
      section.append(make('p', 'pr-performance-note', 'Nenhum registro neste recorte.'));
      return section;
    }
    const read = (group, item) => item.key ? group[item.key] : group;
    const max = groups.reduce((highest, group) => Math.max(highest,
      ...series.map(item => Math.abs(read(group, item)[metric] ?? 0))), 1);
    const list = make('ul', 'pr-performance-bars');
    for (const group of groups) {
      const row = make('li');
      row.append(make('span', 'pr-performance-category', label(group.key)));
      for (const item of series) {
        const value = read(group, item);
        const numeric = value[metric];
        if (item.key && !value.count) continue;
        const line = make('div', 'pr-performance-line');
        const track = make('span', 'pr-performance-track');
        track.setAttribute('aria-hidden', 'true');
        const bar = make('span', 'pr-performance-bar');
        bar.dataset.tone = item.key || tone;
        bar.style.width = `${Math.abs(numeric ?? 0) / max * 100}%`;
        track.append(bar);
        const displayed = metric === 'count' ? countFormatter.format(numeric) : showMoney(numeric);
        const description = metric === 'amount' && !item.key
          ? `${displayed} · ${countFormatter.format(value.count)} ${value.count === 1 ? 'item' : 'itens'}` : displayed;
        const valueLabel = make('span', 'pr-performance-value');
        if (item.label) valueLabel.append(make('span', 'pr-performance-sr-only', `${item.label}: `));
        valueLabel.append(doc.createTextNode(description));
        line.append(track, valueLabel);
        row.append(line);
      }
      list.append(row);
    }
    section.append(list);
    return section;
  }

  function render() {
    for (const [value, control] of buttons) control.setAttribute('aria-pressed', String(mode === value));
    switcher.hidden = !result;
    if (!result) return;
    const current = result[mode];
    const metrics = make('div', 'pr-performance-metrics');
    const charts = make('div', 'pr-performance-charts');
    const amountDetail = count => `${countFormatter.format(count)} ${count === 1 ? 'registro' : 'registros'}`;
    if (mode === 'overview') {
      metrics.append(card('DDAs a pagar', result.dda.total.amount, amountDetail(result.dda.total.count), 'linked'),
        card('Provisões sem DDA', result.withoutDda.total.amount, amountDetail(result.withoutDda.total.count), 'unlinked'));
      if (current.uncoveredProvisions.count) {
        metrics.append(card('Parcelas sem cobertura do DDA', current.uncoveredProvisions.amount,
          amountDetail(current.uncoveredProvisions.count)));
      }
      const forecast = make('div', 'pr-performance-metrics pr-performance-horizons');
      forecast.append(...current.cards.map((group, index) => card(HORIZONS[index], group.amount, amountDetail(group.count))));
      const weekly = chart('Pagamentos previstos por semana · próximos 90 dias', current.weekly, { label: showWeek });
      weekly.classList.add('pr-performance-chart--wide');
      const legend = make('div', 'pr-performance-legend');
      for (const series of PROVISION_SERIES) {
        const entry = make('span', '', series.label);
        entry.dataset.tone = series.key;
        legend.append(entry);
      }
      const monthlyOptions = { label: showMonth, series: PROVISION_SERIES };
      charts.append(weekly, legend,
        chart('Valor provisionado por mês', result.monthly, monthlyOptions),
        chart('Quantidade de provisões por mês', result.monthly, { ...monthlyOptions, metric: 'count' }),
        chart('Provisões por filial', result.byBranch, { series: PROVISION_SERIES }));
      const note = make('p', 'pr-performance-note', 'A previsão soma DDAs em aberto ou agendados pelo valor nominal e provisões pendentes sem cobertura de boleto. As semanas vão de sábado a sexta e a previsão começa hoje.');
      scroll.replaceChildren(metrics, forecast, note, charts);
      if (current.unverifiedProvisions) {
        forecast.before(make('p', 'pr-performance-note pr-performance-note--attention',
          `Previsão parcial. ${amountDetail(current.unverifiedProvisions)} com cobertura do DDA a conferir.`));
      }
    } else {
      const isDda = mode === 'dda';
      const tone = isDda ? 'linked' : 'unlinked';
      metrics.append(card(isDda ? 'Total de DDAs a pagar' : 'Total provisionado sem DDA',
        current.total.amount, amountDetail(current.total.count), tone));
      charts.append(chart(isDda ? 'DDAs por dia de vencimento' : 'Provisões por dia de vencimento', current.byDue, { label: showDate, tone }),
        chart(isDda ? 'DDAs por razão social' : 'Provisões por fornecedor', current.bySupplier, { tone }));
      scroll.replaceChildren(metrics, charts);
      if (isDda) metrics.after(make('p', 'pr-performance-note', 'Valores nominais dos boletos em aberto e agendados na última consulta registrada.'));
    }
    const quality = [];
    if (current.missingDates) quality.push(`${amountDetail(current.missingDates)} sem vencimento`);
    if (current.total.missingAmounts) quality.push(`${amountDetail(current.total.missingAmounts)} sem valor confirmado`);
    if (quality.length) scroll.append(make('p', 'pr-performance-note', `${quality.join(' · ')}.`));
  }

  async function load() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    result = null;
    switcher.hidden = true;
    const status = make('p', 'pr-performance-note', 'Consultando DDAs no SharePoint…');
    status.setAttribute('role', 'status');
    scroll.replaceChildren(status);
    try {
      const ddas = await loadDdas({ signal });
      if (signal.aborted) return;
      result = buildProvisionPerformance({ ...context, ddas });
      render();
    } catch {
      if (signal.aborted) return;
      status.textContent = 'Não foi possível consultar os DDAs e verificar os vínculos das provisões.';
      const retry = button('Tentar novamente');
      retry.addEventListener('click', () => { closeButton.focus(); void load(); });
      scroll.append(retry);
    }
  }

  function close({ restoreFocus = true } = {}) {
    if (backdrop.hidden) return;
    controller?.abort();
    backdrop.hidden = true;
    reportPanel.inert = false;
    if (restoreFocus) (trigger?.isConnected ? trigger : reportPanel).focus({ preventScroll: true });
    trigger = context = result = null;
    scroll.replaceChildren();
  }

  closeButton.addEventListener('click', () => close());
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  return {
    dialog,
    get isOpen() { return !backdrop.hidden; },
    open(button, input) {
      if (!backdrop.hidden) return;
      trigger = button;
      context = input;
      mode = 'overview';
      backdrop.hidden = false;
      reportPanel.inert = true;
      closeButton.focus({ preventScroll: true });
      scroll.scrollTop = 0;
      void load();
    },
    close,
  };
}
