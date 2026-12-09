import { HHmm, toMinutes } from './time.ts';

export interface Segment {
  in: HHmm;
  out?: HHmm;
  assumed?: boolean;
}

export interface BreakItem {
  start: HHmm;
  end?: HHmm;
  kind: string;
  countedAsWork: boolean;
}

export interface ShiftTemplateRef {
  start: HHmm;
  end: HHmm;
  lunchStart?: HHmm;
  lunchEnd?: HHmm;
  graceMinutes: number;
  autoLunchDeduct: boolean;
  maxMinutes: number;
}

export interface AttendanceOverride {
  field: 'netMinutes' | 'dayType' | 'statusEffect';
  value: string;
  reason: string;
  byUserId: string;
  at: string;
}

export interface AttendanceResult {
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  lateMinutes: number;
  earlyExitMinutes: number;
  flags: { code: string; level: 'error' | 'warning' | 'info'; message: string }[];
  complete: boolean;
  isManualHours?: boolean;
  hasOverride?: boolean;
}

const NON_WORKING_STATUSES = new Set([
  'absent',
  'leave_approved',
  'leave_special',
  'sick',
  'rest_day',
  'holiday',
  'stopped_by_client',
  'suspended',
]);

export function evaluateAttendance(input: {
  status: string;
  segments: Segment[];
  breaks: BreakItem[];
  shift: ShiftTemplateRef;
  overnight?: boolean;
  manualMinutes?: number;
  manualReason?: string;
  overrides?: AttendanceOverride[];
  nonWorkingStatuses?: string[];
}): AttendanceResult {
  const flags: AttendanceResult['flags'] = [];
  const {
    status,
    segments,
    breaks,
    shift,
    overnight = false,
    manualMinutes,
    manualReason,
    overrides = [],
    nonWorkingStatuses,
  } = input;

  const nonWorkSet = nonWorkingStatuses ? new Set(nonWorkingStatuses) : NON_WORKING_STATUSES;
  const hoursOverride = overrides.find((o) => o.field === 'netMinutes');

  if (nonWorkSet.has(status)) {
    if (segments.length > 0) {
      flags.push({
        code: 'TIME_ON_NON_WORKING',
        level: 'warning',
        message: 'يوجد أوقات دوام مسجلة لعامل حالته غير حاضر (إجازة/غياب/توقف)',
      });
    }
    return {
      grossMinutes: 0,
      breakMinutes: 0,
      netMinutes: 0,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      flags,
      complete: true,
    };
  }

  // Direct manual hours entry ("إدخال ساعات مباشر") when exact in/out are unknown
  if (segments.length === 0 && typeof manualMinutes === 'number' && manualMinutes >= 0) {
    flags.push({
      code: 'MANUAL_HOURS',
      level: 'info',
      message: `إدخال ساعات مباشر (${Math.round((manualMinutes / 60) * 100) / 100} س)${
        manualReason ? `: ${manualReason}` : ''
      }`,
    });
    const finalNet = hoursOverride ? Math.max(0, Number(hoursOverride.value) || 0) : manualMinutes;
    if (hoursOverride) {
      flags.push({
        code: 'OVERRIDDEN',
        level: 'warning',
        message: `تجاوز يدوي للساعات: ${hoursOverride.reason}`,
      });
    }
    return {
      grossMinutes: manualMinutes,
      breakMinutes: 0,
      netMinutes: finalNet,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      flags,
      complete: true,
      isManualHours: true,
      hasOverride: Boolean(hoursOverride),
    };
  }

  // Present worker with no time segments: valid! Assign shift start implicitly as assumed in UI/reports
  if (segments.length === 0) {
    if (hoursOverride) {
      const ovVal = Math.max(0, Number(hoursOverride.value) || 0);
      flags.push({
        code: 'OVERRIDDEN',
        level: 'warning',
        message: `تجاوز يدوي للساعات: ${hoursOverride.reason}`,
      });
      return {
        grossMinutes: ovVal,
        breakMinutes: 0,
        netMinutes: ovVal,
        lateMinutes: 0,
        earlyExitMinutes: 0,
        flags,
        complete: true,
        hasOverride: true,
      };
    }
    flags.push({
      code: 'ASSUMED_TIME',
      level: 'info',
      message: 'لا يوجد وقت دخول مسجل؛ سيتم اعتماد بداية الوردية كوقت مفترض',
    });
    return {
      grossMinutes: 0,
      breakMinutes: 0,
      netMinutes: 0,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      flags,
      complete: false,
    };
  }

  const shiftStart = toMinutes(shift.start);
  let shiftEnd = toMinutes(shift.end);
  if (shiftEnd <= shiftStart) shiftEnd += 1440;

  let grossMinutes = 0;
  let hasMissingOut = false;
  let hasOrderError = false;
  let hasAssumed = false;

  const intervals: { start: number; end: number }[] = [];

  for (const seg of segments) {
    if (seg.assumed) hasAssumed = true;
    const inMin = toMinutes(seg.in);
    if (!seg.out) {
      hasMissingOut = true;
      continue;
    }
    let outMin = toMinutes(seg.out);
    if (outMin < inMin) {
      if (overnight) {
        outMin += 1440;
      } else {
        hasOrderError = true;
        flags.push({
          code: 'ORDER_ERROR',
          level: 'error',
          message: `وقت الخروج (${seg.out}) يسبق وقت الدخول (${seg.in})`,
        });
        continue;
      }
    }
    intervals.push({ start: inMin, end: outMin });
    grossMinutes += outMin - inMin;
  }

  if (hasAssumed) {
    flags.push({
      code: 'ASSUMED_TIME',
      level: 'info',
      message: 'يتضمن وقت دخول مفترضاً بناءً على بداية الوردية',
    });
  }

  if (hasMissingOut) {
    flags.push({
      code: 'MISSING_OUT',
      level: 'warning',
      message: 'لم يسجل وقت الخروج بعد',
    });
  }

  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) {
      flags.push({
        code: 'OVERLAP',
        level: 'error',
        message: 'تداخل بين مقطعي دوام في نفس اليوم',
      });
    }
  }

  let breakMinutes = 0;
  let deductedBreakMinutes = 0;

  if (breaks.length > 0) {
    for (const br of breaks) {
      if (!br.end) {
        flags.push({
          code: 'BREAK_MISSING_END',
          level: 'warning',
          message: 'استراحة بدون وقت نهاية',
        });
        continue;
      }
      const bStart = toMinutes(br.start);
      let bEnd = toMinutes(br.end);
      if (bEnd < bStart) {
        if (overnight) bEnd += 1440;
        else {
          flags.push({
            code: 'BREAK_ORDER_ERROR',
            level: 'error',
            message: `نهاية الاستراحة (${br.end}) قبل بدايتها (${br.start})`,
          });
          continue;
        }
      }
      const dur = bEnd - bStart;
      if (sorted.length > 0) {
        const insideAny = sorted.some((iv) => bStart >= iv.start && bEnd <= iv.end);
        if (!insideAny) {
          flags.push({
            code: 'BREAK_OUTSIDE_SHIFT',
            level: 'warning',
            message: `الاستراحة (${br.start} - ${br.end}) تقع خارج أوقات العمل المسجلة`,
          });
        }
      }
      breakMinutes += dur;
      if (!br.countedAsWork) deductedBreakMinutes += dur;
    }
  } else if (shift.autoLunchDeduct && shift.lunchStart && shift.lunchEnd && sorted.length > 0) {
    const lStart = toMinutes(shift.lunchStart);
    const lEnd = toMinutes(shift.lunchEnd);
    let overlapLunch = 0;
    for (const iv of sorted) {
      const ov = Math.max(0, Math.min(iv.end, lEnd) - Math.max(iv.start, lStart));
      overlapLunch += ov;
    }
    if (overlapLunch > 0) {
      breakMinutes += overlapLunch;
      deductedBreakMinutes += overlapLunch;
    }
  }

  let netMinutes = Math.max(0, grossMinutes - deductedBreakMinutes);

  if (hoursOverride) {
    netMinutes = Math.max(0, Number(hoursOverride.value) || 0);
    flags.push({
      code: 'OVERRIDDEN',
      level: 'warning',
      message: `تجاوز يدوي للساعات: ${hoursOverride.reason}`,
    });
  }

  if (netMinutes > shift.maxMinutes) {
    flags.push({
      code: 'OVER_MAX_HOURS',
      level: 'warning',
      message: `تجاوز صافي الساعات الحد الأقصى اليومي (${Math.round(shift.maxMinutes / 60)} ساعات)`,
    });
  }

  let lateMinutes = 0;
  let earlyExitMinutes = 0;
  const firstIn = toMinutes(segments[0].in);
  if (firstIn > shiftStart + shift.graceMinutes) {
    lateMinutes = firstIn - shiftStart;
  }

  if (sorted.length > 0) {
    const lastOut = sorted[sorted.length - 1].end;
    if (lastOut < shiftEnd) {
      earlyExitMinutes = shiftEnd - lastOut;
    }
  }

  const complete = !hasMissingOut && !hasOrderError && (sorted.length > 0 || Boolean(hoursOverride));

  return {
    grossMinutes,
    breakMinutes,
    netMinutes,
    lateMinutes,
    earlyExitMinutes,
    flags,
    complete,
    hasOverride: Boolean(hoursOverride),
  };
}
