const MAX_AGE = 2 * 60 * 1000;

export function redactDiagnostic(value, limit = 1000) {
  return String(value ?? '')
    .replace(/https?:\/\/[^\s<>"']+/gi, url => {
      try { const parsed = new URL(url); return `${parsed.origin}${parsed.pathname}`; }
      catch { return '[URL omitida]'; }
    })
    .replace(/\bBearer\s+\S+/gi, 'Bearer [omitido]')
    .replace(/\b(?:password|senha|authorization|access[_-]?token|refresh[_-]?token|api[_-]?key|secret)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '[credencial omitida]')
    .replace(/\b(?:sk-[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[credencial omitida]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[e-mail omitido]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[documento omitido]')
    .trim().slice(0, limit);
}

export function diagnosticStack(error) {
  if (!error || typeof error !== 'object') return '';
  return redactDiagnostic([error.code && `Código: ${error.code}`, error.status && `HTTP: ${error.status}`,
    error.stack].filter(Boolean).join('\n'), 1800);
}

export function createCodexErrorDiagnostics() {
  let entries = [];
  let errors = [];
  return {
    record({ url, options = {}, error, at = Date.now() }) {
      if (error?.name === 'AbortError') return;
      let endpoint = '', action = '', requestId = '';
      try { endpoint = new URL(url).pathname; } catch { /* no URL */ }
      if (typeof options.body === 'string') {
        try {
          const body = JSON.parse(options.body);
          action = [body.action, body.operation].filter(value => typeof value === 'string').join(' / ');
          requestId = [body.requestId, body.messageId, body.progressRequestId].find(value => typeof value === 'string') || '';
        } catch { /* non-JSON body */ }
      }
      if (action.startsWith('codex_')) return;
      entries = [...entries.filter(item => at - item.at < MAX_AGE), {
        at, endpoint: redactDiagnostic(endpoint, 180), action: redactDiagnostic(action, 100),
        requestId: redactDiagnostic(requestId, 100), method: redactDiagnostic(options.method || 'GET', 12),
        status: Number(error?.status) || 0, code: redactDiagnostic(error?.code, 100),
        message: redactDiagnostic(error?.message, 500),
      }].slice(-8);
    },
    recent(at = Date.now(), since = at - MAX_AGE) {
      return entries.filter(item => item.at >= since && item.at <= at && at - item.at < MAX_AGE).map(item => ({ ...item }));
    },
    recordError(error, message = error?.message) {
      const at = Date.now();
      errors = [...errors.filter(item => at - item.at < MAX_AGE), {
        at, message: redactDiagnostic(message, 1600), stack: diagnosticStack(error),
      }].slice(-8);
    },
    stackFor(message, now = Date.now()) {
      return [...errors].reverse().find(item => item.message === message && now - item.at < MAX_AGE)?.stack || '';
    },
    clear() { entries = []; errors = []; },
  };
}
