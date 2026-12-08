import { Appearance } from 'react-native';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AccessAuthorizationState,
  AccessRequestItem,
  BatchProduct,
  BatchPurchaseCosts,
  CasualLaborer,
  CreditRepayment,
  CustomerCredit,
  DailyExpense,
  DailyReconciliation,
  OriginDetails,
  PaymentMethod,
  ProduceGrade,
  SaleTransaction,
  SellerAllocation,
  StaffActivityLog,
  TruckBatch,
  UserRole,
} from '../types';
import { apiFetch, ApiError, clearCachedAuthToken } from '../services/api';
import { getOrCreateDeviceFingerprint, sellerTokenStorage } from '../services/authStorage';
import { BackendSyncPayload, mapSyncPayloadToStore } from '../services/syncMapper';
import { getPrimaryTruckBatch, normalizeTruckPlate } from '../utils/truckNcc';

export interface AppState {
  // Session & RBAC
  role: UserRole;
  currentUserId: string;
  currentUserName: string;
  masterName: string;
  getMasterName: () => string;
  storeName: string;
  currentUserPhone: string;
  currentUserNationalId: string;
  isAuthenticated: boolean;
  isSyncing: boolean;
  lastSyncError?: string;
  simSmsGatewayEnabled: boolean;
  simSmsSentCount: number;
  selectedSimSubId: number | null;
  pochiPhoneNumber: string;
  masterPhoneNumber: string;
  uiTextScale: number;
  lastIncomingMpesaSms: {
    code?: string;
    buyerName?: string;
    buyerPhone?: string;
    amountKsh?: number;
    rawBody: string;
    sender?: string;
    receivedAt: number;
  } | null;
  sentCreditReminderKeys: Record<string, string>;
  setSimSmsGatewayEnabled: (enabled: boolean) => void;
  setSelectedSimSubId: (subId: number | null) => void;
  setPochiPhoneNumber: (phone: string) => void;
  setMasterPhoneNumber: (phone: string) => void;
  setUiTextScale: (scale: number) => void;
  setLastIncomingMpesaSms: (sms: AppState['lastIncomingMpesaSms']) => void;
  clearLastIncomingMpesaSms: () => void;
  markCreditReminderSent: (recordId: string, ymd: string) => void;
  incrementSimSmsSent: () => void;

  // Security & Emergency Lockdown
  isLockedDown: boolean;
  lockdownReason?: string;

  // Developer Account Authorization Gate
  isDeveloper: boolean;
  pendingAccessRequests: AccessRequestItem[];
  accessAuthorizationState: AccessAuthorizationState | null;
  clearAccessAuthorizationState: () => void;
  approveAccessRequest: (
    id: string,
    opts: { role: 'MERCHANT' | 'SELLER'; storeName?: string; phoneE164?: string }
  ) => Promise<{ success: boolean; message: string }>;
  rejectAccessRequest: (
    id: string,
    reason?: string
  ) => Promise<{ success: boolean; message: string }>;

  // Active & Historical Batches
  selectedBatchId: string | null;
  currentBatch: TruckBatch | null;
  historicalBatches: TruckBatch[];

  // Stock Allocations & Sales
  allocations: SellerAllocation[];
  sales: SaleTransaction[];

  // Expenses & Labor
  expenses: DailyExpense[];
  expenseCategories: Array<{ id: string; code: string; label: string }>;
  casualLaborers: CasualLaborer[];

  // Credits & Repayments
  customerCredits: CustomerCredit[];
  creditRepayments: CreditRepayment[];

  // Reconciliations
  reconciliations: DailyReconciliation[];

  // App Settings
  isDarkMode: boolean;
  hasManualThemeOverride: boolean;
  toggleTheme: () => void;
  syncSystemTheme: (scheme: 'light' | 'dark' | null | undefined) => void;
  isPrivacyMode: boolean;
  togglePrivacyMode: () => void;
  acceptedPaymentModes: Record<'CASH' | 'MPESA' | 'CREDIT', boolean>;
  togglePaymentMode: (mode: 'CASH' | 'MPESA' | 'CREDIT') => void;

  // Policy Acceptance
  merchantPolicyAccepted: boolean;
  merchantPolicyAcceptedAt?: string;
  sellerPolicyAccepted: boolean;
  sellerPolicyAcceptedAt?: string;
  acceptPolicy: (role: UserRole) => Promise<void>;

  // Auth & Sync Actions
  syncFromServer: () => Promise<boolean>;
  selectActiveBatch: (batchId: string) => void;
  syncMasterWithClerk: (profile?: {
    email?: string;
    fullName?: string;
    storeName?: string;
  }) => Promise<{ success: boolean; message: string }>;
  restoreSellerSession: () => Promise<boolean>;
  requestSellerOtp: (
    phone: string,
    purpose?: 'LOGIN' | 'INVITE' | 'RESET_PASSPHRASE'
  ) => Promise<{ success: boolean; message: string; sellerName?: string }>;
  verifySellerOtp: (
    phone: string,
    otp: string,
    passphrase?: string,
    purpose?: 'LOGIN' | 'INVITE' | 'RESET_PASSPHRASE'
  ) => Promise<{ success: boolean; message: string; sellerName?: string }>;
  loginSellerWithPassphrase: (
    phone: string,
    passphrase: string
  ) => Promise<{ success: boolean; message: string; sellerName?: string }>;
  generateSellerInviteCode: (
    phone: string
  ) => Promise<{ success: boolean; code?: string; expiresAt?: string; message?: string }>;
  logout: () => Promise<void>;
  lockdown: (reason: string) => Promise<void>;
  unlock: () => Promise<{ success: boolean; message: string }>;

  // Profile / Config
  setRole: (role: UserRole) => void;
  setUserName: (name: string) => void;
  setStoreName: (name: string) => void;
  setUserPhone: (phone: string) => void;
  setUserNationalId: (id: string) => void;
  updateMasterProfile: (params: {
    adminName: string;
    storeName: string;
    phone: string;
    nationalId: string;
  }) => Promise<void>;
  updateBatchPurchaseCosts: (costs: Partial<BatchPurchaseCosts>) => Promise<void>;
  setBatchDay: (dayNumber: number) => void;

  // Batch Management
  createBatch: (params: {
    truckPlate: string;
    origin: OriginDetails;
    nccDeclaredNets: number;
    nccCessPaid: number;
    initialGrade1Nets: number;
    initialGrade2Nets: number;
    photoUrls: string[];
    qualityNotes?: string;
  }) => Promise<void>;
  advanceBatchDay: () => Promise<void>;
  closeCurrentBatch: () => Promise<void>;
  deleteBatch: (batchId: string) => Promise<void>;
  addBatchPhoto: (photoUrl: string, qualityNotes?: string) => void;
  batchProducts: BatchProduct[];
  addBatchProduct: (product: Omit<BatchProduct, 'id'>) => Promise<void>;
  deleteBatchProduct: (productId: string) => Promise<void>;
  updateBatchDetails: (params: {
    truckPlate?: string;
    originRegionName?: string;
    originSpecificLocation?: string;
    qualityNotes?: string;
  }) => Promise<void>;
  updateBatchProduct: (
    productId: string,
    params: {
      title?: string;
      packaging?: string;
      weightKg?: number;
      pricePerBag?: number;
      minPrice?: number;
      description?: string;
      photoUrl?: string | null;
      photoUrls?: string[];
    }
  ) => Promise<void>;
  updateBatchPricing: (params: {
    pricePerBagGrade1?: number;
    minPriceGrade1?: number;
    pricePerBagGrade2?: number;
    minPriceGrade2?: number;
  }) => Promise<void>;
  createProductAndBatch: (params: {
    title: string;
    origin: string;
    truckPlate: string;
    packagingKg: number;
    priceGrade1: number;
    minPriceGrade1: number;
    stockGrade1: number;
    hasGrade2?: boolean;
    priceGrade2?: number;
    minPriceGrade2?: number;
    stockGrade2?: number;
    weightKgGrade2?: number;
    sizesGrade2?: string[];
    descriptionGrade2?: string;
    photoUrlsGrade2?: string[];
    photoUrls?: string[];
    description?: string;
    tags?: string[];
    dayNumber?: number;
  }) => Promise<void>;

  // Seller Delegation
  allocateStockToSeller: (params: {
    sellerId: string;
    sellerName: string;
    sellerPhone: string;
    sellerNationalId?: string;
    grade1Allocated: number;
    grade2Allocated: number;
    expectedPriceG1: number;
    expectedPriceG2: number;
  }) => Promise<{ inviteCode?: string }>;
  revokeSellerAssignment: (assignmentId: string) => Promise<{
    success: boolean;
    soldG1Nets?: number;
    soldG2Nets?: number;
    returnedG1Nets?: number;
    returnedG2Nets?: number;
    message?: string;
  }>;
  updateSellerNationalId: (sellerId: string, nationalId: string) => Promise<void>;

  // Expenses & Deductions
  toggleNccCessPayment: (batchId?: string) => Promise<void>;
  toggleExpensePaid: (categoryOrId: string) => Promise<void>;

  // Sales
  recordSale: (params: {
    grade: ProduceGrade;
    quantityNets: number;
    weighedGrams?: number;
    pricingMode?: 'PER_NET' | 'BY_WEIGHT';
    negotiatedUnitPrice: number;
    paymentMethod: PaymentMethod;
    cashAmount?: number;
    mpesaAmount?: number;
    buyerName?: string;
    buyerPhone?: string;
    buyerNationalId?: string;
    customerNotes?: string;
    mpesaReceiptCode?: string;
    buyerConsentConfirmed?: boolean;
    guarantorAccepted?: boolean;
  }) => Promise<{ success: boolean; message: string }>;

  // Credit Approvals & Repayments
  approveCreditSale: (creditEntryId: string) => Promise<void>;
  rejectCreditSale: (creditEntryId: string, reason?: string) => Promise<void>;
  recordCreditRepayment: (params: {
    customerId: string;
    creditEntryId: string;
    amount: number;
    paymentMethod: 'CASH' | 'MPESA';
    mpesaReceiptCode?: string;
    payerPhone?: string;
  }) => Promise<void>;

  // Expenses & Casual Labor
  addDailyExpense: (params: {
    batchId?: string;
    category: DailyExpense['category'];
    description: string;
    amount: number;
    paidVia: 'CASH' | 'MPESA';
    receiptRef?: string;
  }) => Promise<void>;
  addCasualLaborer: (params: {
    batchId?: string;
    workerName: string;
    task: CasualLaborer['task'];
    agreedWage: number;
    isPaid: boolean;
    paidVia?: 'CASH' | 'MPESA';
  }) => Promise<void>;
  markLaborerPaid: (laborerId: string, paidVia: 'CASH' | 'MPESA') => Promise<void>;

  // Reconciliation
  performCobReconciliation: (params: {
    batchId?: string;
    physicalCountGrade1: number;
    physicalCountGrade2: number;
    actualCashInHand: number;
    notes?: string;
  }) => Promise<DailyReconciliation | null>;
  approveDailyReconciliation: (reconciliationId: string) => Promise<void>;

  // Acknowledgments & Discrepancies
  acknowledgeStockAllocation: (allocationId: string) => Promise<void>;
  reportStockDiscrepancy: (
    allocationId: string,
    params: { physicalG1: number; physicalG2: number; note: string }
  ) => Promise<void>;
  resolveStockDiscrepancy: (alertId: string) => Promise<void>;

  activityLogs: StaffActivityLog[];
  stockDiscrepancyAlerts: Array<{
    id: string;
    allocationId: string;
    sellerName: string;
    timestamp: string;
    physicalG1: number;
    physicalG2: number;
    expectedG1: number;
    expectedG2: number;
    note: string;
    status: 'PENDING' | 'RESOLVED';
  }>;

  resetToSampleData: () => Promise<void>;
}

const mapFrontendCategoryToCode = (category: DailyExpense['category']): string => {
  switch (category) {
    case 'NCC_CESS':
      return 'NCC_CESS';
    case 'WATCHMAN':
      return 'WATCHMAN';
    case 'CLEANER':
    case 'SWEEPING_AND_SANITATION':
      return 'CLEANERS_SWEEPERS';
    case 'TRANSPORT':
      return 'TRANSPORT';
    case 'CASUAL_LABOR':
      return 'CASUAL_LABOR';
    default:
      return 'OTHER';
  }
};

const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function formatReadableBatchNumber(origin: string, onionType?: string, date = new Date()): string {
  const originPart =
    origin
      .split(',')[0]
      .split('(')[0]
      .trim()
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 10) || 'BATCH';
  const dd = String(date.getDate()).padStart(2, '0');
  const mmm = MONTHS_SHORT[date.getMonth()] || 'JAN';
  const yy = String(date.getFullYear()).slice(-2);
  const datePart = `${dd}${mmm}${yy}`;
  const typePart =
    (onionType || 'ONION')
      .replace(/\s*\(Grade\s*[12]\)\s*$/i, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 10) || 'ONION';
  return `${originPart}-${datePart}-${typePart}`;
}

let lastSyncSliceJson: Record<string, string> = {};

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      role: 'MERCHANT',
      currentUserId: '',
      currentUserName: '',
      masterName: 'Master',
      getMasterName: () => get().masterName || 'Master',
      storeName: 'Onion Store',
      currentUserPhone: '',
      currentUserNationalId: '',
      isAuthenticated: false,
      isSyncing: false,
      simSmsGatewayEnabled: false,
      simSmsSentCount: 0,
      selectedSimSubId: null,
      pochiPhoneNumber: '0115148000',
      masterPhoneNumber: '',
      uiTextScale: 1,
      lastIncomingMpesaSms: null,
      sentCreditReminderKeys: {},
      setSimSmsGatewayEnabled: (enabled) => set({ simSmsGatewayEnabled: enabled }),
      setSelectedSimSubId: (subId) => set({ selectedSimSubId: subId }),
      setPochiPhoneNumber: (phone) => set({ pochiPhoneNumber: phone }),
      setMasterPhoneNumber: (phone) => set({ masterPhoneNumber: phone }),
      setUiTextScale: (scale) =>
        set({ uiTextScale: Math.min(1.4, Math.max(0.85, Math.round(scale * 100) / 100)) }),
      setLastIncomingMpesaSms: (sms) => set({ lastIncomingMpesaSms: sms }),
      clearLastIncomingMpesaSms: () => set({ lastIncomingMpesaSms: null }),
      markCreditReminderSent: (recordId, ymd) =>
        set((s) => ({
          sentCreditReminderKeys: { ...s.sentCreditReminderKeys, [recordId]: ymd },
        })),
      incrementSimSmsSent: () => set((s) => ({ simSmsSentCount: s.simSmsSentCount + 1 })),

      isLockedDown: false,
      isDeveloper: false,
      pendingAccessRequests: [],
      accessAuthorizationState: null,
      clearAccessAuthorizationState: () => set({ accessAuthorizationState: null }),
      selectedBatchId: null,
      currentBatch: null,
      historicalBatches: [],
      allocations: [],
      sales: [],
      expenses: [],
      expenseCategories: [],
      casualLaborers: [],
      customerCredits: [],
      creditRepayments: [],
      reconciliations: [],
      batchProducts: [],
      activityLogs: [],
      stockDiscrepancyAlerts: [],

      isDarkMode: Appearance.getColorScheme() === 'dark',
      hasManualThemeOverride: false,
      toggleTheme: () =>
        set((s) => ({ isDarkMode: !s.isDarkMode, hasManualThemeOverride: true })),
      syncSystemTheme: (scheme) =>
        set((s) =>
          s.hasManualThemeOverride ? s : { isDarkMode: scheme === 'dark' }
        ),
      isPrivacyMode: false,
      togglePrivacyMode: () => set((s) => ({ isPrivacyMode: !s.isPrivacyMode })),
      acceptedPaymentModes: { CASH: true, MPESA: true, CREDIT: true },
      togglePaymentMode: (mode) =>
        set((s) => {
          const current = s.acceptedPaymentModes || { CASH: true, MPESA: true, CREDIT: true };
          const nextValue = !current[mode];
          const activeCount = Object.values(current).filter(Boolean).length;
          if (!nextValue && activeCount <= 1) {
            return s;
          }
          return {
            acceptedPaymentModes: {
              ...current,
              [mode]: nextValue,
            },
          };
        }),

      merchantPolicyAccepted: false,
      sellerPolicyAccepted: false,
      acceptPolicy: async (role) => {
        try {
          await apiFetch('/me/terms-acceptance', {
            method: 'POST',
            body: { termsVersion: 'v1' },
          });
          const now = new Date().toISOString();
          if (role === 'MERCHANT') {
            set({ merchantPolicyAccepted: true, merchantPolicyAcceptedAt: now });
          } else {
            set({ sellerPolicyAccepted: true, sellerPolicyAcceptedAt: now });
          }
        } catch {
          // ignore if offline
        }
      },

      syncFromServer: (() => {
        let inFlightSync: Promise<boolean> | null = null;
        return async () => {
          if (inFlightSync) return inFlightSync;
          inFlightSync = (async () => {
            try {
              const payload = await apiFetch<BackendSyncPayload>('/sync', { timeoutMs: 60_000 });
              const mapped = mapSyncPayloadToStore(payload);
              const prevSelectedId = get().currentBatch?.id ?? get().selectedBatchId;
              const allMapped = [mapped.currentBatch, ...mapped.historicalBatches].filter(
                (b): b is TruckBatch => Boolean(b)
              );
              const preserved = prevSelectedId
                ? allMapped.find((b) => b.id === prevSelectedId && b.status === 'ACTIVE')
                : undefined;
              const nextCurrentBatch = preserved ?? mapped.currentBatch;
              const nextHistoricalBatches = nextCurrentBatch
                ? allMapped.filter((b) => b.id !== nextCurrentBatch.id)
                : mapped.historicalBatches;
              const nextSlices: Record<string, unknown> = {
                ...mapped,
                selectedBatchId: nextCurrentBatch?.id ?? null,
                currentBatch: nextCurrentBatch,
                historicalBatches: nextHistoricalBatches,
              };

              const curState = get();
              const patch: Partial<AppState> & Record<string, unknown> = {};
              for (const [key, val] of Object.entries(nextSlices)) {
                const json = JSON.stringify(val);
                if (lastSyncSliceJson[key] !== json) {
                  lastSyncSliceJson[key] = json;
                  patch[key] = val;
                }
              }
              if (!curState.isAuthenticated) patch.isAuthenticated = true;
              if (curState.isSyncing) patch.isSyncing = false;
              if (curState.lastSyncError !== undefined) patch.lastSyncError = undefined;

              if (Object.keys(patch).length > 0) {
                set(patch);
              }
              return true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Sync failed';
              set({ isSyncing: false, lastSyncError: msg });
              if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                await sellerTokenStorage.clear();
                set({ isAuthenticated: false });
              }
              return false;
            } finally {
              inFlightSync = null;
            }
          })();
          return inFlightSync;
        };
      })(),

      syncMasterWithClerk: async (profile) => {
        try {
          await apiFetch('/auth/master/sync', {
            method: 'POST',
            body: profile ?? {},
            timeoutMs: 60_000,
          });
          set({ accessAuthorizationState: null });
          const synced = await get().syncFromServer();
          if (!synced) {
            return {
              success: false,
              message:
                get().lastSyncError || 'Failed to sync store data from server. Please try again.',
            };
          }
          return { success: true, message: 'Authenticated with Clerk & synced.' };
        } catch (err) {
          if (err instanceof ApiError && err.status === 403 && err.data && typeof err.data === 'object') {
            const data = err.data as {
              error?: string;
              requestId?: string;
              email?: string;
              fullName?: string;
              reason?: string;
              message?: string;
            };
            if (data.error === 'PENDING_DEVELOPER_AUTHORIZATION') {
              const msg =
                data.message ||
                'Your account is awaiting developer authorization. The developer has been notified.';
              set({
                isAuthenticated: false,
                accessAuthorizationState: {
                  status: 'PENDING',
                  requestId: data.requestId,
                  email: data.email,
                  fullName: data.fullName,
                  message: msg,
                },
              });
              return { success: false, message: msg };
            }
            if (data.error === 'ACCESS_REJECTED') {
              const msg =
                data.message || 'Your account access request was declined by the developer.';
              set({
                isAuthenticated: false,
                accessAuthorizationState: {
                  status: 'REJECTED',
                  requestId: data.requestId,
                  email: data.email,
                  fullName: data.fullName,
                  reason: data.reason,
                  message: msg,
                },
              });
              return { success: false, message: msg };
            }
          }
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Master sync failed',
          };
        }
      },

      approveAccessRequest: async (id, opts) => {
        try {
          await apiFetch(`/auth/access-requests/${id}/approve`, {
            method: 'POST',
            body: opts,
          });
          set((s) => ({
            pendingAccessRequests: s.pendingAccessRequests.filter((r) => r.id !== id),
          }));
          void get().syncFromServer();
          return {
            success: true,
            message: `Authorized user as ${opts.role === 'MERCHANT' ? 'Master Admin' : 'Sales Agent'}.`,
          };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Failed to authorize account.',
          };
        }
      },

      rejectAccessRequest: async (id, reason) => {
        try {
          await apiFetch(`/auth/access-requests/${id}/reject`, {
            method: 'POST',
            body: reason ? { reason } : {},
          });
          set((s) => ({
            pendingAccessRequests: s.pendingAccessRequests.filter((r) => r.id !== id),
          }));
          void get().syncFromServer();
          return { success: true, message: 'Access request declined.' };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Failed to decline access request.',
          };
        }
      },

      restoreSellerSession: async () => {
        const tokens = await sellerTokenStorage.get();
        if (!tokens) return false;
        return get().syncFromServer();
      },

      requestSellerOtp: async (phone, purpose = 'LOGIN') => {
        try {
          const res = await apiFetch<{ ok: boolean; message: string }>(
            '/auth/seller/otp/request',
            {
              method: 'POST',
              body: { phoneE164: phone, purpose },
              skipAuth: true,
            }
          );
          return { success: true, message: res.message };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Failed to request OTP',
          };
        }
      },

      generateSellerInviteCode: async (phone) => {
        try {
          const res = await apiFetch<{
            ok: boolean;
            code: string;
            expiresAt: string;
          }>('/auth/seller/invite-code', {
            method: 'POST',
            body: { phoneE164: phone },
          });
          return { success: true, code: res.code, expiresAt: res.expiresAt };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Failed to generate login code',
          };
        }
      },

      verifySellerOtp: async (phone, otp, passphrase, purpose = 'LOGIN') => {
        try {
          const fp = await getOrCreateDeviceFingerprint();
          const res = await apiFetch<{
            accessToken: string;
            refreshToken: string;
            deviceId: string;
            seller: { fullName: string };
          }>('/auth/seller/otp/verify', {
            method: 'POST',
            body: {
              phoneE164: phone,
              code: otp,
              purpose,
              deviceFingerprint: fp,
              passphrase: passphrase || undefined,
            },
            skipAuth: true,
          });
          await sellerTokenStorage.set({
            accessToken: res.accessToken,
            refreshToken: res.refreshToken,
            deviceId: res.deviceId,
            deviceFingerprint: fp,
          });
          await get().syncFromServer();
          return {
            success: true,
            message: 'Verified and logged in',
            sellerName: res.seller.fullName,
          };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'OTP verification failed',
          };
        }
      },

      loginSellerWithPassphrase: async (phone, passphrase) => {
        try {
          const fp = await getOrCreateDeviceFingerprint();
          const res = await apiFetch<{
            accessToken: string;
            refreshToken: string;
            deviceId: string;
            seller: { fullName: string };
          }>('/auth/seller/passphrase/login', {
            method: 'POST',
            body: {
              phoneE164: phone,
              passphrase,
              deviceFingerprint: fp,
            },
            skipAuth: true,
          });
          await sellerTokenStorage.set({
            accessToken: res.accessToken,
            refreshToken: res.refreshToken,
            deviceId: res.deviceId,
            deviceFingerprint: fp,
          });
          await get().syncFromServer();
          return {
            success: true,
            message: 'Logged in',
            sellerName: res.seller.fullName,
          };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Login failed',
          };
        }
      },

      logout: async () => {
        try {
          await apiFetch('/auth/logout', { method: 'POST' });
        } catch {
          // ignore
        }
        clearCachedAuthToken();
        lastSyncSliceJson = {};
        await sellerTokenStorage.clear();
        set({
          isAuthenticated: false,
          isDeveloper: false,
          pendingAccessRequests: [],
          accessAuthorizationState: null,
          currentUserId: '',
          currentUserName: '',
          selectedBatchId: null,
          currentBatch: null,
          historicalBatches: [],
          allocations: [],
          sales: [],
          expenses: [],
          customerCredits: [],
          reconciliations: [],
          batchProducts: [],
        });
      },

      lockdown: async (reason) => {
        await apiFetch('/security/lockdown', {
          method: 'POST',
          body: { reason },
        });
        await get().syncFromServer();
      },

      unlock: async () => {
        try {
          await apiFetch('/security/unlockdown', { method: 'POST', body: {} });
          await get().syncFromServer();
          return { success: true, message: 'System unlocked' };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Unlock failed',
          };
        }
      },

      setRole: (role) => set({ role }),
      setUserName: (name) => set({ currentUserName: name }),
      setStoreName: (name) => set({ storeName: name }),
      setUserPhone: (phone) => set({ currentUserPhone: phone }),
      setUserNationalId: (id) => set({ currentUserNationalId: id }),

      updateMasterProfile: async (params) => {
        await apiFetch('/me/config', {
          method: 'PATCH',
          body: { storeName: params.storeName },
        });
        await apiFetch('/auth/master/sync', {
          method: 'POST',
          body: {
            fullName: params.adminName,
            storeName: params.storeName,
            phoneE164: params.phone,
            nationalId: params.nationalId,
          },
        });
        await get().syncFromServer();
      },

      updateBatchPurchaseCosts: async (costs) => {
        const state = get();
        const batch = state.currentBatch;
        if (!batch) return;
        const prevCurrent = state.currentBatch;
        const prevHistorical = state.historicalBatches;
        const nextCosts = { ...(batch.purchaseCosts ?? {}), ...costs };
        set((s) => ({
          currentBatch:
            s.currentBatch?.id === batch.id
              ? { ...s.currentBatch, purchaseCosts: nextCosts as BatchPurchaseCosts }
              : s.currentBatch,
          historicalBatches: s.historicalBatches.map((b) =>
            b.id === batch.id ? { ...b, purchaseCosts: nextCosts as BatchPurchaseCosts } : b
          ),
        }));
        try {
          await apiFetch(`/batches/${batch.id}/purchase-costs`, {
            method: 'PATCH',
            body: { purchaseCosts: nextCosts },
          });
          void get().syncFromServer();
        } catch (err) {
          set({ currentBatch: prevCurrent, historicalBatches: prevHistorical });
          throw err;
        }
      },

      setBatchDay: (dayNumber) => {
        const clamped = Math.min(5, Math.max(1, Math.round(dayNumber)));
        const state = get();
        const allBatches = [state.currentBatch, ...state.historicalBatches].filter(
          (b): b is TruckBatch => Boolean(b)
        );
        const primary =
          getPrimaryTruckBatch(allBatches, state.currentBatch?.truckPlate) ?? state.currentBatch;
        if (!primary) return;

        const prevCurrent = state.currentBatch;
        const prevHistorical = state.historicalBatches;
        const plateKey = normalizeTruckPlate(primary.truckPlate);
        const matchesTruck = (b: TruckBatch) =>
          b.id === primary.id || (b.status === 'ACTIVE' && normalizeTruckPlate(b.truckPlate) === plateKey);

        set((s) => ({
          currentBatch:
            s.currentBatch && matchesTruck(s.currentBatch)
              ? { ...s.currentBatch, dayNumber: clamped }
              : s.currentBatch,
          historicalBatches: s.historicalBatches.map((b) =>
            matchesTruck(b) ? { ...b, dayNumber: clamped } : b
          ),
        }));
        void apiFetch(`/batches/${primary.id}/day`, {
          method: 'PATCH',
          body: { dayNumber: clamped },
        }).catch(() => {
          set({ currentBatch: prevCurrent, historicalBatches: prevHistorical });
        });
      },

      selectActiveBatch: (batchId) => {
        const state = get();
        const all = [state.currentBatch, ...state.historicalBatches].filter(
          (b): b is TruckBatch => Boolean(b)
        );
        const target = all.find((b) => b.id === batchId);
        if (!target) return;
        const others = all.filter((b) => b.id !== batchId);
        set({ selectedBatchId: batchId, currentBatch: target, historicalBatches: others });
      },

      createBatch: async (params) => {
        const pkgGrams = 20000;
        const g1Grams = Math.round(params.initialGrade1Nets * pkgGrams);
        const g2Grams = Math.round(params.initialGrade2Nets * pkgGrams);
        const netsLoaded = Math.round(params.initialGrade1Nets + params.initialGrade2Nets);
        const res = await apiFetch<{ batch: { id: string } }>('/batches', {
          method: 'POST',
          idempotent: true,
          body: {
            batchNumber: formatReadableBatchNumber(
              params.origin.specificLocation || params.origin.regionName,
              params.qualityNotes?.split(/\s+/).slice(0, 2).join('') || 'ONION'
            ),
            truckPlate: params.truckPlate,
            originRegionId: params.origin.regionId,
            originRegionName: params.origin.regionName,
            originSpecificLocation: params.origin.specificLocation,
            farmerSupplierNotes: params.origin.farmerSupplierNotes,
            packagingGrams: pkgGrams,
            netsLoaded,
            initialGrade1NominalGrams: g1Grams,
            initialGrade2NominalGrams: g2Grams,
            nccCountedNets: params.nccDeclaredNets,
            nccOfficialAmountCents: Math.round(params.nccCessPaid * 100),
            isNccCessPaid: true,
            photoUrls: params.photoUrls,
            qualityNotes: params.qualityNotes,
          },
        });
        const regionLabel = params.origin.regionName.split('(')[0].trim() || 'Market Onion';
        const productJobs: Promise<unknown>[] = [];
        if (params.initialGrade1Nets > 0) {
          productJobs.push(
            apiFetch(`/batches/${res.batch.id}/products`, {
              method: 'POST',
              body: {
                title: `${regionLabel} Grade 1`,
                grade: 'GRADE_1',
                packaging: '20KG_NET',
                weightGrams: pkgGrams,
                priceCents: 130000,
                minPriceCents: 115000,
                photoUrls: params.photoUrls ?? [],
                description: params.qualityNotes || `Grade 1 stock from ${params.origin.regionName}`,
                tags: ['New Stock', 'Grade 1'],
              },
            })
          );
        }
        if (params.initialGrade2Nets > 0) {
          productJobs.push(
            apiFetch(`/batches/${res.batch.id}/products`, {
              method: 'POST',
              body: {
                title: `${regionLabel} Grade 2`,
                grade: 'GRADE_2',
                packaging: '20KG_NET',
                weightGrams: pkgGrams,
                priceCents: 100000,
                minPriceCents: 90000,
                photoUrls: params.photoUrls ?? [],
                description: params.qualityNotes || `Grade 2 stock from ${params.origin.regionName}`,
                tags: ['New Stock', 'Grade 2'],
              },
            })
          );
        }
        if (productJobs.length > 0) {
          await Promise.all(productJobs);
        }
        await get().syncFromServer();
      },

      advanceBatchDay: async () => {
        await get().syncFromServer();
      },

      closeCurrentBatch: async () => {
        const batch = get().currentBatch;
        if (!batch) return;
        await apiFetch(`/batches/${batch.id}/close`, { method: 'POST', body: {} });
        await get().syncFromServer();
      },

      deleteBatch: async (batchId) => {
        const state = get();
        const prevCurrent = state.currentBatch;
        const prevHistorical = state.historicalBatches;
        const prevProducts = state.batchProducts;
        const prevAllocations = state.allocations;
        const prevSelectedId = state.selectedBatchId;

        const remainingBatches = [prevCurrent, ...prevHistorical].filter(
          (b): b is TruckBatch => Boolean(b && b.id !== batchId)
        );
        const nextCurrent =
          prevCurrent?.id === batchId
            ? remainingBatches.find((b) => b.status === 'ACTIVE') ?? remainingBatches[0] ?? null
            : prevCurrent;
        const nextHistorical = nextCurrent
          ? remainingBatches.filter((b) => b.id !== nextCurrent.id)
          : [];

        set({
          selectedBatchId: nextCurrent?.id ?? null,
          currentBatch: nextCurrent,
          historicalBatches: nextHistorical,
          batchProducts: prevProducts.filter((p) => p.batchId !== batchId),
          allocations: prevAllocations.filter((a) => a.batchId !== batchId),
        });

        try {
          await apiFetch(`/batches/${batchId}`, { method: 'DELETE' });
        } catch (err) {
          set({
            selectedBatchId: prevSelectedId,
            currentBatch: prevCurrent,
            historicalBatches: prevHistorical,
            batchProducts: prevProducts,
            allocations: prevAllocations,
          });
          throw err;
        }
      },

      addBatchPhoto: () => {
        // Photo upload placeholder
      },

      addBatchProduct: async (product) => {
        const batch = get().currentBatch;
        if (!batch) return;
        await apiFetch(`/batches/${batch.id}/products`, {
          method: 'POST',
          body: {
            title: product.title,
            grade: product.grade,
            packaging: product.packaging,
            weightGrams: Math.round(product.weightKg * 1000),
            priceCents: Math.round(product.pricePerBag * 100),
            minPriceCents: Math.round((product.minPrice ?? product.pricePerBag) * 100),
            photoUrl: product.photoUrl,
            photoUrls: product.photoUrls ?? [],
            description: product.description,
            tags: product.tags ?? [],
          },
        });
        await get().syncFromServer();
      },

      deleteBatchProduct: async (productId) => {
        const prevProducts = get().batchProducts;
        set((s) => ({
          batchProducts: s.batchProducts.filter((p) => p.id !== productId),
        }));
        try {
          await apiFetch(`/products/${productId}`, { method: 'DELETE' });
          void get().syncFromServer();
        } catch (err) {
          set({ batchProducts: prevProducts });
          throw err;
        }
      },

      updateBatchDetails: async (params) => {
        const state = get();
        const batch = state.currentBatch;
        if (!batch) return;
        const prevCurrent = state.currentBatch;
        const prevHistorical = state.historicalBatches;
        const applyPatch = (b: TruckBatch): TruckBatch => ({
          ...b,
          truckPlate: params.truckPlate ?? b.truckPlate,
          qualityNotes: params.qualityNotes ?? b.qualityNotes,
          origin: {
            ...b.origin,
            regionName: params.originRegionName ?? b.origin.regionName,
            specificLocation: params.originSpecificLocation ?? b.origin.specificLocation,
          },
        });
        set((s) => ({
          currentBatch: s.currentBatch?.id === batch.id ? applyPatch(s.currentBatch) : s.currentBatch,
          historicalBatches: s.historicalBatches.map((b) => (b.id === batch.id ? applyPatch(b) : b)),
        }));
        try {
          await apiFetch(`/batches/${batch.id}`, {
            method: 'PATCH',
            body: params,
          });
          void get().syncFromServer();
        } catch (err) {
          set({ currentBatch: prevCurrent, historicalBatches: prevHistorical });
          throw err;
        }
      },

      updateBatchProduct: async (productId, params) => {
        const prevProducts = get().batchProducts;
        set((s) => ({
          batchProducts: s.batchProducts.map((p) => {
            if (p.id !== productId) return p;
            return {
              ...p,
              title: params.title ?? p.title,
              packaging: params.packaging ?? p.packaging,
              weightKg: params.weightKg ?? p.weightKg,
              pricePerBag: params.pricePerBag ?? p.pricePerBag,
              minPrice: params.minPrice ?? p.minPrice,
              description: params.description ?? p.description,
              photoUrl: params.photoUrl !== undefined ? (params.photoUrl ?? '') : p.photoUrl,
              photoUrls: params.photoUrls !== undefined ? params.photoUrls : p.photoUrls,
            };
          }),
        }));
        try {
          await apiFetch(`/products/${productId}`, {
            method: 'PATCH',
            body: {
              title: params.title,
              packaging: params.packaging,
              weightGrams: params.weightKg ? Math.round(params.weightKg * 1000) : undefined,
              priceCents: params.pricePerBag ? Math.round(params.pricePerBag * 100) : undefined,
              minPriceCents: params.minPrice ? Math.round(params.minPrice * 100) : undefined,
              description: params.description,
              ...(params.photoUrl !== undefined ? { photoUrl: params.photoUrl } : {}),
              ...(params.photoUrls !== undefined ? { photoUrls: params.photoUrls } : {}),
            },
          });
          void get().syncFromServer();
        } catch (err) {
          set({ batchProducts: prevProducts });
          throw err;
        }
      },

      updateBatchPricing: async (params) => {
        const state = get();
        const batch = state.currentBatch;
        if (!batch) return;
        const prevCurrent = state.currentBatch;
        const prevHistorical = state.historicalBatches;
        const prevProducts = state.batchProducts;

        const patchBatchPricing = (b: TruckBatch): TruckBatch => ({
          ...b,
          pricePerBagGrade1: params.pricePerBagGrade1 ?? b.pricePerBagGrade1,
          minPriceGrade1: params.minPriceGrade1 ?? b.minPriceGrade1,
          pricePerBagGrade2: params.pricePerBagGrade2 ?? b.pricePerBagGrade2,
          minPriceGrade2: params.minPriceGrade2 ?? b.minPriceGrade2,
        });

        set((s) => ({
          currentBatch:
            s.currentBatch?.id === batch.id ? patchBatchPricing(s.currentBatch) : s.currentBatch,
          historicalBatches: s.historicalBatches.map((b) =>
            b.id === batch.id ? patchBatchPricing(b) : b
          ),
          batchProducts: s.batchProducts.map((p) => {
            if (p.batchId !== batch.id) return p;
            if (p.grade === 'GRADE_1') {
              return {
                ...p,
                pricePerBag: params.pricePerBagGrade1 ?? p.pricePerBag,
                minPrice: params.minPriceGrade1 ?? p.minPrice,
              };
            }
            return {
              ...p,
              pricePerBag: params.pricePerBagGrade2 ?? p.pricePerBag,
              minPrice: params.minPriceGrade2 ?? p.minPrice,
            };
          }),
        }));
        try {
          await apiFetch(`/batches/${batch.id}/pricing`, {
            method: 'PATCH',
            body: {
              priceG1Cents: params.pricePerBagGrade1
                ? Math.round(params.pricePerBagGrade1 * 100)
                : undefined,
              minPriceG1Cents: params.minPriceGrade1
                ? Math.round(params.minPriceGrade1 * 100)
                : undefined,
              priceG2Cents: params.pricePerBagGrade2
                ? Math.round(params.pricePerBagGrade2 * 100)
                : undefined,
              minPriceG2Cents: params.minPriceGrade2
                ? Math.round(params.minPriceGrade2 * 100)
                : undefined,
            },
          });
          void get().syncFromServer();
        } catch (err) {
          set({
            currentBatch: prevCurrent,
            historicalBatches: prevHistorical,
            batchProducts: prevProducts,
          });
          throw err;
        }
      },

      createProductAndBatch: async (params) => {
        const pkgGrams = Math.round((params.packagingKg || 20) * 1000);
        const g1Grams = Math.round(params.stockGrade1 * pkgGrams);
        const g2Grams = Math.round((params.stockGrade2 ?? 0) * pkgGrams);
        const netsLoaded = Math.max(1, Math.ceil(params.stockGrade1 + (params.stockGrade2 ?? 0)));

        const res = await apiFetch<{ batch: { id: string } }>('/batches', {
          method: 'POST',
          idempotent: true,
          body: {
            batchNumber: formatReadableBatchNumber(params.origin, params.title),
            truckPlate: params.truckPlate,
            originRegionName: params.origin,
            packagingGrams: pkgGrams,
            netsLoaded,
            initialGrade1NominalGrams: g1Grams,
            initialGrade2NominalGrams: g2Grams,
            nccCountedNets: netsLoaded,
            priceG1Cents: Math.round(params.priceGrade1 * 100),
            minPriceG1Cents: Math.round(params.minPriceGrade1 * 100),
            priceG2Cents: params.priceGrade2 ? Math.round(params.priceGrade2 * 100) : undefined,
            minPriceG2Cents: params.minPriceGrade2
              ? Math.round(params.minPriceGrade2 * 100)
              : undefined,
            photoUrls: params.photoUrls ?? [],
            qualityNotes: params.description,
            ...(params.dayNumber ? { dayNumber: params.dayNumber } : {}),
          },
        });

        const packagingCode = `${Math.round(params.packagingKg || 20)}KG_NET`;
        const primaryPhotoUrl = params.photoUrls?.[0];
        const productCreates: Promise<unknown>[] = [
          apiFetch(`/batches/${res.batch.id}/products`, {
            method: 'POST',
            body: {
              title: params.title,
              grade: 'GRADE_1',
              packaging: packagingCode,
              weightGrams: pkgGrams,
              priceCents: Math.round(params.priceGrade1 * 100),
              minPriceCents: Math.round(params.minPriceGrade1 * 100),
              photoUrl: primaryPhotoUrl,
              photoUrls: params.photoUrls ?? [],
              description: params.description,
              tags: params.tags ?? [],
            },
          }),
        ];
        if (
          params.hasGrade2 &&
          (params.stockGrade2 ?? 0) > 0 &&
          (params.priceGrade2 ?? 0) > 0
        ) {
          const g2WeightKg = params.weightKgGrade2 && params.weightKgGrade2 > 0
            ? params.weightKgGrade2
            : params.packagingKg || 20;
          const g2PackagingCode = `${Math.round(g2WeightKg)}KG_NET`;
          const g2BaseTags = (params.tags ?? []).filter(
            (t) => t !== 'Grade 1' && t !== 'Large Size' && t !== 'Medium Size' && t !== 'Small Size'
          );
          const g2Tags = [
            'Grade 2',
            ...(params.sizesGrade2 ?? []),
            ...g2BaseTags,
          ];
          const g2Photos =
            params.photoUrlsGrade2 && params.photoUrlsGrade2.length > 0
              ? params.photoUrlsGrade2
              : params.photoUrls ?? [];
          productCreates.push(
            apiFetch(`/batches/${res.batch.id}/products`, {
              method: 'POST',
              body: {
                title: params.title,
                grade: 'GRADE_2',
                packaging: g2PackagingCode,
                weightGrams: Math.round(g2WeightKg * 1000),
                priceCents: Math.round((params.priceGrade2 ?? 0) * 100),
                minPriceCents: Math.round(
                  (params.minPriceGrade2 ?? params.priceGrade2 ?? 0) * 100
                ),
                photoUrl: g2Photos[0],
                photoUrls: g2Photos,
                description: params.descriptionGrade2?.trim() || params.description,
                tags: g2Tags,
              },
            })
          );
        }
        await Promise.all(productCreates);
        await get().syncFromServer();
      },

      allocateStockToSeller: async (params) => {
        const batch = get().currentBatch;
        if (!batch) return {};
        const pkgGrams = (batch.packagingKg ?? 20) * 1000;
        await apiFetch('/assignments', {
          method: 'POST',
          idempotent: true,
          body: {
            phoneE164: params.sellerPhone,
            fullName: params.sellerName,
            nationalId: params.sellerNationalId,
            batchId: batch.id,
            grade1NominalGrams: Math.round(params.grade1Allocated * pkgGrams),
            grade2NominalGrams: Math.round(params.grade2Allocated * pkgGrams),
            expectedPriceG1Cents: Math.round(params.expectedPriceG1 * 100),
            expectedPriceG2Cents: Math.round(params.expectedPriceG2 * 100),
          },
        });
        await get().syncFromServer();
        const invite = await get().generateSellerInviteCode(params.sellerPhone);
        return { inviteCode: invite.code };
      },

      updateSellerNationalId: async (sellerId, nationalId) => {
        await apiFetch(`/salespeople/${sellerId}`, {
          method: 'PATCH',
          body: { nationalId },
        });
        await get().syncFromServer();
      },

      revokeSellerAssignment: async (assignmentId) => {
        try {
          const pkgGrams = ((get().currentBatch?.packagingKg ?? 20) * 1000);
          const res = await apiFetch<{
            ok: boolean;
            returnedG1NominalGrams: number;
            returnedG2NominalGrams: number;
            soldG1NominalGrams: number;
            soldG2NominalGrams: number;
          }>(`/assignments/${assignmentId}/revoke`, {
            method: 'POST',
            body: {},
          });
          await get().syncFromServer();
          return {
            success: true,
            soldG1Nets: Math.round(res.soldG1NominalGrams / pkgGrams),
            soldG2Nets: Math.round(res.soldG2NominalGrams / pkgGrams),
            returnedG1Nets: Math.round(res.returnedG1NominalGrams / pkgGrams),
            returnedG2Nets: Math.round(res.returnedG2NominalGrams / pkgGrams),
          };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Failed to revoke assignment',
          };
        }
      },

      toggleNccCessPayment: async (batchId) => {
        const state = get();
        const resolvedId = typeof batchId === 'string' ? batchId : undefined;
        const allBatches = [state.currentBatch, ...state.historicalBatches].filter(
          (b): b is TruckBatch => Boolean(b)
        );
        const batch = (resolvedId ? allBatches.find((b) => b.id === resolvedId) : state.currentBatch) ?? state.currentBatch;
        if (!batch) return;

        const prevCurrent = state.currentBatch;
        const prevHistorical = state.historicalBatches;
        const nextPaid = !Boolean(batch.isNccCessPaid);
        const plateKey = normalizeTruckPlate(batch.truckPlate);
        const shouldToggleBatch = (b: TruckBatch) =>
          b.id === batch.id || (b.status === 'ACTIVE' && normalizeTruckPlate(b.truckPlate) === plateKey);

        set((s) => ({
          currentBatch: s.currentBatch && shouldToggleBatch(s.currentBatch)
            ? { ...s.currentBatch, isNccCessPaid: nextPaid }
            : s.currentBatch,
          historicalBatches: s.historicalBatches.map((b) =>
            shouldToggleBatch(b) ? { ...b, isNccCessPaid: nextPaid } : b
          ),
        }));
        try {
          await apiFetch(`/batches/${batch.id}/ncc-paid`, { method: 'POST', body: {} });
        } catch (err) {
          set({ currentBatch: prevCurrent, historicalBatches: prevHistorical });
          throw err;
        }
      },

      toggleExpensePaid: async (categoryOrId) => {
        const exp = get().expenses.find(
          (e) => e.id === categoryOrId || e.category === categoryOrId
        );
        if (!exp) return;
        const prevPaid = Boolean(exp.isPaid);
        set((s) => ({
          expenses: s.expenses.map((e) =>
            e.id === exp.id ? { ...e, isPaid: !prevPaid } : e
          ),
        }));
        try {
          await apiFetch(`/expenses/${exp.id}/toggle-paid`, { method: 'POST', body: {} });
        } catch (err) {
          set((s) => ({
            expenses: s.expenses.map((e) =>
              e.id === exp.id ? { ...e, isPaid: prevPaid } : e
            ),
          }));
          throw err;
        }
      },

      recordSale: async (params) => {
        const state = get();
        const batch = state.currentBatch;
        if (!batch) {
          return { success: false, message: 'No active batch found.' };
        }
        const pkgGrams = (batch.packagingKg ?? 20) * 1000;
        const qtyNominalGrams = Math.round(params.quantityNets * pkgGrams);
        const weighedGrams = params.weighedGrams ?? qtyNominalGrams;

        const myAssignment =
          state.role === 'SELLER'
            ? state.allocations.find((a) => a.batchId === batch.id)
            : undefined;

        try {
          const res = await apiFetch<{
            sale: { id?: string; status: string; totalAmountCents: number; createdAt?: string };
          }>('/sales', {
            method: 'POST',
            idempotent: true,
            body: {
              batchId: batch.id,
              assignmentId: myAssignment?.id,
              grade: params.grade,
              pricingMode: params.pricingMode ?? 'PER_NET',
              quantityNominalGrams: qtyNominalGrams,
              weighedGrams,
              unitPricePerNetCents: Math.round(params.negotiatedUnitPrice * 100),
              paymentMode: params.paymentMethod,
              cashAmountCents:
                params.paymentMethod === 'SPLIT' && params.cashAmount
                  ? Math.round(params.cashAmount * 100)
                  : undefined,
              mpesaAmountCents:
                params.paymentMethod === 'SPLIT' && params.mpesaAmount
                  ? Math.round(params.mpesaAmount * 100)
                  : undefined,
              mpesaReceipt: params.mpesaReceiptCode,
              payerPhoneE164: params.buyerPhone,
              buyerName: params.buyerName,
              guarantorAccepted: params.guarantorAccepted ?? true,
              buyer:
                params.paymentMethod === 'CREDIT' &&
                params.buyerName &&
                params.buyerPhone &&
                params.buyerNationalId
                  ? {
                      fullName: params.buyerName,
                      phoneE164: params.buyerPhone,
                      nationalId: params.buyerNationalId,
                      marketingConsent: params.buyerConsentConfirmed ?? false,
                    }
                  : undefined,
            },
          });
          const ksh = Math.round(res.sale.totalAmountCents / 100);
          if (res.sale.status !== 'PENDING_APPROVAL') {
            const saleEntry: SaleTransaction = {
              id: res.sale.id || `temp-sale-${Date.now()}`,
              batchId: batch.id,
              sellerId: state.currentUserId,
              sellerName: state.currentUserName,
              timestamp: res.sale.createdAt || new Date().toISOString(),
              grade: params.grade,
              quantityNets: params.quantityNets,
              negotiatedUnitPrice: params.negotiatedUnitPrice,
              totalAmount: ksh,
              paymentMethod: params.paymentMethod,
              cashAmount:
                params.paymentMethod === 'SPLIT'
                  ? params.cashAmount
                  : params.paymentMethod === 'CASH'
                    ? ksh
                    : 0,
              mpesaAmount:
                params.paymentMethod === 'SPLIT'
                  ? params.mpesaAmount
                  : params.paymentMethod === 'MPESA'
                    ? ksh
                    : 0,
              mpesaReceiptCode: params.mpesaReceiptCode,
              buyerName: params.buyerName,
              buyerPhone: params.buyerPhone,
              buyerNationalId: params.buyerNationalId,
              customerNotes: params.customerNotes,
              creditApprovalStatus: params.paymentMethod === 'CREDIT' ? 'APPROVED' : undefined,
            };
            const deductStock = (b: TruckBatch): TruckBatch =>
              params.grade === 'GRADE_1'
                ? {
                    ...b,
                    remainingGrade1Nets: Math.max(0, b.remainingGrade1Nets - params.quantityNets),
                  }
                : {
                    ...b,
                    remainingGrade2Nets: Math.max(0, b.remainingGrade2Nets - params.quantityNets),
                  };

            set((s) => ({
              sales: [saleEntry, ...s.sales],
              currentBatch: s.currentBatch?.id === batch.id ? deductStock(s.currentBatch) : s.currentBatch,
              historicalBatches: s.historicalBatches.map((b) =>
                b.id === batch.id ? deductStock(b) : b
              ),
              allocations:
                myAssignment
                  ? s.allocations.map((a) =>
                      a.id === myAssignment.id
                        ? params.grade === 'GRADE_1'
                          ? { ...a, grade1Sold: a.grade1Sold + params.quantityNets }
                          : { ...a, grade2Sold: a.grade2Sold + params.quantityNets }
                        : a
                    )
                  : s.allocations,
            }));
          }
          void get().syncFromServer();
          return {
            success: true,
            message:
              res.sale.status === 'PENDING_APPROVAL'
                ? `Sale submitted for Master approval (KSh ${ksh.toLocaleString()}).`
                : `Sale recorded: KSh ${ksh.toLocaleString()}.`,
          };
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Failed to record sale',
          };
        }
      },

      approveCreditSale: async (creditEntryId) => {
        const prevCredits = get().customerCredits;
        set((s) => ({
          customerCredits: s.customerCredits.map((c) => ({
            ...c,
            records: c.records.map((r) =>
              r.id === creditEntryId ? { ...r, approvalStatus: 'APPROVED' } : r
            ),
          })),
        }));
        try {
          await apiFetch(`/credit-entries/${creditEntryId}/approve`, { method: 'POST', body: {} });
          void get().syncFromServer();
        } catch (err) {
          set({ customerCredits: prevCredits });
          throw err;
        }
      },

      rejectCreditSale: async (creditEntryId) => {
        const prevCredits = get().customerCredits;
        set((s) => ({
          customerCredits: s.customerCredits.map((c) => {
            const records = c.records.map((r) =>
              r.id === creditEntryId ? { ...r, approvalStatus: 'REJECTED' as const } : r
            );
            const totalOutstandingCredit = records
              .filter((r) => r.approvalStatus !== 'REJECTED')
              .reduce((sum, r) => sum + Math.max(0, r.totalOwed - r.amountPaid), 0);
            return { ...c, records, totalOutstandingCredit };
          }),
        }));
        try {
          await apiFetch(`/credit-entries/${creditEntryId}/reject`, { method: 'POST', body: {} });
          void get().syncFromServer();
        } catch (err) {
          set({ customerCredits: prevCredits });
          throw err;
        }
      },

      recordCreditRepayment: async (params) => {
        const state = get();
        const prevCredits = state.customerCredits;
        const prevRepayments = state.creditRepayments;
        let matchedEntryMeta: {
          batchId: string;
          truckPlate: string;
          originRegion: string;
          originSpecificLocation: string;
          dateIssued: string;
          authorizedBy: string;
        } | null = null;

        set((s) => {
          const updatedCredits = s.customerCredits.map((c) => {
            let changed = false;
            const records = c.records.map((r) => {
              if (r.id !== params.creditEntryId) return r;
              changed = true;
              matchedEntryMeta = {
                batchId: r.batchId,
                truckPlate: r.truckPlate,
                originRegion: r.originRegion,
                originSpecificLocation: r.originSpecificLocation,
                dateIssued: r.dateIssued,
                authorizedBy: r.authorizedBy,
              };
              const nextPaid = Math.min(r.totalOwed, r.amountPaid + params.amount);
              const nextStatus =
                nextPaid >= r.totalOwed ? ('SETTLED' as const) : ('PARTIAL' as const);
              return { ...r, amountPaid: nextPaid, status: nextStatus };
            });
            if (!changed) return c;
            const totalOutstandingCredit = records
              .filter((r) => r.approvalStatus !== 'REJECTED')
              .reduce((sum, r) => sum + Math.max(0, r.totalOwed - r.amountPaid), 0);
            return { ...c, records, totalOutstandingCredit };
          });

          const tempRepayment: CreditRepayment | null = matchedEntryMeta
            ? {
                id: `temp-repay-${Date.now()}`,
                creditEntryId: params.creditEntryId,
                batchId: (matchedEntryMeta as { batchId: string }).batchId,
                truckPlate: (matchedEntryMeta as { truckPlate: string }).truckPlate,
                originRegion: (matchedEntryMeta as { originRegion: string }).originRegion,
                originSpecificLocation: (matchedEntryMeta as { originSpecificLocation: string }).originSpecificLocation,
                dateIssued: (matchedEntryMeta as { dateIssued: string }).dateIssued,
                authorizedBy: (matchedEntryMeta as { authorizedBy: string }).authorizedBy,
                timestamp: new Date().toISOString(),
                amountPaid: params.amount,
                paymentMethod: params.paymentMethod,
                mpesaReceiptCode: params.mpesaReceiptCode,
                collectedBy: s.currentUserName || 'Staff',
              }
            : null;

          return {
            customerCredits: updatedCredits,
            creditRepayments: tempRepayment
              ? [tempRepayment, ...s.creditRepayments]
              : s.creditRepayments,
          };
        });

        try {
          await apiFetch(`/credit-entries/${params.creditEntryId}/repayments`, {
            method: 'POST',
            idempotent: true,
            body: {
              method: params.paymentMethod,
              amountCents: Math.round(params.amount * 100),
              mpesaReceipt: params.mpesaReceiptCode,
              payerPhoneE164: params.payerPhone,
            },
          });
          void get().syncFromServer();
        } catch (err) {
          set({ customerCredits: prevCredits, creditRepayments: prevRepayments });
          throw err;
        }
      },

      addDailyExpense: async (params) => {
        const state = get();
        const batchId = params.batchId || state.currentBatch?.id;
        if (!batchId) return;
        const code = mapFrontendCategoryToCode(params.category);
        const cat =
          state.expenseCategories.find((c) => c.code === code) ?? state.expenseCategories[0];
        if (!cat) return;
        const tempId = `temp-exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const optimisticExpense: DailyExpense = {
          id: tempId,
          batchId,
          date: new Date().toISOString().slice(0, 10),
          category: params.category,
          description: params.description,
          amount: params.amount,
          paidVia: params.paidVia,
          receiptRef: params.receiptRef,
          isPaid: true,
        };
        set((s) => ({ expenses: [optimisticExpense, ...s.expenses] }));
        try {
          const created = await apiFetch<{ expense?: { id: string } }>(`/batches/${batchId}/expenses`, {
            method: 'POST',
            body: {
              categoryId: cat.id,
              description: params.description,
              amountCents: Math.round(params.amount * 100),
              paidVia: params.paidVia,
              receiptRef: params.receiptRef,
              isPaid: true,
            },
          });
          if (created?.expense?.id) {
            set((s) => ({
              expenses: s.expenses.map((e) =>
                e.id === tempId ? { ...e, id: created.expense!.id } : e
              ),
            }));
          }
        } catch (err) {
          set((s) => ({
            expenses: s.expenses.filter((e) => e.id !== tempId),
          }));
          throw err;
        }
      },

      addCasualLaborer: async (params) => {
        const batchId = params.batchId || get().currentBatch?.id;
        if (!batchId) return;
        const tempId = `temp-labor-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const paidVia = params.paidVia ?? 'CASH';
        const optimisticWorker: CasualLaborer = {
          id: tempId,
          batchId,
          date: new Date().toISOString().slice(0, 10),
          workerName: params.workerName,
          task: params.task,
          agreedWage: params.agreedWage,
          isPaid: params.isPaid,
          paidVia: params.isPaid ? paidVia : undefined,
        };
        set((s) => ({ casualLaborers: [optimisticWorker, ...s.casualLaborers] }));
        try {
          const created = await apiFetch<{ laborer?: { id: string } }>(`/batches/${batchId}/laborers`, {
            method: 'POST',
            body: {
              workerName: params.workerName,
              task: params.task,
              agreedWageCents: Math.round(params.agreedWage * 100),
              ...(params.isPaid ? { isPaid: true, paidVia } : {}),
            },
          });
          if (params.isPaid && created?.laborer?.id) {
            await apiFetch(`/laborers/${created.laborer.id}/pay`, {
              method: 'POST',
              body: { paidVia },
            });
          }
          if (created?.laborer?.id) {
            set((s) => ({
              casualLaborers: s.casualLaborers.map((l) =>
                l.id === tempId ? { ...l, id: created.laborer!.id } : l
              ),
            }));
          }
        } catch (err) {
          set((s) => ({
            casualLaborers: s.casualLaborers.filter((l) => l.id !== tempId),
          }));
          throw err;
        }
      },

      markLaborerPaid: async (laborerId, paidVia) => {
        const prevLaborers = get().casualLaborers;
        set((s) => ({
          casualLaborers: s.casualLaborers.map((l) =>
            l.id === laborerId ? { ...l, isPaid: true, paidVia } : l
          ),
        }));
        try {
          await apiFetch(`/laborers/${laborerId}/pay`, {
            method: 'POST',
            body: { paidVia },
          });
        } catch (err) {
          set({ casualLaborers: prevLaborers });
          throw err;
        }
      },

      performCobReconciliation: async (params) => {
        const state = get();
        const allBatches = [state.currentBatch, ...state.historicalBatches].filter(
          (b): b is TruckBatch => Boolean(b)
        );
        const batch =
          (params.batchId ? allBatches.find((b) => b.id === params.batchId) : state.currentBatch) ??
          state.currentBatch;
        if (!batch) return null;
        const pkgGrams = (batch.packagingKg ?? 20) * 1000;
        const myAssignment =
          state.role === 'SELLER'
            ? state.allocations.find((a) => a.batchId === batch.id)
            : undefined;
        await apiFetch('/reconciliations', {
          method: 'POST',
          body: {
            batchId: batch.id,
            assignmentId: myAssignment?.id ?? null,
            physicalG1NominalGrams: Math.round(params.physicalCountGrade1 * pkgGrams),
            physicalG2NominalGrams: Math.round(params.physicalCountGrade2 * pkgGrams),
            actualCashCents: Math.round(params.actualCashInHand * 100),
            notes: params.notes,
          },
        });
        await get().syncFromServer();
        return get().reconciliations.find((r) => r.batchId === batch.id) ?? get().reconciliations[0] ?? null;
      },

      approveDailyReconciliation: async (reconciliationId) => {
        const prevRecs = get().reconciliations;
        set((s) => ({
          reconciliations: s.reconciliations.map((r) =>
            r.id === reconciliationId
              ? { ...r, masterApprovalStatus: 'APPROVED', masterApprovedAt: new Date().toISOString() }
              : r
          ),
        }));
        try {
          await apiFetch(`/reconciliations/${reconciliationId}/approve`, {
            method: 'POST',
            body: {},
          });
          void get().syncFromServer();
        } catch (err) {
          set({ reconciliations: prevRecs });
          throw err;
        }
      },

      acknowledgeStockAllocation: async (allocationId) => {
        const prevAllocations = get().allocations;
        set((s) => ({
          allocations: s.allocations.map((a) =>
            a.id === allocationId
              ? { ...a, acknowledgmentStatus: 'ACKNOWLEDGED', acknowledgedAt: new Date().toISOString() }
              : a
          ),
        }));
        try {
          await apiFetch(`/assignments/${allocationId}/acknowledge`, { method: 'POST', body: {} });
          void get().syncFromServer();
        } catch (err) {
          set({ allocations: prevAllocations });
          throw err;
        }
      },

      reportStockDiscrepancy: async (allocationId, params) => {
        const batch = get().currentBatch;
        const pkgGrams = (batch?.packagingKg ?? 20) * 1000;
        await apiFetch(`/assignments/${allocationId}/discrepancy`, {
          method: 'POST',
          body: {
            physicalG1NominalGrams: Math.round(params.physicalG1 * pkgGrams),
            physicalG2NominalGrams: Math.round(params.physicalG2 * pkgGrams),
            note: params.note,
          },
        });
        void get().syncFromServer();
      },

      resolveStockDiscrepancy: async (alertId) => {
        const prevAlerts = get().stockDiscrepancyAlerts;
        set((s) => ({
          stockDiscrepancyAlerts: s.stockDiscrepancyAlerts.map((a) =>
            a.id === alertId ? { ...a, status: 'RESOLVED' } : a
          ),
        }));
        try {
          await apiFetch(`/discrepancy-alerts/${alertId}/resolve`, { method: 'POST', body: {} });
          void get().syncFromServer();
        } catch (err) {
          set({ stockDiscrepancyAlerts: prevAlerts });
          throw err;
        }
      },

      resetToSampleData: async () => {
        await get().syncFromServer();
      },
    }),
    {
      name: 'thegem-ui-prefs-v2',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        isDarkMode: state.isDarkMode,
        hasManualThemeOverride: state.hasManualThemeOverride,
        isPrivacyMode: state.isPrivacyMode,
        selectedBatchId: state.selectedBatchId,
        simSmsGatewayEnabled: state.simSmsGatewayEnabled,
        selectedSimSubId: state.selectedSimSubId,
        pochiPhoneNumber: state.pochiPhoneNumber,
        masterPhoneNumber: state.masterPhoneNumber,
        uiTextScale: state.uiTextScale,
        sentCreditReminderKeys: state.sentCreditReminderKeys,
      }),
    }
  )
);
