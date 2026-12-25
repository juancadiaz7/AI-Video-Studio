'use strict';
const { StudioError } = require('../core/errors');
const { hashValue } = require('../core/fsx');

const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/u;
const episodeHeading = /^(?:episodio|episode|parte)\s+(\d+)\b(?:\s*[:—-]\s*(.*))?/iu;
const isNarration = title => /\b(narraci[oó]n|guion)\b/iu.test(title);
const isApprovedNarration = title => /\b(aprobad[oa]|definitiv[oa]|final|texto para voz)\b/iu.test(title);
const isInstruction = title => /\b(direcci[oó]n|visual|instrucciones|creativ[oa]|puesta en escena|ajustes generales|escenas|lista de activos)\b/iu.test(title);

function stripMarkup(lines) {
  return lines.map(line => line
    .replace(/^\s*>\s?/u, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '')
    .replace(/\\([[\]])/gu, '$1')
    .replace(/&#91;/giu, '[').replace(/&#93;/giu, ']')
    .replace(/\[(?:pausa|silencio|voz|susurr[a-z]*|tono|instrucci[oó]n)[^\]]*\]/giu, ' ')
    .replace(/[*_`]/gu, '')
    .trim())
    .filter(Boolean)
    .filter(line => !/^\|?[\s:|-]+\|?$/u.test(line))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function narrationFromLines(lines) {
  const cues = [], spoken = [];
  let wordCount = 0;
  const append = (value, { first = false, last = false } = {}) => {
    let text = value.trim();
    if (first) text = text.replace(/^[«“"]\s*/u, '');
    if (last) text = text.replace(/\s*[»”"]$/u, '');
    text = text.trim();
    if (text) {
      spoken.push(text);
      wordCount += text.split(/\s+/u).filter(Boolean).length;
    }
  };
  for (const raw of lines) {
    let line = raw.replace(/^\s*>\s?/u, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '');
    line = line.replace(/&#91;/giu, '[').replace(/&#93;/giu, ']').replace(/\\([[\]])/gu, '$1');
    line = line.replace(/\[(?:voz|susurr[a-z]*|tono|instrucci[oó]n)[^\]]*\]/giu, ' ');
    const marker = /\[(pausa|silencio)[^\]]*?(\d+(?:[,.]\d+)?)\s*(?:s|seg(?:undos?)?)?[^\]]*\]/giu;
    let end = 0, match, first = true;
    while ((match = marker.exec(line))) {
      append(line.slice(end, match.index), { first });
      if (line.slice(end, match.index).trim()) first = false;
      const seconds = Number(match[2].replace(',', '.'));
      if (Number.isFinite(seconds) && seconds >= 0.1 && seconds <= 3 && wordCount > 0) cues.push({ beforeWord: wordCount, seconds });
      end = marker.lastIndex;
    }
    const rest = line.slice(end).replace(/\[(?:voz|susurr[a-z]*|tono|instrucci[oó]n)[^\]]*\]/giu, ' ');
    append(rest, { first, last: true });
  }
  return { narration: spoken.join(' ').replace(/\s+/gu, ' ').trim(), pauses: cues };
}

function parseMarkdownDocument(markdown, { episode, series } = {}) {
  if (typeof markdown !== 'string' || !markdown.trim() || markdown.length > 100000) throw new StudioError('DOCUMENT_INVALID', 'The Markdown document must contain 1-100000 characters.');
  const lines = markdown.replace(/\r\n?/gu, '\n').split('\n'), sections = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(heading);
    if (match) sections.push({ level: match[1].length, title: match[2].trim(), start: i, end: lines.length });
  }
  for (let i = 0; i < sections.length; i++) {
    const next = sections.slice(i + 1).find(s => s.level <= sections[i].level);
    sections[i].end = next?.start ?? lines.length;
  }
  const episodeSections = sections.filter(s => episodeHeading.test(s.title));
  let selectedEpisode;
  if (episodeSections.length) {
    const requested = episode === undefined ? Number(episodeHeading.exec(episodeSections[0].title)[1]) : Number(episode);
    if (!Number.isInteger(requested) || requested < 1) throw new StudioError('DOCUMENT_EPISODE', '--episode must be a positive integer.');
    const selected = episodeSections.find(s => Number(episodeHeading.exec(s.title)[1]) === requested);
    if (!selected) throw new StudioError('DOCUMENT_EPISODE', `Episode ${requested} was not found in the document.`);
    const end = episodeSections.find(s => s.start > selected.start)?.start ?? lines.length;
    selectedEpisode = { number: requested, title: episodeHeading.exec(selected.title)[2]?.trim() || selected.title.replace(episodeHeading, '').trim(), start: selected.start + 1, end };
  } else {
    if (episode !== undefined && Number(episode) !== 1) throw new StudioError('DOCUMENT_EPISODE', 'This document has no episode headings; only --episode=1 is valid.');
    selectedEpisode = { number: episode === undefined ? null : 1, title: '', start: 0, end: lines.length };
  }
  const contained = sections.filter(s => s.start >= selectedEpisode.start && s.start < selectedEpisode.end);
  const bodyFor = section => lines.slice(section.start + 1, Math.min(section.end, selectedEpisode.end));
  const narrationSection = contained.find(s => isNarration(s.title));
  const approvedNarration = narrationSection ? isApprovedNarration(narrationSection.title) : false;
  const parsedNarration = narrationSection ? narrationFromLines(bodyFor(narrationSection)) : { narration: '', pauses: [] };
  const narration = parsedNarration.narration;
  if (approvedNarration && !narration) throw new StudioError('DOCUMENT_NARRATION_EMPTY', 'The approved narration section is empty.');
  const instructionSections = contained.filter(s => isInstruction(s.title));
  const instructionBlocks = instructionSections.map(s => `${s.title}\n${stripMarkup(bodyFor(s))}`);
  const directionsFromVoice = bodyFor(narrationSection ?? { start: 0, end: 0 }).filter(line => /\[(?:pausa|silencio|voz|susurr)/iu.test(line)).join(' ');
  const performanceCues = bodyFor(narrationSection ?? { start: 0, end: 0 }).join('\n')
    .match(/\\?\[(?:pausa|silencio|voz|susurr|tono|instrucci[oó]n)[^\]]*\]/giu) ?? [];
  const instructions = [...instructionBlocks, directionsFromVoice].filter(Boolean).join('\n\n').trim();
  const frontMatterSeries = markdown.match(/^serie\s*:\s*([a-z0-9-]+)\s*$/imu)?.[1];
  const documentHeading = lines.slice(selectedEpisode.start, selectedEpisode.end).find(l => /^#\s+/.test(l))?.replace(/^#\s+/u, '').trim();
  const title = selectedEpisode.title || documentHeading || 'Producción editorial';
  const titleSource = selectedEpisode.title ? 'episode-heading' : documentHeading ? 'document-heading' : 'fallback';
  const source = selectedEpisode.start === 0 && selectedEpisode.end === lines.length ? markdown.trim() : lines.slice(selectedEpisode.start, selectedEpisode.end).join('\n').trim();
  const creativeSource = narrationSection
    ? [...lines.slice(selectedEpisode.start, narrationSection.start), ...lines.slice(Math.min(narrationSection.end, selectedEpisode.end), selectedEpisode.end)].join('\n').trim()
    : source;
  return {
    title, titleExplicit: titleSource !== 'fallback', titleSource, episode: selectedEpisode.number, series: series ?? frontMatterSeries ?? null,
    approvedNarration, narration, pauses: parsedNarration.pauses, instructions, creativeSource, performanceCues, source, sourceHash: hashValue(source),
    content: stripMarkup(lines.slice(selectedEpisode.start, selectedEpisode.end)),
  };
}

module.exports = { parseMarkdownDocument };
