// ============================================================================
// The Gem: 14:00 Close of Business (COB) Daily Closure Receipt
// Flowing thermal receipt formatted for simplistic analysis and master approval.
// Live stream receipt updating in real time as sales and deductions stream in.
// Displays exact line-by-line reconciliation:
// Date, Stock Opening, Stock Closing, Difference (Nets sold),
// Sales (G1 & G2 @ price), Credit (person details), Total Sales After Credit,
// Expenses (NCC, Watchman, Sweepers, Labour with interactive live approvals),
// Balance After Expenses, and Remittance Breakdown.
// ============================================================================

import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Alert,
  Platform,
  Share,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useShallow } from 'zustand/react/shallow';
import { THEME } from '../../constants/theme';
import { useAppStore } from '../../store/useAppStore';
import { DailyReconciliation, TruckBatch } from '../../types';
import { buildDayClosureReceiptSms } from '../../utils/smsTemplates';
import { getSaleCashAmount, getSaleMpesaAmount } from '../../utils/paymentBreakdown';
import { normalizeKenyaE164, sendDirectSimSms } from '../../hooks/useSimSmsGateway';
import {
  computeTruckNccGroups,
  deduplicateTruckDailyExpenses,
  getEffectiveTruckDay,
  getNairobiDateKey,
  getShortBatchLabel,
  isNccExpense,
  isSanitationExpense,
  isWatchmanExpense,
} from '../../utils/truckNcc';

interface DailyClosureReceiptProps {
  reconciliation?: DailyReconciliation;
  isDarkMode?: boolean;
}

export const DailyClosureReceipt: React.FC<DailyClosureReceiptProps> = React.memo(({
  reconciliation,
  isDarkMode = false,
}) => {
  const {
    reconciliations,
    storeName,
    currentUserName,
    masterName,
    role,
    currentBatch,
    historicalBatches,
    sales,
    expenses,
    casualLaborers,
    customerCredits,
    performCobReconciliation,
    approveDailyReconciliation,
    toggleNccCessPayment,
    toggleExpensePaid,
    markLaborerPaid,
    masterPhoneNumber,
    currentUserPhone,
    selectedSimSubId,
    incrementSimSmsSent,
  } = useAppStore(
    useShallow((s) => ({
      reconciliations: s.reconciliations,
      storeName: s.storeName,
      currentUserName: s.currentUserName,
      masterName: s.masterName,
      role: s.role,
      currentBatch: s.currentBatch,
      historicalBatches: s.historicalBatches,
      sales: s.sales,
      expenses: s.expenses,
      casualLaborers: s.casualLaborers,
      customerCredits: s.customerCredits,
      performCobReconciliation: s.performCobReconciliation,
      approveDailyReconciliation: s.approveDailyReconciliation,
      toggleNccCessPayment: s.toggleNccCessPayment,
      toggleExpensePaid: s.toggleExpensePaid,
      markLaborerPaid: s.markLaborerPaid,
      masterPhoneNumber: s.masterPhoneNumber,
      currentUserPhone: s.currentUserPhone,
      selectedSimSubId: s.selectedSimSubId,
      incrementSimSmsSent: s.incrementSimSmsSent,
    }))
  );

  const effectiveMaster = masterName || (role === 'MERCHANT' ? currentUserName : '') || 'Master';
  const monospaceFont = Platform.OS === 'ios' ? 'Courier' : 'monospace';

  const allKnownBatches = useMemo(() => {
    const map = new Map<string, TruckBatch>();
    for (const b of [currentBatch, ...historicalBatches]) {
      if (b?.id && !map.has(b.id)) map.set(b.id, b);
    }
    return Array.from(map.values());
  }, [currentBatch, historicalBatches]);

  const activeBatches = useMemo(() => {
    const active = allKnownBatches.filter((b) => b.status === 'ACTIVE');
    return active.length > 0 ? active : allKnownBatches;
  }, [allKnownBatches]);

  // Scope selector: 'ALL' consolidates every active batch into one Main Daily Receipt
  const [receiptScope, setReceiptScope] = useState<'ALL' | string>('ALL');
  // Toggle between Live Streaming Today's Receipt and Past Sealed Reconciliations
  const [selectedView, setSelectedView] = useState<'LIVE' | string>(
    reconciliation ? reconciliation.id : 'LIVE'
  );
  const [isSealing, setIsSealing] = useState(false);
  const [locallySealed, setLocallySealed] = useState(false);
  const [sendingClosureSms, setSendingClosureSms] = useState(false);

  const scopedBatches = useMemo(() => {
    if (receiptScope === 'ALL') return activeBatches;
    const found = allKnownBatches.find((b) => b.id === receiptScope);
    if (found) return [found];
    return activeBatches;
  }, [receiptScope, activeBatches, allKnownBatches]);

  const scopedBatchIds = useMemo(
    () => new Set(scopedBatches.map((b) => b.id)),
    [scopedBatches]
  );

  const primaryScopedBatch = scopedBatches[0] ?? currentBatch ?? undefined;
  const isAggregated = receiptScope === 'ALL' && scopedBatches.length > 1;
  const isViewingLive = selectedView === 'LIVE';
  const todayDateKey = getNairobiDateKey();
  const liveDayNumber = getEffectiveTruckDay(
    allKnownBatches,
    isAggregated ? undefined : primaryScopedBatch?.truckPlate
  );

  // Only CLOSED past days appear as history tabs; today's day is always represented by "Today (Live)".
  const historyGroups = useMemo(() => {
    const filtered = reconciliations.filter((r) => {
      const dateKey = getNairobiDateKey(r.date);
      if (dateKey >= todayDateKey) return false;
      if (receiptScope === 'ALL') {
        return scopedBatchIds.size === 0 || scopedBatchIds.has(r.batchId);
      }
      return r.batchId === receiptScope && (typeof r.dayNumber !== 'number' || r.dayNumber < liveDayNumber);
    });

    const byDate = new Map<string, DailyReconciliation[]>();
    for (const r of filtered) {
      const key = getNairobiDateKey(r.date);
      const list = byDate.get(key) ?? [];
      list.push(r);
      byDate.set(key, list);
    }

    return Array.from(byDate.entries())
      .map(([dateKey, recs]) => {
        // Deduplicate by batchId keeping latest cobTimestamp
        const latestPerBatch = new Map<string, DailyReconciliation>();
        for (const r of recs) {
          const prev = latestPerBatch.get(r.batchId);
          if (!prev || (r.cobTimestamp ?? '') > (prev.cobTimestamp ?? '')) {
            latestPerBatch.set(r.batchId, r);
          }
        }
        const uniqueRecs = Array.from(latestPerBatch.values());
        const dayNum = Math.max(...uniqueRecs.map((r) => r.dayNumber || 1));
        return {
          key: receiptScope === 'ALL' ? dateKey : uniqueRecs[0].id,
          date: dateKey,
          dayNumber: dayNum,
          recs: uniqueRecs,
          representativeRec: uniqueRecs[0],
        };
      })
      .sort((a, b) => a.dayNumber - b.dayNumber || a.date.localeCompare(b.date));
  }, [reconciliations, receiptScope, scopedBatchIds, todayDateKey, liveDayNumber]);

  const activeHistoryGroup = !isViewingLive
    ? historyGroups.find((g) => g.key === selectedView || g.recs.some((r) => r.id === selectedView))
    : undefined;

  const activeRec: DailyReconciliation | undefined =
    !isViewingLive
      ? activeHistoryGroup?.representativeRec ||
        reconciliations.find((r) => r.id === selectedView) ||
        reconciliation
      : undefined;

  const activeDateKey = isViewingLive
    ? todayDateKey
    : activeHistoryGroup?.date ?? (activeRec ? getNairobiDateKey(activeRec.date) : todayDateKey);

  const liveScopedSales = useMemo(() => {
    return sales.filter((s) => {
      if (scopedBatchIds.size > 0 && !scopedBatchIds.has(s.batchId)) return false;
      return getNairobiDateKey(s.timestamp) === todayDateKey;
    });
  }, [sales, scopedBatchIds, todayDateKey]);

  const batchBreakdownRows = useMemo(() => {
    return scopedBatches.map((b) => {
      const bSales = liveScopedSales.filter((s) => s.batchId === b.id);
      const bG1Sales = bSales.filter((s) => s.grade === 'GRADE_1');
      const bG2Sales = bSales.filter((s) => s.grade === 'GRADE_2');
      const soldG1 = bG1Sales.reduce((sum, s) => sum + s.quantityNets, 0);
      const soldG2 = bG2Sales.reduce((sum, s) => sum + s.quantityNets, 0);
      const salesG1 = bG1Sales.reduce((sum, s) => sum + s.totalAmount, 0);
      const salesG2 = bG2Sales.reduce((sum, s) => sum + s.totalAmount, 0);
      const closingG1 = b.remainingGrade1Nets ?? 0;
      const closingG2 = b.remainingGrade2Nets ?? 0;
      const openingG1 = closingG1 + soldG1;
      const openingG2 = closingG2 + soldG2;

      return {
        batch: b,
        label: getShortBatchLabel(b),
        openingG1,
        openingG2,
        closingG1,
        closingG2,
        soldG1,
        soldG2,
        salesG1,
        salesG2,
        totalSales: salesG1 + salesG2,
      };
    });
  }, [scopedBatches, liveScopedSales]);

  const openingG1 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.openingG1, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce((sum, r) => sum + (r.openingStockGrade1 ?? 0), 0)
      : (activeRec?.openingStockGrade1 ?? 0);

  const openingG2 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.openingG2, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce((sum, r) => sum + (r.openingStockGrade2 ?? 0), 0)
      : (activeRec?.openingStockGrade2 ?? 0);

  const closingG1 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.closingG1, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce((sum, r) => sum + (r.physicalCountGrade1 ?? 0), 0)
      : (activeRec?.physicalCountGrade1 ?? 0);

  const closingG2 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.closingG2, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce((sum, r) => sum + (r.physicalCountGrade2 ?? 0), 0)
      : (activeRec?.physicalCountGrade2 ?? 0);

  const soldG1 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.soldG1, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce(
          (sum, r) => sum + (r.soldGrade1Nets ?? Math.max(0, (r.openingStockGrade1 ?? 0) - r.physicalCountGrade1)),
          0
        )
      : (activeRec?.soldGrade1Nets ?? Math.max(0, openingG1 - closingG1));

  const soldG2 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.soldG2, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce(
          (sum, r) => sum + (r.soldGrade2Nets ?? Math.max(0, (r.openingStockGrade2 ?? 0) - r.physicalCountGrade2)),
          0
        )
      : (activeRec?.soldGrade2Nets ?? Math.max(0, openingG2 - closingG2));

  // Target Selling Prices (for single batch display)
  const setPriceG1 = primaryScopedBatch?.pricePerBagGrade1 ?? activeRec?.expectedPriceGrade1 ?? 0;
  const setPriceG2 = primaryScopedBatch?.pricePerBagGrade2 ?? activeRec?.expectedPriceGrade2 ?? 0;

  const salesG1 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.salesG1, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce(
          (sum, r) => sum + (r.expectedGrossRevenueGrade1 ?? (r.soldGrade1Nets ?? 0) * (r.expectedPriceGrade1 ?? setPriceG1)),
          0
        )
      : (activeRec?.expectedGrossRevenueGrade1 ?? soldG1 * setPriceG1);

  const salesG2 = isViewingLive
    ? batchBreakdownRows.reduce((sum, r) => sum + r.salesG2, 0)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce(
          (sum, r) => sum + (r.expectedGrossRevenueGrade2 ?? (r.soldGrade2Nets ?? 0) * (r.expectedPriceGrade2 ?? setPriceG2)),
          0
        )
      : (activeRec?.expectedGrossRevenueGrade2 ?? soldG2 * setPriceG2);

  const grossSalesSum = salesG1 + salesG2;

  const batchLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of allKnownBatches) {
      map.set(b.id, getShortBatchLabel(b));
    }
    return map;
  }, [allKnownBatches]);

  // Credit items attributed strictly to the selected date & scoped batches
  const creditEntries = useMemo(() => {
    const list: {
      grade: 'Grade 1' | 'Grade 2';
      buyerName: string;
      nets: number;
      unitPrice: number;
      amount: number;
      batchLabel?: string;
    }[] = [];

    if (isViewingLive) {
      const liveCredits = liveScopedSales.filter((s) => s.paymentMethod === 'CREDIT');
      const seenSaleIds = new Set(liveCredits.map((s) => s.id));

      for (const s of liveCredits) {
        list.push({
          grade: s.grade === 'GRADE_1' ? 'Grade 1' : 'Grade 2',
          buyerName: s.buyerName || 'Buyer on Credit',
          nets: s.quantityNets,
          unitPrice: s.negotiatedUnitPrice,
          amount: s.totalAmount,
          batchLabel: batchLabelById.get(s.batchId),
        });
      }

      customerCredits.forEach((cust) => {
        cust.records.forEach((rec) => {
          if (scopedBatchIds.size > 0 && !scopedBatchIds.has(rec.batchId)) return;
          if (seenSaleIds.has(rec.saleId)) return;
          if (getNairobiDateKey(rec.dateIssued) !== todayDateKey) return;
          list.push({
            grade: rec.grade === 'GRADE_1' ? 'Grade 1' : 'Grade 2',
            buyerName: cust.customerName.replace(/ Supplies| Limited| Enterprise/g, ''),
            nets: rec.quantityNets,
            unitPrice:
              rec.quantityNets > 0
                ? Math.round(rec.totalOwed / rec.quantityNets)
                : rec.grade === 'GRADE_1'
                  ? setPriceG1
                  : setPriceG2,
            amount: rec.totalOwed,
            batchLabel: batchLabelById.get(rec.batchId),
          });
        });
      });

      return list;
    }

    customerCredits.forEach((cust) => {
      cust.records.forEach((rec) => {
        if (scopedBatchIds.size > 0 && !scopedBatchIds.has(rec.batchId)) return;
        if (getNairobiDateKey(rec.dateIssued) !== activeDateKey) return;
        list.push({
          grade: rec.grade === 'GRADE_1' ? 'Grade 1' : 'Grade 2',
          buyerName: cust.customerName.replace(/ Supplies| Limited| Enterprise/g, ''),
          nets: rec.quantityNets,
          unitPrice:
            rec.quantityNets > 0
              ? Math.round(rec.totalOwed / rec.quantityNets)
              : rec.grade === 'GRADE_1'
                ? setPriceG1
                : setPriceG2,
          amount: rec.totalOwed,
          batchLabel: batchLabelById.get(rec.batchId),
        });
      });
    });

    return list;
  }, [
    isViewingLive,
    liveScopedSales,
    customerCredits,
    scopedBatchIds,
    todayDateKey,
    activeDateKey,
    setPriceG1,
    setPriceG2,
    batchLabelById,
  ]);

  const totalCreditSum = creditEntries.reduce((sum, c) => sum + c.amount, 0);
  const salesAfterCredit = grossSalesSum - totalCreditSum;

  // Deduplicated daily expenses across all scoped batches (no double counting NCC, Watchman, or Sweepers per truck)
  const scopedExpenses = useMemo(() => {
    const dayFiltered = expenses.filter((e) => {
      if (scopedBatchIds.size > 0 && !scopedBatchIds.has(e.batchId)) return false;
      return getNairobiDateKey(e.date) === activeDateKey;
    });
    return deduplicateTruckDailyExpenses(dayFiltered, scopedBatches);
  }, [expenses, scopedBatchIds, scopedBatches, activeDateKey]);

  const dailyLaborers = useMemo(() => {
    return casualLaborers.filter((l) => {
      if (scopedBatchIds.size > 0 && !scopedBatchIds.has(l.batchId)) return false;
      return getNairobiDateKey(l.date) === activeDateKey;
    });
  }, [casualLaborers, scopedBatchIds, activeDateKey]);

  const truckNccGroups = useMemo(
    () => computeTruckNccGroups(scopedBatches, expenses, activeDateKey),
    [scopedBatches, expenses, activeDateKey]
  );

  const watchmanExpenses = scopedExpenses.filter(isWatchmanExpense);
  const watchmanFee = watchmanExpenses.reduce((sum, e) => sum + e.amount, 0);
  const isWatchmanPaid = watchmanExpenses.length > 0 && watchmanExpenses.every((e) => Boolean(e.isPaid));
  const primaryWatchmanExpense = watchmanExpenses[0];

  const sweeperExpenses = scopedExpenses.filter(isSanitationExpense);
  const sweepersFee = sweeperExpenses.reduce((sum, e) => sum + e.amount, 0);
  const isSweepersPaid = sweeperExpenses.length > 0 && sweeperExpenses.every((e) => Boolean(e.isPaid));
  const primarySweeperExpense = sweeperExpenses[0];

  const otherScopedExpenses = scopedExpenses.filter(
    (e) => !isNccExpense(e) && !isWatchmanExpense(e) && !isSanitationExpense(e)
  );

  const paidLaborCash = dailyLaborers
    .filter((l) => l.isPaid && l.paidVia !== 'MPESA')
    .reduce((sum, l) => sum + l.agreedWage, 0);
  const paidLaborMpesa = dailyLaborers
    .filter((l) => l.isPaid && l.paidVia === 'MPESA')
    .reduce((sum, l) => sum + l.agreedWage, 0);
  const paidLaborTotal = paidLaborCash + paidLaborMpesa;

  const otherPaidCash = otherScopedExpenses
    .filter((e) => e.isPaid && e.paidVia !== 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);
  const otherPaidMpesa = otherScopedExpenses
    .filter((e) => e.isPaid && e.paidVia === 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);
  const otherPaidTotal = otherPaidCash + otherPaidMpesa;

  const nccPaidTotal = truckNccGroups
    .filter((g) => g.isPaid)
    .reduce((sum, g) => sum + g.amount, 0);

  const paidWatchmanCash = watchmanExpenses
    .filter((e) => e.isPaid && e.paidVia !== 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);
  const paidWatchmanMpesa = watchmanExpenses
    .filter((e) => e.isPaid && e.paidVia === 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);

  const paidSweeperCash = sweeperExpenses
    .filter((e) => e.isPaid && e.paidVia !== 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);
  const paidSweeperMpesa = sweeperExpenses
    .filter((e) => e.isPaid && e.paidVia === 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);

  const cashExpensesSum =
    nccPaidTotal +
    paidWatchmanCash +
    paidSweeperCash +
    otherPaidCash +
    paidLaborCash;

  const mpesaExpensesSum =
    paidWatchmanMpesa +
    paidSweeperMpesa +
    otherPaidMpesa +
    paidLaborMpesa;

  const totalExpensesSum = cashExpensesSum + mpesaExpensesSum;

  // Balance After expenses
  const balanceAfterExpenses = salesAfterCredit - totalExpensesSum;

  // Remittance Breakdown (Cash drawer + M-Pesa till, including SPLIT sales)
  const liveCashSales = useMemo(() => {
    return liveScopedSales.reduce((sum, s) => sum + getSaleCashAmount(s), 0);
  }, [liveScopedSales]);

  const liveMpesaSales = useMemo(() => {
    return liveScopedSales.reduce((sum, s) => sum + getSaleMpesaAmount(s), 0);
  }, [liveScopedSales]);

  const cashDeposited = isViewingLive
    ? Math.max(0, liveCashSales - cashExpensesSum)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce((sum, r) => sum + (r.actualCashInHand ?? 0), 0)
      : (activeRec?.actualCashInHand ?? 0);

  const mpesaDirect = isViewingLive
    ? Math.max(0, liveMpesaSales - mpesaExpensesSum)
    : activeHistoryGroup
      ? activeHistoryGroup.recs.reduce((sum, r) => sum + (r.mpesaSalesToday ?? 0), 0)
      : (activeRec?.mpesaSalesToday ?? 0);

  const totalRemitted = cashDeposited + mpesaDirect;
  const isBalanced = isViewingLive ? true : totalRemitted === balanceAfterExpenses;
  const isApproved = Boolean(
    (!isViewingLive &&
      (activeHistoryGroup
        ? activeHistoryGroup.recs.every((r) => r.masterApprovalStatus === 'APPROVED')
        : activeRec?.masterApprovalStatus === 'APPROVED')) ||
      locallySealed
  );

  const todayDisplayDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const currentDateText = isViewingLive
    ? todayDisplayDate
    : activeHistoryGroup?.date || activeRec?.date || todayDisplayDate;

  const truckPlatesSummary = useMemo(() => {
    const plates = Array.from(
      new Set(scopedBatches.map((b) => (b.truckPlate || '').trim()).filter(Boolean))
    );
    return plates.join(', ');
  }, [scopedBatches]);

  const handleApprove = async () => {
    if (isSealing) return;
    setIsSealing(true);
    try {
      if (activeHistoryGroup) {
        for (const rec of activeHistoryGroup.recs) {
          if (rec.masterApprovalStatus !== 'APPROVED') {
            await approveDailyReconciliation(rec.id);
          }
        }
        Alert.alert(
          '✅ Daily Closure Approved',
          `Master sign-off confirmed! Cash of Ksh ${cashDeposited.toLocaleString()} and M-Pesa direct of Ksh ${mpesaDirect.toLocaleString()} (Total Ksh ${totalRemitted.toLocaleString()}) verified.`
        );
      } else if (activeRec) {
        await approveDailyReconciliation(activeRec.id);
        setSelectedView(activeRec.id);
        Alert.alert(
          '✅ Daily Closure Approved',
          `Master sign-off confirmed! Cash of Ksh ${cashDeposited.toLocaleString()} and M-Pesa direct of Ksh ${mpesaDirect.toLocaleString()} (Total Ksh ${totalRemitted.toLocaleString()}) verified.`
        );
      } else if (batchBreakdownRows.length > 0) {
        let lastCreatedId: string | null = null;
        for (let idx = 0; idx < batchBreakdownRows.length; idx++) {
          const row = batchBreakdownRows[idx];
          const createdRec = await performCobReconciliation({
            batchId: row.batch.id,
            physicalCountGrade1: row.closingG1,
            physicalCountGrade2: row.closingG2,
            actualCashInHand: idx === 0 ? cashDeposited : 0,
            notes: isAggregated
              ? 'Master Direct Seal & Approval (Consolidated Daily Receipt)'
              : 'Master Direct Seal & Approval',
          });
          if (createdRec) {
            lastCreatedId = createdRec.id;
            if (createdRec.masterApprovalStatus !== 'APPROVED') {
              await approveDailyReconciliation(createdRec.id);
            }
          }
        }
        if (lastCreatedId && !isAggregated) {
          setSelectedView(lastCreatedId);
        } else {
          setLocallySealed(true);
        }
        Alert.alert(
          '✅ Daily Closure Sealed & Approved',
          `Sealed ${isAggregated ? 'consolidated ' : ''}receipt recorded for ${currentDateText}!\nCash In Hand: Ksh ${cashDeposited.toLocaleString()}\nM-Pesa Direct: Ksh ${mpesaDirect.toLocaleString()}\nTotal Remitted: Ksh ${totalRemitted.toLocaleString()}`
        );
      } else {
        setLocallySealed(true);
        Alert.alert(
          '✅ Daily Closure Sealed & Approved',
          `Master audit approved for ${currentDateText}!\nCash In Hand: Ksh ${cashDeposited.toLocaleString()}\nM-Pesa Direct: Ksh ${mpesaDirect.toLocaleString()}\nTotal Remitted: Ksh ${totalRemitted.toLocaleString()}`
        );
      }
    } catch (err: any) {
      Alert.alert('Approval Failed', err?.message || 'Unable to seal daily closure. Please try again.');
    } finally {
      setIsSealing(false);
    }
  };

  return (
    <View style={styles.outerWrapper}>
      {/* Receipt Batch Scope Selector (All Batches consolidated by default) */}
      {activeBatches.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.historySelectorRow}>
          <TouchableOpacity
            style={[
              styles.historyTab,
              isDarkMode && styles.historyTabLive,
              receiptScope === 'ALL' && styles.historyTabActive,
            ]}
            onPress={() => {
              setReceiptScope('ALL');
              setSelectedView('LIVE');
            }}
          >
            <Text
              style={[
                styles.historyTabText,
                isDarkMode && { color: '#CFE9EC' },
                receiptScope === 'ALL' && styles.historyTabTextActive,
              ]}
            >
              All Batches (Main)
            </Text>
          </TouchableOpacity>
          {activeBatches.map((b) => {
            const isSelected = receiptScope === b.id;
            return (
              <TouchableOpacity
                key={b.id}
                style={[
                  styles.historyTab,
                  isDarkMode && styles.historyTabLive,
                  isSelected && styles.historyTabActive,
                ]}
                onPress={() => {
                  setReceiptScope(b.id);
                  setSelectedView('LIVE');
                }}
              >
                <Text
                  style={[
                    styles.historyTabText,
                    isDarkMode && { color: '#CFE9EC' },
                    isSelected && styles.historyTabTextActive,
                  ]}
                >
                  {getShortBatchLabel(b)} (Day {b.dayNumber || 1})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Historical Closure Selector (Today Live + Past Sealed Days) */}
      {historyGroups.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.historySelectorRow}>
          <TouchableOpacity
            style={[
              styles.historyTab,
              isDarkMode && styles.historyTabLive,
              isViewingLive && styles.historyTabActive,
            ]}
            onPress={() => setSelectedView('LIVE')}
          >
            <Text
              style={[
                styles.historyTabText,
                isDarkMode && { color: '#CFE9EC' },
                isViewingLive && styles.historyTabTextActive,
              ]}
            >
              Today (Live)
            </Text>
          </TouchableOpacity>
          {historyGroups.map((group, idx) => {
            const isSelected = !isViewingLive && group.key === activeHistoryGroup?.key;
            return (
              <TouchableOpacity
                key={group.key}
                style={[
                  styles.historyTab,
                  isDarkMode && styles.historyTabLive,
                  isSelected && styles.historyTabActive,
                ]}
                onPress={() => setSelectedView(isSelected ? 'LIVE' : group.key)}
              >
                <Text
                  style={[
                    styles.historyTabText,
                    isDarkMode && { color: '#CFE9EC' },
                    isSelected && styles.historyTabTextActive,
                  ]}
                >
                  Day {group.dayNumber || idx + 1} ({group.date})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Main Flowing Thermal Receipt Paper */}
      <View style={[styles.receiptPaper, isDarkMode && styles.receiptPaperDark]}>
        {/* Serrated Top Edge Effect */}
        <View style={styles.serratedEdge}>
          <Text style={[styles.serratedText, isDarkMode && { color: '#475569' }]}>
            - - - - - - - - - - - - - - - - - - - - - - - - - - - -
          </Text>
        </View>

        {/* Header Block */}
        <View style={styles.headerBlock}>
          <View style={styles.topActionRow}>
            <Text style={[styles.tagPillText, { fontSize: 12, fontWeight: '800', color: isDarkMode ? '#7DD3FC' : '#0891B2' }]}>
              Day {isViewingLive ? liveDayNumber : (activeHistoryGroup?.dayNumber || activeRec?.dayNumber || 1)}
            </Text>
            {truckPlatesSummary ? (
              <Text style={[styles.tagPillText, { fontSize: 11, fontWeight: '800', color: isDarkMode ? '#FDE68A' : '#0E7490' }]}>
                {truckPlatesSummary}
              </Text>
            ) : null}
          </View>

          <Text style={[styles.storeHeading, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
            {(storeName || 'NKACE ENTERPRISE').toUpperCase()}
          </Text>
          <Text style={[styles.marketSub, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
            WAKULIMA WHOLESALE ONION MARKET • NAIROBI
          </Text>
          {isAggregated && (
            <Text style={[styles.marketSub, { fontFamily: monospaceFont, fontWeight: '800', color: isDarkMode ? '#5EEAD4' : '#0891B2' }]}>
              MAIN CONSOLIDATED RECEIPT • {scopedBatches.length} BATCHES
            </Text>
          )}
        </View>

        <Text style={[styles.dashedLine, { fontFamily: monospaceFont }, isDarkMode && { color: '#7AB5BC' }]}>
          ----------------------------------------
        </Text>

        {/* 1. Date Block */}
        <View style={styles.receiptLineRow}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>Date: </Text>
          <Text style={[styles.receiptText, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
            {currentDateText} {isViewingLive ? '(Live Market Day)' : ''}
          </Text>
        </View>

        <View style={styles.spacer} />

        {/* 2. Stock: Opening Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>Stock: Opening </Text>
          <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
            - Grade 1 : {openingG1} nets
          </Text>
          {isViewingLive && isAggregated && batchBreakdownRows.map((row) => (
            <Text key={`open-${row.batch.id}`} style={[styles.receiptTextIndentExtra, { fontFamily: monospaceFont, fontSize: 11 }, isDarkMode && { color: '#B4D6D9' }]}>
              • {row.label}: {row.openingG1} nets{row.openingG2 > 0 ? ` (+${row.openingG2} G2)` : ''}
            </Text>
          ))}
          {openingG2 > 0 && (
            <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
              - Grade 2 : {openingG2} nets
            </Text>
          )}
        </View>

        {/* 3. Stock: Closing Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
            Stock: Closing {isViewingLive ? '(Current Remaining)' : ''}
          </Text>
          <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
            - Grade 1 : {closingG1} nets
          </Text>
          {isViewingLive && isAggregated && batchBreakdownRows.map((row) => (
            <Text key={`close-${row.batch.id}`} style={[styles.receiptTextIndentExtra, { fontFamily: monospaceFont, fontSize: 11 }, isDarkMode && { color: '#B4D6D9' }]}>
              • {row.label}: {row.closingG1} nets{row.closingG2 > 0 ? ` (+${row.closingG2} G2)` : ''}
            </Text>
          ))}
          {(closingG2 > 0 || openingG2 > 0) && (
            <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
              - Grade 2 : {closingG2} nets
            </Text>
          )}
        </View>

        <View style={styles.spacer} />

        {/* 4. Difference Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>Difference: </Text>
          <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
            Grade 1 : ({openingG1} nets - {closingG1} nets)
          </Text>
          <Text style={[styles.receiptTextResult, { fontFamily: monospaceFont }, isDarkMode && { color: '#FDE68A' }]}>
            = {soldG1} nets
          </Text>
          {(openingG2 > 0 || closingG2 > 0 || soldG2 > 0) && (
            <>
              <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                Grade 2 : ({openingG2} nets - {closingG2} nets)
              </Text>
              <Text style={[styles.receiptTextResult, { fontFamily: monospaceFont }, isDarkMode && { color: '#FDE68A' }]}>
                = {soldG2} nets
              </Text>
            </>
          )}
        </View>

        <View style={styles.spacer} />

        {/* 5. Sales Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>Sales: </Text>
          {isAggregated ? (
            <>
              <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                Grade 1 ({soldG1} nets total) = <Text style={{ fontWeight: '800', color: isDarkMode ? '#F0FDFA' : '#0F172A' }}>Ksh {salesG1.toLocaleString()}</Text>
              </Text>
              {isViewingLive && batchBreakdownRows.map((row) => (
                <Text key={`sale-${row.batch.id}`} style={[styles.receiptTextIndentExtra, { fontFamily: monospaceFont, fontSize: 11 }, isDarkMode && { color: '#B4D6D9' }]}>
                  • {row.label}: {row.soldG1 + row.soldG2} nets = Ksh {row.totalSales.toLocaleString()}
                </Text>
              ))}
              {(salesG2 > 0 || soldG2 > 0) && (
                <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                  Grade 2 ({soldG2} nets) = <Text style={{ fontWeight: '800', color: isDarkMode ? '#F0FDFA' : '#0F172A' }}>Ksh {salesG2.toLocaleString()}</Text>
                </Text>
              )}
            </>
          ) : (
            <>
              <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                Grade 1 : {soldG1} nets * {setPriceG1} = <Text style={{ fontWeight: '800', color: isDarkMode ? '#F0FDFA' : '#0F172A' }}>{salesG1.toLocaleString()}</Text>
              </Text>
              {(openingG2 > 0 || soldG2 > 0 || salesG2 > 0) && (
                <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                  Grade 2 : {soldG2} nets * {setPriceG2} = <Text style={{ fontWeight: '800', color: isDarkMode ? '#F0FDFA' : '#0F172A' }}>{salesG2.toLocaleString()}</Text>
                </Text>
              )}
            </>
          )}
        </View>

        <View style={styles.spacer} />

        {/* 6. Credit Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>Credit: </Text>
          {creditEntries.length > 0 ? (
            creditEntries.map((cred, idx) => (
              <Text key={idx} style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                {isAggregated && cred.batchLabel ? `[${cred.batchLabel}] ` : ''}
                {cred.buyerName} {cred.nets} nets * {cred.unitPrice} = {cred.amount.toLocaleString()}
              </Text>
            ))
          ) : (
            <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont, color: isDarkMode ? '#B4D6D9' : '#94A3B8' }]}>
              None (0 nets issued on credit today)
            </Text>
          )}
        </View>

        <View style={styles.spacer} />

        {/* 7. Total Sales After Credit Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
            Total sales after credit: ({salesG1.toLocaleString()} + {salesG2.toLocaleString()}) - ({creditEntries.length > 0 ? creditEntries.map(c => c.amount.toLocaleString()).join(' + ') : '0'})
          </Text>
          <Text style={[styles.receiptTextResultLarge, { fontFamily: monospaceFont, color: isDarkMode ? '#FDE68A' : '#047857' }]}>
            = Ksh {salesAfterCredit.toLocaleString()}
          </Text>
        </View>

        <View style={styles.spacer} />

        {/* 8. Expenses Block with Live Approval Actions (Single Per-Truck NCC) */}
        <View style={styles.receiptBlock}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
              Expenses & Deductions
            </Text>
            {isViewingLive && (
              <Text style={{ fontSize: 10, fontWeight: '700', color: isDarkMode ? '#FDE68A' : '#0891B2' }}>
                Tap to Approve Live
              </Text>
            )}
          </View>

          {/* Single Per-Truck NCC Cess */}
          {truckNccGroups.map((group) => (
            <View key={group.plateKey} style={styles.expenseApprovalRow}>
              <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont, flex: 1 }, isDarkMode && { color: '#CFE9EC' }]}>
                {group.label}: {group.amount.toLocaleString()}
              </Text>
              <TouchableOpacity
                style={[
                  styles.deductionStatusChip,
                  group.isPaid ? styles.chipPaid : styles.chipPending,
                  isDarkMode && {
                    backgroundColor: '#256A71',
                    borderWidth: 0.75,
                    borderColor: group.isPaid ? '#7AB5BC' : '#FDE68A',
                  },
                ]}
                onPress={() => void toggleNccCessPayment(group.primaryBatch.id)}
                disabled={!isViewingLive}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={group.isPaid ? 'checkmark-circle' : 'time-outline'}
                  size={11}
                  color={isDarkMode ? (group.isPaid ? '#F0FDFA' : '#FDE68A') : (group.isPaid ? '#059669' : '#D97706')}
                />
                <Text style={[styles.chipText, { color: isDarkMode ? (group.isPaid ? '#F0FDFA' : '#FDE68A') : (group.isPaid ? '#059669' : '#D97706') }]}>
                  {group.isPaid ? 'PAID' : 'APPROVE PAID'}
                </Text>
              </TouchableOpacity>
            </View>
          ))}

          {/* Watchman Fee */}
          <View style={styles.expenseApprovalRow}>
            <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont, flex: 1 }, isDarkMode && { color: '#CFE9EC' }]}>
              Watchman: {watchmanFee.toLocaleString()}
            </Text>
            <TouchableOpacity
              style={[
                styles.deductionStatusChip,
                isWatchmanPaid ? styles.chipPaid : styles.chipPending,
                isDarkMode && {
                  backgroundColor: '#256A71',
                  borderWidth: 0.75,
                  borderColor: isWatchmanPaid ? '#7AB5BC' : '#FDE68A',
                },
              ]}
              onPress={() => void toggleExpensePaid(primaryWatchmanExpense?.id ?? 'WATCHMAN')}
              disabled={!isViewingLive || !primaryWatchmanExpense}
              activeOpacity={0.8}
            >
              <Ionicons
                name={isWatchmanPaid ? 'checkmark-circle' : 'time-outline'}
                size={11}
                color={isDarkMode ? (isWatchmanPaid ? '#F0FDFA' : '#FDE68A') : (isWatchmanPaid ? '#059669' : '#D97706')}
              />
              <Text style={[styles.chipText, { color: isDarkMode ? (isWatchmanPaid ? '#F0FDFA' : '#FDE68A') : (isWatchmanPaid ? '#059669' : '#D97706') }]}>
                {isWatchmanPaid ? 'COLLECTED' : 'APPROVE COLLECTED'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Sweepers Fee */}
          <View style={styles.expenseApprovalRow}>
            <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont, flex: 1 }, isDarkMode && { color: '#CFE9EC' }]}>
              Sweepers: {sweepersFee.toLocaleString()}
            </Text>
            <TouchableOpacity
              style={[
                styles.deductionStatusChip,
                isSweepersPaid ? styles.chipPaid : styles.chipPending,
                isDarkMode && {
                  backgroundColor: '#256A71',
                  borderWidth: 0.75,
                  borderColor: isSweepersPaid ? '#7AB5BC' : '#FDE68A',
                },
              ]}
              onPress={() => void toggleExpensePaid(primarySweeperExpense?.id ?? 'CLEANER')}
              disabled={!isViewingLive || !primarySweeperExpense}
              activeOpacity={0.8}
            >
              <Ionicons
                name={isSweepersPaid ? 'checkmark-circle' : 'time-outline'}
                size={11}
                color={isDarkMode ? (isSweepersPaid ? '#F0FDFA' : '#FDE68A') : (isSweepersPaid ? '#059669' : '#D97706')}
              />
              <Text style={[styles.chipText, { color: isDarkMode ? (isSweepersPaid ? '#F0FDFA' : '#FDE68A') : (isSweepersPaid ? '#059669' : '#D97706') }]}>
                {isSweepersPaid ? 'COLLECTED' : 'APPROVE COLLECTED'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Other Batch Expenses */}
          {otherScopedExpenses.map((exp) => {
            const isExpPaid = Boolean(exp.isPaid);
            return (
              <View key={exp.id} style={styles.expenseApprovalRow}>
                <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont, flex: 1 }, isDarkMode && { color: '#CFE9EC' }]}>
                  {exp.description || exp.category}: {exp.amount.toLocaleString()}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.deductionStatusChip,
                    isExpPaid ? styles.chipPaid : styles.chipPending,
                    isDarkMode && {
                      backgroundColor: '#256A71',
                      borderWidth: 0.75,
                      borderColor: isExpPaid ? '#7AB5BC' : '#FDE68A',
                    },
                  ]}
                  onPress={() => void toggleExpensePaid(exp.id)}
                  disabled={!isViewingLive}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={isExpPaid ? 'checkmark-circle' : 'time-outline'}
                    size={11}
                    color={isDarkMode ? (isExpPaid ? '#F0FDFA' : '#FDE68A') : (isExpPaid ? '#059669' : '#D97706')}
                  />
                  <Text style={[styles.chipText, { color: isDarkMode ? (isExpPaid ? '#F0FDFA' : '#FDE68A') : (isExpPaid ? '#059669' : '#D97706') }]}>
                    {isExpPaid ? 'COLLECTED' : 'APPROVE COLLECTED'}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })}

          {/* Labour */}
          {dailyLaborers.length === 0 ? (
            <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
              Labour: None (Ksh 0)
            </Text>
          ) : (
            <View>
              <Text style={[styles.receiptTextIndent, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
                Labour:
              </Text>
              {dailyLaborers.map((worker) => (
                <View key={worker.id} style={styles.expenseApprovalRow}>
                  <Text style={[styles.receiptTextIndentExtra, { fontFamily: monospaceFont, flex: 1 }, isDarkMode && { color: '#CFE9EC' }]}>
                    {worker.workerName} ({worker.task}{isAggregated && batchLabelById.get(worker.batchId) ? ` • ${batchLabelById.get(worker.batchId)}` : ''}): {worker.agreedWage.toLocaleString()}
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.deductionStatusChip,
                      worker.isPaid ? styles.chipPaid : styles.chipPending,
                      isDarkMode && {
                        backgroundColor: '#256A71',
                        borderWidth: 0.75,
                        borderColor: worker.isPaid ? '#7AB5BC' : '#FDE68A',
                      },
                    ]}
                    onPress={() => {
                      if (!worker.isPaid && isViewingLive) {
                        void markLaborerPaid(worker.id, 'CASH');
                      }
                    }}
                    disabled={worker.isPaid || !isViewingLive}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name={worker.isPaid ? 'checkmark-circle' : 'time-outline'}
                      size={11}
                      color={isDarkMode ? (worker.isPaid ? '#F0FDFA' : '#FDE68A') : (worker.isPaid ? '#059669' : '#D97706')}
                    />
                    <Text style={[styles.chipText, { color: isDarkMode ? (worker.isPaid ? '#F0FDFA' : '#FDE68A') : (worker.isPaid ? '#059669' : '#D97706') }]}>
                      {worker.isPaid ? `PAID (${worker.paidVia || 'CASH'})` : 'APPROVE PAID'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          <Text style={[styles.receiptTextResult, { fontFamily: monospaceFont, paddingLeft: 0, marginTop: 6 }, isDarkMode && { color: '#FDE68A' }]}>
            Total approved deductions = Ksh {totalExpensesSum.toLocaleString()}
          </Text>
        </View>

        <View style={styles.spacer} />

        {/* 9. Balance After Expenses Block */}
        <View style={styles.receiptBlock}>
          <Text style={[styles.receiptTextBold, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
            Balance After expenses = {salesAfterCredit.toLocaleString()} - {totalExpensesSum.toLocaleString()}
          </Text>
          <Text style={[styles.receiptTextResultLarge, { fontFamily: monospaceFont, color: isDarkMode ? '#F0FDFA' : '#0F172A' }]}>
            = Ksh {balanceAfterExpenses.toLocaleString()}
          </Text>
        </View>

        <Text style={[styles.dashedLine, { fontFamily: monospaceFont }, isDarkMode && { color: '#7AB5BC' }]}>
          ========================================
        </Text>

        {/* 10. Remittance / Deposits Block (Master to Approve) */}
        <View style={[styles.remittanceBox, isDarkMode && { backgroundColor: '#256A71', borderColor: '#7AB5BC', borderWidth: 0.75 }]}>
          <View style={styles.receiptLineRow}>
            <Text style={[styles.remitLabel, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
              Cash (deposited to Mpesa / equity)
            </Text>
            <Text style={[styles.remitValue, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
              = {cashDeposited.toLocaleString()} (master to approve)
            </Text>
          </View>

          <View style={styles.receiptLineRow}>
            <Text style={[styles.remitLabel, { fontFamily: monospaceFont }, isDarkMode && { color: '#F0FDFA' }]}>
              Mpesa deposited directly
            </Text>
            <Text style={[styles.remitValue, { fontFamily: monospaceFont }, isDarkMode && { color: '#CFE9EC' }]}>
              = {mpesaDirect.toLocaleString()} (master to approve)
            </Text>
          </View>

          <View style={[styles.totalRemitRow, isDarkMode && { borderTopColor: 'rgba(122, 181, 188, 0.45)' }]}>
            <Text style={[styles.totalRemitText, { fontFamily: monospaceFont }, isDarkMode && { color: '#FDE68A' }]}>
              Total = Ksh {totalRemitted.toLocaleString()}
            </Text>
            <Text
              style={[
                styles.balancedStatusText,
                { fontFamily: monospaceFont, color: isDarkMode ? '#FDE68A' : (isBalanced ? '#059669' : '#DC2626') },
              ]}
            >
              ({isBalanced ? 'when successfully balanced' : `discrepancy: Ksh ${totalRemitted - balanceAfterExpenses}`}).
            </Text>
          </View>
        </View>

        {/* 11. Master Approval Action / Signature */}
        {role === 'MERCHANT' && isViewingLive && !isApproved ? (
          <TouchableOpacity
            style={[
              styles.masterApproveBtn,
              isDarkMode && styles.masterApproveBtnDark,
              isSealing && { opacity: 0.6 },
            ]}
            onPress={handleApprove}
            disabled={isSealing}
            activeOpacity={0.8}
          >
            <Ionicons name="checkmark-done-circle" size={18} color={isDarkMode ? '#FDE68A' : '#FFFFFF'} />
            <Text style={[styles.masterApproveBtnText, isDarkMode && { color: '#FDE68A' }]}>
              {isSealing ? 'SEALING DAY...' : 'APPROVE & SEAL DAY'}
            </Text>
          </TouchableOpacity>
        ) : isApproved || !isViewingLive ? (
          <View style={[styles.approvalSignBox, isDarkMode && { backgroundColor: '#256A71', borderColor: '#FDE68A', borderWidth: 0.75 }]}>
            <Ionicons name={isViewingLive ? 'shield-checkmark' : 'lock-closed'} size={16} color={isDarkMode ? '#FDE68A' : '#059669'} />
            <Text style={[styles.approvalSignText, { fontFamily: monospaceFont }, isDarkMode && { color: '#FDE68A' }]}>
              {isViewingLive
                ? `MASTER AUDIT SIGNATURE: Approved by ${effectiveMaster} on ${currentDateText}`
                : `CLOSED DAY (READ-ONLY): Day ${activeHistoryGroup?.dayNumber || activeRec?.dayNumber || ''} sealed on ${currentDateText}`}
            </Text>
          </View>
        ) : (
          <View style={[styles.waitingSignBox, isDarkMode && { backgroundColor: '#256A71', borderColor: '#FDE68A', borderWidth: 0.75 }]}>
            <Ionicons name="time" size={16} color={isDarkMode ? '#FDE68A' : '#D97706'} />
            <Text style={[styles.waitingSignText, { fontFamily: monospaceFont }, isDarkMode && { color: '#FDE68A' }]}>
              QUEUED: Awaiting Master Administrator verification and sign-off.
            </Text>
          </View>
        )}

        {(() => {
          const effectiveDayNum = isViewingLive
            ? liveDayNumber
            : (activeHistoryGroup?.dayNumber || activeRec?.dayNumber || 1);

          const buildFullClosureText = () => {
            const expenseItems = [
              ...truckNccGroups.map((g) => ({
                label: g.label,
                amount: g.amount,
                statusText: g.isPaid ? 'PAID' : 'UNPAID',
              })),
              {
                label: 'Watchman',
                amount: watchmanFee,
                statusText: isWatchmanPaid ? 'COLLECTED' : 'UNPAID',
              },
              {
                label: 'Sweepers',
                amount: sweepersFee,
                statusText: isSweepersPaid ? 'COLLECTED' : 'UNPAID',
              },
              ...otherScopedExpenses.map((e) => ({
                label: e.description || e.category,
                amount: e.amount,
                statusText: e.isPaid ? 'PAID' : 'UNPAID',
              })),
              ...dailyLaborers.map((l) => ({
                label: `${l.workerName} (${l.task})`,
                amount: l.agreedWage,
                statusText: l.isPaid ? `PAID ${l.paidVia || 'CASH'}` : 'UNPAID',
              })),
            ];

            return buildDayClosureReceiptSms({
              sellerName: currentUserName || 'Salesperson',
              storeName: storeName || 'The Gem',
              dateText: currentDateText,
              dayNumber: effectiveDayNum,
              isLive: isViewingLive,
              truckPlate: truckPlatesSummary || primaryScopedBatch?.truckPlate,
              g1Opening: openingG1,
              g2Opening: openingG2,
              g1Closing: closingG1,
              g2Closing: closingG2,
              g1Sold: soldG1,
              g2Sold: soldG2,
              g1Price: setPriceG1,
              g2Price: setPriceG2,
              g1Sales: salesG1,
              g2Sales: salesG2,
              grossSales: grossSalesSum,
              creditEntries: creditEntries.map((c) => ({
                buyerName: c.buyerName,
                grade: c.grade,
                nets: c.nets,
                unitPrice: c.unitPrice,
                amount: c.amount,
                batchLabel: isAggregated ? c.batchLabel : undefined,
              })),
              creditTotal: totalCreditSum,
              salesAfterCredit,
              expenseItems,
              expensesTotal: totalExpensesSum,
              balanceAfterExpenses,
              cashInHand: cashDeposited,
              mpesaDirect,
              totalRemitted,
              isBalanced,
              batchRows:
                isViewingLive && isAggregated
                  ? batchBreakdownRows.map((b) => ({
                      label: b.label,
                      openingG1: b.openingG1,
                      openingG2: b.openingG2,
                      closingG1: b.closingG1,
                      closingG2: b.closingG2,
                      soldG1: b.soldG1,
                      soldG2: b.soldG2,
                      totalSales: b.totalSales,
                    }))
                  : undefined,
            });
          };

          const handleShareOrCopyClosure = async () => {
            const smsBody = buildFullClosureText();
            if (Platform.OS === 'web') {
              try {
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                  await navigator.clipboard.writeText(smsBody);
                  Alert.alert('Copied Full Day Closure Text', smsBody);
                  return;
                }
              } catch {
                // Fall back to Alert preview below
              }
              Alert.alert('Full Day Closure Text', smsBody);
              return;
            }
            try {
              await Share.share({
                message: smsBody,
                title: `The Gem Day ${effectiveDayNum} Closure`,
              });
            } catch {
              Alert.alert('Full Day Closure Text', smsBody);
            }
          };

          return (
            <View style={{ marginTop: 10, gap: 8 }}>
              {Platform.OS === 'android' && (
                <TouchableOpacity
                  disabled={sendingClosureSms}
                  activeOpacity={0.85}
                  onPress={async () => {
                    const target = (masterPhoneNumber || (role === 'MERCHANT' ? currentUserPhone : '')).trim();
                    if (target.replace(/\D/g, '').length < 9) {
                      Alert.alert(
                        'Master Phone Required',
                        'Go to Profile -> SIM SMS Setup and enter Master\'s Phone Number first.'
                      );
                      return;
                    }
                    const smsBody = buildFullClosureText();
                    setSendingClosureSms(true);
                    try {
                      const e164 = normalizeKenyaE164(target);
                      await sendDirectSimSms(e164, smsBody, selectedSimSubId);
                      incrementSimSmsSent();
                      Alert.alert(
                        'Day Closure SMS Sent',
                        `Detailed Day Closure Receipt sent from your phone SIM to Master (${e164}).`
                      );
                    } catch (err) {
                      Alert.alert(
                        'SIM Send Failed',
                        err instanceof Error ? err.message : 'Could not send Day Closure SMS'
                      );
                    } finally {
                      setSendingClosureSms(false);
                    }
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    backgroundColor: '#0284C7',
                    borderRadius: 10,
                    paddingVertical: 11,
                    paddingHorizontal: 14,
                    opacity: sendingClosureSms ? 0.65 : 1,
                  }}
                >
                  <Ionicons name="paper-plane-outline" size={16} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800', letterSpacing: 0.4 }}>
                    {sendingClosureSms ? 'SENDING DAY CLOSURE SMS...' : 'SEND DETAILED CLOSURE SMS TO MASTER'}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => void handleShareOrCopyClosure()}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  backgroundColor: isDarkMode ? '#1B4F55' : '#F1F5F9',
                  borderWidth: 1,
                  borderColor: isDarkMode ? '#5EEAD4' : '#0891B2',
                  borderRadius: 10,
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                }}
              >
                <Ionicons
                  name="document-text-outline"
                  size={16}
                  color={isDarkMode ? '#5EEAD4' : '#0891B2'}
                />
                <Text
                  style={{
                    color: isDarkMode ? '#F0FDFA' : '#0891B2',
                    fontSize: 12,
                    fontWeight: '800',
                    letterSpacing: 0.3,
                  }}
                >
                  SHARE / COPY FULL TEXT CLOSURE
                </Text>
              </TouchableOpacity>
            </View>
          );
        })()}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  outerWrapper: {
    marginHorizontal: 14,
    marginBottom: 16,
  },
  historySelectorRow: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  historyTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  historyTabLive: {
    backgroundColor: '#256A71',
    borderColor: '#7AB5BC',
  },
  historyTabActive: {
    backgroundColor: '#0891B2',
    borderColor: '#0891B2',
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#EF4444',
  },
  historyTabText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  historyTabTextActive: {
    color: '#FFFFFF',
  },
  receiptPaper: {
    backgroundColor: '#FFFDF7',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 14,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 4,
  },
  receiptPaperDark: {
    backgroundColor: '#1B4F55',
    borderWidth: 0,
    borderColor: 'transparent',
  },
  serratedEdge: {
    alignItems: 'center',
    overflow: 'hidden',
    height: 12,
  },
  serratedText: {
    color: '#94A3B8',
    fontSize: 10,
    letterSpacing: 2,
  },
  headerBlock: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  topActionRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  tagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFEFF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#A5F3FC',
  },
  tagPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#0891B2',
  },
  storeHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 1,
  },
  marketSub: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
    letterSpacing: 0.5,
  },
  approvalStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginTop: 8,
    borderWidth: 1,
  },
  approvalBannerApproved: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  approvalBannerLive: {
    backgroundColor: '#ECFEFF',
    borderColor: '#A5F3FC',
  },
  approvalBannerPending: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  approvalStatusText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  dashedLine: {
    color: '#CBD5E1',
    fontSize: 11,
    textAlign: 'center',
    marginVertical: 6,
    overflow: 'hidden',
  },
  spacer: {
    height: 8,
  },
  receiptBlock: {
    marginVertical: 2,
  },
  receiptLineRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
  },
  receiptText: {
    fontSize: 12,
    color: '#334155',
    lineHeight: 18,
  },
  receiptTextBold: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    lineHeight: 18,
  },
  receiptTextIndent: {
    fontSize: 12,
    color: '#334155',
    paddingLeft: 18,
    lineHeight: 18,
  },
  receiptTextIndentExtra: {
    fontSize: 12,
    color: '#334155',
    paddingLeft: 30,
    lineHeight: 18,
  },
  receiptTextResult: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0891B2',
    paddingLeft: 36,
    lineHeight: 20,
  },
  receiptTextResultLarge: {
    fontSize: 16,
    fontWeight: '900',
    paddingLeft: 20,
    marginTop: 4,
    lineHeight: 22,
  },
  expenseApprovalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 4,
    marginVertical: 1,
  },
  deductionStatusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
  },
  chipPaid: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  chipPending: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  chipText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  remittanceBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 6,
    padding: 8,
    marginVertical: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 3,
  },
  remitLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#1E293B',
    lineHeight: 17,
  },
  remitValue: {
    fontSize: 11.5,
    color: '#475569',
    lineHeight: 17,
  },
  totalRemitRow: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  totalRemitText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
  },
  balancedStatusText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  masterApproveBtn: {
    backgroundColor: '#059669',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 10,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  },
  masterApproveBtnDark: {
    backgroundColor: '#256A71',
    borderWidth: 0.75,
    borderColor: '#FDE68A',
    shadowColor: '#0D2C30',
  },
  masterApproveBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  approvalSignBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  approvalSignText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#065F46',
    flex: 1,
    lineHeight: 14,
  },
  waitingSignBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  waitingSignText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#B45309',
    flex: 1,
    lineHeight: 14,
  },
  stampFooter: {
    alignItems: 'center',
    paddingTop: 6,
  },
  stampFooterText: {
    fontSize: 9.5,
    color: '#0891B2',
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});
