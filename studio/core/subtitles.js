'use strict';

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** ASS timestamp H:MM:SS.cc (centiseconds truncated from rounded milliseconds). */
function assTime(t) {
  const ms = Math.round(t * 1000);
  return `${Math.floor(ms / 3600000)}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(Math.floor(ms % 1000 / 10))}`;
}
/** SRT timestamp HH:MM:SS,mmm. */
function srtTime(t) {
  const ms = Math.round(t * 1000);
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/**
 * Neutralises ASS override syntax in user/LLM-provided text so it cannot inject
 * styling tags: braces become look-alike brackets, backslashes cannot start an
 * escape, and line breaks become explicit \N breaks.
 */
function escapeAss(text) {
  return String(text)
    .replace(/\\/g, '\u29F5')
    .replace(/\{/g, '\u2774').replace(/\}/g, '\u2775')
    .replace(/\r?\n/g, '\\N');
}

/** '#RRGGBB' (+ alpha 0..1 transparency) -> ASS &HAABBGGRR. */
function assColor(hex, transparency = 0) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`Invalid colour ${hex}`);
  const a = Math.round(transparency * 255).toString(16).padStart(2, '0');
  return `&H${a}${m[3]}${m[2]}${m[1]}`.toUpperCase();
}

const STYLE_FIELDS = 'Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';

function styleLine(name, s) {
  return `Style: ${[name, s.font, s.size, s.primary, s.secondary, s.outlineColour, s.back, s.bold ? -1 : 0, s.italic ? -1 : 0, 0, 0, 100, 100, s.spacing ?? 0, 0, s.borderStyle ?? 1, s.outline ?? 0, s.shadow ?? 0, s.alignment ?? 2, s.marginL ?? 0, s.marginR ?? 0, s.marginV ?? 0, 1].join(',')}`;
}

function assHeader(width, height, styles) {
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: ${STYLE_FIELDS}\n${Object.entries(styles).map(([n, s]) => styleLine(n, s)).join('\n')}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
}
const dialogue = (start, end, style, text, layer = 0) => `Dialogue: ${layer},${assTime(start)},${assTime(end)},${style},,0,0,0,,${text}\n`;

/** Greedy word wrap using a measuring function (canvas measureText). */
function wrapLines(text, maxWidth, measure) {
  const lines = [''];
  for (const word of String(text).trim().split(/\s+/)) {
    const last = lines.length - 1, trial = lines[last] ? `${lines[last]} ${word}` : word;
    if (measure(trial) > maxWidth && lines[last]) lines.push(word); else lines[last] = trial;
  }
  return lines;
}

const srtEntry = (index, start, end, text) => `${index}\n${srtTime(start)} --> ${srtTime(end)}\n${text}\n\n`;

module.exports = { assTime, srtTime, escapeAss, assColor, assHeader, styleLine, dialogue, wrapLines, srtEntry };
