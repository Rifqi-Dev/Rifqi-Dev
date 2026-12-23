// SVG helpers shared by activity.mjs and stars.mjs. Text is drawn from the outlines in glyphs.mjs,
// because an SVG shown inside <img> cannot load fonts.
import { FACES } from './glyphs.mjs';

export const escapeXml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
export const number = (n) => n.toLocaleString('en-US');
export const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

const known = (face, char) => (FACES[face].glyphs[char] ? char : '?');

// Width of one line of text, in pixels.
export function measure(content, { size, face = 'r' }) {
  let advance = 0;
  let previous = '';
  for (const raw of content) {
    const char = known(face, raw);
    advance += (FACES[face].kern[previous + char] ?? 0) + FACES[face].glyphs[char][0];
    previous = char;
  }
  return (advance * size) / FACES[face].upm;
}

// Returns the SVG for one line of text and records which glyphs it needs in `used`.
function text(used, x, y, content, { size, face = 'r', fill }) {
  let advance = 0;
  let previous = '';
  const uses = [...content].map((raw) => {
    const char = known(face, raw);
    advance += FACES[face].kern[previous + char] ?? 0;
    previous = char;
    const [width, d] = FACES[face].glyphs[char];
    const id = `${face}${char.codePointAt(0)}`;
    if (d) used.set(id, d);
    const use = d ? `<use href="#${id}" x="${advance}"/>` : '';
    advance += width;
    return use;
  }).join('');
  const scale = +(size / FACES[face].upm).toFixed(5);
  return `<g transform="translate(${+x.toFixed(2)} ${y}) scale(${scale} -${scale})" fill="${fill}">${uses}</g>`;
}

export function svg(width, height, label, draw, style = '') {
  const used = new Map();
  const body = draw((...args) => text(used, ...args));
  const defs = [...used].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(label)}"><title>${escapeXml(label)}</title>${style}<defs>${defs}</defs>${body}</svg>\n`;
}
