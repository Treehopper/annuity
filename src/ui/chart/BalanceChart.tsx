import { useMemo, useRef, useState } from 'react';
import { View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import { Text } from '../components';
import { useTheme } from '../theme/useTheme';
import { space, systemFont } from '../theme/tokens';

export interface ChartSeries {
  name: string;
  color: 'chart1' | 'chart2' | 'chart3';
  /** Balance before the first payment (the loan amount). */
  opening?: number;
  /** Points: ISO date, balance, estimate flag (follow-up phase is drawn dotted). */
  points: { date: string; balance: number; estimate: boolean }[];
  /** Months with a recorded special repayment (actual or planned change), drawn as dots on the line. */
  marks?: string[];
}

export interface BalanceChartProps {
  series: ChartSeries[];
  width: number;
  height?: number;
  fixedEnd?: { date: string; label: string };
  today?: { date: string; label: string };
  formatMoney(v: number): string;
  formatDate(iso: string): string;
  accessibilityLabel: string;
  estimateLabel: string;
  /** Legend entry for the dots of `marks`. */
  marksLabel?: string;
}

const toYear = (iso: string) => Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) - 1) / 12;

/** Balance-over-time line chart on react-native-svg (§6.15). */
export function BalanceChart({ series, width, height = 200, fixedEnd, today, formatMoney, formatDate, accessibilityLabel, estimateLabel, marksLabel }: BalanceChartProps) {
  const { c } = useTheme();
  const [hover, setHover] = useState<number | undefined>();
  /** A tap on the month already shown hides the readout again (on release, unless the finger moved). */
  const tapToHide = useRef(false);
  const w = Math.max(160, width);
  const ih = height - PAD.t - PAD.b;

  const geo = useMemo(() => {
    const all = series.flatMap((s) => s.points);
    if (all.length === 0) return undefined;
    // Every series starts at the opening balance one month before its first payment.
    const x0 = Math.min(...all.map((p) => toYear(p.date))) - 1 / 12;
    // Include the fixed-rate end even when the loan is paid off before it (§6.5 reference case).
    const x1 = Math.max(...all.map((p) => toYear(p.date)), fixedEnd ? toYear(fixedEnd.date) : -Infinity);
    const { r, labelLines } = fixedEndLayout(fixedEnd, x0, x1, w);
    const pad = { ...PAD, r };
    const iw = w - pad.l - pad.r;
    const yMax = Math.max(...all.map((p) => p.balance), ...series.map((s) => s.opening ?? 0), 1);
    const step = niceStep(yMax / 4);
    const top = Math.ceil(yMax / step) * step;
    const sx = (x: number) => pad.l + ((x - x0) / Math.max(x1 - x0, 1 / 12)) * iw;
    const sy = (y: number) => pad.t + ih - (y / top) * ih;
    const yTicks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
    const span = Math.ceil(x1) - Math.floor(x0);
    // Every year, every 2nd beyond 12 years, and further apart when the labels (~32 px each) would overlap.
    const every = Math.max(span > 12 ? 2 : 1, Math.ceil((span * 32) / iw));
    // The axis starts with the payout month ("06.2024"); year labels too close to it are left out.
    const startYear = Math.floor(x0 + 1e-9);
    const start = `${startYear}-${String(Math.round((x0 - startYear) * 12) + 1).padStart(2, '0')}-01`;
    const xTicks: number[] = [];
    let first = Math.ceil(x0);
    while (sx(first) - sx(x0) < 56) first++;
    for (let y = first; y <= Math.floor(x1); y += every) xTicks.push(y);
    return { x0, x1, sx, sy, yTicks, xTicks, top, start, pad, labelLines };
  }, [series, fixedEnd, w, ih]);

  if (!geo) return null;
  const { sx, sy, pad } = geo;

  const paths = series.map((s) => {
    const first = s.points[0];
    const startX = first ? toYear(first.date) - 1 / 12 : 0;
    let solid = '';
    let dotted = '';
    let prev = { x: sx(startX), y: sy(openingOf(s)) };
    let prevEstimate: boolean | undefined;
    // One continuous subpath per phase: the dash pattern restarts at every "M", and a month is often < 1 px wide.
    for (const p of s.points) {
      const pt = { x: sx(toYear(p.date)), y: sy(p.balance) };
      const seg = `${p.estimate === prevEstimate ? '' : `M${prev.x.toFixed(1)},${prev.y.toFixed(1)}`}L${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      if (p.estimate) dotted += seg;
      else solid += seg;
      prev = pt;
      prevEstimate = p.estimate;
    }
    return { s, solid, dotted };
  });

  const nearest = (x: number) => {
    const longest = series.reduce((a, b) => (b.points.length > a.points.length ? b : a), series[0]!);
    let best = 0;
    let dist = Infinity;
    longest.points.forEach((p, i) => {
      const d = Math.abs(sx(toYear(p.date)) - x);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    return best;
  };
  const onMove = (e: GestureResponderEvent) => {
    tapToHide.current = false;
    setHover(nearest(e.nativeEvent.locationX));
  };
  const onGrant = (e: GestureResponderEvent) => {
    const i = nearest(e.nativeEvent.locationX);
    tapToHide.current = i === hover;
    setHover(i);
  };

  const hoverDate = hover !== undefined ? series.reduce((a, b) => (b.points.length > a.points.length ? b : a), series[0]!).points[hover]?.date : undefined;

  return (
    <View accessible accessibilityLabel={accessibilityLabel} style={{ gap: space.s }}>
      <View
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={onGrant}
        onResponderMove={onMove}
        // The readout stays after the finger lifts; tapping the same month again hides it.
        onResponderRelease={() => tapToHide.current && setHover(undefined)}
        {...({ onMouseMove: (e: { nativeEvent: { offsetX: number } }) => onMove({ nativeEvent: { locationX: e.nativeEvent.offsetX } } as never), onMouseLeave: () => setHover(undefined) } as object)}>
        <Svg width={w} height={height}>
          {geo.yTicks.map((y) => (
            <G key={`y${y}`}>
              <Line x1={pad.l} x2={w - pad.r} y1={sy(y)} y2={sy(y)} stroke={c.border} strokeWidth={1} />
              <SvgText x={pad.l - 6} y={sy(y) + 4} fontSize={10} fontFamily={systemFont} fill={c.textMuted} textAnchor="end">
                {axisLabel(y, geo.top)}
              </SvgText>
            </G>
          ))}
          <SvgText x={pad.l} y={height - 8} fontSize={10} fontFamily={systemFont} fill={c.textMuted} textAnchor="start" testID="x-start">
            {formatDate(geo.start)}
          </SvgText>
          {geo.xTicks.map((x) => (
            <SvgText key={`x${x}`} x={sx(x)} y={height - 8} fontSize={10} fontFamily={systemFont} fill={c.textMuted} textAnchor="middle">
              {String(x)}
            </SvgText>
          ))}
          {fixedEnd ? <FixedEndMarker x={sx(toYear(fixedEnd.date))} lines={geo.labelLines} top={pad.t} bottom={pad.t + ih} color={c.textMuted} /> : null}
          {today && toYear(today.date) >= geo.x0 && toYear(today.date) <= geo.x1 ? (
            <G>
              <Line x1={sx(toYear(today.date))} x2={sx(toYear(today.date))} y1={pad.t} y2={pad.t + ih} stroke={c.chart3} strokeWidth={1.5} />
              {/* Line in chart3 (never a series in the detail chart, distinct from chart1/chart2); the label keeps text contrast. */}
              <SvgText x={sx(toYear(today.date)) + 4} y={pad.t + ih - 4} fontSize={10} fontFamily={systemFont} fill={c.textMuted}>
                {today.label}
              </SvgText>
            </G>
          ) : null}
          {paths.map(({ s, solid, dotted }) => (
            <G key={s.name}>
              {solid ? <Path d={solid} stroke={c[s.color]} strokeWidth={2} fill="none" /> : null}
              {dotted ? <Path d={dotted} stroke={c[s.color]} strokeWidth={2} fill="none" strokeDasharray="2,4" strokeLinecap="round" /> : null}
            </G>
          ))}
          {fixedEnd
            ? series.map((s) => {
                // Balance at the fixed-rate end; none when the loan is paid off before it.
                const p = s.points.find((q) => q.date.slice(0, 7) === fixedEnd.date.slice(0, 7));
                return p && p.balance > 0 ? (
                  <Circle key={`fe-${s.name}`} testID={`fixed-end-point-${s.name}`} cx={sx(toYear(p.date))} cy={sy(p.balance)} r={4} fill={c.surface} stroke={c[s.color]} strokeWidth={2} />
                ) : null;
              })
            : null}
          {series.flatMap((s) =>
            (s.marks ?? []).map((d) => {
              const p = s.points.find((q) => q.date.slice(0, 7) === d.slice(0, 7));
              return p ? <Circle key={`m-${s.name}-${d}`} testID={`mark-${s.name}-${d}`} cx={sx(toYear(p.date))} cy={sy(p.balance)} r={3} fill={c[s.color]} /> : null;
            }),
          )}
          {hoverDate ? <Line x1={sx(toYear(hoverDate))} x2={sx(toYear(hoverDate))} y1={pad.t} y2={pad.t + ih} stroke={c.text} strokeWidth={1} /> : null}
        </Svg>
      </View>
      {hoverDate ? (
        <Text variant="small" style={{ fontVariant: ['tabular-nums'] }}>
          {formatDate(hoverDate)}:{' '}
          {series
            .map((s) => {
              const p = s.points.find((q) => q.date === hoverDate);
              return `${s.name} ${p ? formatMoney(p.balance) : '–'}`;
            })
            .join(' · ')}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.l }}>
        {series.map((s) => (
          <View key={s.name} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <View style={{ width: 16, height: 3, backgroundColor: c[s.color], borderRadius: 2 }} />
            <Text variant="small">{s.name}</Text>
          </View>
        ))}
        {/* Only when something is drawn dotted; marker lines are solid so dots always mean "estimate". */}
        {paths.some((p) => p.dotted) ? <Text variant="small">{`··· ${estimateLabel}`}</Text> : null}
        {marksLabel && series.some((s) => s.marks?.length) ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.chart1 }} />
            <Text variant="small">{marksLabel}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const PAD = { l: 44, r: 12, t: 12, b: 26 };
/** Rough width of one character of a 10 px system-font label. */
const CHAR_W = 5.6;

/**
 * The fixed-rate end label always sits right of its marker: on one line if it fits, else with the date on
 * a second line; if even that does not fit (marker near the right edge), the right padding grows to make room.
 */
function fixedEndLayout(fixedEnd: { date: string; label: string } | undefined, x0: number, x1: number, w: number) {
  if (!fixedEnd) return { r: PAD.r, labelLines: [] as string[] };
  const f = (toYear(fixedEnd.date) - x0) / Math.max(x1 - x0, 1 / 12);
  const room = (r: number) => (1 - f) * (w - PAD.l - r) + r - 4;
  const width = (lines: string[]) => Math.max(...lines.map((l) => l.length)) * CHAR_W;
  const one = [fixedEnd.label];
  if (width(one) <= room(PAD.r)) return { r: PAD.r, labelLines: one };
  const cut = fixedEnd.label.lastIndexOf(' ');
  const two = cut > 0 ? [fixedEnd.label.slice(0, cut), fixedEnd.label.slice(cut + 1)] : one;
  // room(r) >= width  ⇔  r >= (width + 4 − (1 − f)(w − l)) / f
  const r = f > 0 ? Math.max(PAD.r, Math.ceil((width(two) + 4 - (1 - f) * (w - PAD.l)) / f)) : PAD.r;
  return { r, labelLines: two };
}

/** Vertical line at the fixed-rate end with its label to the right. */
function FixedEndMarker({ x, lines, top, bottom, color }: { x: number; lines: string[]; top: number; bottom: number; color: string }) {
  return (
    <G>
      <Line x1={x} x2={x} y1={top} y2={bottom} stroke={color} strokeWidth={1} />
      {lines.map((line, i) => (
        <SvgText key={i} x={x + 4} y={top + 10 + i * 12} fontSize={10} fontFamily={systemFont} fill={color} textAnchor="start">
          {line}
        </SvgText>
      ))}
    </G>
  );
}

/** Y axis label: thousands as "k" (up to 2 decimals, e.g. "2.5k"), small scales as plain numbers. */
function axisLabel(y: number, top: number): string {
  if (top < 1000) return String(Math.round(y));
  return `${Number((y / 1000).toFixed(2))}k`;
}

function openingOf(s: ChartSeries): number {
  return s.opening ?? s.points[0]?.balance ?? 0;
}

function niceStep(raw: number): number {
  const mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}
