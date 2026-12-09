import React, { useId, useState } from 'react';
import { Table2 } from 'lucide-react';
import { IconButton } from './Button.tsx';

/* ============================================================================
 * 1. MiniBars / SegmentBars (Vertical rounded bars + % callout + avg line)
 * ============================================================================ */
export interface BarDatum {
  id: string;
  label: string;
  value: number;
  deltaText?: string;
  tone?: 'accent' | 'highlight' | 'neutral';
}

export const MiniBars: React.FC<{
  data: BarDatum[];
  ariaLabel: string;
  unit?: string;
  averageValue?: number;
  averageLabel?: string;
  height?: number;
}> = ({
  data,
  ariaLabel,
  unit = '',
  averageValue,
  averageLabel = 'المتوسط',
  height = 148,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [tableMode, setTableMode] = useState(false);

  if (data.length === 0) {
    return (
      <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] py-6 text-center">
        لا توجد بيانات كافية للرسم
      </p>
    );
  }

  const maxVal = Math.max(1, averageValue ?? 0, ...data.map((d) => d.value));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 text-[length:var(--text-caption)] text-[color:var(--text-3)]">
        {averageValue !== undefined ? (
          <span className="inline-flex items-center gap-1.5">
            <span
              style={{ borderColor: 'var(--text-3)' }}
              className="w-4 border-t border-dashed inline-block"
            />
            <span>
              {averageLabel}: <bdi className="font-mono text-[color:var(--text)]">{averageValue} {unit}</bdi>
            </span>
          </span>
        ) : (
          <span />
        )}
        <IconButton
          size="sm"
          onClick={() => setTableMode((t) => !t)}
          aria-label={tableMode ? 'عرض الرسم البياني' : 'عرض بيانات الرسم كجدول'}
          title={tableMode ? 'عرض الرسم البياني' : 'عرض كجدول نصي'}
        >
          <Table2 className="w-3.5 h-3.5" />
        </IconButton>
      </div>

      {tableMode ? (
        <div
          style={{ borderColor: 'var(--line)' }}
          className="squircle-md border overflow-hidden"
        >
          <table className="w-full text-[length:var(--text-caption)]">
            <thead>
              <tr style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }} className="border-b text-[color:var(--text-2)]">
                <th className="px-3 py-1.5 text-start font-medium">البند</th>
                <th className="px-3 py-1.5 text-end font-medium">القيمة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--line)]">
              {data.map((d) => (
                <tr key={d.id}>
                  <td className="px-3 py-1.5 text-[color:var(--text)]">{d.label}</td>
                  <td className="px-3 py-1.5 text-end font-mono tabular-nums text-[color:var(--text)]">
                    <bdi>{d.value} {unit}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          role="region"
          aria-label={ariaLabel}
          className="relative select-none"
          style={{ height }}
        >
          {/* Dashed Average Reference Line */}
          {averageValue !== undefined && (
            <div
              aria-hidden="true"
              style={{
                bottom: `${28 + Math.round((averageValue / maxVal) * (height - 54))}px`,
                borderColor: 'var(--separator-strong)',
              }}
              className="absolute inset-x-0 border-t border-dashed pointer-events-none flex justify-end"
            >
              <span
                style={{ backgroundColor: 'var(--surface-3)', color: 'var(--text-2)', borderColor: 'var(--line)' }}
                className="-translate-y-1/2 rounded-full border px-2 py-0.5 text-[10px] font-medium"
              >
                {averageLabel}
              </span>
            </div>
          )}

          <div className="h-full flex items-end justify-between gap-2 pt-6">
            {data.map((item, idx) => {
              const pct = Math.max(8, Math.round((item.value / maxVal) * 100));
              const isHover = hoverIdx === idx;
              const fillColor =
                item.tone === 'highlight'
                  ? 'var(--highlight)'
                  : item.tone === 'neutral'
                  ? 'var(--surface-3)'
                  : 'var(--accent-500)';
              const opacity =
                item.tone === 'accent' || !item.tone
                  ? isHover
                    ? 1
                    : 0.45 + (idx / Math.max(1, data.length - 1)) * 0.55
                  : 1;

              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  onFocus={() => setHoverIdx(idx)}
                  onBlur={() => setHoverIdx(null)}
                  className="relative flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1.5 group focus:outline-none"
                  aria-label={`${item.deltaText ? `${item.deltaText} ` : ''}${item.label}: ${item.value} ${unit}`}
                >
                  {isHover && (
                    <span
                      style={{
                        backgroundColor: 'var(--surface-3)',
                        color: 'var(--text)',
                        borderColor: 'var(--line)',
                        boxShadow: 'var(--shadow-md)',
                        zIndex: 'var(--z-tooltip)' as unknown as number,
                      }}
                      className="absolute -top-1 rounded-full border px-2 py-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap pointer-events-none"
                    >
                      <bdi>{item.value} {unit}</bdi>
                    </span>
                  )}

                  {item.deltaText && !isHover && (
                    <span className="text-[10px] font-mono tabular-nums text-[color:var(--text-3)] truncate max-w-full">
                      <bdi>{item.deltaText}</bdi>
                    </span>
                  )}

                  <div className="w-full flex-1 flex items-end justify-center px-0.5">
                    <div
                      style={{
                        height: `${pct}%`,
                        backgroundColor: fillColor,
                        opacity,
                        borderTopLeftRadius: '10px',
                        borderTopRightRadius: '10px',
                        borderBottomLeftRadius: '4px',
                        borderBottomRightRadius: '4px',
                      }}
                      className="w-full max-w-[38px] transition-[height,opacity] duration-[var(--dur-base)] ease-[var(--ease-apple)]"
                    />
                  </div>

                  <span className="text-[11px] text-[color:var(--text-3)] group-hover:text-[color:var(--text)] truncate max-w-full">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 2. AreaChart (Smooth Bezier SVG + Vertical Gradient + Avg Line + Highlight Curve)
 * ============================================================================ */
export interface AreaPoint {
  label: string;
  primary: number;
  secondary?: number;
}

function smoothPath(coords: { x: number; y: number }[]): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export const AreaChart: React.FC<{
  data: AreaPoint[];
  ariaLabel: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  unit?: string;
  averageLabel?: string;
  height?: number;
}> = ({
  data,
  ariaLabel,
  primaryLabel = 'الحالي',
  secondaryLabel,
  unit = '',
  averageLabel = 'المتوسط',
  height = 176,
}) => {
  const gradId = useId().replace(/:/g, '');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [tableMode, setTableMode] = useState(false);

  if (data.length === 0) {
    return (
      <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] py-6 text-center">
        لا توجد نقاط كافية للرسم
      </p>
    );
  }

  // RTL progression: newest / progression flows right-to-left naturally
  const rtlPoints = [...data].reverse();
  const w = 520;
  const h = height;
  const padTop = 18;
  const padBottom = 26;
  const padX = 18;
  const innerW = w - padX * 2;
  const innerH = h - padTop - padBottom;

  const allVals = rtlPoints.flatMap((p) =>
    p.secondary !== undefined ? [p.primary, p.secondary] : [p.primary]
  );
  const maxVal = Math.max(1, ...allVals);
  const avg =
    data.reduce((s, d) => s + d.primary, 0) / Math.max(1, data.length);
  const avgY = padTop + innerH - (avg / maxVal) * innerH;

  const coordsA = rtlPoints.map((pt, i) => ({
    x: padX + (rtlPoints.length === 1 ? innerW / 2 : (i / (rtlPoints.length - 1)) * innerW),
    y: padTop + innerH - (pt.primary / maxVal) * innerH,
    pt,
  }));

  const hasSecondary = rtlPoints.some((p) => p.secondary !== undefined);
  const coordsB = hasSecondary
    ? rtlPoints.map((pt, i) => ({
        x: padX + (rtlPoints.length === 1 ? innerW / 2 : (i / (rtlPoints.length - 1)) * innerW),
        y: padTop + innerH - (((pt.secondary ?? 0) / maxVal) * innerH),
      }))
    : [];

  const linePathA = smoothPath(coordsA);
  const areaPathA =
    coordsA.length > 0
      ? `${linePathA} L ${coordsA[coordsA.length - 1].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${coordsA[0].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`
      : '';
  const linePathB = hasSecondary ? smoothPath(coordsB) : '';

  const hovered = activeIdx !== null ? coordsA[activeIdx] : null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-caption)]">
        <div className="flex items-center gap-3 text-[color:var(--text-2)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              style={{ backgroundColor: 'var(--accent-500)' }}
              className="w-2 h-2 rounded-full"
            />
            <span>{primaryLabel}</span>
          </span>
          {hasSecondary && secondaryLabel && (
            <span className="inline-flex items-center gap-1.5">
              <span
                style={{ backgroundColor: 'var(--highlight)' }}
                className="w-2 h-2 rounded-full"
              />
              <span>{secondaryLabel}</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-[color:var(--text-3)]">
            <span
              style={{ borderColor: 'var(--separator-strong)' }}
              className="w-3 border-t border-dashed inline-block"
            />
            <span>
              {averageLabel} (<bdi className="font-mono">{Math.round(avg)} {unit}</bdi>)
            </span>
          </span>
        </div>

        <IconButton
          size="sm"
          onClick={() => setTableMode((t) => !t)}
          aria-label={tableMode ? 'عرض المنحنى البياني' : 'عرض بيانات المنحنى كجدول'}
          title={tableMode ? 'عرض المنحنى البياني' : 'عرض كجدول نصي'}
        >
          <Table2 className="w-3.5 h-3.5" />
        </IconButton>
      </div>

      {tableMode ? (
        <div style={{ borderColor: 'var(--line)' }} className="squircle-md border overflow-hidden">
          <table className="w-full text-[length:var(--text-caption)]">
            <thead>
              <tr style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }} className="border-b text-[color:var(--text-2)]">
                <th className="px-3 py-1.5 text-start font-medium">الفترة</th>
                <th className="px-3 py-1.5 text-end font-medium">{primaryLabel}</th>
                {hasSecondary && secondaryLabel && (
                  <th className="px-3 py-1.5 text-end font-medium">{secondaryLabel}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--line)]">
              {data.map((d, i) => (
                <tr key={i}>
                  <td className="px-3 py-1.5 text-[color:var(--text)]">{d.label}</td>
                  <td className="px-3 py-1.5 text-end font-mono tabular-nums text-[color:var(--text)]">
                    <bdi>{d.primary} {unit}</bdi>
                  </td>
                  {hasSecondary && secondaryLabel && (
                    <td className="px-3 py-1.5 text-end font-mono tabular-nums text-[color:var(--text-2)]">
                      <bdi>{d.secondary ?? 0} {unit}</bdi>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div role="region" aria-label={ariaLabel} className="relative">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full h-auto overflow-visible select-none"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent-500)" stopOpacity="0.34" />
                <stop offset="100%" stopColor="var(--accent-500)" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Average dashed line */}
            <line
              x1={padX}
              y1={avgY}
              x2={w - padX}
              y2={avgY}
              stroke="var(--separator-strong)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />

            {/* Primary Area + Curve */}
            <path d={areaPathA} fill={`url(#${gradId})`} />
            <path
              d={linePathA}
              fill="none"
              stroke="var(--accent-500)"
              strokeWidth="2.4"
              strokeLinecap="round"
            />

            {/* Secondary dashed Neon Lime Curve (sparingly) */}
            {hasSecondary && (
              <path
                d={linePathB}
                fill="none"
                stroke="var(--highlight)"
                strokeWidth="1.8"
                strokeDasharray="5 4"
                strokeLinecap="round"
              />
            )}

            {/* Hover Focus Guide + Dots + X Labels */}
            {coordsA.map((c, idx) => {
              const isActive = activeIdx === idx;
              return (
                <g key={idx}>
                  {isActive && (
                    <line
                      x1={c.x}
                      y1={padTop}
                      x2={c.x}
                      y2={padTop + innerH}
                      stroke="var(--line)"
                      strokeWidth="1"
                    />
                  )}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isActive ? 5 : 2.5}
                    fill={isActive ? 'var(--strong)' : 'var(--accent-500)'}
                    stroke={isActive ? 'var(--accent-500)' : 'none'}
                    strokeWidth="2"
                  />
                  <text
                    x={c.x}
                    y={h - 6}
                    textAnchor="middle"
                    fill="var(--text-3)"
                    fontSize="10"
                    className="font-mono"
                  >
                    {c.pt.label}
                  </text>
                  <rect
                    x={c.x - innerW / (coordsA.length * 2)}
                    y={padTop}
                    width={innerW / coordsA.length}
                    height={innerH + 10}
                    fill="transparent"
                    role="button"
                    className="cursor-pointer focus:outline-none"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onMouseLeave={() => setActiveIdx(null)}
                    onFocus={() => setActiveIdx(idx)}
                    onBlur={() => setActiveIdx(null)}
                    tabIndex={0}
                    aria-label={`${c.pt.label}: ${c.pt.primary} ${unit}`}
                  />
                </g>
              );
            })}
          </svg>

          {hovered && (
            <div
              style={{
                backgroundColor: 'var(--surface-3)',
                borderColor: 'var(--line)',
                boxShadow: 'var(--shadow-md)',
                zIndex: 'var(--z-tooltip)' as unknown as number,
              }}
              className="absolute top-1 start-2 rounded-full border px-3 py-1 text-[11px] font-mono tabular-nums text-[color:var(--text)] pointer-events-none"
            >
              <span>{hovered.pt.label}: </span>
              <strong><bdi>{hovered.pt.primary} {unit}</bdi></strong>
              {hovered.pt.secondary !== undefined && secondaryLabel && (
                <span className="text-[color:var(--text-2)] ms-2">
                  · {secondaryLabel}: <bdi>{hovered.pt.secondary} {unit}</bdi>
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 3. Heatmap (Days × Periods density grid in Violet intensity scale)
 * ============================================================================ */
export interface HeatmapCell {
  rowLabel: string;
  colLabel: string;
  value: number;
}

export const Heatmap: React.FC<{
  rows: string[];
  cols: string[];
  cells: HeatmapCell[];
  ariaLabel: string;
  unit?: string;
}> = ({ rows, cols, cells, ariaLabel, unit = 'س' }) => {
  const maxVal = Math.max(1, ...cells.map((c) => c.value));

  const getCell = (r: string, c: string) =>
    cells.find((x) => x.rowLabel === r && x.colLabel === c)?.value ?? 0;

  return (
    <div role="img" aria-label={ariaLabel} className="space-y-3">
      <div className="space-y-1.5">
        {/* Column Headers */}
        <div className="grid items-center gap-1.5" style={{ gridTemplateColumns: `68px repeat(${cols.length}, minmax(0, 1fr))` }}>
          <span />
          {cols.map((col) => (
            <span
              key={col}
              className="text-[10px] font-mono text-[color:var(--text-3)] text-center truncate"
            >
              <bdi>{col}</bdi>
            </span>
          ))}
        </div>

        {/* Rows */}
        {rows.map((row) => (
          <div
            key={row}
            className="grid items-center gap-1.5"
            style={{ gridTemplateColumns: `68px repeat(${cols.length}, minmax(0, 1fr))` }}
          >
            <span className="text-[11px] text-[color:var(--text-2)] truncate">{row}</span>
            {cols.map((col) => {
              const val = getCell(row, col);
              const ratio = val / maxVal;
              const bgOpacity = val === 0 ? 0 : Math.max(0.18, Math.min(0.95, ratio));
              return (
                <div
                  key={`${row}-${col}`}
                  title={`${row} (${col}): ${val} ${unit}`}
                  style={{
                    backgroundColor: val === 0 ? 'var(--surface-2)' : 'var(--accent-500)',
                    opacity: val === 0 ? 1 : bgOpacity,
                    borderColor: 'var(--line)',
                  }}
                  className="h-6 rounded-[6px] border transition-opacity"
                />
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-end gap-1.5 text-[11px] text-[color:var(--text-3)]">
        <span>أقل</span>
        {[0.18, 0.38, 0.62, 0.85, 1].map((op, i) => (
          <span
            key={i}
            style={{ backgroundColor: 'var(--accent-500)', opacity: op }}
            className="w-3 h-3 rounded-[3px] inline-block"
          />
        ))}
        <span>أكثر</span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. DonutProgress (Compact circular ring percentage indicator)
 * ============================================================================ */
export const DonutProgress: React.FC<{
  percent: number;
  label: string;
  size?: number;
}> = ({ percent, label, size = 64 }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${clamped}%`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--surface-3)"
          strokeWidth="6"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--accent-500)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="absolute font-mono font-semibold text-[12px] tabular-nums text-[color:var(--text)]">
        <bdi>{clamped}%</bdi>
      </span>
    </div>
  );
};
