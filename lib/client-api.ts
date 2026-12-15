'use client';

import { enqueueSyncMutation } from '@/lib/offline/indexeddb';
import { useAppStore } from '@/stores/app-store';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isValidationError(): boolean {
    return this.status === 400 || this.status === 422;
  }

  get isRateLimited(): boolean {
    return this.status === 429;
  }

  get isServerError(): boolean {
    return this.status >= 500;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }

  get isTimeout(): boolean {
    return this.code === 'REQUEST_TIMEOUT';
  }

  isRetryable(): boolean {
    return (
      this.status === 0 ||
      this.status === 408 ||
      this.status === 429 ||
      this.status >= 500
    );
  }
}

export interface ApiCallResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  code?: string;
  queuedOffline?: boolean;
}

export function throwApiError(
  res: { status?: number; error?: string; code?: string },
  fallbackMessage: string
): never {
  throw new ApiError(
    res.error || fallbackMessage,
    typeof res.status === 'number' ? res.status : 500,
    res.code
  );
}

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  if (error instanceof ApiError) {
    return error.isRetryable();
  }
  return true;
}

export function classifyErrorPresentation(
  error: unknown,
  fallbackTitle: string,
  fallbackMessage: string
): {
  title: string;
  message: string;
  variant: 'auth' | 'forbidden' | 'network' | 'default';
} {
  if (error instanceof ApiError) {
    if (error.isUnauthorized) {
      return {
        title: 'Session verification required',
        message:
          error.message ||
          'Your session has expired or could not be verified. Please sign in again.',
        variant: 'auth',
      };
    }
    if (error.isForbidden) {
      return {
        title: 'Access denied',
        message:
          error.message ||
          'Your account lacks permission to view these records.',
        variant: 'forbidden',
      };
    }
    if (error.isNotFound) {
      return {
        title: 'Record not found',
        message: error.message || 'The requested resource could not be found.',
        variant: 'default',
      };
    }
    if (error.isRateLimited) {
      return {
        title: 'Too many requests',
        message: error.message || 'Please wait a moment before retrying.',
        variant: 'default',
      };
    }
    if (error.isServerError) {
      return {
        title: 'Server temporarily unavailable',
        message:
          error.message ||
          'The server encountered an error while loading records. Please retry.',
        variant: 'default',
      };
    }
    if (error.isNetworkError) {
      return {
        title: error.isTimeout ? 'Request timed out' : 'Connection error',
        message:
          error.message ||
          'Unable to reach the server. Check your network connection and retry.',
        variant: 'network',
      };
    }
  }

  return {
    title: fallbackTitle,
    message:
      error instanceof Error && error.message
        ? error.message
        : fallbackMessage,
    variant: 'default',
  };
}

type AuthUnauthorizedListener = (detail: {
  url: string;
  status: number;
  code?: string;
}) => void;

const unauthorizedListeners = new Set<AuthUnauthorizedListener>();

export function subscribeAuthUnauthorized(
  listener: AuthUnauthorizedListener
): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function isAuthLifecycleUrl(url: string): boolean {
  return (
    url.startsWith('/api/auth/login') ||
    url.startsWith('/api/auth/setup') ||
    url.startsWith('/api/auth/logout') ||
    url.startsWith('/api/auth/session')
  );
}

export function emitAuthUnauthorized(detail: {
  url: string;
  status: number;
  code?: string;
}): void {
  if (detail.status !== 401 || isAuthLifecycleUrl(detail.url)) {
    return;
  }
  for (const listener of unauthorizedListeners) {
    try {
      listener(detail);
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<ApiCallResult<T>> {
  const { timeoutMs = 15000, signal: externalSignal, ...fetchOptions } = options;
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      credentials: fetchOptions.credentials ?? 'include',
      cache: fetchOptions.cache ?? 'no-store',
      signal: controller.signal,
      headers: {
        'X-Requested-With': 'ASIK-Client',
        ...(fetchOptions.body && !(fetchOptions.body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...(fetchOptions.headers || {}),
      },
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      const htmlText = await res.text().catch(() => '');
      const isCookieGate =
        htmlText.includes('Action required to load your app') ||
        htmlText.includes('security cookie');
      const status = res.status === 401 || isCookieGate ? 401 : res.status || 502;
      const error = isCookieGate
        ? 'Browser cookie verification intercepted the request. Please reload or sign in again.'
        : `Unexpected HTML response received (HTTP ${res.status}).`;
      const code = isCookieGate ? 'COOKIE_INTERSTITIAL' : 'UNEXPECTED_HTML_RESPONSE';
      if (status === 401) {
        emitAuthUnauthorized({ url, status, code });
      }
      return { ok: false, status, error, code };
    }

    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      data?: T;
      error?: string;
      code?: string;
    };

    if (!res.ok || json.ok === false) {
      const status = res.status || 500;
      if (status === 401) {
        emitAuthUnauthorized({ url, status, code: json.code });
      }
      return {
        ok: false,
        status,
        error: json.error || `Request failed (HTTP ${status})`,
        code: json.code,
      };
    }

    return { ok: true, status: res.status, data: json.data as T };
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        'Server request timed out. Please check your connection and retry.',
        0,
        'REQUEST_TIMEOUT'
      );
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      err instanceof Error && err.message
        ? `Network error: ${err.message}`
        : 'Network connection unavailable.',
      0,
      'NETWORK_ERROR'
    );
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Executes a state-changing request with explicit save-status tracking and
 * IndexedDB queuing only when the network genuinely drops (never for 4xx/auth errors).
 */
export async function resilientMutate<T>(params: {
  endpoint: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body: Record<string, unknown>;
  entityLabel: string;
  operationalDate: string;
  baseVersion?: number;
  allowOfflineQueue?: boolean;
}): Promise<ApiCallResult<T>> {
  const store = useAppStore.getState();
  store.setSyncStatus('saving');

  try {
    const result = await apiFetch<T>(params.endpoint, {
      method: params.method,
      body: JSON.stringify(params.body),
    });

    if (result.ok) {
      store.setSyncStatus('saved');
      return result;
    }

    if (result.code === 'SYNC_CONFLICT') {
      store.setSyncStatus('sync_conflict');
    } else {
      store.setSyncStatus('save_failed');
    }
    return result;
  } catch (err) {
    if (params.allowOfflineQueue) {
      await enqueueSyncMutation({
        id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        endpoint: params.endpoint,
        method: params.method,
        body: params.body,
        entityLabel: params.entityLabel,
        operationalDate: params.operationalDate,
        baseVersion: params.baseVersion,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      await store.refreshQueue();
      store.setSyncStatus('sync_pending');
      return {
        ok: false,
        status: 0,
        code: 'QUEUED_OFFLINE',
        queuedOffline: true,
        error: 'Connection unavailable. Change saved to offline queue and will sync when online.',
      };
    }

    store.setSyncStatus('save_failed');
    return {
      ok: false,
      status: 0,
      code: err instanceof ApiError ? err.code : 'NETWORK_ERROR',
      error:
        err instanceof Error && err.message
          ? err.message
          : 'Network connection lost. Unsaved input has been preserved.',
    };
  }
}

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

function parseFilenameFromHeader(cd: string | null, fallbackFileName: string): string {
  if (!cd) return fallbackFileName;
  const utf8Match = cd.match(/filename\*=UTF-8''([^;]+)/i);
  const asciiMatch = cd.match(/filename="([^"]+)"/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return fallbackFileName;
    }
  }
  if (asciiMatch?.[1]) {
    return asciiMatch[1];
  }
  return fallbackFileName;
}

/**
 * Fetches an authenticated file export (XLSX, CSV, JSON, PDF) via credentials: 'include' fetch()
 * so session cookies, CSRF headers, and error responses are properly handled.
 */
export async function downloadAuthenticatedFile(params: {
  url: string;
  fallbackFileName: string;
  acceptMime?: string;
}): Promise<{ ok: true; fileName: string; byteLength: number } | { ok: false; error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  try {
    const res = await fetch(params.url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'X-Requested-With': 'ASIK-Client',
        ...(params.acceptMime ? { Accept: params.acceptMime } : {}),
      },
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
      if (res.status === 401) {
        emitAuthUnauthorized({ url: params.url, status: 401, code: 'UNAUTHORIZED' });
      }
      if (contentType.includes('application/json')) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          error: json.error || `Export failed (HTTP ${res.status}).`,
        };
      }
      return { ok: false, error: `Export failed (HTTP ${res.status}).` };
    }

    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      return {
        ok: false,
        error:
          'Server returned an HTML page instead of the requested export file. Please refresh or sign in again.',
      };
    }

    const blob = await res.blob();
    const fileName = parseFilenameFromHeader(
      res.headers.get('content-disposition'),
      params.fallbackFileName
    );
    triggerBlobDownload(blob, fileName);
    return { ok: true, fileName, byteLength: blob.size };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Export timed out. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Network error while downloading file.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a generated report binary over authenticated fetch() (never raw <a href> navigation),
 * verifies response status, Content-Type, and file signature (PK for XLSX, %PDF for PDF),
 * and rejects any HTML security interstitial or JSON error before triggering browser save.
 */
export async function downloadReportFile(params: {
  url: string;
  format: 'xlsx' | 'pdf';
  fallbackFileName: string;
}): Promise<{ ok: true; fileName: string; byteLength: number } | { ok: false; error: string }> {
  const expectedMime = params.format === 'xlsx' ? XLSX_MIME : PDF_MIME;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  try {
    const res = await fetch(params.url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'X-Requested-With': 'ASIK-Client',
        Accept: expectedMime,
      },
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
      if (res.status === 401) {
        emitAuthUnauthorized({ url: params.url, status: 401, code: 'UNAUTHORIZED' });
      }
      if (contentType.includes('application/json')) {
        const json = await res.json().catch(() => ({}));
        return {
          ok: false,
          error:
            (json as { error?: string }).error ||
            `Download failed with HTTP ${res.status}.`,
        };
      }
      const errText = await res.text().catch(() => '');
      if (
        errText.includes('Action required to load your app') ||
        errText.includes('blocking a required security cookie')
      ) {
        return {
          ok: false,
          error:
            'Browser blocked the session cookie on download. Please refresh or sign in again before exporting.',
        };
      }
      return {
        ok: false,
        error: `Report download failed (HTTP ${res.status}).`,
      };
    }

    if (
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml')
    ) {
      const htmlSnippet = await res.text().catch(() => '');
      if (
        htmlSnippet.includes('Action required to load your app') ||
        htmlSnippet.includes('security cookie')
      ) {
        return {
          ok: false,
          error:
            'Download intercepted by an authentication/cookie interstitial page instead of an Excel file. Please grant cookie access or reopen the app in a new window and retry.',
        };
      }
      return {
        ok: false,
        error:
          'Server returned an HTML page instead of a valid report file. Download aborted to prevent file corruption.',
      };
    }

    if (contentType.includes('application/json')) {
      const json = await res.json().catch(() => ({}));
      return {
        ok: false,
        error:
          (json as { error?: string }).error ||
          'Server returned JSON instead of a binary report file.',
      };
    }

    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength < 100) {
      return {
        ok: false,
        error: 'Downloaded report file is empty or incomplete.',
      };
    }

    const headText = new TextDecoder().decode(bytes.slice(0, 64)).trimStart();
    if (
      headText.startsWith('<!DOCTYPE') ||
      headText.startsWith('<html') ||
      headText.startsWith('{')
    ) {
      return {
        ok: false,
        error:
          'Received invalid HTML/JSON content instead of a genuine report document. Download aborted.',
      };
    }

    if (params.format === 'xlsx') {
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return {
          ok: false,
          error:
            'Downloaded file is not a valid XLSX Open XML workbook (missing PK signature).',
        };
      }
    } else {
      if (
        bytes[0] !== 0x25 ||
        bytes[1] !== 0x50 ||
        bytes[2] !== 0x44 ||
        bytes[3] !== 0x46
      ) {
        return {
          ok: false,
          error: 'Downloaded file is not a valid PDF document.',
        };
      }
    }

    const fileName = parseFilenameFromHeader(
      res.headers.get('content-disposition'),
      params.fallbackFileName
    );
    const blob = new Blob([bytes], { type: expectedMime });
    triggerBlobDownload(blob, fileName);

    return { ok: true, fileName, byteLength: bytes.byteLength };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Report download timed out. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Network error while downloading report.',
    };
  } finally {
    clearTimeout(timer);
  }
}
