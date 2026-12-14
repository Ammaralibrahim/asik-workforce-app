import { describe, expect, it } from 'vitest';
import {
  calculateMachineryWorkingMinutes,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import {
  getWeekDates,
  isValidDateString,
  shiftDateString,
} from '@/lib/timezone';

describe('Machinery 4-column integer-minute working hours calculator', () => {
  it('computes net working minutes accurately from Entry, Break 1, Break 2, Exit', () => {
    // 07:30 -> 16:30 = 540 min; Break 12:00 -> 12:45 = 45 min; Net = 495 min (08:15)
    const res = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '07:30',
      break1Time: '12:00',
      break2Time: '12:45',
      exitTime: '16:30',
    });
    expect(res.isValid).toBe(true);
    expect(res.isComplete).toBe(true);
    expect(res.recordStatus).toBe('complete');
    expect(res.breakMinutes).toBe(45);
    expect(res.netWorkingMinutes).toBe(495);
    expect(formatMinutesToHHMM(res.netWorkingMinutes)).toBe('08:15');
    expect(formatMinutesToDecimalHours(res.netWorkingMinutes)).toBe('8.25');
  });

  it('computes net working minutes cleanly with no break entered', () => {
    const res = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '08:00',
      break1Time: '',
      break2Time: '',
      exitTime: '16:00',
    });
    expect(res.isValid).toBe(true);
    expect(res.isComplete).toBe(true);
    expect(res.breakMinutes).toBe(0);
    expect(res.netWorkingMinutes).toBe(480);
    expect(formatMinutesToHHMM(res.netWorkingMinutes)).toBe('08:00');
  });

  it('supports legacy startTime/endTime/breakMinutes inputs', () => {
    const res = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      startTime: '07:30',
      endTime: '16:15',
      breakMinutes: 45,
    });
    expect(res.isValid).toBe(true);
    expect(res.isComplete).toBe(true);
    expect(res.netWorkingMinutes).toBe(480);
    expect(formatMinutesToHHMM(res.netWorkingMinutes)).toBe('08:00');
    expect(formatMinutesToDecimalHours(res.netWorkingMinutes)).toBe('8.00');
  });

  it('marks missing Exit or half-entered Break 1/Break 2 as incomplete instead of returning 00:00', () => {
    const missingExit = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '08:00',
      exitTime: '',
    });
    expect(missingExit.isValid).toBe(true);
    expect(missingExit.isComplete).toBe(false);
    expect(missingExit.recordStatus).toBe('incomplete');
    expect(missingExit.netWorkingMinutes).toBeNull();

    const halfBreak = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '08:00',
      break1Time: '12:00',
      break2Time: '',
      exitTime: '16:00',
    });
    expect(halfBreak.isValid).toBe(true);
    expect(halfBreak.isComplete).toBe(false);
    expect(halfBreak.recordStatus).toBe('incomplete');
    expect(halfBreak.netWorkingMinutes).toBeNull();
  });

  it('rejects invalid time order (Break 2 < Break 1, break outside Entry-Exit, Exit <= Entry)', () => {
    const badBreakOrder = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '08:00',
      break1Time: '13:00',
      break2Time: '12:00',
      exitTime: '16:00',
    });
    expect(badBreakOrder.isValid).toBe(false);
    expect(badBreakOrder.recordStatus).toBe('invalid');

    const breakOutside = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '08:00',
      break1Time: '07:30',
      break2Time: '08:15',
      exitTime: '16:00',
    });
    expect(breakOutside.isValid).toBe(false);

    const exitBeforeEntry = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '14:00',
      exitTime: '08:00',
    });
    expect(exitBeforeEntry.isValid).toBe(false);
  });

  it('supports explicit allowOvernight shifts crossing midnight', () => {
    const overnight = calculateMachineryWorkingMinutes({
      dailyStatus: 'working',
      entryTime: '22:00',
      break1Time: '01:00',
      break2Time: '01:30',
      exitTime: '06:00',
      allowOvernight: true,
    });
    expect(overnight.isValid).toBe(true);
    expect(overnight.isComplete).toBe(true);
    expect(overnight.elapsedMinutes).toBe(480);
    expect(overnight.breakMinutes).toBe(30);
    expect(overnight.netWorkingMinutes).toBe(450); // 07:30
  });

  it('records 00:00 cleanly for non-working statuses', () => {
    const maintenance = calculateMachineryWorkingMinutes({
      dailyStatus: 'maintenance',
      breakMinutes: 0,
    });
    expect(maintenance.isValid).toBe(true);
    expect(maintenance.isComplete).toBe(true);
    expect(maintenance.recordStatus).toBe('non_working');
    expect(maintenance.netWorkingMinutes).toBe(0);
  });
});

describe('Asia/Damascus operational date and week calculations', () => {
  it('validates real calendar dates and rejects invalid ones', () => {
    expect(isValidDateString('2026-12-13')).toBe(true);
    expect(isValidDateString('2026-02-30')).toBe(false);
    expect(isValidDateString('13-12-2026')).toBe(false);
  });

  it('shifts operational dates without UTC drift', () => {
    expect(shiftDateString('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDateString('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('computes 7-day Saturday-to-Friday operational week', () => {
    const week = getWeekDates('2026-12-13');
    expect(week.dates).toHaveLength(7);
    expect(week.weekStartDate).toBe('2026-12-12');
    expect(week.weekEndDate).toBe('2026-12-18');
  });
});
