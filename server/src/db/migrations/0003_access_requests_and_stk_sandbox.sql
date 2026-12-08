-- Developer authorization gate for Gmail / Clerk sign-ins + split payment breakdown & STK sandbox support

CREATE TABLE IF NOT EXISTS access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id text NOT NULL UNIQUE,
  email text NOT NULL,
  full_name text NOT NULL,
  phone_e164 text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  assigned_role text CHECK (assigned_role IN ('MERCHANT', 'SELLER')),
  assigned_master_id uuid REFERENCES masters(id),
  decided_by uuid,
  decided_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS access_requests_status_idx
  ON access_requests (status, created_at DESC);

ALTER TABLE sales ADD COLUMN IF NOT EXISTS payment_breakdown jsonb;

ALTER TABLE mpesa_stk_requests ALTER COLUMN provider SET DEFAULT 'DARAJA_SANDBOX';

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_source_check
  CHECK (
    source IN (
      'MANUAL',
      'DARAJA_C2B',
      'INTASEND_STK',
      'INTASEND_SANDBOX_STK',
      'DARAJA_STK',
      'DARAJA_SANDBOX_STK',
      'SIMULATION_STK'
    )
  );
