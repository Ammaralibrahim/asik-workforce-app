export interface OperationResultItem {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'fail';
  code?: string;
  message?: string;
}

export interface OperationResult {
  status: 'success' | 'partial' | 'failed';
  summary: { ok: number; warn: number; fail: number };
  items: OperationResultItem[];
  undoToken?: string;
}

export function buildOperationResult(
  items: OperationResultItem[],
  undoToken?: string
): OperationResult {
  const ok = items.filter((i) => i.status === 'ok').length;
  const warn = items.filter((i) => i.status === 'warn').length;
  const fail = items.filter((i) => i.status === 'fail').length;
  const status: OperationResult['status'] =
    fail === 0 ? 'success' : ok > 0 || warn > 0 ? 'partial' : 'failed';

  return {
    status,
    summary: { ok, warn, fail },
    items,
    undoToken,
  };
}
