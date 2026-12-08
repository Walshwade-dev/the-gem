import crypto from 'node:crypto';
import { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AppConfig, parseCsvEnv } from '../config.js';
import { AppDb } from '../db/pool.js';
import { mpesaStkRequests } from '../db/schema.js';
import { ClerkTokenVerifier } from '../auth/tokens.js';
import { createAuthMiddleware } from '../auth/middleware.js';
import { writeAuditEvent } from '../services/audit.js';
import { sendValidationError } from './types.js';

export interface MpesaRouteDeps {
  db: AppDb;
  config: AppConfig;
  clerkVerifier: ClerkTokenVerifier;
}

const StkPushBody = z.object({
  phoneNumber: z.string().min(9),
  amountKsh: z.number().positive(),
  batchId: z.string().uuid().optional(),
  assignmentId: z.string().uuid().optional(),
  narrative: z.string().max(40).optional(),
});

function normalizeKenyaPhone(raw: string): { e164: string; msisdn254: string } {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('254') && digits.length === 12) {
    return { e164: `+${digits}`, msisdn254: digits };
  }
  if ((digits.startsWith('07') || digits.startsWith('01')) && digits.length === 10) {
    const intl = `254${digits.slice(1)}`;
    return { e164: `+${intl}`, msisdn254: intl };
  }
  if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    const intl = `254${digits}`;
    return { e164: `+${intl}`, msisdn254: intl };
  }
  throw Object.assign(new Error('Enter a valid Kenyan phone number (e.g. 0712345678)'), {
    statusCode: 400,
    code: 'INVALID_PHONE',
  });
}

function getDarajaBaseUrl(mode: AppConfig['MPESA_STK_MODE']): string {
  return mode === 'daraja_sandbox'
    ? 'https://sandbox.safaricom.co.ke'
    : 'https://api.safaricom.co.ke';
}

function getDarajaTimestampEat(): string {
  return new Date(Date.now() + 3 * 3600 * 1000)
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
}

function buildDarajaCallbackUrl(baseCallbackUrl: string, token?: string): string {
  const cleanToken = token?.trim();
  if (!cleanToken) return baseCallbackUrl;
  const separator = baseCallbackUrl.includes('?') ? '&' : '?';
  return `${baseCallbackUrl}${separator}token=${encodeURIComponent(cleanToken)}`;
}

function sanitizeDarajaAccountRef(raw?: string): string {
  const cleaned = (raw || 'THEGEM').replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  return cleaned || 'THEGEM';
}

export const SAFARICOM_DARAJA_ALLOWED_IPS = [
  '196.201.214.200',
  '196.201.214.206',
  '196.201.213.114',
  '196.201.214.207',
  '196.201.214.208',
  '196.201.213.44',
  '196.201.212.127',
  '196.201.212.138',
  '196.201.212.129',
  '196.201.212.136',
  '196.201.212.74',
  '196.201.212.69',
] as const;

function normalizeClientIp(raw?: string): string {
  if (!raw) return '';
  const first = raw.split(',')[0]?.trim() ?? '';
  if (!first) return '';
  const unmapped = first.replace(/^::ffff:/i, '');
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(unmapped)) {
    return unmapped.split(':')[0];
  }
  return unmapped;
}

function readHeaderString(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

function resolveDarajaCallbackClientIp(request: FastifyRequest): {
  clientIp: string;
  source: 'cf-connecting-ip' | 'true-client-ip' | 'request.ip';
} {
  const cfIp = normalizeClientIp(readHeaderString(request.headers['cf-connecting-ip']));
  if (cfIp) {
    return { clientIp: cfIp, source: 'cf-connecting-ip' };
  }
  const trueClientIp = normalizeClientIp(readHeaderString(request.headers['true-client-ip']));
  if (trueClientIp) {
    return { clientIp: trueClientIp, source: 'true-client-ip' };
  }
  return { clientIp: normalizeClientIp(request.ip), source: 'request.ip' };
}

function isDarajaIpAllowlistEnforced(config: AppConfig): boolean {
  const setting = config.DARAJA_ENFORCE_IP_ALLOWLIST ?? 'auto';
  if (setting === 'true') return true;
  if (setting === 'false') return false;
  return config.NODE_ENV === 'production';
}

function getAllowedDarajaCallbackIps(config: AppConfig): Set<string> {
  const allowed = new Set<string>(SAFARICOM_DARAJA_ALLOWED_IPS);
  for (const entry of parseCsvEnv(config.DARAJA_ALLOWED_IPS)) {
    const norm = normalizeClientIp(entry);
    if (norm) allowed.add(norm);
  }
  return allowed;
}

function isFetchTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'TimeoutError' || err.name === 'AbortError' || /timed out|aborted/i.test(err.message))
  );
}

function generateSimulatedMpesaReceipt(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = crypto.randomBytes(7);
  for (let i = 0; i < 7; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `SIM${suffix}`;
}

export function getStkConfigSummary(config: AppConfig) {
  const mode = config.MPESA_STK_MODE ?? 'daraja_sandbox';
  const shortcode = config.DARAJA_SHORTCODE?.trim() || '174379';
  const transactionType = config.DARAJA_TRANSACTION_TYPE ?? 'CustomerPayBillOnline';
  const darajaCredentialsConfigured = Boolean(
    config.DARAJA_CONSUMER_KEY?.trim() &&
      config.DARAJA_CONSUMER_SECRET?.trim() &&
      config.DARAJA_PASSKEY?.trim() &&
      config.DARAJA_CALLBACK_URL?.trim()
  );

  const ipAllowlistEnforced = isDarajaIpAllowlistEnforced(config);
  const callbackTokenConfigured = Boolean(config.DARAJA_CALLBACK_TOKEN?.trim());

  if (mode === 'daraja_production') {
    return {
      mode,
      provider: 'DARAJA_PRODUCTION',
      isSandbox: false,
      isSimulation: false,
      darajaCredentialsConfigured,
      canSimulateCallback: false,
      shortcode,
      transactionType,
      configured: darajaCredentialsConfigured,
      ipAllowlistEnforced,
      callbackTokenConfigured,
    };
  }

  return {
    mode: 'daraja_sandbox' as const,
    provider: darajaCredentialsConfigured ? 'DARAJA_SANDBOX' : 'DARAJA_SANDBOX_SIM',
    isSandbox: true,
    isSimulation: !darajaCredentialsConfigured,
    darajaCredentialsConfigured,
    canSimulateCallback: true,
    shortcode,
    transactionType,
    configured: true,
    ipAllowlistEnforced,
    callbackTokenConfigured,
  };
}

const darajaTokenCache = new Map<string, { token: string; expiresAtMs: number }>();

async function fetchDarajaAccessToken(
  baseUrl: string,
  consumerKey: string,
  consumerSecret: string,
  forceRefresh = false
): Promise<string> {
  const cacheKey = `${baseUrl}:${consumerKey}`;
  if (forceRefresh) {
    darajaTokenCache.delete(cacheKey);
  }
  const cached = darajaTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now() + 10_000) {
    return cached.token;
  }

  const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  const res = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${basicAuth}` },
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: string | number;
    errorMessage?: string;
  };
  if (!res.ok || !data.access_token) {
    throw Object.assign(
      new Error(data.errorMessage || `Daraja OAuth failed (${res.status})`),
      { statusCode: res.status === 401 || res.status === 403 ? res.status : 502 }
    );
  }

  const expiresInSec = Math.max(120, Number(data.expires_in ?? 3599) || 3599);
  darajaTokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAtMs: Date.now() + (expiresInSec - 60) * 1000,
  });
  return data.access_token;
}

function getProviderCapabilities(provider: string) {
  const isSimulation = provider === 'DARAJA_SANDBOX_SIM';
  const isSandbox = isSimulation || provider === 'DARAJA_SANDBOX';
  return {
    provider,
    isSandbox,
    isSimulation,
    canSimulateCallback: isSandbox,
  };
}

type DarajaStkQueryResponse = {
  ResponseCode?: string;
  ResponseDescription?: string;
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: string | number;
  ResultDesc?: string;
  MpesaReceiptNumber?: string;
  requestId?: string;
  errorCode?: string;
  errorMessage?: string;
};

async function queryDarajaStkStatus(params: {
  mode: AppConfig['MPESA_STK_MODE'];
  checkoutRequestId: string;
  config: AppConfig;
}) {
  const { mode, checkoutRequestId, config } = params;
  const consumerKey = config.DARAJA_CONSUMER_KEY?.trim();
  const consumerSecret = config.DARAJA_CONSUMER_SECRET?.trim();
  const passkey = config.DARAJA_PASSKEY?.trim();
  const shortcode = config.DARAJA_SHORTCODE?.trim() || '174379';
  if (!consumerKey || !consumerSecret || !passkey) {
    throw Object.assign(
      new Error(
        'Configure DARAJA_CONSUMER_KEY, DARAJA_CONSUMER_SECRET, and DARAJA_PASSKEY for Daraja STK Query.'
      ),
      { statusCode: 503, code: 'DARAJA_NOT_CONFIGURED' }
    );
  }

  const baseUrl = getDarajaBaseUrl(mode);
  const sendQuery = async (token: string) => {
    const timestamp = getDarajaTimestampEat();
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
    return fetch(`${baseUrl}/mpesa/stkpushquery/v1/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  };

  let accessToken = await fetchDarajaAccessToken(baseUrl, consumerKey, consumerSecret);
  let upstream = await sendQuery(accessToken);
  if (upstream.status === 401) {
    accessToken = await fetchDarajaAccessToken(baseUrl, consumerKey, consumerSecret, true);
    upstream = await sendQuery(accessToken);
  }

  const data = (await upstream.json().catch(() => ({}))) as DarajaStkQueryResponse;
  const rc =
    data.ResultCode !== undefined && data.ResultCode !== null ? String(data.ResultCode) : undefined;
  const isPendingCode = data.errorCode === '500.001.1001' || data.errorCode === '500.001.1000';
  const resultDesc = data.ResultDesc ?? data.ResponseDescription ?? null;

  if (upstream.ok || isPendingCode) {
    console.info(
      `[daraja-stk-query] mode=${mode} checkoutRequestId=${checkoutRequestId} http=${upstream.status} responseCode=${data.ResponseCode ?? 'n/a'} resultCode=${rc ?? 'n/a'} resultDesc=${JSON.stringify(data.ResultDesc ?? data.ResponseDescription ?? '')} errorCode=${data.errorCode ?? 'n/a'} errorMessage=${JSON.stringify(data.errorMessage ?? '')}`
    );
  } else {
    console.warn(
      `[daraja-stk-query] Upstream error mode=${mode} checkoutRequestId=${checkoutRequestId} http=${upstream.status} responseCode=${data.ResponseCode ?? 'n/a'} resultCode=${rc ?? 'n/a'} resultDesc=${JSON.stringify(data.ResultDesc ?? data.ResponseDescription ?? '')} errorCode=${data.errorCode ?? 'n/a'} errorMessage=${JSON.stringify(data.errorMessage ?? '')}`
    );
  }

  return {
    httpStatus: upstream.status,
    ok: upstream.ok,
    resultCode: rc,
    resultDesc,
    errorCode: data.errorCode ?? null,
    errorMessage: data.errorMessage ?? null,
    mpesaReceipt: data.MpesaReceiptNumber ?? null,
    raw: data,
  };
}

export async function registerMpesaRoutes(app: FastifyInstance, deps: MpesaRouteDeps): Promise<void> {
  const { db, config, clerkVerifier } = deps;
  const authenticate = createAuthMiddleware({
    db,
    clerkVerifier,
    sellerJwtSecret: config.SELLER_JWT_SECRET,
  });

  type StkQueryThrottleEntry = {
    inFlight: boolean;
    nextAllowedAtMs: number;
    updatedAtMs: number;
  };
  const stkQueryThrottleState = new Map<string, StkQueryThrottleEntry>();
  const initialQueryDelayMs = config.NODE_ENV === 'test' ? 0 : 8_000;
  const minQueryIntervalMs = config.NODE_ENV === 'test' ? 0 : 8_000;
  const rateLimitBackoffMs = 15_000;

  const pruneThrottleState = (now: number) => {
    if (stkQueryThrottleState.size <= 200) return;
    for (const [key, val] of stkQueryThrottleState) {
      if (!val.inFlight && now - val.updatedAtMs > 10 * 60_000) {
        stkQueryThrottleState.delete(key);
      }
    }
  };

  // GET /mpesa/config — Returns active Safaricom Daraja STK Push mode & sandbox/simulation state
  app.get('/mpesa/config', { preHandler: [authenticate] }, async (_request, reply) => {
    return reply.send(getStkConfigSummary(config));
  });

  // POST /mpesa/stk-push — Initiates Safaricom Daraja STK Push (Sandbox, Sandbox Simulation, or Production)
  app.post('/mpesa/stk-push', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    const parsed = StkPushBody.safeParse(request.body);
    if (!parsed.success) return sendValidationError(reply, parsed.error);
    const body = parsed.data;

    const cfg = getStkConfigSummary(config);
    const phone = normalizeKenyaPhone(body.phoneNumber);
    const amountKsh = Math.max(1, Math.round(body.amountKsh));
    const apiRef = `GEM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    // Daraja Sandbox Simulation fallback when portal credentials are not yet set
    if (cfg.isSandbox && cfg.isSimulation) {
      const ts = getDarajaTimestampEat();
      const randHex = crypto.randomBytes(4).toString('hex').toUpperCase();
      const randDigits = String(crypto.randomInt(100000, 999999));
      const merchantRequestId = `29115-${randDigits}-1`;
      const checkoutRequestId = `ws_CO_${ts}${randHex}`;
      const simRaw = {
        MerchantRequestID: merchantRequestId,
        CheckoutRequestID: checkoutRequestId,
        ResponseCode: '0',
        ResponseDescription: 'Success. Request accepted for processing (Daraja Sandbox Simulation)',
        CustomerMessage: 'Success. Request accepted for processing',
      };

      const [created] = await db
        .insert(mpesaStkRequests)
        .values({
          masterId: auth.masterId,
          batchId: body.batchId ?? null,
          assignmentId: body.assignmentId ?? null,
          initiatedByType: auth.role === 'MERCHANT' ? 'MASTER' : 'SELLER',
          initiatedById: auth.userId,
          provider: 'DARAJA_SANDBOX_SIM',
          invoiceId: checkoutRequestId,
          apiRef,
          phoneE164: phone.e164,
          amountCents: amountKsh * 100,
          status: 'PENDING',
          rawResponse: simRaw,
        })
        .returning();

      await writeAuditEvent(db, {
        masterId: auth.masterId,
        actorType: auth.role === 'MERCHANT' ? 'MASTER' : 'SELLER',
        actorId: auth.userId,
        action: 'STK_PUSH_INITIATED',
        outcome: 'SUCCESS',
        entityType: 'mpesa_stk_request',
        entityId: created.id,
        afterState: {
          mode: cfg.mode,
          provider: 'DARAJA_SANDBOX_SIM',
          checkoutRequestId,
          merchantRequestId,
          apiRef,
          phoneE164: phone.e164,
          amountKsh,
          status: 'PENDING',
        },
      });

      return reply.code(201).send({
        requestId: created.id,
        checkoutRequestId,
        merchantRequestId,
        invoiceId: checkoutRequestId,
        apiRef,
        status: 'PENDING',
        mode: cfg.mode,
        provider: 'DARAJA_SANDBOX_SIM',
        isSandbox: true,
        isSimulation: true,
        canSimulateCallback: true,
        phoneE164: phone.e164,
        amountKsh,
        shortcode: cfg.shortcode,
      });
    }

    // Live Safaricom Daraja STK Push (Sandbox with credentials OR Production)
    const consumerKey = config.DARAJA_CONSUMER_KEY?.trim();
    const consumerSecret = config.DARAJA_CONSUMER_SECRET?.trim();
    const passkey = config.DARAJA_PASSKEY?.trim();
    const callbackUrl = config.DARAJA_CALLBACK_URL?.trim();
    const shortcode = cfg.shortcode;
    const partyB = config.DARAJA_PARTY_B?.trim() || shortcode;
    const transactionType = cfg.transactionType;

    if (!consumerKey || !consumerSecret || !passkey || !callbackUrl) {
      return reply.code(503).send({
        error: 'DARAJA_NOT_CONFIGURED',
        message:
          'Configure DARAJA_CONSUMER_KEY, DARAJA_CONSUMER_SECRET, DARAJA_SHORTCODE, DARAJA_PASSKEY, and DARAJA_CALLBACK_URL for live Safaricom Daraja STK Push.',
      });
    }

    if (!callbackUrl.startsWith('https://')) {
      return reply.code(503).send({
        error: 'DARAJA_INVALID_CALLBACK_URL',
        message:
          'DARAJA_CALLBACK_URL must be a public HTTPS URL (e.g. https://the-gem.onrender.com/mpesa/daraja-callback).',
      });
    }

    const baseUrl = getDarajaBaseUrl(cfg.mode);
    const timestamp = getDarajaTimestampEat();
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
    const callbackUrlWithToken = buildDarajaCallbackUrl(callbackUrl, config.DARAJA_CALLBACK_TOKEN);
    const accountRef = sanitizeDarajaAccountRef(config.DARAJA_ACCOUNT_REF);
    const stkPayload = JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: transactionType,
      Amount: amountKsh,
      PartyA: phone.msisdn254,
      PartyB: partyB,
      PhoneNumber: phone.msisdn254,
      CallBackURL: callbackUrlWithToken,
      AccountReference: accountRef,
      TransactionDesc: (body.narrative || 'The Gem Sale').slice(0, 13),
    });

    const postDarajaStk = (token: string) =>
      fetch(`${baseUrl}/mpesa/stkpush/v1/processrequest`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: stkPayload,
        signal: AbortSignal.timeout(30_000),
      });

    let upstream: Response;
    try {
      let accessToken = await fetchDarajaAccessToken(baseUrl, consumerKey, consumerSecret);
      upstream = await postDarajaStk(accessToken);
      if (upstream.status === 401) {
        accessToken = await fetchDarajaAccessToken(baseUrl, consumerKey, consumerSecret, true);
        upstream = await postDarajaStk(accessToken);
      }
    } catch (err) {
      if (isFetchTimeoutError(err)) {
        return reply.code(504).send({
          error: 'DARAJA_TIMEOUT',
          message: 'Safaricom Daraja timed out while initiating STK Push. Please try again.',
        });
      }
      const errStatus =
        typeof (err as { statusCode?: number })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 502;
      return reply.code(errStatus === 401 || errStatus === 403 ? 502 : errStatus).send({
        error: 'DARAJA_UPSTREAM_ERROR',
        message: err instanceof Error ? err.message : 'Unable to reach Safaricom Daraja',
      });
    }

    const data = (await upstream.json().catch(() => ({}))) as {
      CheckoutRequestID?: string;
      MerchantRequestID?: string;
      ResponseCode?: string;
      ResponseDescription?: string;
      CustomerMessage?: string;
      errorCode?: string;
      errorMessage?: string;
    };

    if (!upstream.ok || (data.ResponseCode && data.ResponseCode !== '0')) {
      console.warn(
        `[daraja-stk] Upstream rejected status=${upstream.status} mode=${cfg.mode} shortcode=${shortcode} code=${data.errorCode ?? data.ResponseCode ?? 'n/a'} msg=${data.errorMessage ?? data.ResponseDescription ?? 'n/a'}`
      );
      const statusReason =
        upstream.status === 401
          ? 'Invalid Daraja OAuth credentials (401)'
          : upstream.status === 403
            ? 'Daraja permission denied — check app API scopes (403)'
            : undefined;
      return reply.code(502).send({
        error: 'DARAJA_UPSTREAM_ERROR',
        message:
          data.errorMessage ||
          data.ResponseDescription ||
          statusReason ||
          'Safaricom Daraja STK Push request failed',
      });
    }

    const checkoutRequestId = data.CheckoutRequestID ?? data.MerchantRequestID ?? apiRef;
    const [created] = await db
      .insert(mpesaStkRequests)
      .values({
        masterId: auth.masterId,
        batchId: body.batchId ?? null,
        assignmentId: body.assignmentId ?? null,
        initiatedByType: auth.role === 'MERCHANT' ? 'MASTER' : 'SELLER',
        initiatedById: auth.userId,
        provider: cfg.provider,
        invoiceId: checkoutRequestId,
        apiRef,
        phoneE164: phone.e164,
        amountCents: amountKsh * 100,
        status: 'PENDING',
        rawResponse: data,
      })
      .returning();

    await writeAuditEvent(db, {
      masterId: auth.masterId,
      actorType: auth.role === 'MERCHANT' ? 'MASTER' : 'SELLER',
      actorId: auth.userId,
      action: 'STK_PUSH_INITIATED',
      outcome: 'SUCCESS',
      entityType: 'mpesa_stk_request',
      entityId: created.id,
      afterState: {
        mode: cfg.mode,
        provider: cfg.provider,
        checkoutRequestId,
        merchantRequestId: data.MerchantRequestID ?? null,
        apiRef,
        phoneE164: phone.e164,
        amountKsh,
        status: 'PENDING',
      },
    });

    console.info(
      `[daraja-stk] Initiated provider=${cfg.provider} checkoutRequestId=${checkoutRequestId} amountKsh=${amountKsh} phoneSuffix=${phone.msisdn254.slice(-4)} responseCode=${data.ResponseCode ?? 'n/a'} responseDesc=${JSON.stringify(data.ResponseDescription ?? '')} customerMsg=${JSON.stringify(data.CustomerMessage ?? '')}`
    );

    return reply.code(201).send({
      requestId: created.id,
      checkoutRequestId,
      merchantRequestId: data.MerchantRequestID ?? null,
      invoiceId: checkoutRequestId,
      apiRef,
      status: 'PENDING',
      mode: cfg.mode,
      provider: cfg.provider,
      isSandbox: cfg.isSandbox,
      isSimulation: false,
      canSimulateCallback: cfg.canSimulateCallback,
      phoneE164: phone.e164,
      amountKsh,
      shortcode,
    });
  });

  // GET /mpesa/stk-status/:id — Polls Safaricom Daraja STK Query or returns DB state for simulation
  app.get('/mpesa/stk-status/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    const { id } = request.params as { id: string };

    const [row] = await db
      .select()
      .from(mpesaStkRequests)
      .where(and(eq(mpesaStkRequests.id, id), eq(mpesaStkRequests.masterId, auth.masterId)))
      .limit(1);

    if (!row) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'STK request not found' });
    }

    const caps = getProviderCapabilities(row.provider);
    const activeCfg = getStkConfigSummary(config);
    let queryThrottled = false;
    let queryTelemetry:
      | {
          queryResultCode: string | null;
          queryResultDesc: string | null;
          queryErrorCode: string | null;
          queryErrorMessage: string | null;
        }
      | undefined;

    if (
      !caps.isSimulation &&
      (row.status === 'PENDING' || row.status === 'PROCESSING') &&
      row.invoiceId &&
      config.DARAJA_CONSUMER_KEY?.trim() &&
      config.DARAJA_CONSUMER_SECRET?.trim() &&
      config.DARAJA_PASSKEY?.trim()
    ) {
      const checkoutId = row.invoiceId;
      const now = Date.now();
      const createdAtMs = row.createdAt instanceof Date ? row.createdAt.getTime() : now;
      const existingEntry = stkQueryThrottleState.get(checkoutId);
      const inGraceWindow = initialQueryDelayMs > 0 && now - createdAtMs < initialQueryDelayMs;
      const inCooldown = existingEntry ? now < existingEntry.nextAllowedAtMs : false;

      if (existingEntry?.inFlight || inGraceWindow || inCooldown) {
        queryThrottled = true;
      } else {
        pruneThrottleState(now);
        const activeEntry: StkQueryThrottleEntry = {
          inFlight: true,
          nextAllowedAtMs: now + minQueryIntervalMs,
          updatedAtMs: now,
        };
        stkQueryThrottleState.set(checkoutId, activeEntry);

        try {
          const queryRes = await queryDarajaStkStatus({
            mode: row.provider === 'DARAJA_SANDBOX' ? 'daraja_sandbox' : 'daraja_production',
            checkoutRequestId: checkoutId,
            config,
          });
          queryTelemetry = {
            queryResultCode: queryRes.resultCode ?? null,
            queryResultDesc: queryRes.resultDesc,
            queryErrorCode: queryRes.errorCode,
            queryErrorMessage: queryRes.errorMessage,
          };

          if (queryRes.httpStatus === 429) {
            activeEntry.nextAllowedAtMs = Date.now() + rateLimitBackoffMs;
            console.warn(
              `[daraja-stk-query] Backing off ${rateLimitBackoffMs}ms after HTTP 429 checkoutRequestId=${checkoutId}`
            );
          } else if (queryRes.ok) {
            const rc = queryRes.resultCode;
            if (rc === '0') {
              stkQueryThrottleState.delete(checkoutId);
              const [updated] = await db
                .update(mpesaStkRequests)
                .set({
                  status: 'COMPLETE',
                  mpesaReceipt: queryRes.mpesaReceipt ?? row.mpesaReceipt,
                  rawResponse: queryRes.raw,
                  updatedAt: new Date(),
                })
                .where(eq(mpesaStkRequests.id, row.id))
                .returning();

              return reply.send({
                requestId: updated.id,
                checkoutRequestId: updated.invoiceId,
                invoiceId: updated.invoiceId,
                status: updated.status,
                mpesaReceipt: updated.mpesaReceipt,
                failedCode: updated.failedCode,
                failedReason: updated.failedReason,
                phoneE164: updated.phoneE164,
                amountKsh: Math.round(updated.amountCents / 100),
                mode: activeCfg.mode,
                ...caps,
                queryThrottled,
                ...queryTelemetry,
              });
            }
            if (rc && rc !== '500.001.1001' && rc !== '500.001.1000') {
              stkQueryThrottleState.delete(checkoutId);
              const [updated] = await db
                .update(mpesaStkRequests)
                .set({
                  status: 'FAILED',
                  failedCode: rc,
                  failedReason: queryRes.resultDesc ?? 'M-Pesa request failed',
                  rawResponse: queryRes.raw,
                  updatedAt: new Date(),
                })
                .where(eq(mpesaStkRequests.id, row.id))
                .returning();

              return reply.send({
                requestId: updated.id,
                checkoutRequestId: updated.invoiceId,
                invoiceId: updated.invoiceId,
                status: updated.status,
                mpesaReceipt: updated.mpesaReceipt,
                failedCode: updated.failedCode,
                failedReason: updated.failedReason,
                phoneE164: updated.phoneE164,
                amountKsh: Math.round(updated.amountCents / 100),
                mode: activeCfg.mode,
                ...caps,
                queryThrottled,
                ...queryTelemetry,
              });
            }
            activeEntry.nextAllowedAtMs = Date.now() + minQueryIntervalMs;
          } else {
            activeEntry.nextAllowedAtMs = Date.now() + minQueryIntervalMs;
          }
        } catch (err) {
          activeEntry.nextAllowedAtMs = Date.now() + minQueryIntervalMs;
          console.warn(
            `[daraja-stk-query] Query exception checkoutRequestId=${checkoutId} err=${err instanceof Error ? err.message : String(err)}`
          );
        } finally {
          activeEntry.inFlight = false;
          activeEntry.updatedAtMs = Date.now();
        }
      }
    }

    return reply.send({
      requestId: row.id,
      checkoutRequestId: row.invoiceId,
      invoiceId: row.invoiceId,
      status: row.status,
      mpesaReceipt: row.mpesaReceipt,
      failedCode: row.failedCode,
      failedReason: row.failedReason,
      phoneE164: row.phoneE164,
      amountKsh: Math.round(row.amountCents / 100),
      mode: activeCfg.mode,
      ...caps,
      queryThrottled,
      ...(queryTelemetry ?? {}),
    });
  });

  // POST /mpesa/stk-query — Directly queries Safaricom Daraja STK Push status and logs ResultCode/ResultDesc
  app.post('/mpesa/stk-query', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = z
      .object({ checkoutRequestId: z.string().min(5) })
      .safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationError(reply, parsed.error);

    const activeCfg = getStkConfigSummary(config);
    if (!activeCfg.darajaCredentialsConfigured) {
      return reply.code(503).send({
        error: 'DARAJA_NOT_CONFIGURED',
        message:
          'Configure DARAJA_CONSUMER_KEY, DARAJA_CONSUMER_SECRET, DARAJA_SHORTCODE, DARAJA_PASSKEY, and DARAJA_CALLBACK_URL for live Safaricom Daraja STK Query.',
      });
    }

    const checkoutRequestId = parsed.data.checkoutRequestId.trim();
    try {
      const queryRes = await queryDarajaStkStatus({
        mode: activeCfg.mode,
        checkoutRequestId,
        config,
      });

      return reply.send({
        mode: activeCfg.mode,
        shortcode: activeCfg.shortcode,
        checkoutRequestId,
        httpStatus: queryRes.httpStatus,
        resultCode: queryRes.resultCode ?? null,
        resultDesc: queryRes.resultDesc,
        errorCode: queryRes.errorCode,
        errorMessage: queryRes.errorMessage,
        raw: queryRes.raw,
      });
    } catch (err) {
      if (isFetchTimeoutError(err)) {
        return reply.code(504).send({
          error: 'DARAJA_TIMEOUT',
          message: 'Safaricom Daraja timed out while querying STK status. Please try again.',
        });
      }
      const errStatus =
        typeof (err as { statusCode?: number })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 502;
      return reply.code(errStatus === 401 || errStatus === 403 ? 502 : errStatus).send({
        error: (err as { code?: string })?.code ?? 'DARAJA_UPSTREAM_ERROR',
        message: err instanceof Error ? err.message : 'Unable to query Safaricom Daraja STK status',
      });
    }
  });

  // POST /mpesa/stk-simulate/:id — Simulates Daraja callback in Daraja Sandbox modes only
  app.post('/mpesa/stk-simulate/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    const { id } = request.params as { id: string };
    const parsed = z
      .object({
        outcome: z.enum(['COMPLETE', 'FAILED']),
        mpesaReceipt: z
          .string()
          .regex(/^[A-Z0-9]{10}$/)
          .optional(),
        reason: z.string().optional(),
      })
      .safeParse(request.body ?? {});
    if (!parsed.success) return sendValidationError(reply, parsed.error);

    const [row] = await db
      .select()
      .from(mpesaStkRequests)
      .where(and(eq(mpesaStkRequests.id, id), eq(mpesaStkRequests.masterId, auth.masterId)))
      .limit(1);

    if (!row) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'STK request not found' });
    }

    const caps = getProviderCapabilities(row.provider);
    if (!caps.canSimulateCallback) {
      return reply.code(403).send({
        error: 'SIMULATION_NOT_ALLOWED_IN_PRODUCTION',
        message: 'Simulated Daraja STK callbacks are disabled in live production mode.',
      });
    }

    const isSuccess = parsed.data.outcome === 'COMPLETE';
    const nextReceipt = isSuccess
      ? (parsed.data.mpesaReceipt ?? generateSimulatedMpesaReceipt())
      : null;
    const nextFailedCode = isSuccess ? null : '1032';
    const nextFailedReason = isSuccess
      ? null
      : (parsed.data.reason ?? 'Request cancelled by user (Daraja Sandbox Simulation)');

    const simulatedDarajaCallback = {
      Body: {
        stkCallback: {
          MerchantRequestID:
            (row.rawResponse as { MerchantRequestID?: string } | null)?.MerchantRequestID ??
            `29115-000001-1`,
          CheckoutRequestID: row.invoiceId,
          ResultCode: isSuccess ? 0 : 1032,
          ResultDesc: isSuccess
            ? 'The service request is processed successfully.'
            : (nextFailedReason ?? 'Request cancelled by user'),
          ...(isSuccess
            ? {
                CallbackMetadata: {
                  Item: [
                    { Name: 'Amount', Value: Math.round(row.amountCents / 100) },
                    { Name: 'MpesaReceiptNumber', Value: nextReceipt },
                    { Name: 'TransactionDate', Value: Number(getDarajaTimestampEat()) },
                    { Name: 'PhoneNumber', Value: Number(row.phoneE164.replace(/\D/g, '')) },
                  ],
                },
              }
            : {}),
        },
      },
    };

    const [updated] = await db
      .update(mpesaStkRequests)
      .set({
        status: parsed.data.outcome,
        mpesaReceipt: nextReceipt ?? row.mpesaReceipt,
        failedCode: nextFailedCode,
        failedReason: nextFailedReason,
        rawResponse: simulatedDarajaCallback,
        updatedAt: new Date(),
      })
      .where(eq(mpesaStkRequests.id, row.id))
      .returning();

    await writeAuditEvent(db, {
      masterId: auth.masterId,
      actorType: auth.role === 'MERCHANT' ? 'MASTER' : 'SELLER',
      actorId: auth.userId,
      action: 'DARAJA_STK_SIMULATED',
      outcome: 'SUCCESS',
      entityType: 'mpesa_stk_request',
      entityId: updated.id,
      afterState: {
        checkoutRequestId: updated.invoiceId,
        status: updated.status,
        mpesaReceipt: updated.mpesaReceipt,
        failedReason: updated.failedReason,
      },
    });

    return reply.send({
      requestId: updated.id,
      checkoutRequestId: updated.invoiceId,
      invoiceId: updated.invoiceId,
      status: updated.status,
      mpesaReceipt: updated.mpesaReceipt,
      failedCode: updated.failedCode,
      failedReason: updated.failedReason,
      phoneE164: updated.phoneE164,
      amountKsh: Math.round(updated.amountCents / 100),
      ...caps,
    });
  });

  // POST /mpesa/daraja-callback — Public webhook URL for Safaricom Daraja STK Push callbacks
  app.post('/mpesa/daraja-callback', async (request, reply) => {
    const { clientIp, source } = resolveDarajaCallbackClientIp(request);

    if (isDarajaIpAllowlistEnforced(config) && !getAllowedDarajaCallbackIps(config).has(clientIp)) {
      console.warn(
        `[daraja-callback] Rejected non-allowlisted IP clientIp=${clientIp || 'unknown'} source=${source}`
      );
      return reply.code(403).send({ error: 'CALLBACK_IP_NOT_ALLOWED' });
    }

    const expectedToken = config.DARAJA_CALLBACK_TOKEN?.trim();
    if (expectedToken) {
      const provided = (request.query as { token?: string } | undefined)?.token;
      if (!provided || provided !== expectedToken) {
        console.warn(
          `[daraja-callback] Rejected invalid callback token clientIp=${clientIp || 'unknown'}`
        );
        return reply.code(403).send({ error: 'INVALID_CALLBACK_TOKEN' });
      }
    }

    const payload = (request.body ?? {}) as {
      Body?: {
        stkCallback?: {
          MerchantRequestID?: string;
          CheckoutRequestID?: string;
          ResultCode?: number;
          ResultDesc?: string;
          CallbackMetadata?: {
            Item?: Array<{ Name?: string; Value?: string | number }>;
          };
        };
      };
    };

    const cb = payload?.Body?.stkCallback;
    const checkoutId = cb?.CheckoutRequestID;
    let matched = false;
    if (checkoutId) {
      const [existing] = await db
        .select()
        .from(mpesaStkRequests)
        .where(eq(mpesaStkRequests.invoiceId, checkoutId))
        .limit(1);

      if (existing) {
        matched = true;
        const resultCode = cb.ResultCode ?? -1;
        const receiptItem = cb.CallbackMetadata?.Item?.find(
          (i) => i.Name === 'MpesaReceiptNumber'
        );
        const receipt = receiptItem?.Value ? String(receiptItem.Value).toUpperCase() : null;
        const nextStatus = resultCode === 0 ? 'COMPLETE' : 'FAILED';

        await db
          .update(mpesaStkRequests)
          .set({
            status: nextStatus,
            mpesaReceipt: resultCode === 0 ? (receipt ?? existing.mpesaReceipt) : existing.mpesaReceipt,
            failedCode: resultCode === 0 ? null : String(resultCode),
            failedReason:
              resultCode === 0 ? null : (cb.ResultDesc ?? 'Daraja transaction failed'),
            rawResponse: payload,
            updatedAt: new Date(),
          })
          .where(eq(mpesaStkRequests.id, existing.id));

        await writeAuditEvent(db, {
          masterId: existing.masterId,
          actorType: 'SYSTEM',
          actorRole: 'SYSTEM',
          action: 'DARAJA_STK_CALLBACK',
          outcome: resultCode === 0 ? 'SUCCESS' : 'FAILED',
          entityType: 'mpesa_stk_request',
          entityId: existing.id,
          afterState: {
            checkoutRequestId: checkoutId,
            resultCode,
            status: nextStatus,
            mpesaReceipt: receipt,
          },
        });
      }
    }

    console.info(
      `[daraja-callback] Accepted clientIp=${clientIp || 'unknown'} source=${source} checkoutRequestId=${checkoutId ?? 'none'} resultCode=${cb?.ResultCode ?? 'n/a'} matched=${matched}`
    );

    return reply.code(200).send({ ResultCode: 0, ResultDesc: 'Accepted' });
  });
}
