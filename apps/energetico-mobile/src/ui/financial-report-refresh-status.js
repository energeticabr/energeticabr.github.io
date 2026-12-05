const states = {
  pending: { text:'ATUALIZAÇÃO EM ANDAMENTO', path:'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 11-2l3 4M18 17a7 7 0 0 1-11 2l-3-4' },
  waiting: { text:'AGUARDANDO NOVA TENTATIVA', path:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v5l3 2' },
  success: { text:'SUCESSO EM ATUALIZAR', path:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12l3 3 5-6' },
  error: { text:'ERRO AO ATUALIZAR', path:'M12 3 2 21h20L12 3Zm0 7v4m0 3h.01' },
  unknown: { text:'RESULTADO INDISPONÍVEL', path:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4 3c-.7.4-1 1-1 2m0 3h.01' },
};
const svgNamespace = 'http://www.w3.org/2000/svg';

export function createFinancialReportRefreshStatus(doc, {
  fiscal = false, errorText = states.error.text, successText = states.success.text, showLatestResult = false,
} = {}) {
  const element = doc.createElement('div');
  element.className = fiscal ? 'nfe-pair' : 'ddr-metric';
  element.dataset.reportRefreshStatus = '';
  element.dataset.reportScreenOnly = '';
  element.hidden = true;
  if (fiscal) {
    const term = doc.createElement('dt');
    term.className = 'financial-refresh-term';
    term.textContent = 'Status da atualização';
    element.append(term);
  }
  const value = doc.createElement(fiscal ? 'dd' : 'span');
  value.setAttribute('role', 'status');
  value.setAttribute('aria-atomic', 'true');
  const icon = doc.createElementNS(svgNamespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(svgNamespace, 'path');
  const label = doc.createElement('span');
  label.dataset.refreshStatusLabel = '';
  icon.append(path);
  value.append(icon, label);
  element.append(value);
  let sourceStatus, currentStatus, statusAt, latestAttemptFailed = false, awaitingRead = false;
  let sourceError = '', latestAttempt;

  function render() {
    const inProgress = currentStatus === 'pending' || currentStatus === 'waiting';
    let status = sourceError || (latestAttemptFailed && !inProgress) ? 'error' : currentStatus;
    if(showLatestResult&&!inProgress){
      if(latestAttempt&&latestAttempt.completedAt>(statusAt??-Infinity))status=latestAttempt.status==='succeeded'?'success':'error';
      status ||= 'unknown';
    }
    const text = status === 'error' ? [errorText, sourceError].filter(Boolean).join(' · ')
      : status === 'success' ? successText : states[status]?.text ?? '';
    if (element.dataset.reportRefreshStatus === (status || '') && label.textContent === text) return;
    element.dataset.reportRefreshStatus = status || '';
    element.hidden = !status;
    if (status) path.setAttribute('d', states[status].path);
    label.textContent = text;
  }

  function set(status, at = Date.now()) {
    currentStatus = status;
    statusAt = at;
    render();
  }

  render();

  return {
    element, set,
    setLatestAttempt({ status, completedAt }) {
      if(showLatestResult){
        if(!['succeeded','failed'].includes(status)||!Number.isFinite(completedAt)||completedAt<=(latestAttempt?.completedAt??-Infinity))return;
        latestAttempt={status,completedAt};
        render();
        return;
      }
      if (status === 'succeeded' && currentStatus === 'error' && completedAt > statusAt) currentStatus = null;
      latestAttemptFailed = status === 'failed';
      render();
    },
    beginRead() { awaitingRead = true; set('pending'); },
    observe(state, failedSources = '') {
      sourceError = failedSources;
      let next = state.refreshStatus;
      if (!('refreshStatus' in state)) {
        if (state.sourceRunning ?? state.running) next = 'pending';
        else if (sourceStatus === 'pending' || sourceStatus === 'waiting') {
          if (state.latest?.status === 'succeeded') next = 'success';
          else if (['failed', 'partial'].includes(state.latest?.status)) next = 'error';
        }
      }
      if (fiscal && next === 'pending' && state.latest?.status === 'waiting') next = 'waiting';
      if (!next || next === sourceStatus) {
        render();
        return;
      }
      const wasPending = sourceStatus === 'pending' || sourceStatus === 'waiting';
      sourceStatus = next;
      awaitingRead = next === 'success' && wasPending;
      const completedAt = Date.parse(state.latest?.completedUtc);
      set(awaitingRead ? 'pending' : next, Number.isFinite(completedAt) ? completedAt : undefined);
    },
    finishRead(ok) {
      if (!awaitingRead) return;
      awaitingRead = false;
      set(ok ? 'success' : 'error', showLatestResult ? statusAt : undefined);
    },
  };
}
