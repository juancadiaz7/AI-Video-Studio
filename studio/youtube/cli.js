'use strict';
/** `node studio/cli.js youtube auth | status | channel | videos | publish`: the studio's own channel (OAuth). */
const { StudioError } = require('../core/errors');

const USAGE = 'Usage: youtube auth | status [--json] | channel [--json] | videos [--limit=10] [--json] | publish <project|file.mp4> --title="..." [--description="..."] [--tags=a,b] [--category=27] [--privacy=private|unlisted|public] [--language=es] --made-for-kids=yes|no --synthetic=yes|no [--apply] [--force]';
const ALLOWED = {
  auth: [],
  status: ['json'],
  channel: ['json'],
  videos: ['limit', 'json'],
  publish: ['title', 'description', 'tags', 'category', 'privacy', 'language', 'made-for-kids', 'synthetic', 'apply', 'force', 'dry-run', 'json'],
};
const fmt = n => (n === null || n === undefined ? '—' : Number(n).toLocaleString('es-ES'));
const str = v => (typeof v === 'string' ? v : undefined);

async function runYoutubeCommand({ positional, flags, table = rows => console.table(rows), log = m => console.log(m) }) {
  const sub = positional[1];
  if (!ALLOWED[sub]) throw new StudioError('CLI_USAGE', USAGE);
  for (const f of Object.keys(flags)) if (!ALLOWED[sub].includes(f)) throw new StudioError('CLI_USAGE', `--${f} is not valid for "youtube ${sub}". ${USAGE}`);
  if (positional.length > (sub === 'publish' ? 3 : 2)) throw new StudioError('CLI_USAGE', USAGE);
  const auth = require('./auth'), api = require('./api');
  const out = v => log(JSON.stringify(v, null, 2));

  if (sub === 'status') {
    const st = { ...auth.authStatus(), expectedChannelId: safeExpected(api), lastVerification: api.readState().channel ?? null };
    if (flags.json) { out(st); return st; }
    log(`Cliente OAuth: ${st.client} · token: ${st.token} · refresh token: ${st.refreshToken ? 'sí' : 'no'}${st.revokedAt ? ` · REVOCADO el ${st.revokedAt}` : ''}`);
    log(`Autorizado: ${st.authorised ? 'sí' : 'no'}${st.accessTokenExpiresAt ? ` · access token hasta ${st.accessTokenExpiresAt} (se renueva solo)` : ''}`);
    if (st.missingScopes.length && st.token === 'ok') log(`Permisos que faltan: ${st.missingScopes.join(', ')}`);
    const v = st.lastVerification;
    log(v ? `Último canal verificado: ${v.title} (${v.id}) el ${v.verifiedAt} · ${v.matches ? 'coincide' : 'NO coincide: publicación bloqueada'}` : `Canal esperado ${st.expectedChannelId ?? '(sin configurar)'}: aún sin verificar (youtube channel).`);
    if (!st.authorised) process.exitCode = 1;
    return st;
  }

  if (sub === 'auth') {
    const res = await auth.authorize({ log });
    log(`✓ Autorización guardada en .secrets/youtube-oauth-token.json (${res.scopes.length} permisos).`);
    const channel = await api.verifyChannel(auth.getAuth());
    log(`✓ Canal verificado: ${channel.title} (${channel.id}). Publicación permitida.`);
    return channel;
  }

  const authorised = sub === 'publish' && !flags.apply ? undefined : auth.getAuth();
  if (sub === 'channel') {
    let channel, mismatch;
    try { channel = await api.verifyChannel(authorised); } catch (e) {
      if (e.code !== 'YOUTUBE_CHANNEL_MISMATCH') throw e;
      channel = e.details.channel; mismatch = e;
    }
    if (flags.json) out({ ...channel, expectedChannelId: api.expectedChannelId(), matches: !mismatch });
    else {
      table([{ id: channel.id, nombre: channel.title, suscriptores: channel.subscribersHidden ? 'ocultos' : fmt(channel.subscribers), visualizaciones: fmt(channel.views), videos: fmt(channel.videos) }]);
      if (!mismatch) log(`✓ Coincide con el canal configurado (${channel.id}). Publicación permitida.`);
    }
    if (mismatch) throw mismatch;
    return channel;
  }

  if (sub === 'videos') {
    const limit = flags.limit === undefined ? 10 : Number(flags.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new StudioError('CLI_USAGE', '--limit must be an integer between 1 and 500.');
    const { channel, videos } = await api.listVideos(authorised, { limit });
    if (flags.json) return out({ channel: { id: channel.id, title: channel.title }, videos });
    if (!videos.length) log(`${channel.title} no tiene vídeos todavía.`);
    else table(videos.map(v => ({ id: v.id, titulo: v.title.slice(0, 50), publicado: v.publishedAt?.slice(0, 10) ?? '—', visibilidad: v.privacy, estado: v.uploadStatus, vistas: fmt(v.views) })));
    return videos;
  }

  // publish
  if (flags.apply && flags['dry-run']) throw new StudioError('CLI_USAGE', 'Use either --dry-run or --apply, not both.');
  const { publish } = require('./publish');
  const res = await publish({
    ref: positional[2],
    metadata: { title: str(flags.title), description: str(flags.description), tags: str(flags.tags), category: str(flags.category), privacy: str(flags.privacy), language: str(flags.language), madeForKids: str(flags['made-for-kids']), synthetic: str(flags.synthetic) },
    apply: Boolean(flags.apply), force: Boolean(flags.force), auth: authorised, log,
  });
  if (flags.json) return out(res);
  if (res.alreadyPublished) log(`Este MP4 ya está publicado en ${res.url} (${res.privacy}). Usa --force para subirlo de nuevo.`);
  else if (res.dryRun) { out(res); log('\nSimulación: no se ha subido nada. Añade --apply para publicar.'); }
  else log(`\n✓ Publicado: ${res.url} (${res.privacy}) · registro: .studio/youtube/publications/ ${res.project ? `y output/${res.project}/publicacion.json` : ''}`);
  return res;
}

function safeExpected(api) { try { return api.expectedChannelId(); } catch { return null; } }

module.exports = { runYoutubeCommand, USAGE };
