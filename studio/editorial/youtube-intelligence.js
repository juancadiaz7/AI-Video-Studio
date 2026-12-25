"use strict";
const path = require("path");
const { ROOT, readJson, hashValue } = require("../core/fsx");

const HOOKS_FILE = path.join(
  ROOT,
  "editorial",
  "vendor",
  "youtube-agent-skill",
  "skills",
  "yt-script",
  "hooks.json",
);
const FILLER = new Set([
  "basically",
  "actually",
  "literally",
  "just",
  "really",
  "very",
  "so",
  "kind",
  "sort",
  "like",
  "guys",
  "hey",
  "welcome",
  "today",
  "video",
  "subscribe",
  "channel",
  "pues",
  "bueno",
  "literalmente",
  "realmente",
  "solo",
  "muy",
  "hoy",
  "canal",
]);
const VAGUE = new Set([
  "amazing",
  "incredible",
  "insane",
  "crazy",
  "huge",
  "massive",
  "game",
  "changer",
  "secret",
  "powerful",
  "ultimate",
  "best",
  "revolutionary",
  "mind",
  "blowing",
  "unbelievable",
  "increíble",
  "increibles",
  "impactante",
  "brutal",
  "secreto",
  "secreta",
  "mejor",
  "increíblemente",
]);
const STOP = new Set([
  "the",
  "a",
  "an",
  "of",
  "for",
  "to",
  "in",
  "on",
  "and",
  "or",
  "is",
  "are",
  "with",
  "your",
  "you",
  "my",
  "i",
  "this",
  "that",
  "it",
  "how",
  "what",
  "why",
  "el",
  "la",
  "los",
  "las",
  "de",
  "del",
  "para",
  "por",
  "en",
  "y",
  "o",
  "es",
  "con",
  "tu",
  "tus",
  "un",
  "una",
  "que",
  "como",
  "qué",
  "porqué",
]);
const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const words = (value) => normalize(value).match(/[\p{L}\d'%$.]+/gu) ?? [];
const clamp = (value) => Math.max(0, Math.min(100, Math.round(value)));

function scoreHook(text) {
  const raw = String(text ?? "").trim(),
    w = words(raw);
  const concrete = (
    raw.match(
      /\b\d[\d,.]*\s?(%|k|m|x|s|h|segundos?|minutos?|horas?|dias?|semanas?|meses?|años?)?\b/giu,
    ) ?? []
  ).length;
  const filler = w.filter((x) => FILLER.has(x)).length,
    vague = w.filter((x) => VAGUE.has(x)).length;
  const names = raw
    .split(/\s+/)
    .slice(1)
    .filter((x) => /^\p{Lu}/u.test(x)).length;
  const you = (
    normalize(raw).match(
      /\b(you|your|you're|yourself|tu|tú|tus|te|usted|ustedes)\b/gu,
    ) ?? []
  ).length;
  const firstSix = words(raw)
    .slice(0, 6)
    .some((x) => ["you", "your", "tu", "tus", "te", "usted"].includes(x));
  const stakes = (
    normalize(raw).match(
      /\b(lose|lost|wasting|waste|quit|fail|broke|cost|risk|before|stop|never|die|dead|perder|pierdes|pierde|riesgo|antes|dejar|fallar|cuesta|muerte|morir)\b/gu,
    ) ?? []
  ).length;
  const curiosity = (
    normalize(raw).match(
      /\b(why|how|what|which|until|before|but|nobody|almost|except|reason|actually|por qué|cómo|qué|cuál|hasta|antes|pero|nadie|casi|excepto|razón|realmente)\b/gu,
    ) ?? []
  ).length;
  const properties = {
    SPECIFICITY: clamp(
      34 + concrete * 22 - vague * 16 - filler * 5 + Math.min(18, 6 * names),
    ),
    ADDRESS: clamp(26 + you * 20 + (firstSix ? 30 : 0)),
    STAKES: clamp(22 + stakes * 26 + (concrete ? 14 : 0)),
    CURIOSITY: clamp(
      24 +
        curiosity * 17 +
        (/[?¿]\s*$/u.test(raw) ? 18 : 0) -
        (/\b(because|so that|which means|porque|así que|lo que significa)\b/iu.test(
          raw,
        )
          ? 18
          : 0),
    ),
    BREVITY:
      w.length === 0
        ? 0
        : w.length >= 9 && w.length <= 24
          ? 100
          : w.length < 9
            ? Math.max(30, 100 - (9 - w.length) * 11)
            : Math.max(10, 100 - (w.length - 24) * 7),
  };
  const vals = Object.values(properties);
  const hooks = readJson(HOOKS_FILE).hooks;
  const formula = hooks
    .map((h) => ({
      name: h.name,
      matched: h.match.filter((pattern) => {
        try {
          return new RegExp(pattern, "iu").test(raw);
        } catch {
          return false;
        }
      }).length,
    }))
    .sort((a, b) => b.matched - a.matched)[0];
  const verdict = clamp(
    0.6 * (vals.reduce((sum, n) => sum + n, 0) / vals.length) +
      0.4 * Math.min(...vals),
  );
  return {
    text: raw,
    properties,
    score: verdict,
    band: verdict >= 72 ? "strong" : verdict >= 55 ? "workable" : "weak",
    formula: formula?.matched ? formula.name : "Unclassified",
    caveat:
      "Adaptación heurística del paquete MIT; no predice resultados, visualizaciones ni retención.",
  };
}

function lintTitle(title, thumbnailText = "") {
  const value = String(title ?? "").trim(),
    n = value.length,
    issues = [],
    good = [];
  if (n > 100) issues.push("supera 100 caracteres");
  else if (n > 60) issues.push("puede truncarse en búsqueda de escritorio");
  else good.push("cabe en el límite orientativo de 60 caracteres");
  if (n > 40)
    issues.push(
      `en móvil puede mostrarse solo «${value.slice(0, 40).replace(/\s+\S*$/, "")}…»`,
    );
  const caps = value
    .split(/\s+/)
    .filter((w) => w.length > 2 && w === w.toLocaleUpperCase("es"));
  if (caps.length > 2) issues.push("más de dos palabras en mayúsculas");
  const vague = words(value).filter((w) => VAGUE.has(w));
  if (vague.length)
    issues.push(`términos vagos: ${[...new Set(vague)].join(", ")}`);
  const numbers = value.match(/\d[\d,.]*%?/gu) ?? [];
  if (numbers.length) good.push("incluye una cifra concreta");
  else
    issues.push(
      "no incluye cifra, fecha o nombre propio (sugerencia, no requisito)",
    );
  if (value.endsWith("?") || value.startsWith("¿"))
    good.push("plantea una pregunta");
  if (
    !words(value)
      .slice(0, 3)
      .some((w) => !STOP.has(w))
  )
    issues.push("el tema no aparece pronto");
  if (thumbnailText) {
    const shared = [
      ...new Set(
        words(value).filter(
          (w) => !STOP.has(w) && words(thumbnailText).includes(w),
        ),
      ),
    ];
    if (shared.length)
      issues.push(
        `la miniatura repite palabras del título: ${shared.join(", ")}`,
      );
    else good.push("título y miniatura aportan palabras distintas");
    if (words(thumbnailText).length > 4)
      issues.push("la miniatura supera cuatro palabras");
  }
  return {
    title: value,
    thumbnailText,
    score: clamp(100 - issues.length * 14 + good.length * 4),
    issues,
    good,
    caveat: "Heurística de legibilidad y complementariedad; no predice CTR.",
  };
}

function parseRetentionCsv(csv, { duration } = {}) {
  const rows = [];
  for (const line of String(csv ?? "").replace(/^\uFEFF/u, "").split(/\r?\n/u)) {
    const cells = [];
    let cell = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"' && line[i + 1] === '"' && quoted) {
        cell += '"';
        i++;
      } else if (line[i] === '"') quoted = !quoted;
      else if (line[i] === "," && !quoted) {
        cells.push(cell);
        cell = "";
      } else cell += line[i];
    }
    cells.push(cell);
    const values = cells.map((value) => {
      const clean = value.trim().replace(/[% ,]/gu, "");
      return clean && Number.isFinite(Number(clean)) ? Number(clean) : null;
    }).filter((value) => value !== null);
    if (values.length >= 2) rows.push([values[0], values[1]]);
  }
  if (rows.length < 8 || rows.some(([x, y], i) => !Number.isFinite(x) || !Number.isFinite(y) || y < 0 || y > 100 || i && x <= rows[i - 1][0])) {
    const { StudioError } = require("../core/errors");
    throw new StudioError("YOUTUBE_RETENTION_INVALID", "Retention CSV must contain at least eight ordered numeric position/percentage rows.");
  }
  const percentAxis = Math.max(...rows.map(([x]) => x)) <= 100.5;
  const start = rows[0][1] || 100, cutoff = percentAxis ? (Number.isFinite(duration) && duration > 0 ? 30 / duration * 100 : 10) : 30;
  const hookEnd = Math.min(...rows.filter(([x]) => x <= cutoff).map(([, y]) => y), start);
  const drops = rows.slice(1).map((row, i) => {
    const [from, previous] = rows[i], [to, current] = row, delta = previous - current;
    return { rate: delta / (to - from || 1), from, to, lost: delta };
  }).sort((a, b) => b.rate - a.rate);
  const cliffs = drops.filter((drop) => drop.lost > 0.8).slice(0, 5).map((drop) => ({
    from: +drop.from.toFixed(2), to: +drop.to.toFixed(2), lost: +drop.lost.toFixed(2),
    atSeconds: !percentAxis ? +drop.from.toFixed(1) : Number.isFinite(duration) && duration > 0 ? +(drop.from * duration / 100).toFixed(1) : null,
  }));
  const middle = drops.filter((drop) => drop.from > cutoff);
  return {
    status: "measured-user-data", source: "user-provided-retention-export", points: rows.length, startPercent: start,
    hookLeakPercent: +(start - hookEnd).toFixed(2), endPercent: rows.at(-1)[1], cliffs,
    slidePerUnit: +(middle.length ? middle.reduce((sum, drop) => sum + drop.rate, 0) / middle.length : 0).toFixed(3),
  };
}

function analyzeChannelData(data) {
  if (!data || !Array.isArray(data.videos) || !data.videos.length || data.videos.length > 100 || data.videos.some((video) =>
    !video || typeof video.title !== "string" || !video.title.trim() || typeof video.thumbnailText !== "string" ||
    ["views", "impressions", "ctr"].some((key) => video[key] !== undefined && (!Number.isFinite(video[key]) || video[key] < 0))
  )) {
    const { StudioError } = require("../core/errors");
    throw new StudioError("YOUTUBE_CHANNEL_DATA_INVALID", "Channel data needs 1-100 videos with title, thumbnailText and optional non-negative numeric views, impressions and ctr.");
  }
  return {
    status: "reviewed-user-data",
    videoCount: data.videos.length,
    videos: data.videos.slice(0, 10).map((video) => ({
      title: lintTitle(video.title, video.thumbnailText),
      ...(video.views !== undefined ? { views: video.views } : {}),
      ...(video.impressions !== undefined ? { impressions: video.impressions } : {}),
      ...(video.ctr !== undefined ? { ctr: video.ctr } : {}),
    })),
    source: "user-provided-channel-export",
  };
}

function analyzeYoutubePackage(document, packageData, analytics = {}) {
  const first15SecondsApprox = words(document.narration).slice(0, 24).join(" ");
  const titles = packageData.titles.map((title) =>
    lintTitle(title, packageData.thumbnailText),
  );
  return {
    ...packageData,
    hookScore: scoreHook(first15SecondsApprox),
    titleChecks: titles,
    evidence: {
      hook: "heuristic-not-predictive",
      titleAndThumbnail: "readability-check-not-ctr-prediction",
      audienceAnalysis: analytics.channel ? "user-provided-channel-data" : "narrative-hypothesis-only",
      retention: analytics.retention ?? {
        status: "not-provided",
        reason: "No se aportó una exportación real de retención.",
      },
      channelAudit: analytics.channel ?? {
        status: "not-performed",
        reason: "No se aportaron datos ni historial del canal.",
      },
      observedMetrics: analytics.channel ? analytics.channel.videos.flatMap((video) =>
        ["views", "impressions", "ctr"].filter((key) => video[key] !== undefined).map((key) => ({
          videoTitle: video.title.title, metric: key, value: video[key], source: "user-provided-channel-export",
        })),
      ) : [],
    },
  };
}

const IMPLEMENTATION_HASH = hashValue({ scoreHook: scoreHook.toString(), lintTitle: lintTitle.toString(), parseRetentionCsv: parseRetentionCsv.toString(), analyzeChannelData: analyzeChannelData.toString(), analyzeYoutubePackage: analyzeYoutubePackage.toString() });
module.exports = { scoreHook, lintTitle, parseRetentionCsv, analyzeChannelData, analyzeYoutubePackage, IMPLEMENTATION_HASH };
