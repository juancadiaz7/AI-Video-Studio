'use strict';
/**
 * OAuth 2.0 for the YouTube channel (installed "Desktop app" client).
 *
 * - Authorisation in the local browser with a loopback redirect on 127.0.0.1 and a random port (no OOB flow).
 * - PKCE (S256) and a random `state` checked in constant time.
 * - access_type=offline + prompt=consent, so Google returns a refresh token.
 * - Tokens live in .secrets/youtube-oauth-token.json (ignored by Git), written atomically. When Google refreshes
 *   the access token without sending a new refresh token, the stored one is kept.
 * - invalid_grant (revoked or expired refresh token) marks the token file and asks for `youtube auth` again.
 *
 * Nothing in this module prints tokens, the client secret or the authorisation code.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { OAuth2Client, CodeChallengeMethod } = require('google-auth-library');
const { ROOT, readJson, writeJson, ensureDir } = require('../core/fsx');
const { StudioError } = require('../core/errors');

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
];
const AUTH_HINT = 'Run: node studio/cli.js youtube auth';

const secretsDir = () => path.resolve(process.env.STUDIO_SECRETS_DIR || path.join(ROOT, '.secrets'));
const clientFile = () => path.join(secretsDir(), 'youtube-oauth-client.json');
const tokenFile = () => path.join(secretsDir(), 'youtube-oauth-token.json');

function loadClientConfig() {
  const file = clientFile();
  if (!fs.existsSync(file)) throw new StudioError('YOUTUBE_CLIENT_MISSING', 'OAuth client file .secrets/youtube-oauth-client.json not found.', { hint: 'Download the "Desktop app" OAuth client JSON from Google Cloud Console into .secrets/youtube-oauth-client.json.' });
  let doc;
  try { doc = readJson(file); } catch { throw new StudioError('YOUTUBE_CLIENT_INVALID', 'The OAuth client file is not valid JSON.'); }
  const c = doc.installed;
  if (!c || typeof c.client_id !== 'string' || typeof c.client_secret !== 'string') {
    throw new StudioError('YOUTUBE_CLIENT_INVALID', doc.web ? 'The OAuth client is of type "Web application"; a "Desktop app" client is required.' : 'The OAuth client file has no "installed" client_id/client_secret.', { hint: 'Create an OAuth client of type "Desktop app" in Google Cloud Console.' });
  }
  return { clientId: c.client_id, clientSecret: c.client_secret, projectId: c.project_id };
}

function readTokenDoc() {
  const file = tokenFile();
  if (!fs.existsSync(file)) return null;
  try { return readJson(file); } catch { throw new StudioError('YOUTUBE_TOKEN_INVALID', 'The token file .secrets/youtube-oauth-token.json is corrupt.', { hint: AUTH_HINT }); }
}

function writeTokenDoc(doc) {
  ensureDir(secretsDir());
  writeJson(tokenFile(), doc);
  try { fs.chmodSync(tokenFile(), 0o600); } catch { /* not supported everywhere (Windows uses ACLs) */ }
}

/** Merges new credentials into the stored ones; an absent refresh token never erases the existing one. */
function saveCredentials(tokens, { fresh = false } = {}) {
  const prev = fresh ? null : readTokenDoc();
  const clean = Object.fromEntries(Object.entries(tokens || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const credentials = { ...(prev?.credentials || {}), ...clean };
  const now = new Date().toISOString();
  const doc = { version: 1, obtainedAt: prev?.obtainedAt ?? now, updatedAt: now, credentials };
  writeTokenDoc(doc);
  return doc;
}

function markRevoked(reason) {
  const doc = readTokenDoc();
  if (doc) writeTokenDoc({ ...doc, revokedAt: new Date().toISOString(), revokedReason: reason });
}

const grantedScopes = credentials => String(credentials?.scope || '').split(/\s+/).filter(Boolean);

function makeClient(cfg, { redirectUri, fetchImpl } = {}) {
  return new OAuth2Client({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri, ...(fetchImpl ? { transporterOptions: { fetchImplementation: fetchImpl } } : {}) });
}

/** Opens the URL in the default browser without a shell (no quoting problems with '&' on Windows). */
function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  return new Promise(resolve => {
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.once('error', () => resolve(false));
      child.once('spawn', () => { child.unref(); resolve(true); });
    } catch { resolve(false); }
  });
}

const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:sans-serif;margin:3em"><h2>${title}</h2><p>${text}</p></body>`;
const sameState = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Waits for Google's redirect on the loopback server and resolves with the authorisation code. */
function waitForCallback(server, { state, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new StudioError('YOUTUBE_AUTH_TIMEOUT', `No authorisation received within ${Math.round(timeoutMs / 1000)} s.`, { hint: AUTH_HINT, retryable: true })), timeoutMs);
    const done = (fn, value) => { clearTimeout(timer); fn(value); };
    server.on('request', (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') { res.writeHead(404).end(); return; }
      const q = url.searchParams;
      const reply = (status, title, text) => res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }).end(page(title, text));
      if (!q.has('state') || !sameState(q.get('state'), state)) {
        reply(400, 'Solicitud rechazada', 'El parámetro state no coincide. Vuelve a ejecutar «youtube auth».');
        return done(reject, new StudioError('YOUTUBE_AUTH_STATE', 'The OAuth callback had a missing or wrong state parameter; the authorisation was discarded.', { hint: AUTH_HINT }));
      }
      if (q.has('error')) {
        const code = q.get('error');
        reply(200, 'Autorización cancelada', 'Puedes cerrar esta ventana.');
        return done(reject, new StudioError(code === 'access_denied' ? 'YOUTUBE_AUTH_DENIED' : 'YOUTUBE_AUTH_FAILED', `Google returned "${code}" instead of an authorisation code.`, { hint: AUTH_HINT }));
      }
      if (!q.get('code')) { reply(400, 'Solicitud incompleta', 'Falta el código de autorización.'); return; }
      reply(200, 'AI Video Studio autorizado', 'Ya puedes cerrar esta ventana y volver a la terminal.');
      done(resolve, q.get('code'));
    });
  });
}

/**
 * Interactive authorisation. `open` and `fetchImpl` are injectable for tests.
 * @returns {Promise<{scopes:string[], expiresAt:string|null}>}
 */
async function authorize({ log = () => {}, open = openBrowser, fetchImpl, timeoutMs = 5 * 60 * 1000 } = {}) {
  const cfg = loadClientConfig();
  const server = http.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const redirectUri = `http://127.0.0.1:${server.address().port}`;
    const client = makeClient(cfg, { redirectUri, fetchImpl });
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
    const state = crypto.randomBytes(32).toString('base64url');
    const url = client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: SCOPES, state, code_challenge_method: CodeChallengeMethod.S256, code_challenge: codeChallenge });
    const code = waitForCallback(server, { state, timeoutMs });
    code.catch(() => {});
    if (await open(url)) log('Se ha abierto el navegador: inicia sesión con la cuenta del canal y acepta los permisos…');
    // The URL only carries the public client id, the PKCE challenge and the state; never the secret.
    else log(`No se pudo abrir el navegador. Abre esta dirección manualmente:\n${url}`);
    const authCode = await code;
    const { tokens } = await client.getToken({ code: authCode, codeVerifier, redirect_uri: redirectUri }).catch(e => {
      throw new StudioError('YOUTUBE_AUTH_FAILED', `The authorisation code could not be exchanged (${e?.response?.data?.error || e?.code || 'error'}).`, { hint: AUTH_HINT, retryable: true });
    });
    const missing = SCOPES.filter(s => !grantedScopes(tokens).includes(s));
    if (missing.length) throw new StudioError('YOUTUBE_SCOPES_MISSING', `Google did not grant: ${missing.join(', ')}.`, { hint: 'Run "youtube auth" again and tick every permission on the consent screen.' });
    if (!tokens.refresh_token && !readTokenDoc()?.credentials?.refresh_token) throw new StudioError('YOUTUBE_NO_REFRESH_TOKEN', 'Google did not return a refresh token.', { hint: 'Remove the app at https://myaccount.google.com/permissions and run "youtube auth" again.' });
    // A new refresh token replaces everything; otherwise the stored one is kept.
    const doc = saveCredentials(tokens, { fresh: Boolean(tokens.refresh_token) });
    return { scopes: grantedScopes(doc.credentials), expiresAt: doc.credentials.expiry_date ? new Date(doc.credentials.expiry_date).toISOString() : null };
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}

const isInvalidGrant = e => e?.message === 'invalid_grant' || e?.response?.data?.error === 'invalid_grant';

/**
 * Authorised access for API calls: `token()` returns a valid access token (refreshed automatically and persisted),
 * `invalidate()` forces a refresh after a 401.
 */
function getAuth({ fetchImpl } = {}) {
  const cfg = loadClientConfig();
  const doc = readTokenDoc();
  if (!doc?.credentials?.refresh_token) throw new StudioError('YOUTUBE_NOT_AUTHORISED', 'YouTube is not authorised on this machine.', { hint: AUTH_HINT });
  if (doc.revokedAt) throw new StudioError('YOUTUBE_AUTH_REVOKED', 'The stored YouTube authorisation was revoked or has expired.', { hint: AUTH_HINT });
  const client = makeClient(cfg, { fetchImpl });
  client.setCredentials(doc.credentials);
  client.on('tokens', tokens => saveCredentials(tokens));
  return {
    async token() {
      try {
        const { token } = await client.getAccessToken();
        if (!token) throw new Error('empty access token');
        return token;
      } catch (e) {
        if (isInvalidGrant(e)) {
          markRevoked('invalid_grant');
          throw new StudioError('YOUTUBE_AUTH_REVOKED', 'Google rejected the refresh token (invalid_grant): access was revoked or the token expired.', { hint: `${AUTH_HINT}. If the OAuth consent screen is in "Testing" mode, refresh tokens expire after 7 days; publishing the app avoids it.` });
        }
        // The cause is not attached: the token request carries the refresh token and the client secret.
        throw new StudioError('YOUTUBE_AUTH_REFRESH', `The access token could not be refreshed (${e?.response?.status || e?.code || 'network error'}).`, { retryable: true });
      }
    },
    invalidate() { client.setCredentials({ ...client.credentials, access_token: null, expiry_date: 0 }); },
  };
}

/** Offline, non-sensitive summary of the authorisation state. */
function authStatus() {
  let client = 'ok';
  try { loadClientConfig(); } catch (e) { client = e.code === 'YOUTUBE_CLIENT_MISSING' ? 'missing' : 'invalid'; }
  let doc = null, token = 'missing';
  try { doc = readTokenDoc(); if (doc) token = 'ok'; } catch { token = 'invalid'; }
  const c = doc?.credentials || {};
  const scopes = grantedScopes(c);
  return {
    client,
    token,
    authorised: client === 'ok' && Boolean(c.refresh_token) && !doc?.revokedAt,
    refreshToken: Boolean(c.refresh_token),
    accessTokenExpiresAt: c.expiry_date ? new Date(c.expiry_date).toISOString() : null,
    obtainedAt: doc?.obtainedAt ?? null,
    revokedAt: doc?.revokedAt ?? null,
    scopes,
    missingScopes: SCOPES.filter(s => !scopes.includes(s)),
  };
}

module.exports = { SCOPES, authorize, getAuth, authStatus, loadClientConfig, saveCredentials, readTokenDoc, openBrowser, secretsDir, tokenFile };
