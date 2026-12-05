import { and, eq } from 'drizzle-orm';
import { AppDb } from './pool.js';
import * as schema from './schema.js';
import { appendStockMovement } from '../services/stockLedger.js';
import { computeNccPayableCents } from '../utils/money.js';
import { getNairobiBusinessDate } from '../utils/time.js';

interface OpeningBatchSpec {
  batchNumber: string;
  title: string;
  truckPlate: string;
  originRegionId: string;
  originRegionName: string;
  originSpecificLocation: string;
  dayNumber: number;
  netsLoaded: number;
  initialGrade1NominalGrams: number;
  priceG1Cents: number;
  minPriceG1Cents: number;
  description: string;
  tags: string[];
}

const OPENING_SPECS: OpeningBatchSpec[] = [
  {
    batchNumber: 'NAROK-06DEC26-KDL031P',
    title: 'Narok Onions',
    truckPlate: 'KDL 031P',
    originRegionId: 'KE-NAROK',
    originRegionName: 'Narok',
    originSpecificLocation: 'Narok',
    dayNumber: 3,
    netsLoaded: 188,
    initialGrade1NominalGrams: 3750000, // 187.5 nets (187 nets + 10 kg)
    priceG1Cents: 140000,
    minPriceG1Cents: 135000,
    description: 'Narok Grade 1 onions in 20kg net bags (187 nets + 10 kg opening stock, Day 3).',
    tags: ['Grade 1', 'New Stock'],
  },
  {
    batchNumber: 'KIMANA-06DEC26-KDL031P',
    title: 'Kimana Onions (Truck)',
    truckPlate: 'KDL 031P',
    originRegionId: 'KE-KAJIADO',
    originRegionName: 'Kimana',
    originSpecificLocation: 'Kimana',
    dayNumber: 3,
    netsLoaded: 19,
    initialGrade1NominalGrams: 370000, // 18.5 nets (18 nets + 10 kg)
    priceG1Cents: 140000,
    minPriceG1Cents: 135000,
    description: 'Kimana Grade 1 onions on truck KDL 031P in 20kg net bags (18 nets + 10 kg opening stock, Day 3).',
    tags: ['Grade 1'],
  },
  {
    batchNumber: 'KIMANASTORE-06DEC26-KDL031P',
    title: 'Kimana Store Batch',
    truckPlate: 'KDL 031P',
    originRegionId: 'KE-KAJIADO',
    originRegionName: 'Kimana (Store)',
    originSpecificLocation: 'Kimana Store',
    dayNumber: 3,
    netsLoaded: 45,
    initialGrade1NominalGrams: 900000, // 45 nets (15 x 3 old store stock)
    priceG1Cents: 140000,
    minPriceG1Cents: 135000,
    description: 'Kimana old store stock Grade 1 onions in 20kg net bags (45 nets opening stock).',
    tags: ['Grade 1'],
  },
];

/**
 * Idempotently seeds tomorrow's Grade 1 opening stock batches for every Master account
 * if they do not already exist (keyed by masterId + batchNumber).
 */
export async function ensureDay3OpeningStock(db: AppDb): Promise<void> {
  const allMasters = await db.select().from(schema.masters);
  if (allMasters.length === 0) return;

  const businessDate = getNairobiBusinessDate();

  for (const master of allMasters) {
    // Clean up any legacy ~499/500-net Narok test batch while preserving NAROK-06DEC26-KDL031P
    const masterBatches = await db
      .select()
      .from(schema.truckBatches)
      .where(eq(schema.truckBatches.masterId, master.id));

    for (const b of masterBatches) {
      const isTargetTestNarok =
        b.batchNumber !== 'NAROK-06DEC26-KDL031P' &&
        b.status === 'ACTIVE' &&
        b.netsLoaded >= 400 &&
        (/narok/i.test(b.originRegionName || '') || /narok/i.test(b.batchNumber || '')) &&
        !(b.qualityNotes ?? '').startsWith('[DELETED]');

      if (!isTargetTestNarok) continue;

      const now = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(schema.stockAssignments)
          .set({ status: 'REVOKED', closedAt: now })
          .where(
            and(
              eq(schema.stockAssignments.batchId, b.id),
              eq(schema.stockAssignments.masterId, master.id),
              eq(schema.stockAssignments.status, 'ACTIVE')
            )
          );
        await tx
          .delete(schema.batchProducts)
          .where(and(eq(schema.batchProducts.batchId, b.id), eq(schema.batchProducts.masterId, master.id)));
        await tx
          .update(schema.truckBatches)
          .set({
            status: 'CLOSED',
            closedAt: now,
            qualityNotes: `[DELETED] ${b.qualityNotes || ''}`.trim(),
          })
          .where(eq(schema.truckBatches.id, b.id));
      });
      console.log(`[seedOpeningStock] Removed test Narok batch ${b.batchNumber} (${b.netsLoaded} nets) for ${master.fullName}`);
    }

    let [tariff] = await db
      .select()
      .from(schema.nccTariffs)
      .where(eq(schema.nccTariffs.masterId, master.id))
      .limit(1);

    if (!tariff) {
      [tariff] = await db
        .insert(schema.nccTariffs)
        .values({
          masterId: master.id,
          ratePerNetCents: 2000,
          discountCents: 200000,
          minPayableCents: 600000,
          dailyFeeCents: 100000,
          defaultMaxDays: 4,
          effectiveFrom: businessDate,
        })
        .returning();
    }

    for (const spec of OPENING_SPECS) {
      const [existing] = await db
        .select({
          id: schema.truckBatches.id,
          dayNumber: schema.truckBatches.dayNumber,
          status: schema.truckBatches.status,
        })
        .from(schema.truckBatches)
        .where(
          and(
            eq(schema.truckBatches.masterId, master.id),
            eq(schema.truckBatches.batchNumber, spec.batchNumber)
          )
        )
        .limit(1);

      if (existing) {
        if (existing.status === 'ACTIVE' && existing.dayNumber < spec.dayNumber) {
          await db
            .update(schema.truckBatches)
            .set({ dayNumber: spec.dayNumber })
            .where(eq(schema.truckBatches.id, existing.id));
        }
        continue;
      }

      const nccComputedPayableCents = computeNccPayableCents(
        spec.netsLoaded,
        tariff.ratePerNetCents,
        tariff.discountCents,
        tariff.minPayableCents
      );

      await db.transaction(async (tx) => {
        const [batch] = await tx
          .insert(schema.truckBatches)
          .values({
            masterId: master.id,
            batchNumber: spec.batchNumber,
            truckPlate: spec.truckPlate,
            originRegionId: spec.originRegionId,
            originRegionName: spec.originRegionName,
            originSpecificLocation: spec.originSpecificLocation,
            businessDate,
            dayNumber: spec.dayNumber,
            packagingGrams: 20000,
            netsLoaded: spec.netsLoaded,
            initialGrade1NominalGrams: spec.initialGrade1NominalGrams,
            initialGrade2NominalGrams: 0,
            nccCountedNets: spec.netsLoaded,
            nccTariffId: tariff.id,
            nccComputedPayableCents,
            isNccCessPaid: false,
            priceG1Cents: spec.priceG1Cents,
            minPriceG1Cents: spec.minPriceG1Cents,
            photoUrls: [],
            qualityNotes: spec.description,
            status: 'ACTIVE',
          })
          .returning();

        await appendStockMovement(tx, {
          masterId: master.id,
          batchId: batch.id,
          grade: 'GRADE_1',
          movementType: 'LOAD',
          deltaNominalGrams: spec.initialGrade1NominalGrams,
          referenceId: batch.id,
          actorType: 'MASTER',
          actorId: master.id,
        });

        await tx.insert(schema.batchProducts).values({
          masterId: master.id,
          batchId: batch.id,
          title: spec.title,
          grade: 'GRADE_1',
          packaging: '20KG_NET',
          weightGrams: 20000,
          priceCents: spec.priceG1Cents,
          minPriceCents: spec.minPriceG1Cents,
          photoUrl: null,
          photoUrls: [],
          description: spec.description,
          tags: spec.tags,
        });
      });

      console.log(`[seedOpeningStock] Seeded ${spec.batchNumber} (${spec.title}) for ${master.fullName}`);
    }
  }
}
