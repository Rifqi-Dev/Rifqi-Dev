// The star map: one star per active day of the data, oldest on the left, bigger means busier.
// The time axis covers exactly the days given, so it rolls forward with the daily run. Wide screens
// get one band of sky; phones get the same year as two bands.
import { measure, number, plural, svg } from './svg.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Each weekday has its own height, Sunday to Saturday. The order goes down the odd rows and back up
// the even ones, so a streak that runs over a weekend never needs a jump across the whole sky.
const ROW = [0, 1, 3, 5, 6, 4, 2];
// A day with a star gets more room than an empty one, so busy stretches open up.
const BUSY_ROOM = 7;
const APPEAR = 3; // seconds for the whole year to appear
// A longer streak than this is drawn as it falls: lifting its stars apart would climb out of the sky.
const LIFT_LIMIT = 14;
// Past a month the line would only scribble over the sky, so the headline number says it alone.
const LINE_LIMIT = 30;

const n = (v) => +v.toFixed(1);
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const dayName = (date) => `${Number(date.slice(8))} ${MONTHS[date.slice(5, 7) - 1]}`;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

// Fixed pseudo-random number in [-1, 1] per date, so every rebuild gives the same sky.
function jitter(date, salt) {
  let h = 2166136261;
  for (const c of salt + date) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 2147483647.5 - 1;
}

// The days cut into calendar months. The first and last are usually only part of a month.
export function toSegments(days) {
  const segments = [];
  for (const day of days) {
    const key = day.date.slice(0, 7);
    if (segments.at(-1)?.key !== key) segments.push({ key, month: Number(key.slice(5)) - 1, days: [] });
    segments.at(-1).days.push(day);
  }
  return segments;
}

// Shares `width` among the months by the room their days ask for, but never lets a quiet month
// shrink below its minimum (scaled down for part months), so its name still fits.
export function spread(segments, width, minimum) {
  const room = (d) => (d.count ? BUSY_ROOM : 1);
  const weights = segments.map((s) => s.days.reduce((sum, d) => sum + room(d), 0));
  const floors = segments.map((s) => minimum * Math.min(1, s.days.length / 30));
  const fixed = new Set();
  let scale = 0;
  for (let changed = true; changed;) {
    changed = false;
    const taken = [...fixed].reduce((sum, i) => sum + floors[i], 0);
    const free = weights.reduce((sum, w, i) => sum + (fixed.has(i) ? 0 : w), 0);
    scale = free ? (width - taken) / free : 0;
    weights.forEach((w, i) => {
      if (!fixed.has(i) && w * scale < floors[i]) {
        fixed.add(i);
        changed = true;
      }
    });
  }
  const sizes = weights.map((w, i) => (fixed.has(i) ? floors[i] : w * scale));
  // Rounding, or every month at its minimum, can leave the total off the width.
  const stretch = width / sizes.reduce((a, b) => a + b, 0);
  let left = 0;
  return segments.map((segment, i) => {
    const size = sizes[i] * stretch;
    let used = 0;
    const at = segment.days.map((d) => {
      const centre = used + room(d) / 2;
      used += room(d);
      return left + (centre / weights[i]) * size;
    });
    const out = { ...segment, left, size, at };
    left += size;
    return out;
  });
}

// Month names that fit. A window of just over a year holds the same month at both ends: the longer
// part keeps the name.
function monthNames(segments, size) {
  const names = new Map();
  segments.forEach((s) => {
    const name = MONTHS[s.month];
    if (s.size < measure(name, { size }) + 3) return;
    const other = names.get(name);
    if (!other || s.days.length > other.days.length) names.set(name, s);
  });
  return new Map([...names].map(([name, s]) => [s.key, name]));
}

// Places the stars of one band and returns them by date.
function place(band, level, scaleRadius) {
  const stars = new Map();
  for (const segment of band.segments) {
    segment.days.forEach((day, i) => {
      if (!day.count) return;
      const x = clamp(band.x0 + segment.at[i] + 2.2 * jitter(day.date, 'x'), band.x0, band.x1);
      stars.set(day.date, {
        ...day,
        level: level(day),
        key: segment.key,
        x,
        y: band.middle(x) + (ROW[weekday(day.date)] - 3) * band.rowGap + band.scatter * jitter(day.date, 'y'),
        r: Math.min(7, 0.7 + 1.1 * Math.sqrt(day.count)) * scaleRadius,
      });
    });
  }
  // Neighbouring days can land on top of each other: move such a pair apart, up and down only.
  const all = [...stars.values()];
  all.forEach((b, i) => {
    for (const a of all.slice(Math.max(0, i - 30), i)) {
      const gap = a.r + b.r + 3;
      const dx = b.x - a.x;
      if (Math.hypot(dx, b.y - a.y) < gap) b.y = a.y + (b.y < a.y ? -1 : 1) * Math.sqrt(gap * gap - dx * dx);
    }
    b.y = clamp(b.y, band.middle(b.x) - band.reach, band.middle(b.x) + band.reach);
  });
  return stars;
}

// The longest run of active days; on a tie the most recent one.
function longestRun(days, length) {
  let run = [];
  let found = [];
  for (const day of days) {
    run = day.count ? [...run, day.date] : [];
    if (run.length === length) found = run;
  }
  return found;
}

const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// A name on the chart, joined to its star by a leader. It goes into open sky above or below the
// stars it spans, on whichever side has room; with no free spot it is left out, because the same
// fact is in the stats table and the alt text.
function note(t, { band, star, label, fill, size, width, reserved, above }) {
  const w = measure(label, { size, face: 'n' });
  for (const up of [above, !above]) {
    for (const side of [-1, 1]) {
      const textX = side < 0 ? star.x - 18 - w : star.x + 18;
      const span = [...band.stars.values()].filter((s) => s.x > Math.min(textX, star.x) - 4 && s.x < Math.max(textX + w, star.x) + 4);
      const y = up
        ? Math.min(star.y, ...span.filter((s) => s.x >= textX - 4 && s.x <= textX + w + 4).map((s) => s.y)) - 22
        : Math.max(star.y, ...span.filter((s) => s.x >= textX - 4 && s.x <= textX + w + 4).map((s) => s.y)) + 30;
      const box = { left: textX, right: textX + w, top: y - size, bottom: y + 4 };
      const end = star.y + (up ? -1 : 1) * (star.r + 5);
      const leader = { left: star.x - 1, right: star.x + 1, top: Math.min(end, y - 5), bottom: Math.max(end, y - 5) };
      if (box.left < 0 || box.right > width || box.top < band.top || box.bottom > band.bottom) continue;
      if (reserved.some((r) => overlaps(r, box) || overlaps(r, leader))) continue;
      reserved.push(box);
      return `<g class="tag"><path d="M${n(star.x)} ${n(end)}V${n(y - 5)}h${side * 12}" fill="none" stroke="${fill}" stroke-opacity=".6"/>`
        + t(textX, n(y), label, { size, face: 'n', fill }) + '</g>';
    }
  }
  return '';
}

// A constellation segment stops short of both stars, as on a printed chart.
function link(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const from = a.r + 2.5;
  const to = length - b.r - 2.5;
  if (to - from < 1.5) return '';
  return `M${n(a.x + (dx * from) / length)} ${n(a.y + (dy * from) / length)}L${n(a.x + (dx * to) / length)} ${n(a.y + (dy * to) / length)}`;
}

function sky({ days, summary, theme, label, layout }) {
  const { total, activeDays, longestStreak } = summary;
  const { width, height, bands } = layout;
  const colour = ['', ...theme.sky];
  const scaleRadius = Math.min(1, Math.sqrt(150 / Math.max(activeDays, 1))) * layout.radius;
  // An active day always gets a visible colour, even if the data calls it level 0.
  for (const band of bands) band.stars = place(band, (d) => Math.max(1, d.level), scaleRadius);
  const best = days.reduce((a, b) => (b.count >= a.count ? b : a));
  const streak = longestStreak > 1 && longestStreak <= LINE_LIMIT ? longestRun(days, longestStreak) : [];
  const segmentCount = bands.reduce((sum, b) => sum + b.segments.length, 0);
  const step = APPEAR / segmentCount;

  // Motion only where it is welcome: without it the finished sky is simply there.
  let css = '.m{animation:fade .45s ease-out backwards}@keyframes fade{from{opacity:0}}'
    + '.ln{stroke-dasharray:1 1;animation:draw .9s ease-in-out backwards}@keyframes draw{from{stroke-dashoffset:1;opacity:0}8%{opacity:1}to{stroke-dashoffset:0}}'
    + '.tag{animation:fade .8s 4.6s backwards}'
    + '.v{animation:vary 7s ease-in-out infinite}@keyframes vary{0%,100%{opacity:1}50%{opacity:.85}}';
  for (let m = 0; m < segmentCount; m++) css += `.m${m}{animation-delay:${(m * step).toFixed(2)}s}`;

  return svg(width, height, label, (t) => {
    let out = '';
    const reserved = layout.headline(total, activeDays, longestStreak, (x, y, content, options) => {
      out += t(x, y, content, options);
      const w = measure(content, options);
      return { left: x, right: x + w, top: y - options.size * 0.76, bottom: y + options.size * 0.25 };
    });
    const notes = [];
    let month = 0;

    for (const band of bands) {
      const { x0, x1, axis } = band;
      const names = monthNames(band.segments, layout.monthSize);
      const ticks = band.segments.filter((s) => s.days[0].date.endsWith('-01')).map((s) => `M${n(x0 + s.left)} ${axis - 7}v14`).join('');
      out += `<path d="M${x0} ${axis}H${x1}${ticks}" fill="none" stroke="${theme.muted}" stroke-opacity=".38" stroke-width="1"/>`;
      for (const s of band.segments) {
        const name = names.get(s.key);
        if (name) out += t(x0 + s.left + (s.size - measure(name, { size: layout.monthSize })) / 2, axis + 21, name, { size: layout.monthSize, fill: theme.muted });
      }

      const run = streak.map((date) => band.stars.get(date)).filter(Boolean);
      if (run.length > 1) {
        // Every night of the streak needs a visible segment: where two stars are too close for one, lift the upper.
        if (run.length <= LIFT_LIMIT) {
          for (let i = 1; i < run.length; i++) {
            const [low, high] = [run[i - 1], run[i]].sort((a, b) => b.y - a.y);
            const need = low.r + high.r + 13;
            const dx = high.x - low.x;
            if (Math.hypot(dx, high.y - low.y) < need) high.y = Math.max(band.middle(high.x) - band.reach, low.y - Math.sqrt(need * need - dx * dx));
          }
        }
        const path = run.slice(1).map((b, i) => link(run[i], b)).join('');
        const delay = APPEAR + 0.1 + ((run[0].x - x0) / (x1 - x0)) * 0.9;
        if (path) out += `<path class="ln" style="animation-delay:${delay.toFixed(2)}s" pathLength="1" d="${path}" fill="none" stroke="${theme.accent}" stroke-width="1.8" stroke-linecap="round"/>`;
      }

      // The best day's leader runs vertically: nudge any star sitting on it to one side.
      const peak = band.stars.get(best.date);
      if (peak) {
        for (const s of band.stars.values()) {
          const clear = s.r + 4;
          if (s !== peak && s.y < peak.y && s.y > peak.y - 110 && Math.abs(s.x - peak.x) < clear) {
            s.x = peak.x + (s.x < peak.x ? -clear : clear);
          }
        }
      }

      // Stars, month by month. A few of the larger ones vary slowly afterwards.
      const variable = new Set([...band.stars.values()].filter((s) => s.level === 2 || s.level === 4).filter((_, i) => i % 3 === 0).map((s) => s.date));
      for (const segment of band.segments) {
        const inMonth = [...band.stars.values()].filter((s) => s.key === segment.key);
        const delayClass = `m m${month++}`;
        if (!inMonth.length) continue;
        out += `<g class="${delayClass}">`;
        for (const s of inMonth) {
          const halo = s.level === 4 ? `<circle cx="${n(s.x)}" cy="${n(s.y)}" r="${n(s.r + 2.6)}" fill="${colour[4]}" opacity=".17"/>` : '';
          const dot = `<circle class="star" cx="${n(s.x)}" cy="${n(s.y)}" r="${n(s.r)}" fill="${colour[s.level]}"/>`;
          out += variable.has(s.date)
            ? `<g class="v" style="animation-delay:${(5.2 + 3 * (jitter(s.date, 'v') + 1)).toFixed(2)}s">${halo}${dot}</g>`
            : halo + dot;
        }
        out += '</g>';
      }

      // Names on the chart: the best day above its neighbours, the longest streak below them.
      if (peak && best.count > 1) notes.push({ band, star: peak, label: `${number(best.count)} in one day, ${dayName(best.date)}`, fill: theme.fg, above: true });
      if (run.length > 1) {
        const low = run.reduce((a, b) => (b.y > a.y ? b : a));
        notes.push({ band, star: low, label: `${plural(longestStreak, 'day')} in a row`, fill: theme.accent, above: false, size: run.length });
      }
    }
    // A streak cut by the two phone bands is named once, on its longer part.
    const streakNote = notes.filter((o) => !o.above).sort((a, b) => b.size - a.size)[0];
    for (const o of notes) {
      if (o.above || o === streakNote) out += note(t, { ...o, size: layout.noteSize, width, reserved });
    }
    return out;
  }, `<style>@media (prefers-reduced-motion:no-preference){${css}}</style>`);
}

const KEY = 'Each star is a day. Bigger means busier.';
const totalName = (total) => `${total === 1 ? 'contribution' : 'contributions'} in the last year`;
const activeName = (active) => `active ${active === 1 ? 'day' : 'days'}`;

// One band, 846px wide. It rises through the year on a shallow arc, which leaves the top left and
// bottom right free for the numbers.
function wide(days, theme) {
  const x0 = 10;
  const x1 = 836;
  return {
    width: 846, height: 500, radius: 1, monthSize: 12, noteSize: 15,
    bands: [{
      x0, x1, axis: 452, top: 4, bottom: 440, rowGap: 24.5, scatter: 15, reach: 103,
      segments: spread(toSegments(days), x1 - x0, 28),
      middle: (x) => {
        const at = (x - x0) / (x1 - x0);
        return 300 - 92 * at - 16 * Math.sin(Math.PI * at);
      },
    }],
    headline(total, active, streak, draw) {
      const big = { size: 46, face: 'n', fill: theme.fg };
      const small = { size: 14, fill: theme.muted };
      // Right-hand pair: where the design has it, moved left only when the numbers grow too wide.
      const streakValue = plural(streak, 'day');
      const right = Math.min(690, 844 - Math.max(measure(streakValue, big), measure('longest streak', small) + 1));
      const left = Math.min(562, right - 128);
      return [
        draw(0, 82, number(total), { size: 96, face: 'n', fill: theme.accent }),
        draw(3, 111, totalName(total), { size: 16, fill: theme.muted }), // clear of a comma in the number above
        draw(left, 390, number(active), big),
        draw(left + 1, 413, activeName(active), small),
        draw(right, 390, streakValue, big),
        draw(right + 1, 413, 'longest streak', small),
        draw(0, 431, KEY, small),
      ];
    },
  };
}

// Phones: 320px wide, the months cut into two bands of about half the days each.
function narrow(days, theme) {
  const segments = toSegments(days);
  let cut = 1;
  let seen = 0;
  for (let i = 0; i < segments.length - 1; i++) {
    seen += segments[i].days.length;
    cut = i + 1;
    if (seen >= days.length / 2) break;
  }
  const x0 = 8; // room for the largest star at either end
  const x1 = 312;
  const band = (part, middle, top, bottom, axis) => ({
    x0, x1, axis, top, bottom, rowGap: 15.5, scatter: 8, reach: 58,
    segments: spread(part, x1 - x0, 32),
    middle: (x) => middle - 8 * Math.sin((Math.PI * (x - x0)) / (x1 - x0)),
  });
  return {
    width: 320, height: 648, radius: 0.85, monthSize: 14, noteSize: 14,
    bands: [band(segments.slice(0, cut), 176, 90, 266, 272), band(segments.slice(cut), 404, 300, 506, 512)],
    headline(total, active, streak, draw) {
      const big = { size: 34, face: 'n', fill: theme.fg };
      const small = { size: 15, fill: theme.muted };
      return [
        draw(0, 52, number(total), { size: 60, face: 'n', fill: theme.accent }),
        draw(1, 78, totalName(total), small),
        draw(0, 588, number(active), big),
        draw(1, 610, activeName(active), small),
        draw(168, 588, plural(streak, 'day'), big),
        draw(169, 610, 'longest streak', small),
        draw(1, 640, KEY, { size: 14, fill: theme.muted }),
      ];
    },
  };
}

// Returns the wide and narrow star maps for one theme.
export function renderStars(days, summary, theme, label) {
  return {
    wide: sky({ days, summary, theme, label, layout: wide(days, theme) }),
    narrow: sky({ days, summary, theme, label, layout: narrow(days, theme) }),
  };
}
