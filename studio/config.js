"use strict";

/**
 * Studio-wide configuration.
 * Public: studio.config.json
 * Private: studio.config.local.json (git-ignored)
 * Secrets: .env
 */
const fs = require("fs");
const path = require("path");
const { ROOT } = require("./core/fsx");

const DEFAULTS = {
  currency: "EUR",
  budget: {
    monthlyMaxEur: 100,
    perRunMaxEur: 5,
    requireAllowSpend: true,
  },
  pricing: {},
  store: {
    driver: "local",
    timeoutMs: 15000,
    retries: 3,
    retryDelayMs: 500,
  },
  retries: {
    attempts: 3,
    delayMs: 1500,
  },
};

/** Loads .env without overriding existing variables. */
function loadDotenv() {
  const file = path.join(ROOT, ".env");

  if (!fs.existsSync(file) || typeof process.loadEnvFile !== "function") return;

  try {
    process.loadEnvFile(file);
  } catch {
    throw new Error("Could not parse .env (check its KEY=value syntax).");
  }
}

/** Loads an optional JSON configuration file. */
function readConfig(filename) {
  const file = path.join(ROOT, filename);

  if (!fs.existsSync(file)) return {};

  try {
    const config = JSON.parse(
      fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""),
    );

    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Invalid configuration");
    }

    return config;
  } catch {
    throw new Error(`Could not parse ${filename}.`);
  }
}

/** Merges configuration objects recursively. */
function mergeConfig(base, override) {
  const result = { ...base };

  for (const [key, value] of Object.entries(override)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) continue;

    const previous = Object.hasOwn(result, key) ? result[key] : undefined;

    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = mergeConfig(
        previous && typeof previous === "object" && !Array.isArray(previous)
          ? previous
          : {},
        value,
      );
    } else {
      result[key] = value;
    }
  }

  return result;
}

let cached;

function loadConfig() {
  if (cached) return cached;

  loadDotenv();

  const publicConfig = readConfig("studio.config.json");
  const localConfig = readConfig("studio.config.local.json");

  cached = mergeConfig(mergeConfig(DEFAULTS, publicConfig), localConfig);

  if (process.env.STUDIO_STORE_DRIVER) {
    cached.store.driver = process.env.STUDIO_STORE_DRIVER;
  }

  return cached;
}

/** Identifies this machine in the cost ledger. */
const executorId = () =>
  process.env.STUDIO_EXECUTOR_ID || require("os").hostname();

module.exports = { loadConfig, executorId, DEFAULTS };
