import type { MachineryDailyStatus } from '@/types/domain';

const TIME_24H_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Operational working-hours rule for ASIK Morning T2 Machinery Sheet:
 *   Entry   = arrival / start of work
 *   Break 1 = start of break
 *   Break 2 = end of break / return from break
 *   Exit    = departure / end of work
 *
 * When both Break 1 and Break 2 are provided:
 *   Break Duration   = Break 2 - Break 1
 *   Net Working Time = (Exit - Entry) - Break Duration
 *
 * When neither Break 1 nor Break 2 is provided:
 *   Break Duration   = 0 (or legacy explicit breakMinutes)
 *   Net Working Time = Exit - Entry
 *
 * Stored strictly in integer minutes.
 */
export interface MachineryCalculationInput {
  dailyStatus: MachineryDailyStatus;
  entryTime?: string | null;
  break1Time?: string | null;
  break2Time?: string | null;
  exitTime?: string | null;
  // Legacy compatibility aliases
  startTime?: string | null;
  endTime?: string | null;
  breakMinutes?: number | null;
  allowOvernight?: boolean;
}

export interface MachineryCalculationResult {
  isComplete: boolean;
  recordStatus: 'complete' | 'incomplete' | 'non_working' | 'invalid';
  netWorkingMinutes: number | null;
  elapsedMinutes: number | null;
  breakMinutes: number;
  validationNote?: string;
  isValid: boolean;
  error?: string;
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const trimmed = timeStr.trim();
  const match = trimmed.match(TIME_24H_RE);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Formats integer minutes into HH:MM (e.g. 510 -> "08:30") without floating-point errors.
 */
export function formatMinutesToHHMM(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) {
    return '—';
  }
  const safe = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/**
 * Formats integer minutes into decimal hours with 2 decimals (e.g. 90 -> "1.50").
 */
export function formatMinutesToDecimalHours(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) {
    return '—';
  }
  return (minutes / 60).toFixed(2);
}

/**
 * Authoritative server-side machinery working-hours calculation using integer minutes.
 */
export function calculateMachineryWorkingMinutes(
  input: MachineryCalculationInput
): MachineryCalculationResult {
  const rawEntry = (input.entryTime ?? input.startTime ?? '').trim();
  const rawExit = (input.exitTime ?? input.endTime ?? '').trim();
  const rawBreak1 = (input.break1Time ?? '').trim();
  const rawBreak2 = (input.break2Time ?? '').trim();

  const legacyBreakMins =
    input.breakMinutes === null || input.breakMinutes === undefined
      ? 0
      : Math.trunc(input.breakMinutes);

  if (!Number.isFinite(legacyBreakMins) || legacyBreakMins < 0) {
    return {
      isComplete: false,
      recordStatus: 'invalid',
      netWorkingMinutes: null,
      elapsedMinutes: null,
      breakMinutes: 0,
      isValid: false,
      error: 'Break duration cannot be negative.',
      validationNote: 'Negative break duration provided.',
    };
  }

  // Non-working statuses do not require entry/exit working hours
  if (input.dailyStatus !== 'working') {
    return {
      isComplete: true,
      recordStatus: 'non_working',
      netWorkingMinutes: 0,
      elapsedMinutes: 0,
      breakMinutes: 0,
      isValid: true,
      validationNote:
        rawEntry || rawExit
          ? `Status is ${input.dailyStatus}; working hours recorded as 00:00.`
          : undefined,
    };
  }

  // Validate format of any populated time fields first
  const entryMin = rawEntry ? parseTimeToMinutes(rawEntry) : null;
  const exitMin = rawExit ? parseTimeToMinutes(rawExit) : null;
  const b1Min = rawBreak1 ? parseTimeToMinutes(rawBreak1) : null;
  const b2Min = rawBreak2 ? parseTimeToMinutes(rawBreak2) : null;

  if (
    (rawEntry && entryMin === null) ||
    (rawExit && exitMin === null) ||
    (rawBreak1 && b1Min === null) ||
    (rawBreak2 && b2Min === null)
  ) {
    return {
      isComplete: false,
      recordStatus: 'invalid',
      netWorkingMinutes: null,
      elapsedMinutes: null,
      breakMinutes: legacyBreakMins,
      isValid: false,
      error: 'Times must be in 24-hour HH:MM format (e.g., 07:30).',
      validationNote: 'Invalid time format.',
    };
  }

  // If both break times are present, check Break 2 >= Break 1 immediately
  let computedBreakMins = legacyBreakMins;
  if (b1Min !== null && b2Min !== null) {
    let bDiff = b2Min - b1Min;
    if (bDiff < 0) {
      if (input.allowOvernight) {
        bDiff += 24 * 60;
      } else {
        return {
          isComplete: false,
          recordStatus: 'invalid',
          netWorkingMinutes: null,
          elapsedMinutes: null,
          breakMinutes: 0,
          isValid: false,
          error: 'Break 2 (end of break) must be after Break 1 (start of break).',
          validationNote: 'Invalid sequence: Break 2 is earlier than Break 1.',
        };
      }
    }
    computedBreakMins = bDiff;
  }

  // Incomplete check: missing Entry or Exit
  if (!rawEntry && !rawExit) {
    return {
      isComplete: false,
      recordStatus: 'incomplete',
      netWorkingMinutes: null,
      elapsedMinutes: null,
      breakMinutes: computedBreakMins,
      isValid: true,
      validationNote: 'Incomplete record: missing Entry and Exit times.',
    };
  }

  if (!rawEntry || !rawExit) {
    return {
      isComplete: false,
      recordStatus: 'incomplete',
      netWorkingMinutes: null,
      elapsedMinutes: null,
      breakMinutes: computedBreakMins,
      isValid: true,
      validationNote: !rawEntry
        ? 'Incomplete record: missing Entry time.'
        : 'Incomplete record: missing Exit time.',
    };
  }

  // Both Entry and Exit are valid HH:MM
  let elapsed = exitMin! - entryMin!;
  if (elapsed < 0) {
    if (input.allowOvernight) {
      elapsed += 24 * 60;
    } else {
      return {
        isComplete: false,
        recordStatus: 'invalid',
        netWorkingMinutes: null,
        elapsedMinutes: null,
        breakMinutes: computedBreakMins,
        isValid: false,
        error: 'Exit time must be after Entry time (enable Overnight if shift crosses midnight).',
        validationNote: 'Invalid sequence: Exit precedes Entry.',
      };
    }
  }

  if (elapsed === 0) {
    return {
      isComplete: false,
      recordStatus: 'invalid',
      netWorkingMinutes: null,
      elapsedMinutes: 0,
      breakMinutes: computedBreakMins,
      isValid: false,
      error: 'Exit time cannot be identical to Entry time.',
      validationNote: 'Zero elapsed time.',
    };
  }

  // Half-entered break when Entry & Exit are both present -> Incomplete, never assume 0 break
  if ((rawBreak1 && !rawBreak2) || (!rawBreak1 && rawBreak2)) {
    return {
      isComplete: false,
      recordStatus: 'incomplete',
      netWorkingMinutes: null,
      elapsedMinutes: elapsed,
      breakMinutes: 0,
      isValid: true,
      validationNote: rawBreak1
        ? 'Incomplete break: Break 1 entered without Break 2.'
        : 'Incomplete break: Break 2 entered without Break 1.',
    };
  }

  // Validate break bounds against Entry/Exit when both break times are present
  if (b1Min !== null && b2Min !== null && !input.allowOvernight) {
    if (b1Min < entryMin! || b2Min > exitMin!) {
      return {
        isComplete: false,
        recordStatus: 'invalid',
        netWorkingMinutes: null,
        elapsedMinutes: elapsed,
        breakMinutes: computedBreakMins,
        isValid: false,
        error: 'Break times must fall between Entry and Exit times.',
        validationNote: 'Break times fall outside Entry–Exit window.',
      };
    }
  }

  if (computedBreakMins > elapsed) {
    return {
      isComplete: false,
      recordStatus: 'invalid',
      netWorkingMinutes: null,
      elapsedMinutes: elapsed,
      breakMinutes: computedBreakMins,
      isValid: false,
      error: `Break duration (${computedBreakMins} min) exceeds total elapsed time (${elapsed} min).`,
      validationNote: 'Break duration exceeds total elapsed time.',
    };
  }

  const net = elapsed - computedBreakMins;
  return {
    isComplete: true,
    recordStatus: 'complete',
    netWorkingMinutes: net,
    elapsedMinutes: elapsed,
    breakMinutes: computedBreakMins,
    isValid: true,
  };
}
