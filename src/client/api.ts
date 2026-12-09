import type { ApiResponse, ApiErrorPayload } from '../lib/errors/catalog.ts';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ClientApiError extends Error {
  readonly payload: ApiErrorPayload & { currentRecord?: unknown };
  constructor(payload: ApiErrorPayload & { currentRecord?: unknown }) {
    super(payload.message);
    this.payload = payload;
  }
}

export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const json = (await res.json()) as ApiResponse<T>;
  if (!json.ok) {
    throw new ClientApiError(json.error as ApiErrorPayload & { currentRecord?: unknown });
  }
  return json.data;
}

export function downloadBase64File(fileName: string, base64: string, mimeType?: string) {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const inferred = fileName.endsWith('.zip')
    ? 'application/zip'
    : fileName.endsWith('.csv')
    ? 'text/csv;charset=utf-8'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const blob = new Blob([new Uint8Array(byteNumbers)], {
    type: mimeType ?? inferred,
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
