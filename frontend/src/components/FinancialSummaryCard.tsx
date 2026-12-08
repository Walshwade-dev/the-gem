// ============================================================================
// The Gem: Real-Time Financial Overview & Drawer Summary Card
// Cash, M-Pesa, Credit (Madeni) & Reconciliation Trigger
// ============================================================================

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { THEME } from '../constants/theme';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { TruckBatch } from '../types';
import {
  computeTruckNccGroups,
  deduplicateTruckDailyExpenses,
  getNairobiDateKey,
  isNccExpense,
  normalizeTruckPlate,
} from '../utils/truckNcc';
import { getSaleCashAmount, getSaleMpesaAmount } from '../utils/paymentBreakdown';

interface FinancialSummaryCardProps {
  selectedBatchId?: string;
  onOpenReconciliation?: () => void;
  onOpenExpensesModal: () => void;
  onOpenLaborModal: () => void;
}

export const FinancialSummaryCard: React.FC<FinancialSummaryCardProps> = React.memo(({
  selectedBatchId,
  onOpenExpensesModal,
  onOpenLaborModal
}) => {
  const { 
    currentBatch,
    historicalBatches,
    sales, 
    expenses, 
    casualLaborers, 
    creditRepayments, 
    isDarkMode 
  } = useAppStore(
    useShallow((s) => ({
      currentBatch: s.currentBatch,
      historicalBatches: s.historicalBatches,
      sales: s.sales,
      expenses: s.expenses,
      casualLaborers: s.casualLaborers,
      creditRepayments: s.creditRepayments,
      isDarkMode: s.isDarkMode,
    }))
  );

  const allKnownBatches: TruckBatch[] = [];
  const seenIds = new Set<string>();
  for (const b of [currentBatch, ...historicalBatches]) {
    if (b?.id && !seenIds.has(b.id)) {
      seenIds.add(b.id);
      allKnownBatches.push(b);
    }
  }
  const activeBatches = allKnownBatches.filter((b) => b.status === 'ACTIVE');
  const fallbackBatches = activeBatches.length > 0 ? activeBatches : allKnownBatches;

  const isAllBatches = !selectedBatchId || selectedBatchId === 'ALL';
  const scopedBatches = isAllBatches
    ? fallbackBatches
    : allKnownBatches.filter((b) => b.id === selectedBatchId);
  const scopedBatchIds = new Set(scopedBatches.map((b) => b.id));
  const hasBatchScope = scopedBatchIds.size > 0;

  const todayStr = getNairobiDateKey();
  const todaySales = sales.filter(
    (s) =>
      getNairobiDateKey(s.timestamp) === todayStr &&
      (!hasBatchScope || scopedBatchIds.has(s.batchId))
  );
  const rawTodayExpenses = expenses.filter(
    (e) =>
      getNairobiDateKey(e.date) === todayStr &&
      (!hasBatchScope || scopedBatchIds.has(e.batchId))
  );
  const todayExpenses = deduplicateTruckDailyExpenses(rawTodayExpenses, scopedBatches);
  const todayLabor = casualLaborers.filter(
    (l) =>
      getNairobiDateKey(l.date) === todayStr &&
      (!hasBatchScope || scopedBatchIds.has(l.batchId))
  );
  const todayRepayments = creditRepayments.filter(
    (r) =>
      getNairobiDateKey(r.timestamp || r.dateIssued) === todayStr &&
      (!hasBatchScope || scopedBatchIds.has(r.batchId))
  );

  const plateByBatchId = new Map(
    scopedBatches.map((b) => [b.id, normalizeTruckPlate(b.truckPlate)])
  );
  const platesWithTodayNccExpense = new Set(
    todayExpenses
      .filter((e) => isNccExpense(e))
      .map((e) => plateByBatchId.get(e.batchId) ?? normalizeTruckPlate(undefined))
  );
  const liveUnrecordedPaidNcc = computeTruckNccGroups(scopedBatches, expenses, todayStr)
    .filter((g) => g.isPaid && !platesWithTodayNccExpense.has(g.plateKey))
    .reduce((sum, g) => sum + g.amount, 0);

  // Cash calculations (includes SPLIT cash leg)
  const cashSales = todaySales.reduce((sum, s) => sum + getSaleCashAmount(s), 0);

  const cashRepayments = todayRepayments
    .filter(r => r.paymentMethod === 'CASH')
    .reduce((sum, r) => sum + r.amountPaid, 0);

  const cashExpenses =
    todayExpenses
      .filter(e => Boolean(e.isPaid) && e.paidVia === 'CASH')
      .reduce((sum, e) => sum + e.amount, 0) + liveUnrecordedPaidNcc;

  const cashLabor = todayLabor
    .filter(l => l.isPaid && l.paidVia === 'CASH')
    .reduce((sum, l) => sum + l.agreedWage, 0);

  const netCashInHand = cashSales + cashRepayments - (cashExpenses + cashLabor);

  // M-Pesa calculations (includes SPLIT mpesa leg)
  const mpesaSales = todaySales.reduce((sum, s) => sum + getSaleMpesaAmount(s), 0);

  const mpesaRepayments = todayRepayments
    .filter(r => r.paymentMethod === 'MPESA')
    .reduce((sum, r) => sum + r.amountPaid, 0);

  const mpesaExpenses = todayExpenses
    .filter(e => Boolean(e.isPaid) && e.paidVia === 'MPESA')
    .reduce((sum, e) => sum + e.amount, 0);

  const mpesaLabor = todayLabor
    .filter(l => l.isPaid && l.paidVia === 'MPESA')
    .reduce((sum, l) => sum + l.agreedWage, 0);

  const netMpesaWallet = mpesaSales + mpesaRepayments - (mpesaExpenses + mpesaLabor);

  // Credit issued today
  const creditIssued = todaySales
    .filter(s => s.paymentMethod === 'CREDIT')
    .reduce((sum, s) => sum + s.totalAmount, 0);

  return (
    <View style={[styles.card, isDarkMode && styles.cardDark]}>
      <View style={styles.headerRow}>
        <Text style={[styles.titleText, isDarkMode && { color: '#F0FDFA' }]}>TODAY'S DRAWER</Text>
        <Text style={[styles.dateBadge, isDarkMode && { backgroundColor: '#256A71', color: '#CFE9EC' }]}>{todayStr}</Text>
      </View>

      {/* Drawer Elements in List Form */}
      <View style={styles.listContainer}>
        {/* Expected Cash in Hand */}
        <View style={[styles.listRow, isDarkMode && styles.listRowDark]}>
          <View style={styles.listLeft}>
            <Text style={[styles.listLabel, isDarkMode && { color: '#F0FDFA' }]}>
              Expected Cash in Hand
            </Text>
            <Text style={[styles.listSub, isDarkMode && { color: '#CFE9EC' }]}>
              Sales: +{cashSales.toLocaleString()} | Debt Rec: +{cashRepayments.toLocaleString()}
            </Text>
          </View>
          <Text style={[styles.listValue, isDarkMode ? { color: '#6EE7B7' } : { color: '#065F46' }]}>
            Ksh {netCashInHand.toLocaleString()}
          </Text>
        </View>

        {/* Expected M-Pesa Wallet */}
        <View style={[styles.listRow, isDarkMode && styles.listRowDark]}>
          <View style={styles.listLeft}>
            <Text style={[styles.listLabel, isDarkMode && { color: '#F0FDFA' }]}>
              Expected M-Pesa Wallet
            </Text>
            <Text style={[styles.listSub, isDarkMode && { color: '#CFE9EC' }]}>
              Sales: +{mpesaSales.toLocaleString()} | Debt Rec: +{mpesaRepayments.toLocaleString()}
            </Text>
          </View>
          <Text style={[styles.listValue, isDarkMode ? { color: '#6EE7B7' } : { color: '#047857' }]}>
            Ksh {netMpesaWallet.toLocaleString()}
          </Text>
        </View>

        {/* Credit Given Today */}
        <View style={[styles.listRow, { borderBottomWidth: 0, paddingBottom: 0 }]}>
          <View style={styles.listLeft}>
            <Text style={[styles.listLabel, isDarkMode && { color: '#F0FDFA' }]}>
              Credit Given Today
            </Text>
          </View>
          <Text style={[styles.listValue, isDarkMode ? { color: '#F0FDFA' } : { color: '#B45309' }]}>
            Ksh {creditIssued.toLocaleString()}
          </Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFDF7',
    borderRadius: 8,
    padding: 16,
    marginHorizontal: 14,
    marginBottom: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 4,
  },
  cardDark: {
    backgroundColor: '#1B4F55',
    shadowColor: '#0D2C30',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 6,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  titleText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.5,
  },
  dateBadge: {
    fontSize: 10,
    color: THEME.colors.textSecondary,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    fontWeight: '600',
  },
  listContainer: {
    gap: 8,
  },
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  listRowDark: {
    borderBottomColor: 'rgba(122, 181, 188, 0.25)',
  },
  listLeft: {
    flex: 1,
    paddingRight: 8,
  },
  listLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  listSub: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  listValue: {
    fontSize: 13,
    fontWeight: '900',
  },
});
