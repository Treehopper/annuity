import { baseSpecial, buildSchedule, computeKpis, monthsBetween, toMoney, type Loan, type LoanKpis, type OverrideKind, type ScheduleRow, type SpecialRepaymentOverride } from '@alp/core';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';

import { parseMoneyInput, useFormat, type Formatter } from '@/features/format';
import { useLoan, useProjection, useToday } from '@/features/projections';
import { useAppStore } from '@/store/appStore';
import { Banner, Button, Card, Chip, Field, IconButton, SectionTitle, Text, Toggle, ValueRow } from '@/ui/components';
import { DateField } from '@/ui/fields/DateField';
import { usePanelChrome } from '@/ui/layout/chrome';
import { AdaptiveSheet, askConfirm } from '@/ui/overlays';
import { useTheme } from '@/ui/theme/useTheme';
import { radius, space, tabular } from '@/ui/theme/tokens';

export interface SpecialsPanelProps {
  loanId: string;
  /** Opens the correction sheet for this payment date (deep link, schedule row). */
  date?: string;
}

const KINDS: OverrideKind[] = ['asPlanned', 'changed', 'skipped', 'additional'];

/** Special repayments & corrections of a running loan (§6.7): actuals, planned changes, confirmations. */
export function SpecialsPanel({ loanId, date }: SpecialsPanelProps) {
  const { t } = useTranslation();
  const f = useFormat();
  const { c } = useTheme();
  const today = useToday();
  const loan = useLoan(loanId);
  const current = useProjection(loan, 'current');
  const plain = useProjection(loan, 'withoutCorrections');
  const [sheet, setSheet] = useState<{ date?: string } | undefined>(date ? { date } : undefined);
  const [busy, setBusy] = useState(false);

  usePanelChrome({ title: t('specials.title'), badge: loan ? { status: loan.status, label: t(`status.${loan.status}`) } : undefined }, [t, loan?.status]);

  if (!loan || !current || !plain) return <Text style={{ padding: space.l }}>{t('err.loan.notFound')}</Text>;
  if (loan.status !== 'active') return <Text style={{ padding: space.l }}>{t('specials.onlyActive')}</Text>;

  const plannedAt = plannedAmount(loan, plain.schedule);
  const dates = new Set(current.schedule.map((r) => r.date));
  const toConfirm = current.schedule.filter((r) => r.specialStatus === 'unconfirmed');
  const orphaned = loan.specialOverrides.filter((o) => !dates.has(o.date)).length;
  // Confirmations "as planned" change nothing; they are only counted. Deviations are listed.
  const confirmedAsPlanned = loan.specialOverrides.filter((o) => o.kind === 'asPlanned').length;
  const overrides = loan.specialOverrides.filter((o): o is Deviation => o.kind !== 'asPlanned').sort((a, b) => a.date.localeCompare(b.date));

  const confirmAll = async () => {
    const ok = await askConfirm({
      title: t('specials.confirmAllTitle', { count: toConfirm.length }),
      text: t('specials.confirmAllText'),
      confirmLabel: t('common.confirm'),
      cancelLabel: t('common.cancel'),
    });
    if (!ok) return;
    setBusy(true);
    await useAppStore.getState().confirmPastAsPlanned(loan.id);
    setBusy(false);
  };

  return (
    <ScrollView
      contentContainerStyle={{
        padding: space.l,
        gap: space.m,
        paddingBottom: space.xxl,
        maxWidth: 720,
        width: '100%',
        alignSelf: 'center',
      }}
      testID="specials">
      <Text variant="muted">{t('specials.intro')}</Text>
      {orphaned > 0 ? <Banner icon="warning-outline" tone="warning" text={t('specials.orphaned', { count: orphaned })} /> : null}

      {toConfirm.length > 0 ? (
        <>
          <SectionTitle>{t('specials.toConfirm')}</SectionTitle>
          <Card testID="to-confirm">
            {toConfirm.map((r) => (
              <View
                key={r.date}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.s,
                }}
                testID={`to-confirm-${r.date}`}>
                <Text style={[{ flex: 1 }, tabular]}>
                  {f.monthYear(r.date)} {f.money(r.special)} <Text variant="small">({t('schedule.statuses.planned')})</Text>
                </Text>
                <IconButton icon="checkmark" label={t('schedule.confirmAsPlanned')} testID={`confirm-${r.date}`} onPress={() => useAppStore.getState().confirmAsPlanned(loan.id, r.date)} />
                <IconButton icon="create-outline" label={t('specials.correct')} testID={`correct-${r.date}`} onPress={() => setSheet({ date: r.date })} />
              </View>
            ))}
            {toConfirm.length > 1 ? <Button kind="secondary" icon="checkmark-done" label={t('specials.confirmAll')} loading={busy} onPress={confirmAll} testID="confirm-all" /> : null}
          </Card>
        </>
      ) : null}

      <SectionTitle>{t('specials.recorded')}</SectionTitle>
      <Card testID="recorded">
        {overrides.length === 0 ? <Text variant="muted">{t('specials.none')}</Text> : null}
        {overrides.map((o) => (
          <Pressable
            key={o.id}
            accessibilityRole="button"
            onPress={() => setSheet({ date: o.date })}
            testID={`override-${o.date}`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.s,
              paddingVertical: space.xs,
              borderRadius: radius.m,
              backgroundColor: pressed ? c.surfaceAlt : 'transparent',
            })}>
            <View style={{ flex: 1 }}>
              <Text style={tabular}>
                {f.monthYear(o.date)} {describeOverride(o, plannedAt(o.date), f, t)}
              </Text>
              <Text variant="small" color={!dates.has(o.date) ? 'warning' : undefined}>
                {[!dates.has(o.date) ? t('specials.noPaymentDate') : t(o.confirmed ? 'specials.booked' : 'specials.plannedChange'), o.note].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Text color="primary">✎</Text>
          </Pressable>
        ))}
        {confirmedAsPlanned > 0 ? (
          <Text variant="small" testID="confirmed-count">
            {t('specials.confirmedCount', { count: confirmedAsPlanned })}
          </Text>
        ) : null}
        <Button kind="secondary" icon="add" label={t('specials.add')} onPress={() => setSheet({})} testID="add-special" />
      </Card>

      {overrides.length > 0 ? <Effect before={plain.kpis} after={current.kpis} f={f} /> : null}

      <Text variant="small">{t('specials.assumption')}</Text>

      {sheet ? (
        <CorrectionSheet
          loan={loan}
          rows={current.schedule}
          initialDate={sheet.date ?? nextFreeDate(current.schedule, loan, today)}
          plannedAt={plannedAt}
          before={current.kpis}
          today={today}
          onClose={() => setSheet(undefined)}
        />
      ) : null}
    </ScrollView>
  );
}

/** A new entry starts at the next payment date without a correction yet (else the last payment). */
function nextFreeDate(rows: ScheduleRow[], loan: Loan, today: string) {
  const taken = new Set(loan.specialOverrides.map((o) => o.date));
  return (rows.find((r) => r.date >= today && !taken.has(r.date)) ?? rows[rows.length - 1]!).date;
}

/** The amount the plan has for a date: the uncorrected schedule's row, else the rules. */
function plannedAmount(loan: Loan, plain: ScheduleRow[]) {
  const byDate = new Map(plain.map((r) => [r.date, r.special]));
  return (d: string) => byDate.get(d) ?? toMoney(baseSpecial(loan.specialRules, d));
}

type Deviation = SpecialRepaymentOverride & { kind: Exclude<OverrideKind, 'asPlanned'> };

function describeOverride(o: Deviation, planned: string, f: Formatter, t: TFunction) {
  switch (o.kind) {
    case 'changed':
      return t('specials.desc.changed', { amount: f.money(o.amount ?? '0'), planned: f.money(planned) });
    case 'skipped':
      return t('specials.desc.skipped', { planned: f.money(planned) });
    case 'additional':
      return t('specials.desc.additional', { amount: f.money(o.amount ?? '0') });
  }
}

/** What the corrections change compared to the plan without them (§6.7). */
function Effect({ before, after, f, testID = 'effect' }: { before: LoanKpis; after: LoanKpis; f: Formatter; testID?: string }) {
  const { t } = useTranslation();
  const months = monthsBetween(before.payoff.date, after.payoff.date);
  const interest = Number(after.payoff.totalInterest) - Number(before.payoff.totalInterest);
  const balance = Number(after.atFixedRateEnd.balance) - Number(before.atFixedRateEnd.balance);
  const tone = (v: number) => (v < -0.004 ? 'positive' : v > 0.004 ? 'warning' : 'text');
  const monthsText = months === 0 ? '±0' : `${months > 0 ? '+' : '−'}${t('common.months', { count: Math.abs(months) })}`;
  return (
    <View testID={testID}>
      <SectionTitle>{t('specials.effect')}</SectionTitle>
      <Card>
        <ValueRow label={t('detail.deltaPayoff')} value={`${f.monthYear(before.payoff.date)} → ${f.monthYear(after.payoff.date)}  ${monthsText}`} color={tone(months)} />
        <ValueRow label={t('detail.deltaBalance')} value={f.moneyDelta(balance)} color={tone(balance)} />
        <ValueRow label={t('detail.deltaInterest')} value={f.moneyDelta(interest)} color={tone(interest)} />
      </Card>
    </View>
  );
}

interface CorrectionSheetProps {
  loan: Loan;
  rows: ScheduleRow[];
  initialDate: string;
  plannedAt(date: string): string;
  /** Key figures before this change. */
  before: LoanKpis;
  today: string;
  onClose(): void;
}

/** Edit correction (§6.8). The effect preview updates while typing. */
function CorrectionSheet({ loan, rows, initialDate, plannedAt, before, today, onClose }: CorrectionSheetProps) {
  const { t, i18n } = useTranslation();
  const f = useFormat();
  const lang = i18n.language === 'de' ? 'de' : 'en';
  const find = (d: string) => loan.specialOverrides.find((o) => o.date === d);
  // Opened on a recorded month: edit it. Otherwise a new entry, whose month can be chosen.
  const [isNew] = useState(() => !find(initialDate));
  const [existing, setExisting] = useState(() => find(initialDate));
  const [date, setDate] = useState(initialDate);
  const [dateError, setDateError] = useState<string | undefined>();
  const [kind, setKind] = useState<OverrideKind>(existing?.kind ?? 'changed');
  const [amount, setAmount] = useState(existing?.amount ? f.moneyInput(existing.amount) : '');
  const [confirmed, setConfirmed] = useState(existing?.confirmed ?? initialDate <= today);
  const [note, setNote] = useState(existing?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();

  const needsAmount = kind === 'changed' || kind === 'additional';
  const parsed = needsAmount ? parseMoneyInput(amount, lang) : undefined;
  const amountInvalid = needsAmount && (parsed === undefined || Number(parsed) <= 0);
  const valid = !amountInvalid && !dateError;
  const override: Omit<SpecialRepaymentOverride, 'id'> & { id?: string } = {
    ...(existing ? { id: existing.id } : {}),
    date,
    kind,
    ...(needsAmount ? { amount: parsed } : {}),
    confirmed: kind === 'asPlanned' || confirmed,
    ...(note.trim() ? { note: note.trim() } : {}),
  };

  const key = valid ? JSON.stringify(override) : '';
  const after = useMemo(() => {
    if (!key) return undefined;
    const o = JSON.parse(key) as SpecialRepaymentOverride;
    const next: Loan = { ...loan, specialOverrides: [...loan.specialOverrides.filter((x) => x.id !== o.id && x.date !== o.date), { ...o, id: o.id ?? 'preview' }] };
    return computeKpis(next, buildSchedule(next, { today }), today);
  }, [loan, today, key]);

  const onDate = (iso: string | undefined) => {
    if (!iso) return;
    // Special repayments are booked with the regular payment: snap to that month's payment date.
    const row = rows.find((r) => r.date.slice(0, 7) === iso.slice(0, 7));
    const d = row?.date ?? iso;
    setDateError(row ? undefined : t('specials.noPaymentDate'));
    setDate(d);
    // A month already recorded (e.g. confirmed as planned) is edited, not duplicated.
    const o = find(d);
    setExisting(o);
    if (o) {
      setKind(o.kind);
      setAmount(o.amount ? f.moneyInput(o.amount) : '');
      setNote(o.note ?? '');
    }
    // A past month was most likely paid already; a future one is a planned change.
    setConfirmed(o?.confirmed ?? d <= today);
  };

  const save = async () => {
    setBusy(true);
    const res = await useAppStore.getState().setOverride(loan.id, override);
    setBusy(false);
    if (res.ok) onClose();
    else setSaveError(t(res.issues[0]!.messageKey));
  };
  const remove = async () => {
    setBusy(true);
    await useAppStore.getState().removeOverride(loan.id, existing!.id);
    setBusy(false);
    onClose();
  };

  return (
    <AdaptiveSheet
      visible
      title={t('specials.sheetTitle', { date: f.monthYear(date) })}
      onClose={onClose}
      testID="correction-sheet"
      footer={
        <>
          {existing ? <Button kind="ghost" label={t('common.delete')} onPress={remove} disabled={busy} testID="correction-delete" /> : null}
          <Button label={t('common.save')} onPress={save} disabled={!valid} loading={busy} testID="correction-save" />
        </>
      }>
      {isNew ? <DateField label={t('specials.date')} value={date} onChange={onDate} error={dateError} testID="correction-date" /> : null}
      <Text variant="muted" testID="correction-planned">
        {t('specials.planned', { amount: f.money(plannedAt(date)) })}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {KINDS.map((k) => (
          <Chip key={k} label={t(`specials.kinds.${k}`)} selected={kind === k} onPress={() => setKind(k)} testID={`kind-${k}`} />
        ))}
      </View>
      {needsAmount ? (
        <Field
          label={t(kind === 'additional' ? 'specials.amountAdditional' : 'specials.amount')}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          inputMode="decimal"
          align="right"
          suffix="€"
          error={amountInvalid && amount.trim() !== '' ? t('err.override.amount') : undefined}
          testID="correction-amount"
        />
      ) : null}
      {kind === 'asPlanned' ? null : <Toggle label={t('specials.booked')} hint={t('specials.bookedHint')} value={confirmed} onChange={setConfirmed} />}
      <Field label={t('edit.notes')} value={note} onChangeText={setNote} maxLength={2000} testID="correction-note" />
      {after ? (
        <View testID="correction-effect">
          <ValueRow label={t('detail.deltaPayoff')} value={`${f.monthYear(before.payoff.date)} → ${f.monthYear(after.payoff.date)}`} />
          <ValueRow label={t('detail.deltaInterest')} value={f.moneyDelta(Number(after.payoff.totalInterest) - Number(before.payoff.totalInterest))} />
        </View>
      ) : null}
      {saveError ? (
        <Text color="danger" accessibilityLiveRegion="polite">
          {saveError}
        </Text>
      ) : null}
    </AdaptiveSheet>
  );
}
