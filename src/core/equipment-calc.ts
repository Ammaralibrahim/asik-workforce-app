import { HHmm, parseTimeInput, toMinutes } from './time.ts';

export type EquipmentWorkState =
  | 'unset'
  | 'worked'
  | 'not_worked'
  | 'standby'
  | 'breakdown'
  | 'stopped'
  | 'idle';

export type EquipmentBreakMode = 'unknown' | 'taken' | 'none';

export interface EquipmentValidationIssue {
  code: string;
  level: 'warning' | 'critical';
  message: string;
}

export interface EquipmentLogInput {
  workState: EquipmentWorkState;
  breakMode: EquipmentBreakMode;
  notWorkedReason?: string;
  startTime?: HHmm;
  breakStart?: HHmm;
  breakEnd?: HHmm;
  endTime?: HHmm;
  allowOvernight?: boolean;
  overrideReason?: string;
  tripsCount?: number;
}

export interface EquipmentEvaluation {
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  standbyMinutes: number;
  flags: string[];
  issues: EquipmentValidationIssue[];
  hasCriticalWithoutOverride: boolean;
  trace: string[];
}

export function isNonWorkingEquipmentState(state: EquipmentWorkState): boolean {
  return state === 'not_worked' || state === 'breakdown' || state === 'stopped' || state === 'idle';
}

export function normalizeWorkStateLabel(state: EquipmentWorkState, notWorkedReason?: string): string {
  if (state === 'unset') return 'لم يُسجَّل';
  if (state === 'worked') return 'عملت';
  if (state === 'not_worked') return notWorkedReason ? `لم تعمل (${notWorkedReason})` : 'لم تعمل';
  if (state === 'standby') return 'انتظار';
  if (state === 'breakdown') return notWorkedReason ? `لم تعمل (${notWorkedReason})` : 'عطل';
  if (state === 'stopped') return notWorkedReason ? `لم تعمل (${notWorkedReason})` : 'متوقفة';
  if (state === 'idle') return 'خاملة';
  return 'لم يُسجَّل';
}

export function evaluateEquipmentLog(input: {
  log: EquipmentLogInput;
  dayType: string;
  maxDailyMinutes?: number;
}): EquipmentEvaluation {
  const { log, dayType, maxDailyMinutes = 840 } = input;
  const flags: string[] = [];
  const issues: EquipmentValidationIssue[] = [];
  const trace: string[] = [];

  if (log.workState === 'unset') {
    trace.push('لم يُسجَّل بعد');
    return {
      grossMinutes: 0,
      breakMinutes: 0,
      netMinutes: 0,
      standbyMinutes: 0,
      flags,
      issues,
      hasCriticalWithoutOverride: false,
      trace,
    };
  }

  if (isNonWorkingEquipmentState(log.workState)) {
    const label = normalizeWorkStateLabel(log.workState, log.notWorkedReason);
    if (log.workState === 'not_worked' && !log.notWorkedReason?.trim()) {
      flags.push('MISSING_NOT_WORKED_REASON');
      issues.push({
        code: 'MISSING_NOT_WORKED_REASON',
        level: 'warning',
        message: 'يُفضل اختيار سبب لعدم عمل الآلية',
      });
    }
    trace.push(`${label}: 0 ساعة تشغيل`);
    return {
      grossMinutes: 0,
      breakMinutes: 0,
      netMinutes: 0,
      standbyMinutes: 0,
      flags,
      issues,
      hasCriticalWithoutOverride: false,
      trace,
    };
  }

  let grossMinutes = 0;
  let breakMinutes = 0;

  const parsedStart = log.startTime ? parseTimeInput(log.startTime) : null;
  const parsedEnd = log.endTime ? parseTimeInput(log.endTime) : null;

  if (log.startTime && !parsedStart) {
    flags.push('INVALID_START_TIME');
    issues.push({
      code: 'INVALID_START_TIME',
      level: 'critical',
      message: 'صيغة وقت الدخول غير صالحة (مثال صحيح: 07:30)',
    });
  }
  if (log.endTime && !parsedEnd) {
    flags.push('INVALID_END_TIME');
    issues.push({
      code: 'INVALID_END_TIME',
      level: 'critical',
      message: 'صيغة وقت الخروج غير صالحة (مثال صحيح: 16:00)',
    });
  }

  if (parsedStart && parsedEnd) {
    const s = toMinutes(parsedStart);
    let e = toMinutes(parsedEnd);
    if (e < s) {
      if (log.allowOvernight) {
        e += 1440;
      } else {
        flags.push('EXIT_BEFORE_ENTRY');
        issues.push({
          code: 'EXIT_BEFORE_ENTRY',
          level: 'critical',
          message: `وقت الخروج (${parsedEnd}) يسبق وقت الدخول (${parsedStart}) — فعّل العمل الليلي عبر منتصف الليل أو صحّح الوقت`,
        });
      }
    }
    if (e >= s) {
      grossMinutes = e - s;
    }

    if (log.breakMode === 'taken') {
      const parsedBs = log.breakStart ? parseTimeInput(log.breakStart) : null;
      const parsedBe = log.breakEnd ? parseTimeInput(log.breakEnd) : null;
      if ((log.breakStart && !parsedBs) || (log.breakEnd && !parsedBe)) {
        flags.push('INVALID_BREAK_TIME');
        issues.push({
          code: 'INVALID_BREAK_TIME',
          level: 'critical',
          message: 'صيغة وقت الاستراحة غير صالحة',
        });
      } else if (parsedBs && parsedBe) {
        let bs = toMinutes(parsedBs);
        let be = toMinutes(parsedBe);
        if (log.allowOvernight && bs < s) bs += 1440;
        if (log.allowOvernight && be < s) be += 1440;
        if (be <= bs) {
          flags.push('BREAK_END_BEFORE_START');
          issues.push({
            code: 'BREAK_END_BEFORE_START',
            level: 'critical',
            message: 'نهاية الاستراحة يجب أن تكون بعد بدايتها',
          });
        } else if (bs < s || be > e) {
          flags.push('BREAK_OUT_OF_RANGE');
          issues.push({
            code: 'BREAK_OUT_OF_RANGE',
            level: 'warning',
            message: 'وقت الاستراحة يقع خارج نطاق الدخول والخروج',
          });
          breakMinutes = Math.max(0, Math.min(grossMinutes, be - bs));
        } else {
          breakMinutes = be - bs;
        }
      } else if (parsedBs || parsedBe) {
        flags.push('MISSING_BREAK_TIMES');
        issues.push({
          code: 'MISSING_BREAK_TIMES',
          level: 'warning',
          message: 'يرجى إدخال بداية ونهاية الاستراحة معاً أو تفعيل «عملت خلال الاستراحة»',
        });
      }
    }
  } else if (log.workState === 'worked') {
    flags.push('MISSING_TIMES');
    issues.push({
      code: 'MISSING_TIMES',
      level: 'warning',
      message: 'الآلية محددة «عملت» ولكن وقت الدخول أو الخروج ناقص',
    });
  }

  const netMinutes = Math.max(0, grossMinutes - breakMinutes);
  const standbyMinutes = log.workState === 'standby' ? netMinutes : 0;

  if (netMinutes > maxDailyMinutes) {
    flags.push('UNREASONABLE_HOURS');
    issues.push({
      code: 'UNREASONABLE_HOURS',
      level: 'warning',
      message: `ساعات التشغيل الصافية (${Math.round((netMinutes / 60) * 10) / 10} س) تتجاوز الحد المعقول اليومي`,
    });
  }

  const hasCriticalWithoutOverride =
    issues.some((i) => i.level === 'critical') && !log.overrideReason?.trim();

  if (log.workState === 'standby') {
    trace.push(
      `وضع الانتظار (${Math.round((standbyMinutes / 60) * 100) / 100} ساعة) · نوع اليوم: ${dayType}`
    );
  } else {
    const hours = Math.round((netMinutes / 60) * 100) / 100;
    trace.push(`صافي التشغيل: ${hours} ساعة${log.tripsCount ? ` · ${log.tripsCount} نقلة` : ''}`);
  }

  return {
    grossMinutes,
    breakMinutes,
    netMinutes,
    standbyMinutes,
    flags,
    issues,
    hasCriticalWithoutOverride,
    trace,
  };
}
