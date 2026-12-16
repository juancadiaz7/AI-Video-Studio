'use strict';
/**
 * Subtitles (ASS for burning, SRT for platforms).
 *  - phrases: one event per measured phrase, wrapped to maxLines, emphasis words coloured.
 *  - karaoke: word groups with the active word highlighted (needs word timings, i.e. TTS).
 * All user/LLM text is escaped so it cannot inject ASS override tags.
 */
const { createCanvas } = require('@napi-rs/canvas');
const { readJson, writeFileAtomic } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { assHeader, assColor, escapeAss, dialogue, wrapLines, srtEntry } = require('../core/subtitles');

function resolveStyle(project) {
  const c = project.captions, s = c.style ?? {}, pal = project.style.palette ?? {};
  const col = v => { const hex = pal[v] ?? v; return hex; };
  const vertical = project.format.height > project.format.width;
  const font = s.font ?? project.style.font, size = s.size ?? (vertical ? 64 : 48), bold = s.bold ?? true;
  return {
    font, size, bold,
    primary: assColor(col(s.color ?? '#FFFFFF')), secondary: assColor(col(s.highlight ?? '#FFCF00')),
    outlineColour: assColor(col(s.outlineColor ?? '#101010')), back: assColor(col(s.backColor ?? '#000000'), s.backTransparency ?? 0),
    outline: s.outline ?? 2.5, shadow: s.shadow ?? 1, alignment: s.alignment ?? 2,
    marginL: s.marginL ?? 100, marginR: s.marginR ?? 100, marginV: s.marginV ?? (vertical ? 420 : 115),
  };
}

function buildCaptions(project, timeline) {
  const c = project.captions, { width: W, height: H } = project.format;
  const style = resolveStyle(project);
  const ctx = createCanvas(4, 4).getContext('2d'); ctx.font = `${style.bold ? 700 : 400} ${style.size}px ${style.font}`;
  const measure = s => ctx.measureText(s).width, maxWidth = c.maxWidth ?? W - style.marginL - style.marginR;
  const upper = s => (c.uppercase ? s.toLocaleUpperCase(project.language) : s);
  const hl = c.emphasis?.color ?? c.style?.highlight ?? '#FFCF00';
  const highlight = assColor(project.style.palette?.[hl] ?? hl), normal = style.primary;
  const words = (c.emphasis?.words ?? []).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const emphasis = words.length ? new RegExp(`\\b(${words.join('|')})\\b`, 'gi') : null;
  let ass = assHeader(W, H, { Caption: style }), srt = '', index = 1;

  if (c.mode === 'phrases') {
    timeline.phrases.forEach((p, i) => {
      const text = upper(p.text), lines = wrapLines(text, maxWidth, measure);
      if (lines.length > c.maxLines) throw new StudioError('CAPTION_TOO_LONG', `Caption ${i + 1} needs ${lines.length} lines (max ${c.maxLines}): "${p.text}"`, { hint: 'Split the phrase, reduce captions.style.size or raise captions.maxLines.' });
      const start = Math.max(0, p.start - c.leadIn), end = Math.min((timeline.phrases[i + 1]?.start ?? timeline.duration) - c.leadIn, p.end + c.tail);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new StudioError('CAPTION_TIMING', `Invalid subtitle times for phrase ${i + 1}`);
      let marked = lines.map(escapeAss).join('\\N');
      if (emphasis) marked = marked.replace(emphasis, `{\\c${highlight}&}$1{\\c${normal}&}`);
      ass += dialogue(start, end, 'Caption', marked);
      srt += srtEntry(index++, start, end, lines.join('\n'));
    });
  } else if (c.mode === 'dynamic') {
    if (!timeline.words.length) throw new StudioError('CAPTION_NO_WORDS', 'Dynamic captions need measured word timings.');
    const { captionPages, captionLayout } = require('../integrations/givemotion/captions');
    const pages = captionPages(timeline.words, { maxWords: c.groupSize });
    for (const [pi, page] of pages.entries()) {
      const layout = captionLayout(ctx, page.words.map(w => ({ ...w, text: upper(w.text) })), { width: W, height: H, size: style.size, font: style.font, margin: Math.max(style.marginL, style.marginR), y: H - style.marginV });
      page.words.forEach((word, i) => {
        const start = Math.max(0, word.start - 0.045), end = Math.min(page.words[i + 1] ? page.words[i + 1].start - 0.045 : page.end + 0.12, pages[pi + 1] ? pages[pi + 1].start - 0.045 : timeline.duration);
        const content = page.words.map((w, j) => `{\\c${j === i ? highlight : normal}&}${escapeAss(upper(w.text))}`).join(' ');
        if (end > start) ass += dialogue(start, end, 'Caption', `{\\an5\\pos(${W / 2},${layout.y})\\fs${layout.size.toFixed(2)}\\fscx97\\fscy97\\t(0,100,\\fscx100\\fscy100)}${content}`, 2);
      });
      srt += srtEntry(index++, page.start, page.end, page.words.map(w => upper(w.text)).join(' '));
    }
  } else if (c.mode === 'karaoke') {
    if (!timeline.words.length) throw new StudioError('CAPTION_NO_WORDS', 'Karaoke captions need word timings (TTS narration).');
    timeline.scenes.forEach((scene, si) => {
      const sw = timeline.words.filter(w => w.scene === si);
      for (let g = 0; g < sw.length;) {
        // Grow the group while it fits within maxLines and groupSize.
        let n = 1;
        while (n < c.groupSize && g + n < sw.length && wrapLines(sw.slice(g, g + n + 1).map(w => upper(w.text)).join(' '), maxWidth, measure).length <= c.maxLines) n++;
        const group = sw.slice(g, g + n), lines = wrapLines(group.map(w => upper(w.text)).join(' '), maxWidth, measure);
        const breaks = new Set(); let count = 0; for (const l of lines.slice(0, -1)) { count += l.split(' ').length; breaks.add(count); }
        const end = Math.min(scene.end - c.sceneEndMargin, sw[g + n]?.start ?? group.at(-1).end + 0.18);
        group.forEach((w, j) => {
          const text = group.map((x, k) => `${breaks.has(k) ? '\\N' : k ? ' ' : ''}{\\c${k === j ? highlight : normal}&}${escapeAss(upper(x.text))}`).join('');
          const e = j === group.length - 1 ? end : group[j + 1].start;
          if (e > w.start) ass += dialogue(w.start, e, 'Caption', text, 2);
        });
        srt += srtEntry(index++, group[0].start, end, lines.join('\n'));
        g += n;
      }
    });
  }
  return { ass, srt, events: index - 1 };
}

module.exports = {
  id: 'captions.build', version: 2, title: 'Build subtitles',
  description: 'Generates ASS (burned into the video) and SRT (for platform upload) from the timeline.',
  permissions: ['fs:write-work', 'fs:write-output'], cost: 'local',
  deps: ['narration.sync'],
  enabled: project => project.captions.mode !== 'none',
  key: ({ project }) => ({ captions: project.captions, palette: project.style.palette, font: project.style.font, format: project.format, language: project.language }),
  outputs: ({ work, out }) => [work('captions.ass'), out('subtitulos.srt')],
  async run({ project, work, out }) {
    const { ass, srt, events } = buildCaptions(project, readJson(work('timeline.json')));
    writeFileAtomic(work('captions.ass'), ass); writeFileAtomic(out('subtitulos.ass'), ass); writeFileAtomic(out('subtitulos.srt'), srt);
    return { events };
  },
  buildCaptions, resolveStyle,
};
