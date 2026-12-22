export class ApiUnavailableError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly isHtmlResponse: boolean;

  constructor(message: string, endpoint: string, status = 404, isHtmlResponse = true) {
    super(message);
    this.name = 'ApiUnavailableError';
    this.status = status;
    this.endpoint = endpoint;
    this.isHtmlResponse = isHtmlResponse;
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
      : '';
  return rawBase ? `${rawBase}${normalizedPath}` : normalizedPath;
}

export function resolveWsUrl(path = '/ws'): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
      : '';
  if (rawBase && /^https?:\/\//i.test(rawBase)) {
    const wsBase = rawBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsBase}${normalizedPath}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalizedPath}`;
}

function looksLikeHtml(text: string): boolean {
  const sample = text.trimStart().slice(0, 256).toLowerCase();
  return sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.startsWith('<head') || sample.startsWith('<body');
}

export async function parseJsonResponse<T = Record<string, unknown>>(
  res: Response,
  endpoint: string
): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();

  if (!rawText.trim()) {
    if (!res.ok) {
      throw new ApiUnavailableError(
        `Backend API request failed (HTTP ${res.status} with empty body).`,
        endpoint,
        res.status,
        false
      );
    }
    return {} as T;
  }

  if (contentType.includes('text/html') || looksLikeHtml(rawText)) {
    throw new ApiUnavailableError(
      `The server returned an HTML page (HTTP ${res.status}) instead of JSON for ${endpoint}. This static host does not run the Node backend API.`,
      endpoint,
      res.status,
      true
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ApiUnavailableError(
      `Invalid non-JSON response received from ${endpoint} (HTTP ${res.status}).`,
      endpoint,
      res.status,
      false
    );
  }

  if (!res.ok) {
    const errMessage =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed (HTTP ${res.status}).`;
    const err = new Error(errMessage) as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = parsed;
    throw err;
  }

  return parsed as T;
}

export async function safeFetchJson<T = Record<string, unknown>>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const url = resolveApiUrl(path);
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ApiUnavailableError(
      err instanceof Error ? err.message : 'Unable to reach studio API server.',
      path,
      0,
      false
    );
  }
  return parseJsonResponse<T>(res, path);
}
