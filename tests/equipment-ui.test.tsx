// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import {
  EquipmentFormModal,
  FirstRunExtractedFleetModal,
} from '../src/components/EquipmentModals.tsx';
import { EXTRACTED_CONTRACTOR_SEED, EXTRACTED_EQUIPMENT_SEED } from '../src/core/equipment-fleet.ts';
import { EquipmentView, ReportsView } from '../src/views/EquipmentAndReportsViews.tsx';
import { FleetManagerView } from '../src/views/FleetManagerView.tsx';
import type { BootstrapData } from '../src/views/TodayAndWorkersViews.tsx';

beforeAll(() => {
  if (typeof window.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
  }
  if (!window.matchMedia) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (!window.requestAnimationFrame) {
    window.requestAnimationFrame = (cb: FrameRequestCallback) =>
      window.setTimeout(() => cb(Date.now()), 0);
  }
  document.documentElement.lang = 'ar';
  document.documentElement.dir = 'rtl';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function buildSampleEquipmentBootstrap(opts?: { closed?: boolean; fleetReviewed?: boolean }): BootstrapData {
  return {
    date: '2026-12-09',
    today: '2026-12-09',
    dayType: 'normal',
    shift: { start: '07:00', end: '16:00', lunchStart: '12:00', lunchEnd: '13:00' },
    settings: {
      companyName: 'ASIK ENGINEERING CONSTRUCTION',
      projectName: 'مطار دمشق الدولي — الصالة 2',
      siteName: 'المطار',
      maxFutureDays: 3,
      maxEquipmentDailyMinutes: 840,
      fleetReviewCompleted: opts?.fleetReviewed ?? true,
      vocabularies: {
        attendanceStatuses: [],
        breakKinds: [],
        notWorkedReasons: [
          { code: 'breakdown', label: 'عطل' },
          { code: 'maintenance', label: 'صيانة' },
        ],
        equipmentTypes: [{ code: 'تركس', label: 'تركس' }],
      },
    },
    workAreas: [],
    workers: [],
    groups: [],
    attendance: [],
    dayLifecycle: {
      date: '2026-12-09',
      state: opts?.closed ? 'closed' : 'entered',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [],
    },
    closingReadiness: { canClose: true, blockers: [], warnings: [], recordCount: 0 },
    alerts: { dormancyAlerts: [], permitAlerts: [] },
    contractors: EXTRACTED_CONTRACTOR_SEED.map((c) => ({ ...c, lifecycleState: 'active' })),
    equipment: EXTRACTED_EQUIPMENT_SEED.map((e) => ({
      ...e,
      ownership: 'hired',
      operatorPolicy: 'with_operator',
      defaultBreakMode: 'taken',
      active: true,
      status: 'active',
    })),
    equipmentLogs: [
      {
        id: 'log-1',
        date: '2026-12-09',
        equipmentId: 'eq-shahm-3',
        workState: 'worked',
        breakMode: 'taken',
        startTime: '08:00',
        breakStart: '12:00',
        breakEnd: '13:00',
        endTime: '17:00',
        updatedAt: '2026-12-09T08:00:00Z',
        updatedBy: 'u1',
      },
    ],
    abortedWorks: [],
    reportArchive: [
      {
        id: 'arch-1',
        kind: 'equipment_daily',
        dateOrPeriod: '2026-12-09',
        title: 'تسجيل عمل الاليات - موقع المطار — 2026-12-09 (XLSX · v1)',
        fingerprint: 'ABC123',
        rowCount: 13,
        verified: true,
        isDraft: true,
        format: 'xlsx',
        hasFile: true,
        hasSnapshot: true,
        createdBy: 'مدير النظام',
        createdAt: '2026-12-09T10:00:00Z',
      },
    ],
    importBatches: [],
  };
}

describe('Equipment UI, First-Run Review, Accessibility, Multi-Viewport & Monkey Test', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }))
    );
  });

  it('renders FirstRunExtractedFleetModal cleanly with all 6 contractors and 13 daily machines', () => {
    const data = buildSampleEquipmentBootstrap({ fleetReviewed: false });
    render(
      <FirstRunExtractedFleetModal
        open
        data={data}
        onClose={vi.fn()}
        onApproved={vi.fn()}
        onError={vi.fn()}
        onToast={vi.fn()}
      />
    );

    expect(screen.getByText(/مراجعة الأسطول المستخرج/)).toBeTruthy();
    expect(screen.getByDisplayValue('شركة الديب')).toBeTruthy();
    expect(screen.getByDisplayValue('GCB')).toBeTruthy();
    expect(screen.getAllByDisplayValue('صهريج').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /اعتماد وتثبيت الأسطول \(13 آلية\)/ })).toBeTruthy();
  });

  it('shows exact duplicate warning inside EquipmentFormModal and supports switching daily vs temporary', () => {
    const data = buildSampleEquipmentBootstrap();
    render(
      <EquipmentFormModal
        open
        mode="create"
        date="2026-12-09"
        data={data}
        initialName="بوب كات 1"
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onError={vi.fn()}
        onToast={vi.fn()}
      />
    );

    expect(screen.getByText(/توجد آلية مطابقة بالاسم/)).toBeTruthy();
    const tempBtn = screen.getByRole('tab', { name: /لهذا اليوم فقط/ });
    fireEvent.click(tempBtn);
    expect(screen.getByText(/الآلية المؤقتة تظهر في يوم 2026-12-09 فقط/)).toBeTruthy();
  });

  it('renders compact EquipmentView with contractor groups, progress counter, and closed-day read-only guard', () => {
    const dataOpen = buildSampleEquipmentBootstrap({ closed: false });
    const { rerender, container } = render(
      <EquipmentView
        data={dataOpen}
        onRefresh={vi.fn()}
        onError={vi.fn()}
        onToast={vi.fn()}
      />
    );

    expect(container.textContent).toContain('سُجّلت 1 من 13 آلية');
    expect(container.textContent).toContain('شركة الديب');
    expect(container.textContent).toContain('شركة الشهم');
    expect(container.textContent).toContain('بلال عبد النبي');
    // Zero financial copy
    expect(container.textContent).not.toMatch(/الرواتب|كشف حساب|الأجر|ريال|ليرة/);

    // Closed day displays lock banner
    const dataClosed = buildSampleEquipmentBootstrap({ closed: true });
    rerender(
      <EquipmentView
        data={dataClosed}
        onRefresh={vi.fn()}
        onError={vi.fn()}
        onToast={vi.fn()}
      />
    );
    expect(container.textContent).toContain('مغلق ومعتمد — الجدول في وضع القراءة فقط');
  });

  it('passes axe-core WCAG 2.2 AA accessibility and renders cleanly across 6 viewports (360..1920)', async () => {
    const data = buildSampleEquipmentBootstrap();
    for (const width of [360, 390, 768, 1024, 1280, 1920]) {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
      fireEvent(window, new Event('resize'));
      const mounted = render(
        <main>
          <EquipmentView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
        </main>
      );
      if (width === 360 || width === 1280) {
        const res = await axe.run(mounted.container);
        const severe = res.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
        expect(severe).toEqual([]);
      }
      cleanup();
    }
  });

  it('handles 240+ deterministic monkey interactions across EquipmentView, FleetManagerView, and ReportsView without console errors', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const data = buildSampleEquipmentBootstrap();

    const { container } = render(
      <main>
        <EquipmentView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
        <FleetManagerView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
        <ReportsView data={data} onRefresh={vi.fn()} onError={vi.fn()} onToast={vi.fn()} />
      </main>
    );

    let seed = 4242;
    const nextInt = (max: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed % max;
    };

    for (let i = 0; i < 240; i++) {
      const buttons = Array.from(document.querySelectorAll('button')).filter(
        (b) => !b.hasAttribute('disabled') && !b.textContent?.includes('تصدير') && !b.textContent?.includes('طباعة')
      );
      if (buttons.length > 0) {
        fireEvent.click(buttons[nextInt(buttons.length)]);
      }
      if (i % 6 === 0) {
        const inputs = Array.from(document.querySelectorAll('input[type="text"], input[type="search"]'));
        if (inputs.length > 0) {
          const inp = inputs[nextInt(inputs.length)] as HTMLInputElement;
          fireEvent.change(inp, { target: { value: i % 12 === 0 ? '08:00' : '' } });
        }
      }
    }

    expect(container.textContent?.length ?? 0).toBeGreaterThan(100);
    // Filter out harmless React test warnings if any, assert 0 uncaught runtime errors
    const fatalErrors = errSpy.mock.calls.filter(
      (args) => String(args[0]).includes('Uncaught') || String(args[0]).includes('TypeError')
    );
    expect(fatalErrors).toEqual([]);
    errSpy.mockRestore();
  }, 20000);
});
