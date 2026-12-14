'use client';

import { enqueueSyncMutation } from '@/lib/offline/indexeddb';
import { useAppStore } from '@/stores/app-store';

export interface ApiCallResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: string;
  queuedOffline?: boolean;
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<ApiCallResult<T>> {
  const { timeoutMs = 15000, signal: externalSignal, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer =
    timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        'X-Requested-With': 'ASIK-Client',
        ...(fetchOptions.body && !(fetchOptions.body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...(fetchOptions.headers || {}),
      },
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.ok === false) {
      return {
        ok: false,
        error: json.error || `Request failed (${res.status})`,
        code: json.code,
      };
    }
    return { ok: true, data: json.data as T };
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Executes a state-changing request with explicit save-status tracking and
 * IndexedDB queuing when the network drops unexpectedly.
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
  } catch {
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
        queuedOffline: true,
        error: 'Connection unavailable. Change saved to offline queue and will sync when online.',
      };
    }

    store.setSyncStatus('save_failed');
    return {
      ok: false,
      error: 'Network connection lost. Unsaved input has been preserved.',
    };
  }
}

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';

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

    // Check magic bytes & reject accidental HTML/JSON payloads even with wrong Content-Type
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
      // XLSX is an Open XML ZIP package starting with 'PK' (0x50, 0x4B)
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return {
          ok: false,
          error:
            'Downloaded file is not a valid XLSX Open XML workbook (missing PK signature).',
        };
      }
    } else {
      // PDF starts with '%PDF'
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

    // Parse filename from Content-Disposition if available
    const cd = res.headers.get('content-disposition') || '';
    let fileName = params.fallbackFileName;
    const utf8Match = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const asciiMatch = cd.match(/filename="([^"]+)"/i);
    if (utf8Match?.[1]) {
      try {
        fileName = decodeURIComponent(utf8Match[1]);
      } catch {
        fileName = params.fallbackFileName;
      }
    } else if (asciiMatch?.[1]) {
      fileName = asciiMatch[1];
    }

    const blob = new Blob([bytes], { type: expectedMime });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);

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
