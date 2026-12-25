'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadImage, createCanvas } = require('@napi-rs/canvas');
const { ensureDir, writeFileAtomic, writeJson } = require('../core/fsx');
const { StudioError } = require('../core/errors');
const { inspectPng } = require('./generated-assets');

async function extractSpriteSheet(source, { outputDir, rows, columns, prefix = 'frame' } = {}) {
  if (!Number.isInteger(rows) || rows < 1 || rows > 32 || !Number.isInteger(columns) || columns < 1 || columns > 32 || !/^[a-z][a-z0-9-]{0,31}$/.test(prefix)) {
    throw new StudioError('CATALOG_SPRITE_SHEET_INVALID', 'Sprite sheet rows, columns and prefix are outside the supported ranges.');
  }
  if (!outputDir || typeof outputDir !== 'string' || fs.existsSync(outputDir)) throw new StudioError('CATALOG_SPRITE_OUTPUT', 'Sprite extraction needs a new, non-existing output directory.');
  const destination = path.resolve(outputDir), staging = `${destination}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.partial`;
  const { bytes, width, height } = await inspectPng(source, { transparent: true });
  if (width % columns || height % rows) throw new StudioError('CATALOG_SPRITE_GRID', 'PNG dimensions must divide evenly into the requested sprite grid.');
  const image = await loadImage(bytes), cellWidth = width / columns, cellHeight = height / rows;
  const extracted = [];
  const stagingFramesDir = path.join(staging, 'frames');
  ensureDir(stagingFramesDir);
  try {
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const canvas = createCanvas(cellWidth, cellHeight), context = canvas.getContext('2d');
    context.drawImage(image, column * cellWidth, row * cellHeight, cellWidth, cellHeight, 0, 0, cellWidth, cellHeight);
    const rgba = context.getImageData(0, 0, cellWidth, cellHeight).data;
    let left = cellWidth, top = cellHeight, right = -1, bottom = -1;
    for (let y = 0; y < cellHeight; y++) for (let x = 0; x < cellWidth; x++) {
      if (rgba[(y * cellWidth + x) * 4 + 3] <= 16) continue;
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
    if (right < left || bottom < top) throw new StudioError('CATALOG_SPRITE_EMPTY', `Sprite cell ${row + 1},${column + 1} is fully transparent.`);
    const id = `${prefix}-${String(row * columns + column + 1).padStart(2, '0')}`, file = path.join(stagingFramesDir, `${id}.png`);
    writeFileAtomic(file, canvas.toBuffer('image/png'));
    extracted.push({
      id, file, row, column, width: cellWidth, height: cellHeight,
      bounds: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
      pivot: { x: 0.5, y: 1 }, frame: row * columns + column,
    });
  }
  const manifest = { version: 1, sourceWidth: width, sourceHeight: height, rows, columns, frames: extracted.map(frame => ({ ...frame, file: path.relative(staging, frame.file).split(path.sep).join('/') })) };
  writeJson(path.join(staging, 'sprites.json'), manifest);
  fs.renameSync(staging, destination);
  const frames = extracted.map(frame => ({ ...frame, file: path.join(destination, 'frames', path.basename(frame.file)) }));
  return { ...manifest, frames, outputDir: destination };
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { extractSpriteSheet };
