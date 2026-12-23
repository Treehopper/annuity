import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '../theme/useTheme';

import { BalanceChart, type BalanceChartProps, type ChartSeries } from './BalanceChart';

jest.mock('@/composition', () => jest.requireActual('@/test-utils/panelCore').compositionMock);

/** 2024-01 … 2025-12, balance falling 1,000 €/month from 24,000 €; 2025 is an estimate. */
const points = Array.from({ length: 24 }, (_, i) => {
  const y = 2024 + Math.floor(i / 12);
  const m = String((i % 12) + 1).padStart(2, '0');
  return { date: `${y}-${m}-01`, balance: 23000 - i * 1000, estimate: y === 2025 };
});
const current: ChartSeries = { name: 'Current', color: 'chart1', opening: 24000, points };
const plan: ChartSeries = { name: 'Plan', color: 'chart2', points: points.slice(0, 12).map((p) => ({ ...p, balance: p.balance + 500, estimate: false })) };

const base: BalanceChartProps = {
  series: [current, plan],
  width: 300,
  formatMoney: (v) => `€${Math.round(v)}`,
  formatDate: (iso) => iso.slice(0, 7),
  accessibilityLabel: 'Balance chart',
  estimateLabel: 'estimate',
};

const draw = (props: Partial<BalanceChartProps> = {}) =>
  render(
    <ThemeProvider override={{ palette: 'classic', mode: 'light' }}>
      <BalanceChart {...base} {...props} />
    </ThemeProvider>,
  );

const all = (type: string) => screen.container.queryAll((n) => n.type === type);
const paths = () => all('RNSVGPath').map((p) => p.props);
const texts = () =>
  screen.container
    .queryAll((n) => n.type === 'RNSVGText' || n.type === 'RNSVGTSpan')
    .map((n) => String(n.props.content ?? ''));
const dash = (p: Record<string, unknown>) => String(p.strokeDasharray ?? '');
const surface = () => screen.getByLabelText('Balance chart').children[0] as never;

describe('BalanceChart (§6.15)', () => {
  it('draws nothing without points', async () => {
    await draw({ series: [{ name: 'Empty', color: 'chart1', points: [] }] });
    expect(screen.queryByLabelText('Balance chart')).toBeNull();
  });

  it('solid lines for actual/fixed values, dotted for estimates, one legend entry per series', async () => {
    await draw();
    const ps = paths();
    const solid = ps.filter((p) => !dash(p));
    const dotted = ps.filter((p) => dash(p));
    // current: solid + dotted; plan: solid only.
    expect(solid).toHaveLength(2);
    expect(dotted).toHaveLength(1);
    expect(screen.getByText('Current')).toBeTruthy();
    expect(screen.getByText('Plan')).toBeTruthy();
    expect(screen.getByText('··· estimate')).toBeTruthy();
    // y axis covers the opening balance (24k) with nice steps: 0k, 10k, 20k, 30k.
    expect(texts().filter((t) => /^\d+k$/.test(t))).toEqual(['0k', '10k', '20k', '30k']);
  });

  it('marks the fixed-rate end and today within range', async () => {
    await draw({ fixedEnd: { date: '2024-12-01', label: '12/2024' }, today: { date: '2024-06-15', label: 'today' } });
    // Grid lines are horizontal; the two markers are vertical and solid (dots only mean "estimate").
    const vertical = all('RNSVGLine').filter((l) => l.props.x1 === l.props.x2);
    expect(vertical).toHaveLength(2);
    expect(vertical.every((l) => !dash(l.props))).toBe(true);
    expect(texts().some((t) => t.includes('12/2024'))).toBe(true);
    expect(texts().some((t) => t.includes('today'))).toBe(true);
  });

  it('omits the today marker outside the plotted range', async () => {
    await draw({ today: { date: '2030-01-15', label: 'today' } });
    expect(texts().some((t) => t.includes('today'))).toBe(false);
  });

  it('long spans label every second year', async () => {
    const long = Array.from({ length: 20 }, (_, i) => ({ date: `${2020 + i}-01-01`, balance: 100000 - i * 5000, estimate: false }));
    await draw({ series: [{ name: 'Long', color: 'chart3', points: long }], width: 600 });
    const years = texts().filter((t) => /20\d\d/.test(t));
    // Starts with the payout month; 2020 would collide with it.
    expect(years[0]).toBe('2019-12');
    expect(years.some((t) => t === '2020')).toBe(false);
    expect(years.some((t) => t === '2021')).toBe(false);
    expect(years.some((t) => t === '2022')).toBe(true);
  });

  it('touch shows the values of the nearest month for every series', async () => {
    await draw({ width: 300 });
    // Plot area 44…288 px spans 2023-12 … 2025-12; x≈50 is the first payment (2024-01).
    await fireEvent(surface(), 'responderGrant', { nativeEvent: { locationX: 54 } });
    expect(screen.getByText('2024-01: Current €23000 · Plan €23500')).toBeTruthy();
    // Beyond the plan's last point: "–".
    await fireEvent(surface(), 'responderMove', { nativeEvent: { locationX: 288 } });
    expect(screen.getByText('2025-12: Current €0 · Plan –')).toBeTruthy();
  });

  // Regression: the readout disappeared 1.5 s after lifting the finger.
  it('the readout stays after the finger lifts; tapping the same month again hides it', async () => {
    jest.useFakeTimers();
    try {
      await draw({ width: 300 });
      await fireEvent(surface(), 'responderGrant', { nativeEvent: { locationX: 54 } });
      await fireEvent(surface(), 'responderRelease');
      await act(async () => jest.advanceTimersByTime(60_000));
      expect(screen.getByText(/^2024-01:/)).toBeTruthy();
      // Another month: moves the readout.
      await fireEvent(surface(), 'responderGrant', { nativeEvent: { locationX: 288 } });
      await fireEvent(surface(), 'responderRelease');
      expect(screen.getByText(/^2025-12:/)).toBeTruthy();
      // Dragging away from the shown month and back keeps it.
      await fireEvent(surface(), 'responderGrant', { nativeEvent: { locationX: 288 } });
      await fireEvent(surface(), 'responderMove', { nativeEvent: { locationX: 54 } });
      await fireEvent(surface(), 'responderRelease');
      expect(screen.getByText(/^2024-01:/)).toBeTruthy();
      // Tapping the shown month hides it.
      await fireEvent(surface(), 'responderGrant', { nativeEvent: { locationX: 54 } });
      await fireEvent(surface(), 'responderRelease');
      expect(screen.queryByText(/^2024-01:/)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  // Regression: the today marker used "warning", close to the orange chart2 line.
  it('marks today in chart3, a color the two detail series do not use', async () => {
    const third: ChartSeries = { ...plan, name: 'Third', color: 'chart3' };
    await draw({ series: [current, plan, third], today: { date: '2024-06-15', label: 'today' } });
    const todayStroke = all('RNSVGLine').find((l) => l.props.x1 === l.props.x2)!.props.stroke;
    const strokeOf = (i: number) => paths()[i]!.stroke;
    // Paths: current solid, current dotted, plan, third.
    expect(todayStroke).toEqual(strokeOf(3));
    expect(todayStroke).not.toEqual(strokeOf(0));
    expect(todayStroke).not.toEqual(strokeOf(2));
  });

  it('hover follows the longest series even when it is not the first', async () => {
    await draw({ series: [plan, current, { name: 'Empty', color: 'chart3', points: [] }] });
    await fireEvent(surface(), 'responderGrant', { nativeEvent: { locationX: 288 } });
    expect(screen.getByText('2025-12: Plan – · Current €0 · Empty –')).toBeTruthy();
  });

  it('a single point still renders', async () => {
    await draw({ series: [{ name: 'One', color: 'chart1', points: [{ date: '2024-01-01', balance: 5000, estimate: false }] }] });
    expect(paths()).toHaveLength(1);
    expect(texts().filter((t) => /^\d+k$/.test(t))).toEqual(['0k', '2k', '4k', '6k']);
  });

  // Regression: labels were Math.round(y / 1000) + 'k' (a 2,000 € loan showed 0k, 1k, 1k, 2k, 2k).
  it.each<[number, string[]]>([
    [2000, ['0k', '0.5k', '1k', '1.5k', '2k']],
    [10000, ['0k', '2.5k', '5k', '7.5k', '10k']],
    [0, ['0', '1']],
  ])('labels the y axis of a %i € loan without duplicates', async (balance, labels) => {
    await draw({ series: [{ name: 'S', color: 'chart1', points: [{ date: '2024-01-01', balance, estimate: false }] }] });
    expect(texts().filter((t) => /^[\d.]+k?$/.test(t) && !/^20\d\d$/.test(t))).toEqual(labels);
  });

  // Regression: paid off before the fixed-rate end, the marker was drawn outside the canvas.
  it('keeps the fixed-rate end marker inside the chart when it is after the last point', async () => {
    await draw({ fixedEnd: { date: '2027-06-01', label: '06/2027' } });
    const marker = all('RNSVGLine').find((l) => l.props.x1 === l.props.x2)!;
    expect(Number(marker.props.x1)).toBeLessThanOrEqual(300 - 12);
  });

  it('marks the balance left at the fixed-rate end on every series that has one', async () => {
    await draw({ fixedEnd: { date: '2024-12-01', label: 'Fixed-rate end 12/2024' } });
    expect(screen.getByTestId('fixed-end-point-Current')).toBeTruthy();
    expect(screen.getByTestId('fixed-end-point-Plan')).toBeTruthy();
  });

  it('no point when the loan is paid off before the fixed-rate end', async () => {
    const paidOff: ChartSeries = { name: 'Paid', color: 'chart1', points: [...points.slice(0, 11), { date: '2024-12-01', balance: 0, estimate: false }] };
    await draw({ series: [paidOff, plan], fixedEnd: { date: '2024-12-01', label: 'Fixed-rate end 12/2024' } });
    expect(screen.queryByTestId('fixed-end-point-Paid')).toBeNull();
    // Beyond the last point: no point either.
    await draw({ series: [paidOff], fixedEnd: { date: '2026-06-01', label: 'Fixed-rate end 06/2026' } });
    expect(screen.queryByTestId(/^fixed-end-point-/)).toBeNull();
  });

  // The label is always right of the marker (it used to flip to the left near the right edge).
  const markerAndLabel = () => {
    const marker = all('RNSVGLine').find((l) => l.props.x1 === l.props.x2)!;
    const labels = all('RNSVGText').filter((t) => t.queryAll((c) => /Fixed-rate|\d\d\/20\d\d/.test(String(c.props.content ?? ''))).length > 0 && t.props.testID !== 'x-start');
    const content = (t: (typeof labels)[number]) => t.queryAll((c) => c.props.content != null).map((c) => String(c.props.content)).join('');
    return { x: Number(marker.props.x1), labels: labels.map((t) => ({ x: Number(t.props.x[0]), anchor: t.props.font.textAnchor, text: content(t) })) };
  };
  const plotRight = () => Math.max(...all('RNSVGLine').filter((l) => l.props.y1 === l.props.y2).map((l) => Number(l.props.x2)));

  it('with room, the label sits on one line right of the marker', async () => {
    await draw({ fixedEnd: { date: '2024-03-01', label: 'Fixed-rate end 03/2024' } });
    const { x, labels } = markerAndLabel();
    expect(labels).toEqual([{ x: x + 4, anchor: 'start', text: 'Fixed-rate end 03/2024' }]);
    expect(plotRight()).toBe(300 - 12);
  });

  it('with less room, the date moves to a second line', async () => {
    await draw({ fixedEnd: { date: '2025-03-01', label: 'Fixed-rate end 03/2025' } });
    const { x, labels } = markerAndLabel();
    expect(labels.map((l) => l.text)).toEqual(['Fixed-rate end', '03/2025']);
    expect(labels.every((l) => l.x === x + 4 && l.anchor === 'start')).toBe(true);
    // Both lines fit between the marker and the canvas edge.
    expect(x + 4 + 'Fixed-rate end'.length * 5.6).toBeLessThanOrEqual(300);
  });

  it('at the right edge, the plot narrows so the label fits right of the marker', async () => {
    await draw({ fixedEnd: { date: '2025-12-01', label: 'Fixed-rate end 12/2025' } });
    const { x, labels } = markerAndLabel();
    expect(labels.map((l) => l.text)).toEqual(['Fixed-rate end', '12/2025']);
    expect(x).toBe(plotRight());
    expect(x + 4 + 'Fixed-rate end'.length * 5.6).toBeLessThanOrEqual(300);
  });

  // Regression: every month was its own subpath; the dash pattern restarted each time, so the line looked solid.
  it('draws each phase as one continuous subpath so the dots show', async () => {
    await draw();
    const ds = paths().map((p) => String(p.d));
    expect(ds.every((d) => d.split('M').length - 1 === 1)).toBe(true);
  });

  // Regression: 29 years at a 2-year step overlapped on a phone ("202520272029…").
  it('spaces the year labels so they do not overlap', async () => {
    const long = Array.from({ length: 29 }, (_, i) => ({ date: `${2025 + i}-01-01`, balance: 100000 - i * 3000, estimate: false }));
    await draw({ series: [{ name: 'Long', color: 'chart1', points: long }] });
    const xs = all('RNSVGText')
      .filter((t) => t.queryAll((c) => /^20\d\d$/.test(String(c.props.content ?? ''))).length > 0)
      .map((t) => Number(t.props.x[0]));
    expect(xs.length).toBeGreaterThan(3);
    xs.slice(1).forEach((x, i) => expect(x - xs[i]!).toBeGreaterThanOrEqual(32));
  });

  // Regression: with nothing dotted, "··· estimate" seemed to describe the fixed-rate end marker.
  it('lists "estimate" in the legend only when part of a line is dotted', async () => {
    await draw({ series: [plan], fixedEnd: { date: '2024-12-01', label: 'Fixed-rate end 12/2024' } });
    expect(screen.queryByText('··· estimate')).toBeNull();
  });

  it('the x axis starts at the payout month, one month before the first payment', async () => {
    await draw();
    expect(screen.getByTestId('x-start')).toBeTruthy();
    expect(texts()).toContain('2023-12');
  });

  it('mouse hover on web shows and hides the values', async () => {
    await draw();
    await fireEvent(surface(), 'mouseMove', { nativeEvent: { offsetX: 54 } });
    expect(screen.getByText(/^2024-01:/)).toBeTruthy();
    await fireEvent(surface(), 'mouseLeave');
    expect(screen.queryByText(/^2024-01:/)).toBeNull();
  });

  it('claims the responder for touches', async () => {
    await draw();
    const s = screen.getByLabelText('Balance chart').children[0] as unknown as { props: Record<string, () => boolean> };
    expect(s.props.onStartShouldSetResponder!()).toBe(true);
    expect(s.props.onMoveShouldSetResponder!()).toBe(true);
  });

  it('enforces a minimum width of 160 px', async () => {
    await draw({ width: 50, series: [{ name: 'Only', color: 'chart3', points: points.slice(0, 2) }] });
    expect(all('RNSVGSvgView')[0]!.props.width).toBe(160);
  });
});

it('marks recorded special repayments as dots on their line, with a legend entry', async () => {
  await draw({ series: [{ ...current, marks: ['2024-03-01', '2030-01-01'] }, plan], marksLabel: 'Recorded' });
  // Months outside the line (e.g. after payoff) get no dot.
  expect(screen.getByTestId('mark-Current-2024-03-01')).toBeTruthy();
  expect(screen.queryByTestId('mark-Current-2030-01-01')).toBeNull();
  expect(screen.getByText('Recorded')).toBeTruthy();
});

it('shows no marks legend without marks', async () => {
  await draw({ marksLabel: 'Recorded' });
  expect(screen.queryByText('Recorded')).toBeNull();
});
