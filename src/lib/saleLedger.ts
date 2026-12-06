import type { AppDataSnapshot, CashAccount, Sale } from '../types';
import { round2 } from './calculations';

export function mapPaymentModeToAccountType(mode: string): CashAccount['accountType'] {
  const m = (mode || '').toUpperCase();
  if (m === 'PHONEPE' || m === 'UPI' || m === 'GPAY') return 'UPI';
  if (m === 'CARD' || m === 'BANK') return 'BANK';
  return 'CASH';
}

function adjustSaleCashAccounts(
  cashAccounts: CashAccount[],
  sale: Pick<Sale, 'paymentMode' | 'paymentSplit' | 'netTotal'>,
  receivedAtSaleTime: number,
  direction: 1 | -1
): void {
  if (sale.paymentMode === 'SPLIT' && sale.paymentSplit.length > 0) {
    for (const s of sale.paymentSplit) {
      if (s.mode !== 'CREDIT' && s.amount > 0) {
        const t = mapPaymentModeToAccountType(s.mode);
        const acct = cashAccounts.find((a) => a.accountType === t);
        if (acct) {
          acct.balance = round2(acct.balance + direction * s.amount);
        }
      }
    }
  } else if (sale.paymentMode !== 'CREDIT' && receivedAtSaleTime > 0) {
    const t = mapPaymentModeToAccountType(sale.paymentMode);
    const acct = cashAccounts.find((a) => a.accountType === t);
    if (acct) {
      acct.balance = round2(acct.balance + direction * receivedAtSaleTime);
    }
  }
}

/**
 * Applies a newly created or updated sale's stock, party receivable, and cash-account effects
 * onto an AppDataSnapshot (mutates a shallow-cloned snapshot cleanly for deterministic testing).
 */
export function applySaleEffectsToSnapshot(
  snap: AppDataSnapshot,
  sale: Sale
): void {
  const effectiveReceived = round2(Math.min(Math.max(0, sale.amountReceived), Math.max(0, sale.netTotal)));

  // 1. Deduct stock (for return lines with negative qty, subtracting negative qty restores stock)
  for (const line of sale.items) {
    if (!line.itemId) continue;
    const item = snap.items.find((i) => i.id === line.itemId);
    if (item) {
      item.currentStock = round2(item.currentStock - line.qty);
      item.updatedAt = new Date().toISOString();
    }
  }

  // 2. Increase party receivable if balanceDue > 0
  if (sale.partyId && sale.balanceDue > 0) {
    const party = snap.parties.find((p) => p.id === sale.partyId);
    if (party) {
      party.currentBalance = round2(party.currentBalance + sale.balanceDue);
    }
  }

  // 3. Credit cash/UPI/bank accounts
  adjustSaleCashAccounts(snap.cashAccounts, sale, effectiveReceived, 1);
}

/**
 * Reverses an existing sale's stock, party receivable, linked PAYMENT_IN receipts,
 * and cash-account effects from an AppDataSnapshot.
 * Returns the removed linked payment IDs.
 */
export function reverseSaleEffectsFromSnapshot(
  snap: AppDataSnapshot,
  sale: Sale
): { removedPaymentIds: string[] } {
  // 1. Restore stock (inverse of deducting line.qty)
  for (const line of sale.items) {
    if (!line.itemId) continue;
    const item = snap.items.find((i) => i.id === line.itemId);
    if (item) {
      item.currentStock = round2(item.currentStock + line.qty);
      item.updatedAt = new Date().toISOString();
    }
  }

  // 2. Find and reverse any linked PAYMENT_IN records created against this sale
  const linkedPayments = snap.payments.filter(
    (p) => p.saleId === sale.id && p.paymentType === 'PAYMENT_IN'
  );
  const linkedSum = round2(linkedPayments.reduce((sum, p) => sum + p.amount, 0));

  for (const pay of linkedPayments) {
    const acct =
      snap.cashAccounts.find((a) => a.id === pay.cashAccountId) ??
      snap.cashAccounts.find((a) => a.accountType === mapPaymentModeToAccountType(pay.mode));
    if (acct) {
      acct.balance = round2(acct.balance - pay.amount);
    }
  }
  const removedPaymentIds = linkedPayments.map((p) => p.id);
  if (removedPaymentIds.length > 0) {
    const removedSet = new Set(removedPaymentIds);
    snap.payments = snap.payments.filter((p) => !removedSet.has(p.id));
  }

  // 3. Reverse the remaining party balance due on this sale
  // (Initial receivable was sale.balanceDue + linkedSum; linked payments already reduced party balance by linkedSum)
  if (sale.partyId && sale.balanceDue > 0) {
    const party = snap.parties.find((p) => p.id === sale.partyId);
    if (party) {
      party.currentBalance = round2(party.currentBalance - sale.balanceDue);
    }
  }

  // 4. Reverse cash/UPI/bank credited at original sale time
  const receivedAtSaleTime = round2(
    Math.min(Math.max(0, sale.amountReceived - linkedSum), Math.max(0, sale.netTotal))
  );
  adjustSaleCashAccounts(snap.cashAccounts, sale, receivedAtSaleTime, -1);

  return { removedPaymentIds };
}

/**
 * Pure snapshot mutation for deleting a sale by ID.
 */
export function deleteSaleInSnapshot(snap: AppDataSnapshot, saleId: string): Sale {
  const idx = snap.sales.findIndex((s) => s.id === saleId);
  if (idx < 0) {
    throw new Error('Bill not found');
  }
  const existing = snap.sales[idx];
  reverseSaleEffectsFromSnapshot(snap, existing);
  snap.sales.splice(idx, 1);
  return existing;
}

/**
 * Pure snapshot mutation for updating an existing sale while preserving its id & invoiceNo.
 */
export function updateSaleInSnapshot(
  snap: AppDataSnapshot,
  saleId: string,
  input: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string }
): Sale {
  const idx = snap.sales.findIndex((s) => s.id === saleId);
  if (idx < 0) {
    throw new Error('Bill not found');
  }
  const existing = snap.sales[idx];
  reverseSaleEffectsFromSnapshot(snap, existing);

  const balanceDue = round2(Math.max(0, input.netTotal - input.amountReceived));
  const updated: Sale = {
    ...input,
    id: existing.id,
    invoiceNo: input.invoiceNo?.trim() || existing.invoiceNo,
    balanceDue,
  };

  applySaleEffectsToSnapshot(snap, updated);
  snap.sales[idx] = updated;
  return updated;
}
