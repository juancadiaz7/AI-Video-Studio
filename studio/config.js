'use strict';
/** Studio-wide configuration (studio.config.json at the repository root). Secrets never live here: use .env. */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./core/fsx');

const DEFAULTS = {
  currency: 'EUR',
  budget: { monthlyMaxEur: 100, perRunMaxEur: 5, requireAllowSpend: true },
  pricing: {},
  store: { driver: 'local', timeoutMs: 15000, retries: 3, retryDelayMs: 500 },
  retries: { attempts: 3, delayMs: 1500 },
};

/** Loads .env without overriding variables already set. Never echoes file content. */
function loadDotenv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file) || typeof process.loadEnvFile !== 'function') return;
  try { process.loadEnvFile(file); } catch { throw new Error('Could not parse .env (check its KEY=value syntax).'); }
}

let cached;
function loadConfig() {
  if (cached) return cached;
  loadDotenv();
  const file = path.join(ROOT, 'studio.config.json');
  const user = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  cached = { ...DEFAULTS, ...user, budget: { ...DEFAULTS.budget, ...user.budget }, store: { ...DEFAULTS.store, ...user.store }, retries: { ...DEFAULTS.retries, ...user.retries } };
  if (process.env.STUDIO_STORE_DRIVER) cached.store.driver = process.env.STUDIO_STORE_DRIVER;
  return cached;
}

/** Identifies this machine in the cost ledger (audit of who spent what). */
const executorId = () => process.env.STUDIO_EXECUTOR_ID || require('os').hostname();

module.exports = { loadConfig, executorId, DEFAULTS };
