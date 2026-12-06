import React, { useState } from 'react';
import { formatINR } from '../lib/csvParser';

export interface ChartDatum {
  key: string;
  label: string;
  value: number;
  count?: number;
  secondaryValue?: number;
  secondaryLabel?: string;
  color: string;
}

interface InteractiveDonutChartProps {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  centerLabel: string;
  centerValue: string;
  activeKey?: string;
  onSelect?: (key: string) => void;
}

export function InteractiveDonutChart({
  title,
  subtitle,
  data,
  centerLabel,
  centerValue,
  activeKey,
  onSelect,
}: InteractiveDonutChartProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const total = Math.max(
    1,
    data.reduce((sum, d) => sum + Math.max(0, d.value), 0)
  );

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let offsetAccum = 0;

  const segments = data.map((d) => {
    const safeVal = Math.max(0, d.value);
    const pct = total > 0 ? safeVal / total : 0;
    const strokeLen = pct * circumference;
    const seg = {
      ...d,
      pct: Math.round(pct * 100),
      strokeDasharray: `${strokeLen} ${circumference}`,
      strokeDashoffset: -offsetAccum,
    };
    offsetAccum += strokeLen;
    return seg;
  });

  const focused = segments.find(
    (s) => s.key === (hoveredKey || (activeKey && activeKey !== 'ALL' ? activeKey : null))
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-6">
        <div className="relative w-40 h-40 shrink-0 flex items-center justify-center">
          <svg viewBox="0 0 150 150" className="w-40 h-40 -rotate-90" role="img" aria-label={title}>
            <circle
              cx="75"
              cy="75"
              r={radius}
              fill="none"
              stroke="#f1f5f9"
              strokeWidth="22"
            />
            {segments.map((seg) => {
              const isHighlighted =
                hoveredKey === seg.key || (activeKey && activeKey !== 'ALL' && activeKey === seg.key);
              return (
                <circle
                  key={seg.key}
                  cx="75"
                  cy="75"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={isHighlighted ? 26 : 22}
                  strokeDasharray={seg.strokeDasharray}
                  strokeDashoffset={seg.strokeDashoffset}
                  className={onSelect ? 'cursor-pointer transition-all duration-150' : 'transition-all duration-150'}
                  opacity={
                    hoveredKey && hoveredKey !== seg.key
                      ? 0.4
                      : activeKey && activeKey !== 'ALL' && activeKey !== seg.key
                      ? 0.45
                      : 1
                  }
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onSelect?.(seg.key)}
                />
              );
            })}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
            <span className="text-[11px] font-medium text-slate-500 truncate max-w-[96px]">
              {focused ? focused.label : centerLabel}
            </span>
            <span className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {focused ? formatINR(focused.value, true) : centerValue}
            </span>
            {focused && (
              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                {focused.pct}%{focused.count !== undefined ? ` · ${focused.count}` : ''}
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 w-full space-y-2 text-xs">
          {segments.map((seg) => {
            const isSelected = activeKey === seg.key;
            return (
              <button
                key={seg.key}
                type="button"
                onMouseEnter={() => setHoveredKey(seg.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() => onSelect?.(seg.key)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-100 bg-slate-50/60 hover:bg-slate-100/70'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="font-medium text-slate-800 truncate">{seg.label}</span>
                  {seg.count !== undefined && (
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      ({seg.count})
                    </span>
                  )}
                </div>
                <div className="font-mono tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                  {formatINR(seg.value, true)}{' '}
                  <span className="text-slate-500 font-normal">({seg.pct}%)</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface BarComparisonChartProps {
  title: string;
  subtitle?: string;
  primarySeriesLabel: string;
  primaryColor?: string;
  secondarySeriesLabel?: string;
  secondaryColor?: string;
  data: ChartDatum[];
  activeKey?: string;
  onSelect?: (key: string) => void;
}

export function BarComparisonChart({
  title,
  subtitle,
  primarySeriesLabel,
  primaryColor = '#0f172a',
  secondarySeriesLabel,
  secondaryColor = '#d97706',
  data,
  activeKey,
  onSelect,
}: BarComparisonChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.value, d.secondaryValue ?? 0))
  );

  const chartHeight = 156;
  const groupWidth = 88;
  const svgWidth = Math.max(360, data.length * groupWidth + 24);
  const hoveredDatum = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs inline-block" style={{ backgroundColor: primaryColor }} />
            {primarySeriesLabel}
          </span>
          {secondarySeriesLabel && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-xs inline-block"
                style={{ backgroundColor: secondaryColor }}
              />
              {secondarySeriesLabel}
            </span>
          )}
        </div>
      </div>

      {/* Interactive Tooltip Strip */}
      <div className="min-h-[24px] px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono tabular-nums text-slate-700 flex flex-wrap items-center justify-between gap-2">
        {hoveredDatum ? (
          <>
            <span className="font-sans font-semibold text-slate-900">{hoveredDatum.label}</span>
            <span>
              {primarySeriesLabel}: <strong>{formatINR(hoveredDatum.value)}</strong>
              {hoveredDatum.count !== undefined ? ` (${hoveredDatum.count} accts)` : ''}
              {secondarySeriesLabel && hoveredDatum.secondaryValue !== undefined
                ? ` · ${secondarySeriesLabel}: ${formatINR(hoveredDatum.secondaryValue)}`
                : ''}
            </span>
          </>
        ) : (
          <span className="font-sans text-slate-500">
            Hover any bar for exact figures{onSelect ? ' · Click a bar group to filter accounts' : ''}
          </span>
        )}
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgWidth} ${chartHeight + 48}`}
          className="w-full min-w-[360px] h-52 select-none"
          role="img"
          aria-label={title}
        >
          {/* Baseline Grid Lines */}
          {[0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = 16 + chartHeight * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={12}
                y1={y}
                x2={svgWidth - 12}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
            );
          })}
          <line
            x1={12}
            y1={16 + chartHeight}
            x2={svgWidth - 12}
            y2={16 + chartHeight}
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />

          {data.map((d, idx) => {
            const cx = 18 + idx * groupWidth + groupWidth / 2;
            const hasSecondary = Boolean(secondarySeriesLabel);
            const barWidth = hasSecondary ? 22 : 34;
            const h1 = d.value > 0 ? Math.max(4, (d.value / maxVal) * chartHeight) : 0;
            const h2 =
              hasSecondary && (d.secondaryValue ?? 0) > 0
                ? Math.max(4, ((d.secondaryValue ?? 0) / maxVal) * chartHeight)
                : 0;
            const isSelected = activeKey && activeKey === d.key;
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={d.key}
                className={onSelect ? 'cursor-pointer' : ''}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => onSelect?.(d.key)}
              >
                {isSelected && (
                  <rect
                    x={cx - 38}
                    y={6}
                    width={76}
                    height={chartHeight + 12}
                    rx={6}
                    fill="#eff6ff"
                    stroke="#3b82f6"
                    strokeWidth="1"
                  />
                )}
                <rect
                  x={hasSecondary ? cx - barWidth - 2 : cx - barWidth / 2}
                  y={16 + chartHeight - h1}
                  width={barWidth}
                  height={h1}
                  rx={3}
                  fill={d.color || primaryColor}
                  opacity={hoveredIdx !== null && !isHovered ? 0.5 : 1}
                />
                {hasSecondary && (
                  <rect
                    x={cx + 2}
                    y={16 + chartHeight - h2}
                    width={barWidth}
                    height={h2}
                    rx={3}
                    fill={secondaryColor}
                    opacity={hoveredIdx !== null && !isHovered ? 0.5 : 1}
                  />
                )}
                <text
                  x={cx}
                  y={12 + chartHeight - Math.max(h1, h2)}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#475569"
                >
                  {formatINR(d.value, true)}
                </text>
                <text
                  x={cx}
                  y={16 + chartHeight + 16}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight={isSelected ? '700' : '500'}
                  fill={isSelected ? '#1d4ed8' : '#334155'}
                >
                  {d.label.length > 13 ? `${d.label.slice(0, 12)}…` : d.label}
                </text>
                {d.count !== undefined && (
                  <text
                    x={cx}
                    y={16 + chartHeight + 30}
                    textAnchor="middle"
                    fontSize="9"
                    fontFamily="IBM Plex Mono, monospace"
                    fill="#64748b"
                  >
                    {d.count} accts
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
