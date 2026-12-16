import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  buildArabicSearchRegex,
  scoreArabicSearchCandidate,
} from '@/lib/arabic';
import {
  inspectStoredFilterConfig,
  validateSavedFilterConfig,
} from '@/lib/saved-filters';
import {
  getMonthGridBounds,
  shiftCalendarMonth,
} from '@/components/calendar/calendar-i18n';
import {
  enumerateDateRange,
  getCalendarPermissions,
  validateCalendarDateRange,
} from '@/lib/calendar-service';
import type { ResolvedAuthContext } from '@/lib/rbac/engine';

function makeMockAuth(permissions: string[], userId = '507f1f77bcf86cd799439011'): ResolvedAuthContext {
  return {
    session: {
      userId,
      email: 'test@asik.local',
      name: 'Test Operator',
      role: 'operator',
      roleId: '507f1f77bcf86cd799439012',
      roleSlug: 'operator',
      roleName: 'Operator',
      status: 'active',
      authorizationVersion: 1,
      sessionVersion: 1,
    },
    userId,
    email: 'test@asik.local',
    name: 'Test Operator',
    roleId: '507f1f77bcf86cd799439012',
    roleName: 'Operator',
    roleSlug: 'operator',
    isSuperAdmin: false,
    roleIsActive: true,
    status: 'active',
    authorizationVersion: 1,
    sessionVersion: 1,
    mustResetPassword: false,
    permissions,
    permissionSet: new Set(permissions),
    entries: [],
  };
}

describe('Arabic-Aware Global Search Utilities', () => {
  it('matches Arabic Alef, Ya, Ta Marbuta, and diacritic variations reliably', () => {
    const regex = buildArabicSearchRegex('احمد علي حمزه');
    expect(regex).not.toBeNull();
    expect(regex!.test('أَحْمَد عَلِي حَمْزَة')).toBe(true);
    expect(regex!.test('إحمد على حمزة')).toBe(true);
    expect(regex!.test('محمود خالد')).toBe(false);
  });

  it('supports Latin & equipment code partial search safely without regex crashes', () => {
    const regex = buildArabicSearchRegex('EXC-01 (CAT)');
    expect(regex).not.toBeNull();
    expect(regex!.test('EXC-01 (CAT) Loader')).toBe(true);
    expect(buildArabicSearchRegex('   ')).toBeNull();
  });

  it('ranks exact matches above relaxed Ta Marbuta or partial substring matches', () => {
    const exactScore = scoreArabicSearchCandidate('أحمد حمزة', ['أحمد حمزة']);
    const relaxedScore = scoreArabicSearchCandidate('احمد حمزه', ['أحمد حمزة']);
    const prefixScore = scoreArabicSearchCandidate('أحمد', ['أحمد حمزة العلي']);
    const substrScore = scoreArabicSearchCandidate('حمزة', ['أحمد حمزة العلي']);

    expect(exactScore).toBe(1);
    expect(relaxedScore).toBe(0.96);
    expect(prefixScore).toBe(0.9);
    expect(substrScore).toBe(0.8);
    expect(exactScore).toBeGreaterThan(relaxedScore);
    expect(relaxedScore).toBeGreaterThan(prefixScore);
    expect(prefixScore).toBeGreaterThan(substrScore);
  });
});

describe('Saved Filters Validation, Security & Obsolete Handling', () => {
  it('accepts valid module-specific filter configs and strips/blocks unknown keys', () => {
    const validCal = validateSavedFilterConfig('calendar', {
      view: 'month',
      categories: ['machinery', 'incomplete'],
      incompleteOnly: true,
      reviewOnly: false,
    });
    expect(validCal.ok).toBe(true);

    const invalidUnknown = validateSavedFilterConfig('workers', {
      status: 'active',
      nonExistentField: 'oops',
    });
    expect(invalidUnknown.ok).toBe(false);
  });

  it('rejects Mongo query operator injection keys recursively', () => {
    const topLevelInjection = validateSavedFilterConfig('workers', {
      $where: 'this.status == "active"',
    });
    expect(topLevelInjection.ok).toBe(false);

    const nestedInjection = validateSavedFilterConfig('calendar', {
      categories: [{ $ne: 'attendance' }],
    });
    expect(nestedInjection.ok).toBe(false);

    const dottedKey = validateSavedFilterConfig('machinery', {
      'owningCompany.$eq': 'ASIK',
    });
    expect(dottedKey.ok).toBe(false);
  });

  it('flags obsolete stored filter configurations cleanly with warnings', () => {
    const inspected = inspectStoredFilterConfig('attendance', {
      status: 'legacy_removed_status',
    });
    expect(inspected.config).toEqual({});
    expect(inspected.warnings.length).toBeGreaterThan(0);
  });
});

describe('Operational Calendar Grid & Date Boundaries (Asia/Damascus)', () => {
  it('handles leap-year February (2024), non-leap February (2026), and Sat-Fri week alignment', () => {
    const leap = getMonthGridBounds('2024-02-15');
    expect(leap.monthStart).toBe('2024-02-01');
    expect(leap.monthEnd).toBe('2024-02-29');
    const leapDays = enumerateDateRange(leap.gridStart, leap.gridEnd);
    expect(leapDays.length % 7).toBe(0);
    expect(leapDays).toContain('2024-02-29');

    const nonLeap = getMonthGridBounds('2026-02-10');
    expect(nonLeap.monthEnd).toBe('2026-02-28');
    expect(enumerateDateRange(nonLeap.monthStart, nonLeap.monthEnd)).toHaveLength(28);
  });

  it('rolls over years accurately on month stepping without local timezone drift', () => {
    expect(shiftCalendarMonth('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftCalendarMonth('2026-01-01', -1)).toBe('2025-12-01');
  });

  it('enforces valid date ordering and max 62-day window cap', () => {
    expect(validateCalendarDateRange('2026-12-01', '2026-12-31')).toBeNull();
    expect(validateCalendarDateRange('2026-12-10', '2026-12-01')).not.toBeNull();
    expect(validateCalendarDateRange('2026-01-01', '2026-04-01')).not.toBeNull();
    expect(validateCalendarDateRange('2026-02-30', '2026-03-05')).not.toBeNull();
  });

  it('evaluates granular calendar module permissions accurately', () => {
    const attOnly = getCalendarPermissions(makeMockAuth(['workforce.attendance.view']));
    expect(attOnly).toEqual({
      attendance: true,
      distribution: false,
      machinery: false,
      timesheets: false,
    });
  });
});

describe('Calendar Route RBAC & Query Guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects unpermitted callers from GET /api/calendar with 403 FORBIDDEN', async () => {
    vi.resetModules();
    vi.doMock('@/lib/rbac/engine', () => ({
      resolveAuthContext: vi.fn().mockResolvedValue({
        auth: makeMockAuth(['settings.app.view']),
      }),
    }));
    vi.doMock('@/lib/db/mongoose', () => ({
      connectToDatabase: vi.fn().mockResolvedValue(undefined),
      withDatabaseRetry: vi.fn((fn: () => unknown) => fn()),
    }));

    const { GET } = await import('@/app/api/calendar/route');
    const req = new NextRequest(
      'http://127.0.0.1:3000/api/calendar?startDate=2026-12-01&endDate=2026-12-31'
    );
    const res = await GET(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('FORBIDDEN');
  });

  it('rejects invalid calendar date windows with 400 INVALID_CALENDAR_RANGE', async () => {
    vi.resetModules();
    vi.doMock('@/lib/rbac/engine', () => ({
      resolveAuthContext: vi.fn().mockResolvedValue({
        auth: makeMockAuth(['workforce.attendance.view']),
      }),
    }));
    vi.doMock('@/lib/db/mongoose', () => ({
      connectToDatabase: vi.fn().mockResolvedValue(undefined),
      withDatabaseRetry: vi.fn((fn: () => unknown) => fn()),
    }));

    const { GET } = await import('@/app/api/calendar/route');
    const req = new NextRequest(
      'http://127.0.0.1:3000/api/calendar?startDate=2026-01-01&endDate=2026-05-01'
    );
    const res = await GET(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('INVALID_CALENDAR_RANGE');
  });

  it('preserves null for days without records (never converting absent records to 0)', async () => {
    vi.resetModules();
    vi.doMock('@/lib/db/mongoose', () => ({
      connectToDatabase: vi.fn().mockResolvedValue(undefined),
      withDatabaseRetry: vi.fn((fn: () => unknown) => fn()),
    }));
    vi.doMock('@/lib/db/models/Attendance', () => ({
      AttendanceModel: {
        aggregate: vi.fn().mockResolvedValue([
          {
            _id: '2026-12-10',
            totalRecorded: 5,
            present: 4,
            late: 1,
            absent: 0,
          },
        ]),
        find: vi.fn().mockReturnValue({
          select: () => ({
            lean: () =>
              Promise.resolve([
                { operationalDate: '2026-12-10', workerId: 'w1' },
                { operationalDate: '2026-12-10', workerId: 'w2' },
              ]),
          }),
        }),
      },
    }));
    vi.doMock('@/lib/db/models/Distribution', () => ({
      DistributionGroupModel: {
        aggregate: vi.fn().mockResolvedValue([{ _id: '2026-12-10', groupCount: 1 }]),
      },
      DistributionAssignmentModel: {
        find: vi.fn().mockReturnValue({
          select: () => ({
            lean: () => Promise.resolve([{ operationalDate: '2026-12-10', workerId: 'w1' }]),
          }),
        }),
      },
    }));
    vi.doMock('@/lib/db/models/Machinery', () => ({
      MachineryDailyRecordModel: {
        aggregate: vi.fn().mockResolvedValue([]),
      },
    }));
    vi.doMock('@/lib/db/models/MachineryTimesheet', () => ({
      MachineryTimesheetModel: {
        find: vi.fn().mockReturnValue({
          select: () => ({ lean: () => Promise.resolve([]) }),
        }),
      },
    }));

    const { getCalendarRangeSummary } = await import('@/lib/calendar-service');
    const summary = await getCalendarRangeSummary(
      makeMockAuth([
        'workforce.attendance.view',
        'workforce.distribution.view',
        'machinery.daily.view',
      ]),
      {
        startDate: '2026-12-10',
        endDate: '2026-12-11',
      }
    );

    expect(summary.days).toHaveLength(2);
    const activeDay = summary.days[0];
    expect(activeDay.hasAnyActivityRecord).toBe(true);
    expect(activeDay.attendance).toEqual({
      totalRecorded: 5,
      present: 4,
      late: 1,
      absent: 0,
    });
    expect(activeDay.distribution?.undistributedCount).toBe(1);
    expect(activeDay.machinery).toBeNull();

    const emptyDay = summary.days[1];
    expect(emptyDay.date).toBe('2026-12-11');
    expect(emptyDay.hasAnyActivityRecord).toBe(false);
    expect(emptyDay.attendance).toBeNull();
    expect(emptyDay.distribution).toBeNull();
    expect(emptyDay.machinery).toBeNull();
  });
});

describe('Global Search Route RBAC Enforcement', () => {
  it('returns 403 FORBIDDEN when user requests a category they lack view permission for', async () => {
    vi.resetModules();
    vi.doMock('@/lib/rbac/engine', () => ({
      resolveAuthContext: vi.fn().mockResolvedValue({
        auth: makeMockAuth(['workforce.workers.view']),
      }),
    }));
    vi.doMock('@/lib/db/mongoose', () => ({
      connectToDatabase: vi.fn().mockResolvedValue(undefined),
      withDatabaseRetry: vi.fn((fn: () => unknown) => fn()),
    }));

    const { GET } = await import('@/app/api/search/route');
    const req = new NextRequest(
      'http://127.0.0.1:3000/api/search?q=EXC&category=machinery'
    );
    const res = await GET(req);
    expect(res.status).toBe(403);
  });
});
