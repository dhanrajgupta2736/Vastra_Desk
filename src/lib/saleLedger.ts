import type {
  AppDataSnapshot,
  CashAccount,
  Item,
  Party,
  PaymentRecord,
  Purchase,
  Sale,
  TagQueueEntry,
} from '../types';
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
        const idx = cashAccounts.findIndex((a) => a.accountType === t);
        if (idx >= 0) {
          cashAccounts[idx] = {
            ...cashAccounts[idx],
            balance: round2(cashAccounts[idx].balance + direction * s.amount),
          };
        }
      }
    }
  } else if (sale.paymentMode !== 'CREDIT' && receivedAtSaleTime > 0) {
    const t = mapPaymentModeToAccountType(sale.paymentMode);
    const idx = cashAccounts.findIndex((a) => a.accountType === t);
    if (idx >= 0) {
      cashAccounts[idx] = {
        ...cashAccounts[idx],
        balance: round2(cashAccounts[idx].balance + direction * receivedAtSaleTime),
      };
    }
  }
}

/**
 * Applies a newly created or updated sale's stock, party receivable, and cash-account effects
 * onto an AppDataSnapshot (replaces touched element references safely so Shallow-cloned snapshots don't alias prior state).
 */
export function applySaleEffectsToSnapshot(
  snap: AppDataSnapshot,
  sale: Sale
): void {
  const effectiveReceived = round2(Math.min(Math.max(0, sale.amountReceived), Math.max(0, sale.netTotal)));
  const now = new Date().toISOString();

  // 1. Deduct stock (for return lines with negative qty, subtracting negative qty restores stock)
  const itemIdxById = new Map<string, number>();
  for (let i = 0; i < snap.items.length; i += 1) {
    itemIdxById.set(snap.items[i].id, i);
  }
  for (const line of sale.items) {
    if (!line.itemId) continue;
    const idx = itemIdxById.get(line.itemId);
    if (idx !== undefined) {
      const item = snap.items[idx];
      snap.items[idx] = {
        ...item,
        currentStock: round2(item.currentStock - line.qty),
        updatedAt: now,
      };
    }
  }

  // 2. Increase party receivable if balanceDue > 0
  if (sale.partyId && sale.balanceDue > 0) {
    const pIdx = snap.parties.findIndex((p) => p.id === sale.partyId);
    if (pIdx >= 0) {
      const party = snap.parties[pIdx];
      snap.parties[pIdx] = {
        ...party,
        currentBalance: round2(party.currentBalance + sale.balanceDue),
      };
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
  const now = new Date().toISOString();
  const itemIdxById = new Map<string, number>();
  for (let i = 0; i < snap.items.length; i += 1) {
    itemIdxById.set(snap.items[i].id, i);
  }

  // 1. Restore stock (inverse of deducting line.qty)
  for (const line of sale.items) {
    if (!line.itemId) continue;
    const idx = itemIdxById.get(line.itemId);
    if (idx !== undefined) {
      const item = snap.items[idx];
      snap.items[idx] = {
        ...item,
        currentStock: round2(item.currentStock + line.qty),
        updatedAt: now,
      };
    }
  }

  // 2. Find and reverse any linked PAYMENT_IN records created against this sale
  const linkedPayments = snap.payments.filter(
    (p) => p.saleId === sale.id && p.paymentType === 'PAYMENT_IN'
  );
  const linkedSum = round2(linkedPayments.reduce((sum, p) => sum + p.amount, 0));

  for (const pay of linkedPayments) {
    let acctIdx = pay.cashAccountId
      ? snap.cashAccounts.findIndex((a) => a.id === pay.cashAccountId)
      : -1;
    if (acctIdx < 0) {
      const fallbackType = mapPaymentModeToAccountType(pay.mode);
      acctIdx = snap.cashAccounts.findIndex((a) => a.accountType === fallbackType);
    }
    if (acctIdx >= 0) {
      const acct = snap.cashAccounts[acctIdx];
      snap.cashAccounts[acctIdx] = {
        ...acct,
        balance: round2(acct.balance - pay.amount),
      };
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
    const pIdx = snap.parties.findIndex((p) => p.id === sale.partyId);
    if (pIdx >= 0) {
      const party = snap.parties[pIdx];
      snap.parties[pIdx] = {
        ...party,
        currentBalance: round2(party.currentBalance - sale.balanceDue),
      };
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

/**
 * Shallow-clones snapshot container arrays so ledger/entity updates produce a fresh React state snapshot
 * in < 0.2ms without mutating previous state or deep-cloning 10k+ untouched records.
 */
function cloneSnapshotContainers(snap: AppDataSnapshot): AppDataSnapshot {
  return {
    ...snap,
    settings: { ...snap.settings },
    cashAccounts: [...snap.cashAccounts],
    items: [...snap.items],
    parties: [...snap.parties],
    sales: [...snap.sales],
    purchases: [...snap.purchases],
    payments: [...snap.payments],
    tagQueue: [...snap.tagQueue],
  };
}

export function withCreatedSale(
  prev: AppDataSnapshot,
  sale: Sale,
  bumpInvoiceCounter: boolean
): AppDataSnapshot {
  const next = cloneSnapshotContainers(prev);
  applySaleEffectsToSnapshot(next, sale);
  next.sales.unshift(sale);
  if (bumpInvoiceCounter) {
    const parsedNo = Number(sale.invoiceNo);
    next.settings.nextInvoiceNo = Number.isFinite(parsedNo)
      ? Math.max(next.settings.nextInvoiceNo + 1, parsedNo + 1)
      : next.settings.nextInvoiceNo + 1;
  }
  return next;
}

export function withUpdatedSale(
  prev: AppDataSnapshot,
  saleId: string,
  updated: Sale
): AppDataSnapshot {
  const next = cloneSnapshotContainers(prev);
  const idx = next.sales.findIndex((s) => s.id === saleId);
  if (idx >= 0) {
    reverseSaleEffectsFromSnapshot(next, next.sales[idx]);
    applySaleEffectsToSnapshot(next, updated);
    next.sales[idx] = updated;
  } else {
    applySaleEffectsToSnapshot(next, updated);
    next.sales.unshift(updated);
  }
  return next;
}

export function withDeletedSale(prev: AppDataSnapshot, saleId: string): AppDataSnapshot {
  const idx = prev.sales.findIndex((s) => s.id === saleId);
  if (idx < 0) return prev;
  const next = cloneSnapshotContainers(prev);
  deleteSaleInSnapshot(next, saleId);
  return next;
}

export function applyPurchaseEffectsToSnapshot(snap: AppDataSnapshot, purchase: Purchase): void {
  const now = new Date().toISOString();
  const itemIdxById = new Map<string, number>();
  for (let i = 0; i < snap.items.length; i += 1) {
    itemIdxById.set(snap.items[i].id, i);
  }

  for (const line of purchase.items) {
    if (!line.itemId) continue;
    const idx = itemIdxById.get(line.itemId);
    if (idx !== undefined) {
      const item = snap.items[idx];
      snap.items[idx] = {
        ...item,
        currentStock: round2(item.currentStock + line.qty),
        purchasePrice: line.purchaseRate,
        retailPrice: line.retailPriceSnapshot > 0 ? line.retailPriceSnapshot : item.retailPrice,
        wholesalePrice:
          line.wholesalePriceSnapshot > 0 ? line.wholesalePriceSnapshot : item.wholesalePrice,
        updatedAt: now,
      };
    }
  }

  if (purchase.partyId && purchase.balanceDue > 0) {
    const pIdx = snap.parties.findIndex((p) => p.id === purchase.partyId);
    if (pIdx >= 0) {
      const party = snap.parties[pIdx];
      snap.parties[pIdx] = {
        ...party,
        currentBalance: round2(party.currentBalance - purchase.balanceDue),
      };
    }
  }

  if (purchase.paymentMode !== 'CREDIT' && purchase.amountPaid > 0) {
    const t = mapPaymentModeToAccountType(purchase.paymentMode);
    const aIdx = snap.cashAccounts.findIndex((a) => a.accountType === t);
    if (aIdx >= 0) {
      const acct = snap.cashAccounts[aIdx];
      snap.cashAccounts[aIdx] = {
        ...acct,
        balance: round2(acct.balance - purchase.amountPaid),
      };
    }
  }
}

export function withCreatedPurchase(
  prev: AppDataSnapshot,
  purchase: Purchase,
  bumpPurchaseCounter: boolean
): AppDataSnapshot {
  const next = cloneSnapshotContainers(prev);
  applyPurchaseEffectsToSnapshot(next, purchase);
  next.purchases.unshift(purchase);
  if (bumpPurchaseCounter) {
    const numericSuffix = Number(purchase.purchaseNo.replace(/\D+/g, ''));
    next.settings.nextPurchaseNo = Number.isFinite(numericSuffix) && numericSuffix > 0
      ? Math.max(next.settings.nextPurchaseNo + 1, numericSuffix + 1)
      : next.settings.nextPurchaseNo + 1;
  }
  return next;
}

export function applyPaymentEffectsToSnapshot(snap: AppDataSnapshot, rec: PaymentRecord): void {
  const adjustCashAccount = (acctId: string | undefined, mode: string, delta: number) => {
    let idx = acctId ? snap.cashAccounts.findIndex((a) => a.id === acctId) : -1;
    if (idx < 0) {
      const t = mapPaymentModeToAccountType(mode);
      idx = snap.cashAccounts.findIndex((a) => a.accountType === t);
    }
    if (idx >= 0) {
      const acct = snap.cashAccounts[idx];
      snap.cashAccounts[idx] = { ...acct, balance: round2(acct.balance + delta) };
    }
  };

  if (rec.paymentType === 'PAYMENT_IN') {
    if (rec.partyId) {
      const pIdx = snap.parties.findIndex((p) => p.id === rec.partyId);
      if (pIdx >= 0) {
        const party = snap.parties[pIdx];
        snap.parties[pIdx] = { ...party, currentBalance: round2(party.currentBalance - rec.amount) };
      }
    }
    if (rec.saleId) {
      const sIdx = snap.sales.findIndex((s) => s.id === rec.saleId);
      if (sIdx >= 0) {
        const sale = snap.sales[sIdx];
        const amountReceived = round2(sale.amountReceived + rec.amount);
        snap.sales[sIdx] = {
          ...sale,
          amountReceived,
          balanceDue: round2(Math.max(0, sale.netTotal - amountReceived)),
        };
      }
    }
    adjustCashAccount(rec.cashAccountId, rec.mode, rec.amount);
  } else if (rec.paymentType === 'PAYMENT_OUT') {
    if (rec.partyId) {
      const pIdx = snap.parties.findIndex((p) => p.id === rec.partyId);
      if (pIdx >= 0) {
        const party = snap.parties[pIdx];
        snap.parties[pIdx] = { ...party, currentBalance: round2(party.currentBalance + rec.amount) };
      }
    }
    if (rec.purchaseId) {
      const purIdx = snap.purchases.findIndex((p) => p.id === rec.purchaseId);
      if (purIdx >= 0) {
        const pur = snap.purchases[purIdx];
        const amountPaid = round2(pur.amountPaid + rec.amount);
        snap.purchases[purIdx] = {
          ...pur,
          amountPaid,
          balanceDue: round2(Math.max(0, pur.totalAmount - amountPaid)),
        };
      }
    }
    adjustCashAccount(rec.cashAccountId, rec.mode, -rec.amount);
  } else if (rec.paymentType === 'TRANSFER') {
    if (rec.cashAccountId) {
      const fromIdx = snap.cashAccounts.findIndex((a) => a.id === rec.cashAccountId);
      if (fromIdx >= 0) {
        const fromAcct = snap.cashAccounts[fromIdx];
        snap.cashAccounts[fromIdx] = { ...fromAcct, balance: round2(fromAcct.balance - rec.amount) };
      }
    }
    if (rec.toCashAccountId) {
      const toIdx = snap.cashAccounts.findIndex((a) => a.id === rec.toCashAccountId);
      if (toIdx >= 0) {
        const toAcct = snap.cashAccounts[toIdx];
        snap.cashAccounts[toIdx] = { ...toAcct, balance: round2(toAcct.balance + rec.amount) };
      }
    }
  }
}

export function withRecordedPayment(prev: AppDataSnapshot, rec: PaymentRecord): AppDataSnapshot {
  const next = cloneSnapshotContainers(prev);
  applyPaymentEffectsToSnapshot(next, rec);
  next.payments.unshift(rec);
  return next;
}

export function withUpsertedItem(prev: AppDataSnapshot, saved: Item): AppDataSnapshot {
  const idx = prev.items.findIndex((i) => i.id === saved.id);
  const items = [...prev.items];
  if (idx >= 0) items[idx] = saved;
  else items.unshift(saved);
  return { ...prev, items };
}

export function withDeletedItem(prev: AppDataSnapshot, itemId: string): AppDataSnapshot {
  return {
    ...prev,
    items: prev.items.filter((i) => i.id !== itemId),
    tagQueue: prev.tagQueue.filter((t) => t.itemId !== itemId),
  };
}

export function withUpsertedParty(prev: AppDataSnapshot, saved: Party): AppDataSnapshot {
  const idx = prev.parties.findIndex((p) => p.id === saved.id);
  const parties = [...prev.parties];
  if (idx >= 0) parties[idx] = saved;
  else parties.unshift(saved);
  return { ...prev, parties };
}

export function withQueuedTags(
  prev: AppDataSnapshot,
  queued: TagQueueEntry[]
): AppDataSnapshot {
  if (queued.length === 0) return prev;
  const tagQueue = [...prev.tagQueue];
  for (const entry of queued) {
    const existingIdx = tagQueue.findIndex((t) => t.id === entry.id);
    if (existingIdx >= 0) {
      tagQueue[existingIdx] = entry;
    } else {
      tagQueue.unshift(entry);
    }
  }
  return { ...prev, tagQueue };
}
