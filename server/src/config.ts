import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  MIGRATOR_DATABASE_URL: z.string().optional(),
  CLERK_PUBLISHABLE_KEY: z.string().optional(),
  CLERK_SECRET_KEY: z.string().optional(),
  CLERK_WEBHOOK_SECRET: z.string().optional(),
  SELLER_JWT_SECRET: z.string().min(16).default('dev-seller-jwt-secret-change-in-prod-32c'),
  SMS_PROVIDER: z.enum(['console', 'africastalking', 'sim_gateway']).default('sim_gateway'),
  AFRICASTALKING_API_KEY: z.string().optional(),
  AFRICASTALKING_USERNAME: z.string().optional(),
  AFRICASTALKING_SENDER_ID: z.string().default('THEGEM'),
  EXPO_PUSH_ACCESS_TOKEN: z.string().optional(),
  DEVELOPER_EMAILS: z.string().optional(),
  DEVELOPER_CLERK_IDS: z.string().optional(),
  MPESA_STK_MODE: z.enum(['daraja_sandbox', 'daraja_production']).default('daraja_sandbox'),
  DARAJA_CONSUMER_KEY: z.string().optional(),
  DARAJA_CONSUMER_SECRET: z.string().optional(),
  DARAJA_SHORTCODE: z.string().default('174379'),
  DARAJA_PARTY_B: z.string().optional(),
  DARAJA_TRANSACTION_TYPE: z
    .enum(['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'])
    .default('CustomerPayBillOnline'),
  DARAJA_PASSKEY: z.string().optional(),
  DARAJA_CALLBACK_URL: z.string().optional(),
  DARAJA_CALLBACK_TOKEN: z.string().optional(),
  DARAJA_ACCOUNT_REF: z.string().default('THEGEM'),
  DARAJA_ENFORCE_IP_ALLOWLIST: z.enum(['auto', 'true', 'false']).default('auto'),
  DARAJA_ALLOWED_IPS: z.string().optional(),
});

export function parseCsvEnv(val?: string): string[] {
  if (!val) return [];
  return val
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(): AppConfig {
  return EnvSchema.parse(process.env);
}
