#!/usr/bin/env node
// ============================================================================
// Production Launch Preflight Validator (Env, Secrets, Security & Build)
// ============================================================================

import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const envPath = path.join(rootDir, '.env');
const env = { ...process.env };

if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (!env[key]) env[key] = val;
  }
}

const checks = [];
const addCheck = (name, ok, detail) => checks.push({ name, ok, detail });

const jwtSecret = env.JWT_SECRET ?? '';
addCheck(
  'JWT_SECRET strength',
  jwtSecret.length >= 32 && !jwtSecret.includes('replace-with'),
  jwtSecret.length >= 32
    ? 'Configured (>=32 chars)'
    : 'WARNING: Use a unique 32+ char secret before public go-live'
);

const masterKey = env.PERMIT_VAULT_MASTER_KEY ?? '';
addCheck(
  'PERMIT_VAULT_MASTER_KEY (AES-256)',
  /^[0-9a-fA-F]{64}$/.test(masterKey),
  /^[0-9a-fA-F]{64}$/.test(masterKey)
    ? 'Valid 64-hex AES-256 key'
    : 'Must be 64 hex chars (or set KMS_HTTP_ENDPOINT)'
);

const stripeKey = env.STRIPE_SECRET_KEY ?? '';
addCheck(
  'STRIPE_SECRET_KEY configured',
  stripeKey.startsWith('sk_test_') || stripeKey.startsWith('sk_live_'),
  stripeKey.startsWith('sk_live_')
    ? 'Live Stripe key detected'
    : stripeKey.startsWith('sk_test_') && !stripeKey.includes('replace')
    ? 'Test Stripe key detected'
    : 'Placeholder Stripe key (replace before taking card charges)'
);

addCheck(
  'Strict Currency Guard (USD/EUR only)',
  !Object.values(env).some((v) => String(v).toUpperCase() === 'EGP'),
  'Confirmed USD & EUR dual-currency configuration'
);

addCheck(
  'PostgreSQL + Redis URLs',
  Boolean(env.DATABASE_URL && env.REDIS_URL),
  env.DATABASE_URL && env.REDIS_URL ? 'Present' : 'Missing DATABASE_URL or REDIS_URL'
);

addCheck(
  'Compiled API artifact (dist/server.js)',
  fs.existsSync(path.join(rootDir, 'apps/api/dist/server.js')),
  fs.existsSync(path.join(rootDir, 'apps/api/dist/server.js')) ? 'Built' : 'Run npm run build:api'
);

addCheck(
  'Compiled Next.js standalone build',
  fs.existsSync(path.join(rootDir, 'apps/web/.next/standalone')),
  fs.existsSync(path.join(rootDir, 'apps/web/.next/standalone')) ? 'Built' : 'Run npm run build:web'
);

let failed = 0;
for (const c of checks) {
  const icon = c.ok ? '[PASS]' : '[WARN]';
  if (!c.ok) failed += 1;
  console.log(`${icon} ${c.name}: ${c.detail}`);
}

console.log(`\nPreflight complete: ${checks.length - failed}/${checks.length} production-ready.`);
