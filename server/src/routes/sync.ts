import { FastifyInstance } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  accessRequests,
  assignmentDailyAcknowledgments,
  auditEvents,
  batchProducts,
  buyers,
  casualLaborers,
  creditEntries,
  dailyExpenses,
  dailyReconciliations,
  expenseCategories,
  liabilityEntries,
  marketSessions,
  masters,
  payments,
  priceApprovals,
  sales,
  salespeople,
  securityEvents,
  securityLockdowns,
  stockAssignments,
  truckBatches,
  varianceCases,
  weighSamples,
} from '../db/schema.js';
import { createAuthMiddleware } from '../auth/middleware.js';
import { isDeveloperAccount } from '../auth/developer.js';
import { getNairobiBusinessDate } from '../utils/time.js';
import { AppRouteDeps } from './types.js';

export async function registerSyncRoutes(app: FastifyInstance, deps: AppRouteDeps) {
  const { db, config, clerkVerifier } = deps;
  const authenticate = createAuthMiddleware({
    db,
    clerkVerifier,
    sellerJwtSecret: config.SELLER_JWT_SECRET,
  });

  app.get('/sync', { preHandler: authenticate }, async (request, reply) => {
    const auth = request.auth!;
    const today = getNairobiBusinessDate();

    const [
      masterRows,
      batchesRaw,
      assignmentsRaw,
      sellers,
      salesRows,
      creditRows,
      paymentRows,
      buyerRows,
      expenseRows,
      categoryRows,
      laborerRows,
      productRows,
      reconciliationRows,
      acknowledgmentRows,
      approvalRows,
      varianceRows,
      liabilityRows,
      weighSampleRows,
      marketSessionRows,
      activeLockdownRows,
      securityEventRows,
      auditEventRows,
      batchStockAggRes,
      assignmentStockAggRes,
    ] = await Promise.all([
      db.select().from(masters).where(eq(masters.id, auth.masterId)).limit(1),
      db
        .select()
        .from(truckBatches)
        .where(eq(truckBatches.masterId, auth.masterId))
        .orderBy(desc(truckBatches.createdAt))
        .limit(50),
      db
        .select()
        .from(stockAssignments)
        .where(
          auth.role === 'MERCHANT'
            ? eq(stockAssignments.masterId, auth.masterId)
            : and(
                eq(stockAssignments.masterId, auth.masterId),
                eq(stockAssignments.salespersonId, auth.userId)
              )
        )
        .orderBy(desc(stockAssignments.openedAt)),
      auth.role === 'MERCHANT'
        ? db
            .select({
              id: salespeople.id,
              masterId: salespeople.masterId,
              phoneE164: salespeople.phoneE164,
              fullName: salespeople.fullName,
              nationalId: salespeople.nationalId,
              status: salespeople.status,
              creditCapNominalGrams: salespeople.creditCapNominalGrams,
              createdAt: salespeople.createdAt,
            })
            .from(salespeople)
            .where(eq(salespeople.masterId, auth.masterId))
        : db
            .select({
              id: salespeople.id,
              masterId: salespeople.masterId,
              phoneE164: salespeople.phoneE164,
              fullName: salespeople.fullName,
              nationalId: salespeople.nationalId,
              status: salespeople.status,
              creditCapNominalGrams: salespeople.creditCapNominalGrams,
              createdAt: salespeople.createdAt,
            })
            .from(salespeople)
            .where(eq(salespeople.id, auth.userId)),
      db
        .select()
        .from(sales)
        .where(
          auth.role === 'MERCHANT'
            ? eq(sales.masterId, auth.masterId)
            : and(
                eq(sales.masterId, auth.masterId),
                eq(sales.sellerType, 'SELLER'),
                eq(sales.sellerId, auth.userId)
              )
        )
        .orderBy(desc(sales.createdAt))
        .limit(200),
      db
        .select()
        .from(creditEntries)
        .where(
          auth.role === 'MERCHANT'
            ? eq(creditEntries.masterId, auth.masterId)
            : and(
                eq(creditEntries.masterId, auth.masterId),
                eq(creditEntries.sellerType, 'SELLER'),
                eq(creditEntries.sellerId, auth.userId)
              )
        )
        .orderBy(desc(creditEntries.createdAt)),
      db
        .select()
        .from(payments)
        .where(eq(payments.masterId, auth.masterId))
        .orderBy(desc(payments.createdAt))
        .limit(200),
      db.select().from(buyers).where(eq(buyers.masterId, auth.masterId)),
      db
        .select()
        .from(dailyExpenses)
        .where(eq(dailyExpenses.masterId, auth.masterId))
        .orderBy(desc(dailyExpenses.createdAt))
        .limit(200),
      db.select().from(expenseCategories).where(eq(expenseCategories.masterId, auth.masterId)),
      auth.role === 'MERCHANT'
        ? db
            .select()
            .from(casualLaborers)
            .where(eq(casualLaborers.masterId, auth.masterId))
            .orderBy(desc(casualLaborers.createdAt))
        : Promise.resolve([]),
      db
        .select()
        .from(batchProducts)
        .where(eq(batchProducts.masterId, auth.masterId))
        .orderBy(desc(batchProducts.createdAt)),
      db
        .select()
        .from(dailyReconciliations)
        .where(eq(dailyReconciliations.masterId, auth.masterId))
        .orderBy(desc(dailyReconciliations.createdAt))
        .limit(100),
      db
        .select()
        .from(assignmentDailyAcknowledgments)
        .where(eq(assignmentDailyAcknowledgments.masterId, auth.masterId))
        .orderBy(desc(assignmentDailyAcknowledgments.businessDate))
        .limit(100),
      auth.role === 'MERCHANT'
        ? db.select().from(priceApprovals).where(eq(priceApprovals.masterId, auth.masterId))
        : Promise.resolve([]),
      db
        .select()
        .from(varianceCases)
        .where(eq(varianceCases.masterId, auth.masterId))
        .orderBy(desc(varianceCases.createdAt))
        .limit(50),
      db
        .select()
        .from(liabilityEntries)
        .where(
          auth.role === 'MERCHANT'
            ? eq(liabilityEntries.masterId, auth.masterId)
            : and(
                eq(liabilityEntries.masterId, auth.masterId),
                eq(liabilityEntries.salespersonId, auth.userId)
              )
        )
        .orderBy(desc(liabilityEntries.createdAt)),
      db
        .select()
        .from(weighSamples)
        .where(eq(weighSamples.masterId, auth.masterId))
        .orderBy(desc(weighSamples.createdAt))
        .limit(50),
      db
        .select()
        .from(marketSessions)
        .where(
          and(eq(marketSessions.masterId, auth.masterId), eq(marketSessions.businessDate, today))
        )
        .limit(1),
      db
        .select()
        .from(securityLockdowns)
        .where(
          and(eq(securityLockdowns.masterId, auth.masterId), eq(securityLockdowns.isActive, true))
        )
        .limit(1),
      auth.role === 'MERCHANT'
        ? db
            .select()
            .from(securityEvents)
            .where(eq(securityEvents.masterId, auth.masterId))
            .orderBy(desc(securityEvents.createdAt))
            .limit(50)
        : Promise.resolve([]),
      db
        .select()
        .from(auditEvents)
        .where(
          auth.role === 'MERCHANT'
            ? eq(auditEvents.masterId, auth.masterId)
            : and(eq(auditEvents.masterId, auth.masterId), eq(auditEvents.actorId, auth.userId))
        )
        .orderBy(desc(auditEvents.serverTime))
        .limit(60),
      db.execute(sql`
        SELECT
          batch_id,
          grade,
          COALESCE(SUM(delta_nominal_grams) FILTER (WHERE assignment_id IS NULL), 0)::int AS pool_grams,
          COALESCE(SUM(delta_nominal_grams), 0)::int AS total_grams
        FROM stock_movements
        WHERE master_id = ${auth.masterId}
        GROUP BY batch_id, grade
      `),
      db.execute(sql`
        SELECT
          assignment_id,
          grade,
          COALESCE(SUM(delta_nominal_grams) FILTER (WHERE movement_type IN ('ALLOCATE', 'TOPUP')), 0)::int AS initial_grams,
          COALESCE(SUM(delta_nominal_grams), 0)::int AS available_grams
        FROM stock_movements
        WHERE master_id = ${auth.masterId}
          AND assignment_id IS NOT NULL
        GROUP BY assignment_id, grade
      `),
    ]);

    const [master] = masterRows;
    const [marketSession] = marketSessionRows;
    const [activeLockdown] = activeLockdownRows;

    const isDeveloper =
      auth.role === 'MERCHANT' && Boolean(master)
        ? await isDeveloperAccount(db, config, {
            masterId: master.id,
            email: master.email,
            clerkUserId: master.clerkUserId,
          })
        : false;

    const pendingAccessRequests = isDeveloper
      ? await db
          .select()
          .from(accessRequests)
          .where(eq(accessRequests.status, 'PENDING'))
          .orderBy(desc(accessRequests.createdAt))
          .limit(50)
      : [];

    const deletedBatchIds = new Set(
      batchesRaw
        .filter((b) => (b.qualityNotes ?? '').startsWith('[DELETED]'))
        .map((b) => b.id)
    );
    const activeBatchesRaw = batchesRaw.filter((b) => !deletedBatchIds.has(b.id));
    const activeAssignmentsRaw = assignmentsRaw.filter((a) => !deletedBatchIds.has(a.batchId));
    const activeProductRows = productRows.filter((p) => !deletedBatchIds.has(p.batchId));

    const batchStockMap = new Map<string, { pool: number; total: number }>();
    for (const row of batchStockAggRes.rows as Array<{
      batch_id: string;
      grade: string;
      pool_grams: number;
      total_grams: number;
    }>) {
      batchStockMap.set(`${row.batch_id}:${row.grade}`, {
        pool: Number(row.pool_grams ?? 0),
        total: Math.max(0, Number(row.total_grams ?? 0)),
      });
    }

    const assignmentStockMap = new Map<string, { initial: number; available: number }>();
    for (const row of assignmentStockAggRes.rows as Array<{
      assignment_id: string;
      grade: string;
      initial_grams: number;
      available_grams: number;
    }>) {
      assignmentStockMap.set(`${row.assignment_id}:${row.grade}`, {
        initial: Math.max(0, Number(row.initial_grams ?? 0)),
        available: Number(row.available_grams ?? 0),
      });
    }

    const batches = activeBatchesRaw.map((b) => {
      const g1 = batchStockMap.get(`${b.id}:GRADE_1`) ?? { pool: 0, total: 0 };
      const g2 = batchStockMap.get(`${b.id}:GRADE_2`) ?? { pool: 0, total: 0 };
      return {
        ...(auth.role === 'MERCHANT' ? b : { ...b, purchaseCosts: null }),
        poolGrade1NominalGrams: g1.pool,
        poolGrade2NominalGrams: g2.pool,
        totalRemainingGrade1NominalGrams: g1.total,
        totalRemainingGrade2NominalGrams: g2.total,
      };
    });

    const assignments = activeAssignmentsRaw.map((a) => {
      const g1 = assignmentStockMap.get(`${a.id}:GRADE_1`) ?? { initial: 0, available: 0 };
      const g2 = assignmentStockMap.get(`${a.id}:GRADE_2`) ?? { initial: 0, available: 0 };
      return {
        ...a,
        initialGrade1NominalGrams: g1.initial,
        initialGrade2NominalGrams: g2.initial,
        availableGrade1NominalGrams: g1.available,
        availableGrade2NominalGrams: g2.available,
      };
    });

    return reply.send({
      serverTime: new Date().toISOString(),
      businessDate: today,
      role: auth.role,
      userId: auth.userId,
      master,
      batches,
      assignments,
      sellers,
      sales: salesRows,
      creditEntries: creditRows,
      payments: paymentRows,
      buyers: buyerRows,
      expenses: expenseRows,
      expenseCategories: categoryRows,
      casualLaborers: laborerRows,
      batchProducts: activeProductRows,
      reconciliations: reconciliationRows,
      acknowledgments: acknowledgmentRows,
      priceApprovals: approvalRows,
      varianceCases: varianceRows,
      liabilityEntries: liabilityRows,
      weighSamples: weighSampleRows,
      marketSession: marketSession ?? null,
      isLockedDown: Boolean(activeLockdown),
      isDeveloper,
      pendingAccessRequests,
      securityEvents: securityEventRows,
      auditEvents: auditEventRows,
    });
  });
}
