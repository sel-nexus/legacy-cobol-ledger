/** Verify shared history presentation and owned account navigation. */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { ActivityList } from './ActivityList';
import type { HistoryRecord } from '../types';
it('renders all types, exact cents, date, reference, status and transfer account links once', () => {
  const items: HistoryRecord[] = ['DEPOSIT', 'WITHDRAW', 'TRANSFER'].map((type, index) => ({ id: String(index), type: type as HistoryRecord['type'], amount: '25.01', date: '2026-01-01', reference: `REF${index}`, status: 'SUCCESS', accountId: 'A1001', destinationId: type === 'TRANSFER' ? 'A1002' : null }));
  render(<MemoryRouter><ActivityList items={items} /></MemoryRouter>);
  expect(screen.getAllByRole('row')).toHaveLength(4);
  expect(screen.getByRole('region', { name: 'Transaction activity table' })).toHaveAttribute('tabindex', '0');
  expect(screen.getByRole('table', { name: 'Transaction activity · newest first' })).toBeVisible();
  const transfer = screen.getByText('REF2').closest('tr')!;
  expect(within(transfer).getByText('Transfer')).toHaveClass('type-transfer');
  expect(within(transfer).getByText('25.01')).toBeVisible();
  expect(within(transfer).getByText('Success')).toBeVisible();
  expect(within(transfer).getByText('2026-01-01')).toHaveAttribute('datetime', '2026-01-01');
  expect(within(transfer).getByRole('link', { name: 'View destination ending 1002' })).toHaveAttribute('href', '/accounts/A1002');
  expect(screen.getByText('Withdrawal')).toHaveClass('type-withdraw');
  expect(screen.getByText('Deposit')).toHaveClass('type-deposit');
});
it('renders useful empty feedback without an empty or fabricated table', () => {
  render(<MemoryRouter><ActivityList items={[]} /></MemoryRouter>);
  expect(screen.getByText(/Successful money movements will appear/)).toBeVisible();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
