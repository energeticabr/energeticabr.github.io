import { stringifyJsonWithPlainNumbers } from "./json-with-plain-numbers.js";
import { notifyDataMutation } from './data-mutations.js';

const GRAPH_ROOT = "https://graph.microsoft.com/v1.0";
const DEFAULT_SCOPES = Object.freeze(["Sites.Read.All"]);

export class GraphRequestError extends Error {
  constructor({ status = 0, code = "graph_request_failed", message = "Falha ao consultar o Microsoft Graph.", retryAfter } = {}) {
    super(message);
    this.name = "GraphRequestError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function graphUrl(path) {
  const value = String(path);
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
    const url = new URL(value);
    const isGraphV1 = url.protocol === "https:"
      && url.hostname === "graph.microsoft.com"
      && !url.port
      && !url.username
      && !url.password
      && url.pathname.startsWith("/v1.0/");
    if (!isGraphV1) {
      throw new TypeError("O caminho absoluto deve permanecer no Microsoft Graph v1.0.");
    }
    return url.toString();
  }
  return `${GRAPH_ROOT}${value.startsWith("/") ? value : `/${value}`}`;
}

function parseRetryAfter(value) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;

  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt) ? undefined : Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
}

async function readJson(response) {
  if (response.status === 204 || response.status === 202) return undefined;
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function toGraphError(response, payload) {
  const graphError = payload?.error || {};
  return new GraphRequestError({
    status: response.status,
    code: graphError.code || `http_${response.status}`,
    message: graphError.message || response.statusText || `A requisicao Microsoft Graph falhou (${response.status}).`,
    retryAfter: parseRetryAfter(response.headers?.get?.("retry-after")),
  });
}

function normalizeRequest(options) {
  const method = options.method || "GET";
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && body !== null && typeof body !== "string") {
    headers["Content-Type"] ||= "application/json";
    body = stringifyJsonWithPlainNumbers(body);
  }
  return { method, headers, body };
}

function wait(milliseconds) {
  return new Promise(resolve => globalThis.setTimeout(resolve, milliseconds));
}

function abortedRequestError() {
  return new GraphRequestError({
    code: "request_aborted",
    message: "A requisição Microsoft Graph foi cancelada.",
  });
}

function waitForRetry(sleep, milliseconds, signal) {
  if (!signal) return sleep(milliseconds);
  if (signal.aborted) return Promise.reject(abortedRequestError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = callback => value => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      callback(value);
    };
    const onAbort = () => finish(reject)(abortedRequestError());
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve()
      .then(() => sleep(milliseconds))
      .then(finish(resolve), finish(reject));
  });
}

export function createGraphClient(tokenProvider, environment = {}) {
  const fetchRequest = environment.fetch || globalThis.fetch;
  const sleep = environment.sleep || wait;
  const timeoutMs = environment.timeoutMs || 15000;

  if (typeof tokenProvider !== "function") {
    throw new TypeError("O provedor de token Microsoft Graph deve ser uma funcao.");
  }
  if (typeof fetchRequest !== "function") {
    throw new TypeError("Fetch nao esta disponivel para o cliente Microsoft Graph.");
  }

  async function request(path, options = {}) {
    const url = graphUrl(path);
    const scopes = options.scopes || DEFAULT_SCOPES;
    if (options.signal?.aborted) throw abortedRequestError();
    let token = await tokenProvider(scopes, { signal: options.signal });
    if (!token) {
      throw new GraphRequestError({
        status: 401,
        code: "token_unavailable",
        message: "Nao foi possivel obter um token Microsoft Graph para o usuario conectado.",
      });
    }

    const { method, headers, body } = normalizeRequest(options);

    let throttled = false;
    let refreshed = false;
    while (true) {
      if (options.signal?.aborted) throw abortedRequestError();
      const controller = new AbortController();
      let timedOut = false;
      let credentialRejection;
      const timeout = globalThis.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      let removeAbortListener;

      if (options.signal) {
        const abort = () => controller.abort(options.signal.reason);
        if (options.signal.aborted) abort();
        else {
          options.signal.addEventListener("abort", abort, { once: true });
          removeAbortListener = () => options.signal.removeEventListener("abort", abort);
        }
      }

      try {
        const response = await fetchRequest(url, {
          method,
          headers: { ...headers, Authorization: `Bearer ${token}` },
          body,
          signal: controller.signal,
        });
        const payload = await readJson(response);
        if (response.ok) return payload;

        const error = toGraphError(response, payload);
        if (error.status === 401 && !refreshed && /^(?:InvalidAuthenticationToken|invalid_token)$/i.test(error.code)) {
          credentialRejection = error;
        } else if (error.status === 429 && !throttled) {
          throttled = true;
          await waitForRetry(sleep, (error.retryAfter || 0) * 1000, options.signal);
          continue;
        } else throw error;
      } catch (error) {
        if (error instanceof GraphRequestError) throw error;
        if (options.signal?.aborted) throw abortedRequestError();
        throw new GraphRequestError({
          code: timedOut ? "request_timeout" : "network_error",
          message: timedOut
            ? "A requisicao Microsoft Graph excedeu o tempo limite."
            : error?.message || "Falha de rede ao consultar o Microsoft Graph.",
        });
      } finally {
        globalThis.clearTimeout(timeout);
        removeAbortListener?.();
      }

      if (credentialRejection) {
        refreshed = true;
        const renewedToken = await tokenProvider(scopes, { signal: options.signal, forceRefresh: true });
        if (options.signal?.aborted) throw abortedRequestError();
        if (!renewedToken) {
          throw new GraphRequestError({
            status: 401,
            code: "token_unavailable",
            message: "Nao foi possivel obter um token Microsoft Graph para o usuario conectado.",
          });
        }
        if (renewedToken === token) throw credentialRejection;
        token = renewedToken;
      }
    }
  }

  return Object.freeze({ async request(path, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    let mutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (new URL(graphUrl(path)).pathname.replace(/\/$/, '').endsWith('/$batch')) {
      let body = options.body;
      try { if (typeof body === 'string') body = JSON.parse(body); } catch { /* unknown write batch */ }
      if (Array.isArray(body?.requests)) {
        mutation = body.requests.some(item => !['GET', 'HEAD', 'OPTIONS'].includes(String(item?.method || 'GET').toUpperCase()));
      }
    }
    if (!mutation) return request(path, options);
    notifyDataMutation();
    try { return await request(path, options); }
    finally { notifyDataMutation(); }
  } });
}
