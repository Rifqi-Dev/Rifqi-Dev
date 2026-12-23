// Builds the "GitHub activity" section: the four calendar SVGs and the month bars in assets/v3
// (desktop and narrow screen, dark and light), and the block between the two markers in README.md.
// No dependencies (Node 20+). Text is drawn from the outlines in glyphs.mjs, because an SVG shown
// inside <img> cannot load fonts.
//   GITHUB_TOKEN=... node scripts/activity.mjs      fetch through the GraphQL API
//   node scripts/activity.mjs --input days.json     render from [{date, count, level}]
// Nothing is written unless the data is valid and README.md has both markers.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FACES } from './glyphs.mjs';

// Starlight + gold. `accent` is the lead number and best month, `soft` the other month bars,
// `ramp` is calendar level 0 to 4.
export const THEMES = {
  '': { fg: '#F0F3F6', muted: '#8B949E', accent: '#8FB8FF', soft: '#3A6DC4', line: '#30363D', ramp: ['#181E28', '#23457E', '#3A6DC4', '#8FB8FF', '#FFD97A'] },
  '-light': { fg: '#1F2328', muted: '#59636E', accent: '#2D4F91', soft: '#82AAF0', line: '#D1D9E0', ramp: ['#EBEDF0', '#B9D2FF', '#82AAF0', '#3D68C4', '#B47D00'] },
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const escapeXml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

const known = (face, char) => (FACES[face].glyphs[char] ? char : '?');

// Width of one line of text, in pixels.
function measure(content, { size, face = 'r' }) {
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

function svg(width, height, label, draw, style = '') {
  const used = new Map();
  const body = draw((...args) => text(used, ...args));
  const defs = [...used].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(label)}"><title>${escapeXml(label)}</title>${style}<defs>${defs}</defs>${body}</svg>\n`;
}

export function summarize(days) {
  let total = 0;
  let activeDays = 0;
  let streak = 0;
  let longestStreak = 0;
  for (const { count } of days) {
    total += count;
    activeDays += count > 0 ? 1 : 0;
    streak = count > 0 ? streak + 1 : 0;
    longestStreak = Math.max(longestStreak, streak);
  }
  return { total, activeDays, longestStreak };
}

const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

export function toWeeks(days) {
  const weeks = [];
  for (const day of days) {
    if (!weeks.length || weekday(day.date) === 0) weeks.push([]);
    weeks.at(-1).push(day);
  }
  return weeks;
}

// Columns that get a month name: where a month starts, unless it would collide or overflow.
function monthLabels(weeks, minGap) {
  const month = (week) => Number(week[0].date.slice(5, 7)) - 1;
  const labels = new Map();
  let last = -minGap;
  weeks.forEach((week, col) => {
    if (col && month(week) !== month(weeks[col - 1]) && col - last >= minGap && col <= weeks.length - 2) {
      labels.set(col, MONTHS[month(week)]);
      last = col;
    }
  });
  return labels;
}

// The weeks fade in once, left to right. The rule exists only where motion is welcome, so
// reduced motion, or a viewer without CSS animation, gets the finished chart straight away.
const REVEAL = 2.5; // seconds from the first week starting to the last one finished
const FADE = 0.4;
const ANIMATION = `<style>@media (prefers-reduced-motion:no-preference){.w{animation:f ${FADE}s ease-out backwards}@keyframes f{from{opacity:0}}}</style>`;

// Draws weeks[from, to) stretched to `width`, month names above.
function grid(t, theme, { weeks, labels, from, to, columns, y, width, size, gapRatio }) {
  const cell = width / (columns + (columns - 1) * gapRatio);
  const step = cell * (1 + gapRatio);
  const out = [];
  for (let col = from; col < to; col++) {
    const x = (col - from) * step;
    if (labels.has(col)) out.push(t(x, y + size, labels.get(col), { size, fill: theme.muted }));
    const delay = +((col * (REVEAL - FADE)) / Math.max(weeks.length - 1, 1)).toFixed(3);
    out.push(`<g class="w" style="animation-delay:${delay}s">`);
    for (const day of weeks[col]) {
      out.push(`<rect x="${+x.toFixed(2)}" y="${+(y + size + 10 + weekday(day.date) * step).toFixed(2)}" width="${+cell.toFixed(2)}" height="${+cell.toFixed(2)}" rx="2" fill="${theme.ramp[day.level]}"/>`);
    }
    out.push('</g>');
  }
  return out.join('');
}

const number = (n) => n.toLocaleString('en-US');
const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

export function render(days) {
  const { total, activeDays, longestStreak } = summarize(days);
  const weeks = toWeeks(days);
  const label = `${plural(total, 'contribution')} in the last year, ${plural(activeDays, 'active day')}, longest streak ${plural(longestStreak, 'day')}`;
  const stats = [
    [number(total), `${total === 1 ? 'contribution' : 'contributions'} in the last year`],
    [number(activeDays), `active ${activeDays === 1 ? 'day' : 'days'}`],
    [plural(longestStreak, 'day'), 'longest streak'],
  ];
  const files = {};

  for (const [suffix, theme] of Object.entries(THEMES)) {
    const big = (i, size) => ({ size, face: 'n', fill: i ? theme.fg : theme.accent });
    const caption = (size) => ({ size, fill: theme.muted });

    files[`activity${suffix}.svg`] = svg(846, 240, label, (t) =>
      stats.map(([value, name], i) => t(i * 215.5, 36, value, big(i, 40)) + t(i * 215.5, 60, name, caption(14))).join('')
      + grid(t, theme, { weeks, labels: monthLabels(weeks, 3), from: 0, to: weeks.length, columns: weeks.length, y: 92, width: 846, size: 12, gapRatio: 0.25 }), ANIMATION);

    // Narrow screens: the same year in two halves, so cells and month names stay readable.
    const half = Math.ceil(weeks.length / 2);
    const part = { weeks, labels: monthLabels(weeks, 3), columns: half, width: 320, size: 14, gapRatio: 0.22 };
    files[`activity-narrow${suffix}.svg`] = svg(320, 376, label, (t) =>
      t(0, 36, stats[0][0], big(0, 40)) + t(0, 58, stats[0][1], caption(15))
      + t(0, 102, stats[1][0], big(1, 30)) + t(0, 123, stats[1][1], caption(15))
      + t(168, 102, stats[2][0], big(2, 30)) + t(168, 123, stats[2][1], caption(15))
      + grid(t, theme, { ...part, from: 0, to: half, y: 146 })
      + grid(t, theme, { ...part, from: half, to: weeks.length, y: 262 }), ANIMATION);
  }
  return files;
}

const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const longDate = (date) => `${Number(date.slice(8))} ${LONG_MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

// The 12 calendar months that end with the month of the last day, oldest first. The last one is
// still running; a month that starts before the data does is marked with the first day counted.
export function toMonths(days) {
  const year = Number(days.at(-1).date.slice(0, 4));
  const month = Number(days.at(-1).date.slice(5, 7));
  return Array.from({ length: 12 }, (_, i) => {
    const start = new Date(Date.UTC(year, month - 12 + i, 1));
    const end = new Date(Date.UTC(year, month - 11 + i, 0)).toISOString().slice(0, 10);
    const first = start.toISOString().slice(0, 10);
    const key = first.slice(0, 7);
    const count = days.reduce((sum, d) => sum + (d.date.startsWith(key) ? d.count : 0), 0);
    return {
      first, end, count,
      index: start.getUTCMonth(),
      name: `${LONG_MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()}`,
      from: days[0].date > first ? days[0].date : null,
      running: i === 11 && days.at(-1).date < end,
    };
  });
}

const monthAlt = (m) => `${m.name}: ${plural(m.count, 'contribution')}${m.running ? ' so far' : ''}${m.from ? `, counted from ${longDate(m.from)}` : ''}`;
// A bar is about 26px wide on a phone, so four digits and more are shortened on the image only.
const short = (n) => (n < 1000 ? String(n) : `${n < 9950 ? (n / 1000).toFixed(1) : Math.round(n / 1000)}k`);

// One image per month and variant. They sit edge to edge, so the baselines join into one axis.
export function renderMonths(months) {
  const best = Math.max(...months.map((m) => m.count));
  const layouts = [
    { narrow: '', width: 70, height: 132, bar: 44, base: 108, tallest: 82, size: 14, labelSize: 13 },
    { narrow: '-narrow', width: 26, height: 112, bar: 18, base: 90, tallest: 68, size: 13.2, labelSize: 13.2 },
  ];
  const files = {};
  months.forEach((m, i) => {
    for (const { narrow, width, height, bar, base, tallest, size, labelSize } of layouts) {
      for (const [suffix, theme] of Object.entries(THEMES)) {
        const top = best > 0 && m.count === best;
        const h = m.count ? Math.max(3, +((m.count / best) * tallest).toFixed(2)) : 2;
        const fill = m.count ? (top ? theme.accent : theme.soft) : theme.line;
        const label = narrow ? MONTHS[m.index][0] : MONTHS[m.index];
        const centred = (t, y, content, options) => t((width - measure(content, options)) / 2, y, content, options);
        files[`month-${String(i + 1).padStart(2, '0')}${narrow}${suffix}.svg`] = svg(width, height, monthAlt(m), (t) =>
          `<rect y="${base}" width="${width}" height="1" fill="${theme.line}"/>`
          + `<rect x="${(width - bar) / 2}" y="${+(base - h).toFixed(2)}" width="${bar}" height="${h}" fill="${fill}"/>`
          + centred(t, +(base - h - 6).toFixed(2), short(m.count), { size, fill: top ? theme.accent : theme.muted })
          + centred(t, base + 18, label, { size: labelSize, fill: top ? theme.fg : theme.muted }));
      }
    }
  });
  return files;
}

function stats(days, months) {
  const { total, activeDays } = summarize(days);
  const byWeekday = WEEKDAYS.map((_, i) => days.reduce((sum, d) => sum + (weekday(d.date) === i ? d.count : 0), 0));
  const busiest = byWeekday.indexOf(Math.max(...byWeekday));
  // On a tie the most recent one wins.
  const month = months.reduce((a, b) => (b.count >= a.count ? b : a));
  const day = days.reduce((a, b) => (b.count >= a.count ? b : a));
  const rows = [
    ['Busiest weekday', `${WEEKDAYS[busiest]}, ${plural(byWeekday[busiest], 'contribution')}`],
    ['Best month', `${month.name}, ${plural(month.count, 'contribution')}`],
    ['Best single day', `${longDate(day.date)}, ${plural(day.count, 'contribution')}`],
    ['Average per active day', `${(total / activeDays).toFixed(1)} contributions`],
  ];
  return ['| Stat (last year) | Value |', '| --- | --- |',
    ...rows.map(([name, value]) => `| ${name} | ${total ? value : 'No contributions yet'} |`)].join('\n');
}

export const START = '<!-- activity:start -->';
export const END = '<!-- activity:end -->';

function picture(stem, width, alt) {
  const path = `./assets/v3/${stem}`;
  return '<picture>'
    + `<source media="(max-width: 600px) and (prefers-color-scheme: light)" srcset="${path}-narrow-light.svg">`
    + `<source media="(max-width: 600px)" srcset="${path}-narrow.svg">`
    + `<source media="(prefers-color-scheme: light)" srcset="${path}-light.svg">`
    + `<img src="${path}.svg" width="${width}" alt="${escapeXml(alt)}">`
    + '</picture>';
}

// Returns README.md with only the text between the markers replaced.
export function updateReadme(readme, days, login) {
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start < 0 || end < start || readme.indexOf(START, start + 1) >= 0 || readme.indexOf(END, end + 1) >= 0) {
    throw new Error(`README.md needs exactly one "${START}" followed by one "${END}"; nothing was changed`);
  }
  const months = toMonths(days);
  // No whitespace between the links, so the 12 bars stay on one row.
  const bars = months.map((m, i) =>
    `<a href="https://github.com/${login}?tab=overview&amp;from=${m.first}&amp;to=${m.end}">${picture(`month-${String(i + 1).padStart(2, '0')}`, '8.33%', monthAlt(m))}</a>`).join('');
  const block = ['', 'Contributions by month. Select a bar to open that month on GitHub.', '', `<p>${bars}</p>`, '',
    '<details>', '<summary>More stats</summary>', '', stats(days, months), '', '</details>', ''].join('\n');
  const eol = readme.includes('\r\n') ? '\r\n' : '\n';
  return readme.slice(0, start + START.length) + eol + block.replaceAll('\n', eol) + eol + readme.slice(end);
}

const QUERY = `query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar {
  totalContributions weeks { contributionDays { date contributionCount contributionLevel } } } } } }`;
const LEVEL_NAMES = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];

export async function fetchDays(login, token) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'profile-activity' },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GraphQL request failed: HTTP ${response.status}`);
  const body = await response.json();
  if (body.errors) throw new Error(`GraphQL error: ${body.errors.map((e) => e.message).join('; ')}`);
  const calendar = body.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) throw new Error(`No contribution calendar for "${login}"`);
  const days = calendar.weeks.flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount, level: LEVEL_NAMES.indexOf(d.contributionLevel) }));
  if (summarize(days).total !== calendar.totalContributions) {
    throw new Error('Calendar days do not add up to the reported total');
  }
  return days;
}

function validate(days) {
  const dayAfter = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const ok = Array.isArray(days) && days.length >= 360 && days.every((d, i) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d.date) && Number.isInteger(d.count) && d.count >= 0 && THEMES[''].ramp[d.level]
    && (i === 0 || d.date === dayAfter(days[i - 1].date)));
  if (!ok) throw new Error('Contribution data is incomplete or malformed; keeping the old files');
  return days;
}

async function main() {
  const inputAt = process.argv.indexOf('--input');
  const login = process.env.GITHUB_REPOSITORY_OWNER || 'Rifqi-Dev';
  let days;
  if (inputAt > 0) {
    days = JSON.parse(readFileSync(process.argv[inputAt + 1], 'utf8'));
  } else {
    const token = process.env.GITHUB_TOKEN;
    if (!token) throw new Error('GITHUB_TOKEN is not set');
    days = await fetchDays(login, token);
  }
  // Build everything before writing anything, so a failure leaves the old files untouched.
  validate(days);
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const readmePath = join(root, 'README.md');
  const readme = updateReadme(readFileSync(readmePath, 'utf8'), days, login);
  const files = { ...render(days), ...renderMonths(toMonths(days)) };
  const out = join(root, 'assets', 'v3');
  mkdirSync(out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(out, name), content);
  writeFileSync(readmePath, readme);
  console.log(summarize(days));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
