'use strict';
/** Studio-wide configuration (studio.config.json at the repository root). Secrets never live here: use .env. */
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./core/fsx');

const DEFAULTS = {
  currency: 'EUR',
  budget: { monthlyMaxEur: 100, perRunMaxEur: 5, requireAllowSpend: true },
  pricing: {},
  store: { driver: 'local' },
  retries: { attempts: 3, delayMs: 1500 },
};

let cached;
function loadConfig() {
  if (cached) return cached;
  const file = path.join(ROOT, 'studio.config.json');
  const user = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  cached = { ...DEFAULTS, ...user, budget: { ...DEFAULTS.budget, ...user.budget }, store: { ...DEFAULTS.store, ...user.store }, retries: { ...DEFAULTS.retries, ...user.retries } };
  return cached;
}

module.exports = { loadConfig, DEFAULTS };
