import React from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Info,
  Wrench,
  PauseCircle,
  Copy,
  HelpCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const TONE_MAP: Record<StatusTone, string> = {
  success: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
  warning: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  error: 'bg-rose-500/10 text-rose-300 border-rose-500/25',
  info: 'bg-violet-500/10 text-violet-300 border-violet-500/25',
  neutral: 'bg-zinc-500/10 text-zinc-300 border-white/[0.1]',
};

const LABEL_DEFAULTS: Record<
  string,
  { label: string; tone: StatusTone; icon: React.ComponentType<{ className?: string }> }
> = {
  present: { label: 'Present', tone: 'success', icon: CheckCircle2 },
  absent: { label: 'Absent', tone: 'error', icon: XCircle },
  late: { label: 'Late', tone: 'warning', icon: Clock },
  active: { label: 'Active', tone: 'success', icon: CheckCircle2 },
  inactive: { label: 'Inactive', tone: 'neutral', icon: PauseCircle },
  suspended: { label: 'Suspended', tone: 'error', icon: XCircle },
  working: { label: 'Working', tone: 'success', icon: CheckCircle2 },
  not_working: { label: 'Not Working', tone: 'error', icon: XCircle },
  maintenance: { label: 'Maintenance', tone: 'warning', icon: Wrench },
  standby: { label: 'Standby', tone: 'info', icon: PauseCircle },
  complete: { label: 'Complete', tone: 'success', icon: CheckCircle2 },
  incomplete: { label: 'Incomplete', tone: 'warning', icon: AlertTriangle },
  non_working: { label: 'Non-Working', tone: 'neutral', icon: PauseCircle },
  invalid: { label: 'Invalid', tone: 'error', icon: XCircle },
  no_record: { label: 'No Log', tone: 'neutral', icon: Info },
  generated: { label: 'Generated', tone: 'info', icon: Info },
  reviewed: { label: 'Reviewed', tone: 'warning', icon: Clock },
  approved: { label: 'Approved', tone: 'success', icon: CheckCircle2 },
  exact: { label: 'Exact Match', tone: 'success', icon: CheckCircle2 },
  high: { label: 'High Confidence', tone: 'success', icon: CheckCircle2 },
  needs_review: { label: 'Needs Review', tone: 'warning', icon: AlertTriangle },
  medium: { label: 'Needs Review', tone: 'warning', icon: AlertTriangle },
  low: { label: 'Needs Review', tone: 'warning', icon: AlertTriangle },
  unknown: { label: 'Unknown Worker', tone: 'info', icon: HelpCircle },
  duplicate: { label: 'Duplicate', tone: 'error', icon: Copy },
  error: { label: 'Error', tone: 'error', icon: XCircle },
  warning: { label: 'Warning', tone: 'warning', icon: AlertTriangle },
  info: { label: 'Info', tone: 'info', icon: Info },
  resolved: { label: 'Resolved', tone: 'success', icon: CheckCircle2 },
};

export function StatusBadge({
  status,
  label,
  tone,
  className,
}: {
  status: string;
  label?: string;
  tone?: StatusTone;
  className?: string;
}) {
  const preset = LABEL_DEFAULTS[status.toLowerCase()];
  const resolvedTone = tone ?? preset?.tone ?? 'neutral';
  const resolvedLabel = label ?? preset?.label ?? status;
  const Icon = preset?.icon ?? Info;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap shrink-0',
        TONE_MAP[resolvedTone],
        className
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{resolvedLabel}</span>
    </span>
  );
}
