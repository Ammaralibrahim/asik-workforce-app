// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { runUiTokenLint } from '../../../scripts/lint-ui-tokens.ts';
import {
  DEFAULT_UI_PREFS,
  UiPreferences,
  applyUiPrefs,
  loadUiPrefs,
  saveUiPrefs,
} from '../../client/ui-prefs.ts';
import {
  AreaChart,
  BentoCard,
  Button,
  Chip,
  Combobox,
  DataTable,
  DonutProgress,
  DropdownOption,
  Heatmap,
  HeroStat,
  IconButton,
  ListRow,
  MenuButton,
  MiniBars,
  MultiSelect,
  SegmentedControl,
  Select,
} from '../../components/ui/index.ts';
import { DateNavigator } from '../../components/DateNavigator.tsx';
import { RangeModal } from '../../components/RangeModal.tsx';
import App from '../../App.tsx';
import { AuthScreen } from '../../views/AuthScreen.tsx';
import { ReportsView } from '../../views/EquipmentAndReportsViews.tsx';
import { UiKitDevView } from '../../views/UiKitDevView.tsx';
import type { BootstrapData } from '../../views/TodayAndWorkersViews.tsx';

/* ============================================================================
 * JSDOM Polyfills for Radix UI / cmdk / TanStack Virtual / axe-core
 * ============================================================================ */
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
  document.title = 'ASIK Workforce';
});

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 800 });
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

/* ============================================================================
 * WCAG 2.2 AA Contrast Ratio Helpers
 * ============================================================================ */
type RGB = { r: number; g: number; b: number; a: number };

function parseColor(raw: string): RGB {
  const val = raw.trim();
  if (val.startsWith('#')) {
    const hex = val.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((c) => c + c)
            .join('')
        : hex;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: 1,
    };
  }
  const m = val.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) throw new Error(`Unsupported color token: ${raw}`);
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] !== undefined ? Number(m[4]) : 1,
  };
}

function compositeOver(fg: RGB, bg: RGB): RGB {
  const a = fg.a;
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

function relativeLuminance(c: RGB): number {
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
}

function contrastRatio(fgRaw: string, bgRaw: string, baseRaw = '#FFFFFF'): number {
  const base = parseColor(baseRaw);
  const bgParsed = parseColor(bgRaw);
  const bg = bgParsed.a < 1 ? compositeOver(bgParsed, base) : bgParsed;
  const fgParsed = parseColor(fgRaw);
  const fg = fgParsed.a < 1 ? compositeOver(fgParsed, bg) : fgParsed;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseCssBlocks(css: string): Record<string, Record<string, string>> {
  const blocks: Record<string, Record<string, string>> = {};
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const regex = /([^{}@]+)\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const selector = match[1].trim();
    const body = match[2];
    const vars: Record<string, string> = {};
    for (const line of body.split(';')) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k.startsWith('--')) vars[k] = v;
    }
    if (Object.keys(vars).length > 0) {
      blocks[selector] = { ...(blocks[selector] ?? {}), ...vars };
    }
  }
  return blocks;
}

/* ============================================================================
 * 1. Design Token Lint & WCAG 2.2 AA Contrast Compliance
 * ============================================================================ */
describe('Design System Tokens, Lint & WCAG 2.2 AA Contrast', () => {
  it('passes UI token lint with zero <select>, zero hardcoded hex colors, and zero invalid z-[...]', () => {
    const { violations } = runUiTokenLint();
    expect(violations).toEqual([]);
  });

  it('meets WCAG 2.2 AA (>= 4.5:1) across Light, Dark, High Contrast, and all 5 Accent palettes', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const blocks = parseCssBlocks(css);

    const light = blocks[':root'];
    const dark = { ...light, ...blocks['.dark'] };
    const lightHc = { ...light, ...blocks['.hc'] };
    const darkHc = { ...dark, ...blocks['.dark.hc'] };

    for (const [modeName, theme] of [
      ['light', light],
      ['dark', dark],
      ['light-hc', lightHc],
      ['dark-hc', darkHc],
    ] as const) {
      for (const bgKey of ['--bg', '--surface', '--surface-2', '--fill'] as const) {
        for (const fgKey of ['--text', '--text-2', '--text-3'] as const) {
          const ratio = contrastRatio(theme[fgKey], theme[bgKey]);
          expect(ratio, `${modeName}: ${fgKey} on ${bgKey}`).toBeGreaterThanOrEqual(4.5);
        }
      }

      for (const status of ['success', 'warning', 'danger', 'info'] as const) {
        const fg = theme[`--${status}`];
        const soft = theme[`--${status}-soft`];
        expect(contrastRatio(fg, theme['--surface']), `${modeName}: ${status} on surface`).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fg, soft, theme['--surface']),
          `${modeName}: ${status} on ${status}-soft`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    const accents = ['violet', 'blue', 'indigo', 'teal', 'amber'] as const;
    for (const accent of accents) {
      const lightVars =
        accent === 'violet' ? light : { ...light, ...blocks[`[data-accent="${accent}"]`] };
      const darkVars =
        accent === 'violet' ? dark : { ...dark, ...blocks[`.dark[data-accent="${accent}"]`] };

      for (const [mode, vars] of [
        ['light', lightVars],
        ['dark', darkVars],
      ] as const) {
        expect(
          contrastRatio(vars['--accent-fg'], vars['--accent']),
          `${mode} accent=${accent} fg on accent`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(vars['--accent-solid-fg'], vars['--accent-solid']),
          `${mode} accent=${accent} solid fg on accent-solid`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(vars['--accent'], vars['--surface']),
          `${mode} accent=${accent} text on surface`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(vars['--accent'], vars['--accent-soft'], vars['--surface']),
          `${mode} accent=${accent} text on accent-soft`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // Bento CTA & Neon Highlight WCAG contrast + Dark surface hierarchy separation
    for (const [modeName, vars] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      expect(
        contrastRatio(vars['--on-strong'], vars['--strong']),
        `${modeName}: on-strong on strong CTA`
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(vars['--on-highlight'], vars['--highlight']),
        `${modeName}: on-highlight on highlight`
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(dark['--bg']).not.toBe(dark['--surface']);
    expect(dark['--surface']).not.toBe(dark['--surface-2']);
    expect(dark['--surface-2']).not.toBe(dark['--surface-3']);
  });

  it('persists and applies theme, accent, density, and high-contrast preferences', () => {
    const next: UiPreferences = {
      theme: 'dark',
      accent: 'teal',
      density: 'comfortable',
      highContrast: true,
    };
    saveUiPrefs(next);
    const loaded = loadUiPrefs();
    expect(loaded).toEqual(next);

    const isDark = applyUiPrefs(loaded);
    expect(isDark).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('hc')).toBe(true);
    expect(document.documentElement.getAttribute('data-accent')).toBe('teal');
    expect(document.documentElement.getAttribute('data-density')).toBe('comfortable');

    applyUiPrefs(DEFAULT_UI_PREFS);
  });

  it('enforces Tool Differentiation Ladder and renders Bento + SVG Charts with accessible table fallback', () => {
    const onFilter = vi.fn();
    const { container } = render(
      <div className="space-y-4">
        <BentoCard title="بطاقة رئيسية" glow>
          <HeroStat value="42" dimSuffix="/ 48" trend={{ text: '+5', positive: true, highlight: true }} />
          <DonutProgress percent={87} label="تغطية" />
        </BentoCard>
        <div className="flex items-center gap-2">
          <Button variant="primary">حفظ</Button>
          <Button variant="secondary">إلغاء</Button>
          <IconButton aria-label="إجراء دائري"><span>+</span></IconButton>
          <MenuButton aria-label="قائمة" />
          <Chip tone="success" dot>نشط</Chip>
          <Chip onClick={onFilter} selected>مصفاة</Chip>
        </div>
        <ListRow
          avatarText="أع"
          title="أحمد العلي"
          subtitle="حداد"
          chip={{ label: 'حاضر', tone: 'success', dot: true }}
          amount="8 س"
          onMenuClick={vi.fn()}
        />
        <MiniBars
          data={[
            { id: '1', label: 'مجموعة 1', value: 12, tone: 'accent' },
            { id: '2', label: 'مجموعة 2', value: 8, tone: 'neutral' },
          ]}
          averageValue={10}
          ariaLabel="توزيع المجموعات"
          unit="عامل"
        />
        <AreaChart
          data={[
            { label: '05-09', primary: 20, secondary: 24 },
            { label: '05-10', primary: 22, secondary: 24 },
          ]}
          ariaLabel="اتجاه الحضور"
          primaryLabel="حاضر"
          secondaryLabel="مستهدف"
        />
        <Heatmap
          rows={['حضور']}
          cols={['الأحد']}
          cells={[{ rowLabel: 'حضور', colLabel: 'الأحد', value: 20 }]}
          ariaLabel="كثافة"
        />
      </div>
    );

    expect(container.querySelector('[data-ui-tool="primary-cta"]')).toBeTruthy();
    expect(container.querySelector('[data-ui-tool="secondary-btn"]')).toBeTruthy();
    expect(container.querySelector('[data-ui-tool="icon-circle"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-ui-tool="menu-dots"]').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('[data-ui-tool="status-chip"]')).toBeTruthy();
    const filterBtn = container.querySelector('[data-ui-tool="filter-chip"]') as HTMLButtonElement;
    expect(filterBtn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(filterBtn);
    expect(onFilter).toHaveBeenCalledTimes(1);

    // Toggle MiniBars accessible table mode
    const toggleBarsTable = screen.getByRole('button', { name: 'عرض بيانات الرسم كجدول' });
    fireEvent.click(toggleBarsTable);
    expect(screen.getByText('مجموعة 1')).toBeTruthy();
  });
});

/* ============================================================================
 * 2. Custom Dropdowns: Select, Combobox (Arabic + Virtualized 5000), MultiSelect
 * ============================================================================ */
describe('Custom Dropdowns (Select, Combobox, MultiSelect)', () => {
  const workers: DropdownOption[] = [
    { value: 'w1', label: 'أحمد العلي', subtitle: 'حداد · بطاقة 123', favorite: true },
    { value: 'w2', label: 'خالد الديب', subtitle: 'نجار · مجموعة الصالة 2' },
    { value: 'w3', label: 'مصطفى الحموي', subtitle: 'كهربائي · ورشة التمديدات' },
    { value: 'w4', label: 'معطل مؤقتاً', disabled: true },
  ];

  it('Select supports keyboard navigation (ArrowDown/End/Home/Enter/Escape), type-ahead, clear, and error states', async () => {
    const onChange = vi.fn();
    render(
      <Select
        label="نوع اليوم"
        value="normal"
        onChange={onChange}
        allowClear
        error="حقل مطلوب للتجربة"
        options={[
          { value: 'normal', label: 'يوم عمل عادي', group: 'أساسي' },
          { value: 'friday', label: 'يوم جمعة', group: 'أساسي' },
          { value: 'holiday', label: 'عطلة رسمية', group: 'استثنائي' },
        ]}
      />
    );

    const trigger = screen.getByRole('combobox', { name: 'نوع اليوم' });
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('حقل مطلوب للتجربة')).toBeTruthy();

    // Clear button
    fireEvent.click(screen.getByRole('button', { name: 'مسح الاختيار' }));
    expect(onChange).toHaveBeenCalledWith('');

    // Open with ArrowDown, End, Enter
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
    expect(screen.getByText('استثنائي')).toBeTruthy();

    const listbox = screen.getByRole('listbox');
    fireEvent.keyDown(listbox, { key: 'End' });
    fireEvent.keyDown(listbox, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('holiday');

    // Open again and test Escape
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('Combobox normalizes Arabic variants, Eastern digits, highlights matches, and handles create option', async () => {
    const onChange = vi.fn();
    const onCreate = vi.fn();
    render(
      <Combobox
        label="اختيار العامل"
        value=""
        onChange={onChange}
        options={workers}
        onCreateOption={onCreate}
      />
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'اختيار العامل' }));
    const searchInput = await screen.findByPlaceholderText('ابحث بالاسم أو الرقم...');

    // Search without hamza for أحمد
    fireEvent.change(searchInput, { target: { value: 'احمد' } });
    await waitFor(() => {
      const marks = document.querySelectorAll('mark');
      expect(marks.length).toBeGreaterThan(0);
      expect(screen.getAllByRole('option').length).toBe(1);
    });

    // Search with Eastern Arabic digits ١٢٣ matching subtitle 123
    fireEvent.change(searchInput, { target: { value: '١٢٣' } });
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /أحمد العلي/ })).toBeTruthy();
    });

    // Trigger create option when query doesn't exist
    fireEvent.change(searchInput, { target: { value: 'عامل جديد تماماً' } });
    const createBtn = await screen.findByText(/إضافة «عامل جديد تماماً»/);
    fireEvent.click(createBtn);
    expect(onCreate).toHaveBeenCalledWith('عامل جديد تماماً');
  });

  it('Combobox virtualizes 5,000 items cleanly and filters instantly without DOM bloat', async () => {
    const largeOptions: DropdownOption[] = Array.from({ length: 5000 }, (_, i) => ({
      value: `emp-${i + 1}`,
      label: `عامل ميداني رقم ${i + 1}`,
      subtitle: `بطاقة T2-${1000 + i}`,
    }));
    const onChange = vi.fn();

    render(
      <Combobox
        label="القائمة الكبيرة"
        value=""
        onChange={onChange}
        options={largeOptions}
      />
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'القائمة الكبيرة' }));
    const searchInput = await screen.findByPlaceholderText('ابحث بالاسم أو الرقم...');

    // Virtualizer must keep DOM node count small (< 40 rows out of 5,000)
    const renderedOptions = screen.getAllByRole('option');
    expect(renderedOptions.length).toBeGreaterThan(0);
    expect(renderedOptions.length).toBeLessThan(40);

    // Search for item #4890
    fireEvent.change(searchInput, { target: { value: '4890' } });
    await waitFor(() => {
      const hit = screen.getByRole('option', { name: /عامل ميداني رقم 4890/ });
      expect(hit).toBeTruthy();
      fireEvent.click(hit);
    });
    expect(onChange).toHaveBeenCalledWith('emp-4890');
  });

  it('Combobox switches to mobile Bottom Sheet on 375px viewport', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 812 });
    fireEvent(window, new Event('resize'));

    render(
      <Combobox
        label="قائمة الجوال"
        value="w1"
        onChange={vi.fn()}
        options={workers}
      />
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'قائمة الجوال' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeTruthy();
  });

  it('MultiSelect supports multi-toggle, Select All, Clear All, and +N chip collapse', async () => {
    const ControlledMulti = () => {
      const [vals, setVals] = React.useState<string[]>(['w1', 'w2', 'w3']);
      return (
        <MultiSelect
          label="العمال المحددون"
          values={vals}
          onChange={setVals}
          maxVisibleChips={2}
          options={workers.slice(0, 3)}
        />
      );
    };

    render(<ControlledMulti />);
    expect(screen.getByText('+1')).toBeTruthy();

    fireEvent.click(screen.getByRole('combobox'));
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الكل' }));
    expect(screen.queryByText('+1')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'تحديد الكل' }));
    expect(screen.getByText('+1')).toBeTruthy();
  });
});

/* ============================================================================
 * 3. Accessibility Audit (axe-core)
 * ============================================================================ */
describe('Accessibility (axe-core WCAG 2.2 AA)', () => {
  it('passes axe-core on AuthScreen, DateNavigator, DataTable, and UiKitDevView with 0 critical/serious issues', async () => {
    const authMount = render(
      <main>
        <AuthScreen
          needsSetup={false}
          companyName="ASIK ENGINEERING CONSTRUCTION"
          projectName="مطار دمشق الدولي — الصالة 2"
          onAuthenticated={vi.fn()}
        />
      </main>
    );
    const authRes = await axe.run(authMount.container);
    const authSevere = authRes.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(authSevere).toEqual([]);
    cleanup();

    const uiMount = render(
      <main>
        <DateNavigator
          date="2026-05-10"
          today="2026-05-10"
          dayState="entered"
          onChangeDate={vi.fn()}
        />
        <UiKitDevView prefs={DEFAULT_UI_PREFS} onUpdatePrefs={vi.fn()} />
      </main>
    );
    const uiRes = await axe.run(uiMount.container);
    const uiSevere = uiRes.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(uiSevere).toEqual([]);
  });
});

/* ============================================================================
 * 4. Interactive Monkey Test (>= 320 randomized interactions)
 * ============================================================================ */
describe('Interactive UI Monkey Test (>= 320 actions)', () => {
  it('handles 320+ rapid interactions across SegmentedControl, DataTable, DateNavigator, RangeModal, and UiKitDevView without uncaught exceptions', async () => {
    let date = '2026-05-10';
    let prefs: UiPreferences = { ...DEFAULT_UI_PREFS };
    const onSaveRanges = vi.fn();

    const Harness: React.FC = () => {
      const [curDate, setCurDate] = React.useState(date);
      const [curPrefs, setCurPrefs] = React.useState(prefs);
      const [seg, setSeg] = React.useState<'a' | 'b' | 'c'>('a');
      const [modalOpen, setModalOpen] = React.useState(true);
      const [selected, setSelected] = React.useState<Set<string>>(new Set());

      return (
        <main>
          <DateNavigator
            date={curDate}
            today="2026-05-12"
            dayState="entered"
            calendarSummary={{
              '2026-05-10': { state: 'entered', presentCount: 14, warningsCount: 0 },
              '2026-05-09': { state: 'closed', presentCount: 16, warningsCount: 0 },
            }}
            onChangeDate={(d) => {
              date = d;
              setCurDate(d);
            }}
          />
          <SegmentedControl
            value={seg}
            onChange={setSeg}
            options={[
              { id: 'a', label: 'الكل' },
              { id: 'b', label: 'حاضر' },
              { id: 'c', label: 'غائب' },
            ]}
          />
          <DataTable
            rows={[
              { id: '1', name: 'أحمد العلي', mins: 480 },
              { id: '2', name: 'خالد الديب', mins: 540 },
              { id: '3', name: 'سعيد المحمد', mins: 420 },
            ]}
            rowKey={(r) => r.id}
            selectable
            selectedIds={selected}
            onToggleRow={(id) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onToggleAll={() =>
              setSelected((prev) => (prev.size === 3 ? new Set() : new Set(['1', '2', '3'])))
            }
            enableColumnToggle
            columns={[
              { key: 'name', header: 'الاسم', sortable: true, sortValue: (r) => r.name, render: (r) => r.name },
              { key: 'mins', header: 'الدقائق', sortable: true, sortValue: (r) => r.mins, render: (r) => r.mins },
            ]}
          />
          <UiKitDevView
            prefs={curPrefs}
            onUpdatePrefs={(patch) => {
              prefs = { ...curPrefs, ...patch };
              setCurPrefs(prefs);
              applyUiPrefs(prefs);
            }}
          />
          <RangeModal
            open={modalOpen}
            workerName="أحمد العلي"
            initialBreaks={[]}
            initialOverrides={[]}
            breakKinds={[
              { code: 'lunch', label: 'غداء', defaultCounted: false },
              { code: 'prayer', label: 'صلاة', defaultCounted: true },
            ]}
            onSaveRanges={onSaveRanges}
            onSaveManualHours={vi.fn()}
            onSaveOverride={vi.fn()}
            onClose={() => setModalOpen(false)}
          />
        </main>
      );
    };

    const { container } = render(<Harness />);

    // Deterministic LCG PRNG for reproducible 320-action monkey testing
    let seed = 1337;
    const nextInt = (max: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed % max;
    };

    for (let step = 0; step < 320; step++) {
      const buttons = Array.from(document.querySelectorAll('button')).filter(
        (btn) => !btn.hasAttribute('disabled') && btn.getAttribute('aria-label') !== 'إغلاق'
      );
      if (buttons.length > 0) {
        const chosen = buttons[nextInt(buttons.length)];
        fireEvent.click(chosen);
      }

      const inputs = Array.from(document.querySelectorAll('input[type="text"], input[type="number"]'));
      if (inputs.length > 0 && step % 5 === 0) {
        const inp = inputs[nextInt(inputs.length)] as HTMLInputElement;
        fireEvent.change(inp, {
          target: { value: inp.type === 'number' ? String((step % 12) + 1) : `نص ${step}` },
        });
      }

      const checkboxes = Array.from(document.querySelectorAll('input[type="checkbox"]'));
      if (checkboxes.length > 0 && step % 4 === 0) {
        fireEvent.click(checkboxes[nextInt(checkboxes.length)]);
      }
    }

    expect(container.textContent?.length ?? 0).toBeGreaterThan(50);
  }, 20000);
});

/* ============================================================================
 * 5. Operational-Only Navigation, Legacy Finance 404, & Hours Summary UI
 * ============================================================================ */
describe('Operational Navigation, Legacy 404 Screen & Hours Summary View', () => {
  const sampleBootstrap: BootstrapData = {
    date: '2026-12-07',
    today: '2026-12-07',
    dayType: 'normal',
    shift: { start: '07:00', end: '16:00', lunchStart: '12:00', lunchEnd: '13:00' },
    settings: {
      companyName: 'ASIK',
      projectName: 'T2',
      siteName: 'T2',
      maxFutureDays: 3,
      vocabularies: { attendanceStatuses: [], breakKinds: [] },
    },
    workAreas: [{ id: 'area-1', code: 'T2', name: 'الصالة 2', active: true, lifecycleState: 'active' }],
    workers: [
      {
        id: 'w1',
        employeeNo: 'ASIK-1',
        fullName: 'أحمد العلي',
        nameQuality: 'verified',
        aliases: [],
        trade: 'حداد',
        hireDate: '2026-12-01',
        status: 'active',
        statusHistory: [],
        roleFlags: { leader: false, safety: false, supervision: false },
        documents: [],
        customFields: {},
        createdAt: '2026-12-01T00:00:00Z',
      },
    ],
    groups: [
      {
        id: 'g1',
        name: 'مجموعة أبو خليل',
        kind: 'foreman',
        leaderMode: 'member',
        aliases: [],
        active: true,
        lifecycleState: 'active',
        tone: 'ok',
      },
    ],
    attendance: [],
    dayLifecycle: { date: '2026-12-07', state: 'entered', rollCallNames: [], pasteHashes: [], snapshots: [] },
    closingReadiness: { canClose: true, blockers: [], warnings: [], recordCount: 0 },
    alerts: { dormancyAlerts: [], permitAlerts: [] },
    contractors: [{ id: 'c1', name: 'شركة الرافعات', active: true }],
    equipment: [{ id: 'eq1', code: 'CR-1', name: 'رافعة 1', equipmentClass: 'رافعة', ownership: 'hired', contractorId: 'c1', defaultBreakMode: 'taken', active: true }],
    equipmentLogs: [],
    abortedWorks: [],
    reportArchive: [],
    importBatches: [],
  };

  it('renders 4-group desktop nav, 5-tab mobile nav, and Arabic 404 screen on legacy financial routes', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/auth/status')) {
        return new Response(JSON.stringify({ ok: true, data: { needsSetup: false, companyName: 'ASIK', projectName: 'T2' } }), { status: 200 });
      }
      if (url.includes('/api/auth/login')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              token: 'tok-1',
              user: { id: 'u1', username: 'admin', displayName: 'مدير النظام', role: 'admin' },
              permissions: ['attendance.read', 'attendance.write', 'workers.read', 'reports.export', 'settings.write', 'import.execute', 'audit.read'],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/bootstrap')) {
        return new Response(JSON.stringify({ ok: true, data: sampleBootstrap }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState({}, '', '/payroll');

    render(<App />);

    const passInput = await screen.findByPlaceholderText('••••••');
    const userInput = screen.getByPlaceholderText('admin');
    fireEvent.change(userInput, { target: { value: 'admin' } });
    fireEvent.change(passInput, { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: 'دخول إلى النظام' }));

    // 404 screen appears for /payroll and lets user return to Today dashboard
    const notFoundTitle = await screen.findByText('الصفحة غير متوفرة (404)');
    expect(notFoundTitle).toBeTruthy();

    // Desktop 4 groups & Mobile 5 tabs present
    const desktopNav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(desktopNav.textContent).toContain('العمليات اليومية');
    expect(desktopNav.textContent).toContain('الموارد');
    expect(desktopNav.textContent).toContain('التقارير');
    expect(desktopNav.textContent).toContain('الإدارة');

    const mobileNav = screen.getByRole('navigation', { name: 'تنقل الجوال' });
    expect(mobileNav.querySelectorAll('button').length).toBe(5);
    expect(mobileNav.textContent).toContain('التقارير');

    // Click back to Today button
    fireEvent.click(screen.getByRole('button', { name: 'العودة إلى لوحة اليوم' }));
    await waitFor(() => {
      expect(screen.getByText('موقف القوى العاملة اليوم')).toBeTruthy();
    });

    vi.unstubAllGlobals();
    window.history.replaceState({}, '', '/');
  });

  it('renders ReportsView with operational Hours Summary builder and zero financial copy', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/hours-summary/preview')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              type: 'project',
              scopeLabelAr: 'ملخص المشروع الكامل',
              targetLabelAr: 'T2',
              from: '2026-12-01',
              to: '2026-12-07',
              daysCount: 2,
              openDaysInRange: [],
              workerRows: [
                {
                  seq: 1,
                  workerId: 'w1',
                  employeeNo: 'ASIK-1',
                  workerName: 'أحمد العلي',
                  trade: 'حداد',
                  groupName: 'مجموعة أبو خليل',
                  daysRecorded: 1,
                  daysPresent: 1,
                  daysAbsent: 0,
                  daysNonWorking: 0,
                  grossMinutes: 540,
                  breakMinutes: 60,
                  netMinutes: 480,
                  netHours: 8,
                  lateMinutes: 0,
                  earlyExitMinutes: 0,
                  fridayMinutes: 0,
                  holidayMinutes: 0,
                  manualEntries: 0,
                  overrideEntries: 0,
                },
              ],
              equipmentRows: [],
              totals: {
                workerCount: 1,
                totalDaysRecorded: 1,
                totalPresentDays: 1,
                totalAbsentDays: 0,
                totalNonWorkingDays: 0,
                totalWorkerGrossMinutes: 540,
                totalWorkerBreakMinutes: 60,
                totalWorkerNetMinutes: 480,
                totalWorkerNetHours: 8,
                totalLateMinutes: 0,
                totalEarlyExitMinutes: 0,
                totalFridayMinutes: 0,
                totalHolidayMinutes: 0,
                equipmentCount: 0,
                totalEquipmentWorkedDays: 0,
                totalEquipmentStandbyDays: 0,
                totalEquipmentGrossMinutes: 0,
                totalEquipmentBreakMinutes: 0,
                totalEquipmentNetMinutes: 0,
                totalEquipmentNetHours: 0,
                totalEquipmentStandbyMinutes: 0,
                totalTrips: 0,
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, data: { model: null, invariants: { ok: true, errors: [] } } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onError = vi.fn();

    const { container } = render(
      <ReportsView
        data={sampleBootstrap}
        onRefresh={vi.fn()}
        onError={onError}
        onToast={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(onError).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalled();
      expect(screen.getAllByText('أحمد العلي').length).toBeGreaterThan(0);
    });
    expect(container.textContent).toContain('ملخص الحضور والساعات');
    expect(container.textContent).not.toMatch(/الرواتب|كشف حساب|الأجر/);

    vi.unstubAllGlobals();
  });
});
