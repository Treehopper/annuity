import { Redirect, useLocalSearchParams } from 'expo-router';

import { useLoanNavigation } from '@/features/navigation';
import { useLoan } from '@/features/projections';
import { SpecialsPanel } from '@/panels/SpecialsPanel';
import { PanelHost } from '@/ui/layout/PanelHost';
import { useLayoutClass } from '@/ui/layout/layout';

/** Special repayments & corrections (§6.7); `?date=` opens the correction sheet for that date (§6.8, reminder deep link). */
export default function SpecialsRoute() {
  const { id, date } = useLocalSearchParams<{ id: string; date?: string }>();
  const nav = useLoanNavigation();
  const cls = useLayoutClass();
  const loan = useLoan(id);
  if (!loan) return <Redirect href="/" />;
  return (
    <PanelHost variant={cls === 'compact' ? 'stack' : 'pane'} onBack={() => nav.backToLoan(loan.id)}>
      <SpecialsPanel key={date ?? ''} loanId={loan.id} date={date} />
    </PanelHost>
  );
}
