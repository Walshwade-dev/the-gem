import { DailyExpense, TruckBatch } from '../types';

export function normalizeTruckPlate(plate?: string | null): string {
  return (plate || '').replace(/\s+/g, '').toUpperCase() || 'DEFAULT';
}

/**
 * Deterministic Africa/Nairobi (UTC+3) YYYY-MM-DD key so late-night/early-morning
 * market transactions never drift across UTC day boundaries on Hermes/Android.
 */
export function getNairobiDateKey(input?: string | Date): string {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return new Date(ms + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    }
    if (trimmed.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
  }
  const ms = input instanceof Date ? input.getTime() : Date.now();
  const safeMs = Number.isNaN(ms) ? Date.now() : ms;
  return new Date(safeMs + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function getShortBatchLabel(batch: TruckBatch): string {
  const specific = batch.origin?.specificLocation?.trim();
  if (specific) return specific.slice(0, 24);
  const region = batch.origin?.regionName?.split('(')[0]?.trim();
  if (region) return region.slice(0, 24);
  return batch.batchNumber;
}

export function isNccExpense(e: Pick<DailyExpense, 'category' | 'description'>): boolean {
  const cat = String(e.category || '').toUpperCase();
  const desc = String(e.description || '').toLowerCase();
  return (
    cat === 'DEMURRAGE' ||
    cat === 'NCC_CESS' ||
    cat === 'COUNTY_CESS' ||
    cat === 'NCC_DAILY' ||
    desc.includes('ncc') ||
    desc.includes('demurrage') ||
    desc.includes('cess')
  );
}

export function isWatchmanExpense(e: Pick<DailyExpense, 'category' | 'description'>): boolean {
  if (isNccExpense(e)) return false;
  const cat = String(e.category || '').toUpperCase();
  const desc = String(e.description || '').toLowerCase();
  return cat === 'WATCHMAN' || desc.includes('watchman') || desc.includes('security');
}

export function isSanitationExpense(e: Pick<DailyExpense, 'category' | 'description'>): boolean {
  if (isNccExpense(e) || isWatchmanExpense(e)) return false;
  const cat = String(e.category || '').toUpperCase();
  const desc = String(e.description || '').toLowerCase();
  return (
    cat === 'CLEANER' ||
    cat === 'CLEANERS_SWEEPERS' ||
    cat === 'SWEEPING_AND_SANITATION' ||
    desc.includes('clean') ||
    desc.includes('sweep') ||
    desc.includes('sanitation')
  );
}

export function isStoreBatch(batch: Pick<TruckBatch, 'batchNumber' | 'origin'>): boolean {
  const region = batch.origin?.regionName || '';
  const specific = batch.origin?.specificLocation || '';
  const num = batch.batchNumber || '';
  return /\bstore\b/i.test(region) || /\bstore\b/i.test(specific) || /store/i.test(num);
}

/**
 * Picks the primary truck batch that dictates stay day & default selection:
 * non-store stock being sold directly on the truck first, then largest entry stock,
 * then highest dayNumber.
 */
export function getPrimaryTruckBatch(
  batches: ReadonlyArray<TruckBatch | null | undefined>,
  truckPlate?: string
): TruckBatch | undefined {
  const uniqueMap = new Map<string, TruckBatch>();
  for (const b of batches) {
    if (b?.id && !uniqueMap.has(b.id)) uniqueMap.set(b.id, b);
  }
  const all = Array.from(uniqueMap.values());
  if (all.length === 0) return undefined;

  const targetPlate = truckPlate ? normalizeTruckPlate(truckPlate) : null;
  const plateMatched = targetPlate
    ? all.filter((b) => normalizeTruckPlate(b.truckPlate) === targetPlate)
    : all;
  const pool = plateMatched.length > 0 ? plateMatched : all;
  const activePool = pool.filter((b) => b.status === 'ACTIVE');
  const candidates = activePool.length > 0 ? activePool : pool;

  const sorted = [...candidates].sort((a, b) => {
    const aStore = isStoreBatch(a) ? 1 : 0;
    const bStore = isStoreBatch(b) ? 1 : 0;
    if (aStore !== bStore) return aStore - bStore;
    const netA = (a.initialGrade1Nets || 0) + (a.initialGrade2Nets || 0);
    const netB = (b.initialGrade1Nets || 0) + (b.initialGrade2Nets || 0);
    if (netB !== netA) return netB - netA;
    return (b.dayNumber || 1) - (a.dayNumber || 1);
  });

  return sorted[0];
}

export function getEffectiveTruckDay(
  batches: ReadonlyArray<TruckBatch | null | undefined>,
  truckPlate?: string
): number {
  return getPrimaryTruckBatch(batches, truckPlate)?.dayNumber || 1;
}

export interface TruckNccGroup {
  plateKey: string;
  displayPlate: string;
  batches: TruckBatch[];
  primaryBatch: TruckBatch;
  truckDay: number;
  isFlatDailyRate: boolean;
  amount: number;
  isPaid: boolean;
  label: string;
  nccExpenseIds: string[];
}

export function computeTruckNccGroups(
  batches: TruckBatch[],
  expenses: DailyExpense[],
  dateFilter?: string
): TruckNccGroup[] {
  const uniqueBatchesMap = new Map<string, TruckBatch>();
  for (const b of batches) {
    if (b?.id && !uniqueBatchesMap.has(b.id)) {
      uniqueBatchesMap.set(b.id, b);
    }
  }

  const byPlate = new Map<string, TruckBatch[]>();
  for (const b of uniqueBatchesMap.values()) {
    const key = normalizeTruckPlate(b.truckPlate);
    const list = byPlate.get(key) ?? [];
    list.push(b);
    byPlate.set(key, list);
  }

  const todayKey = getNairobiDateKey();
  const groups: TruckNccGroup[] = [];

  for (const [plateKey, groupBatches] of byPlate.entries()) {
    const primaryBatch = getPrimaryTruckBatch(groupBatches) ?? groupBatches[0];
    const truckDay = primaryBatch.dayNumber || 1;
    const isFlatDailyRate = truckDay >= 2;
    const displayPlate = (primaryBatch.truckPlate || plateKey).trim();
    const groupBatchIds = new Set(groupBatches.map((b) => b.id));

    const matchingNccExpenses = expenses.filter(
      (e) =>
        groupBatchIds.has(e.batchId) &&
        isNccExpense(e) &&
        (!dateFilter || getNairobiDateKey(e.date) === dateFilter)
    );

    const day1Amount =
      primaryBatch.nccCessPaid && primaryBatch.nccCessPaid > 0
        ? primaryBatch.nccCessPaid
        : (primaryBatch.nccDeclaredNets || primaryBatch.initialGrade1Nets || 0) * 16;

    const amount = isFlatDailyRate ? 1000 : day1Amount;

    const isLiveDate = !dateFilter || dateFilter === todayKey;
    const isPaid = isLiveDate
      ? groupBatches.some((b) => Boolean(b.isNccCessPaid)) ||
        matchingNccExpenses.some((e) => Boolean(e.isPaid))
      : matchingNccExpenses.length > 0
        ? matchingNccExpenses.some((e) => Boolean(e.isPaid))
        : groupBatches.some((b) => Boolean(b.isNccCessPaid));

    const label = isFlatDailyRate
      ? `NCC (${displayPlate} • Day ${truckDay} flat)`
      : `NCC (${displayPlate} • ${primaryBatch.nccDeclaredNets} nets)`;

    groups.push({
      plateKey,
      displayPlate,
      batches: groupBatches,
      primaryBatch,
      truckDay,
      isFlatDailyRate,
      amount,
      isPaid,
      label,
      nccExpenseIds: matchingNccExpenses.map((e) => e.id),
    });
  }

  return groups;
}

export function deduplicateTruckDailyExpenses(
  expenses: DailyExpense[],
  batches: TruckBatch[]
): DailyExpense[] {
  const plateByBatchId = new Map<string, string>();
  for (const b of batches) {
    if (b?.id) {
      plateByBatchId.set(b.id, normalizeTruckPlate(b.truckPlate));
    }
  }

  const slotIndex = new Map<string, number>();
  const result: DailyExpense[] = [];

  for (const exp of expenses) {
    const roleTag = isNccExpense(exp)
      ? 'NCC'
      : isWatchmanExpense(exp)
        ? 'WATCHMAN'
        : isSanitationExpense(exp)
          ? 'SANITATION'
          : null;

    if (!roleTag) {
      result.push(exp);
      continue;
    }

    const plateKey = plateByBatchId.get(exp.batchId) ?? exp.batchId;
    const dateKey = getNairobiDateKey(exp.date);
    const key = `${dateKey}::${plateKey}::${roleTag}`;
    const existingIdx = slotIndex.get(key);

    if (existingIdx === undefined) {
      slotIndex.set(key, result.length);
      result.push(exp);
      continue;
    }

    const existing = result[existingIdx];
    const shouldReplace =
      (!existing.isPaid && Boolean(exp.isPaid)) ||
      (roleTag === 'NCC' &&
        Boolean(existing.isPaid) === Boolean(exp.isPaid) &&
        existing.amount > 1000 &&
        exp.amount > 0 &&
        exp.amount <= 1000);

    if (shouldReplace) {
      result[existingIdx] = exp;
    }
  }

  return result;
}
