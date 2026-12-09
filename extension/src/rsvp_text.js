// Speed reading (RSVP): turning text into timed words. Pure functions, tested under Node; the
// player that shows the words is rsvp.js.

export const WPM_MIN = 360;
export const WPM_MAX = 900;
export const WPM_DEFAULT = 450;
export const WPM_STEP = 30;

const PARA_GAP = 1.6; // a line gap this many times the usual one starts a new paragraph
// Words after a dangling hyphen that mean it was meant ("pre- and post-war"), not a line break.
const KEEP_HYPHEN_BEFORE = /^(and|or|to|und|bis|et|ou)\b/;
const CLOSERS = `"'”’)\\]»`; // may follow a word's final punctuation
const SENTENCE_END = new RegExp(`[.!?…][${CLOSERS}]*$`);
const CLAUSE_END = new RegExp(`[,;:—–][${CLOSERS}]*$`);

/** Clamps and rounds a speed to the slider's steps. */
export function clampWpm(v) {
  const n = Number.isFinite(v) ? v : WPM_DEFAULT;
  return Math.min(WPM_MAX, Math.max(WPM_MIN, Math.round(n / WPM_STEP) * WPM_STEP));
}

/**
 * Rejoins words that a line break split with a hyphen ("compre-\nhension", or "compre- hension"
 * once the break became a space). Only when a lowercase letter follows, so "well-known" and
 * "Smith-\nJones" stay as they are. Soft hyphens go too.
 */
export function dehyphenate(text) {
  return text
    .replace(/­/g, '')
    .replace(/(\p{L})[-‐][ \t]*\n[ \t]*(?=\p{Ll})/gu, '$1')
    .replace(/(\p{L})[-‐] (?=(\p{Ll}+))/gu, (m, a, _next, offset, s) => {
      const rest = s.slice(offset + m.length);
      return KEEP_HYPHEN_BEFORE.test(rest) ? m : a;
    });
}

/**
 * A page's text from PDF.js `getTextContent()`: one line per text line, a blank line where the
 * gap between lines is clearly bigger than usual (a new paragraph).
 * @param {{items: {str?: string, hasEOL?: boolean, transform?: number[], height?: number}[]}} content
 */
export function pageText(content) {
  const lines = [];
  let cur = null;
  for (const it of content?.items ?? []) {
    if (typeof it.str !== 'string') continue; // marked-content markers
    if (!cur) cur = { text: '', y: it.transform?.[5] ?? null, h: it.height ?? 0 };
    cur.text += it.str;
    if (it.str.trim() && cur.y === null) cur.y = it.transform?.[5] ?? null;
    if (it.hasEOL) {
      lines.push(cur);
      cur = null;
    }
  }
  if (cur) lines.push(cur);
  const kept = lines.filter((l) => l.text.trim());
  if (!kept.length) return '';

  const gaps = [];
  for (let i = 1; i < kept.length; i++) {
    const g = kept[i - 1].y - kept[i].y; // PDF y grows upwards
    if (Number.isFinite(g) && g > 0) gaps.push(g);
  }
  const usual = median(gaps);
  let out = kept[0].text.trim();
  for (let i = 1; i < kept.length; i++) {
    const g = kept[i - 1].y - kept[i].y;
    const para = usual > 0 && Number.isFinite(g) && (g > usual * PARA_GAP || g < 0);
    out += (para ? '\n\n' : '\n') + kept[i].text.trim();
  }
  return out;
}

function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/**
 * Splits text into words with a timing weight each: longer words and words before a pause
 * (comma, sentence end, paragraph end) stay up longer.
 * @returns {{word: string, weight: number, sentenceStart: boolean, paraEnd: boolean}[]}
 */
export function tokenize(text) {
  const out = [];
  const paras = dehyphenate(text ?? '').split(/\n[ \t]*\n/);
  for (const para of paras) {
    const words = para.split(/\s+/).filter(Boolean);
    words.forEach((word, i) => {
      const prev = out.at(-1);
      const paraEnd = i === words.length - 1;
      out.push({
        word,
        weight: lengthFactor(word) * pauseFactor(word, paraEnd),
        sentenceStart: !prev || prev.paraEnd || SENTENCE_END.test(prev.word),
        paraEnd,
      });
    });
  }
  return out;
}

function lengthFactor(word) {
  const n = [...word].length;
  return n > 12 ? 1.6 : n > 8 ? 1.3 : 1;
}

function pauseFactor(word, paraEnd) {
  if (paraEnd) return 2.5;
  if (SENTENCE_END.test(word)) return 2.2;
  if (CLAUSE_END.test(word)) return 1.5;
  return 1;
}

/**
 * How long each word stays up, in ms. Scaled so the whole text takes exactly as long as
 * `words × 60000 / wpm`: the rhythm varies, the average speed is what the reader picked.
 */
export function delays(tokens, wpm) {
  const total = (tokens.length * 60000) / clampWpm(wpm);
  const sum = tokens.reduce((s, t) => s + t.weight, 0) || 1;
  const base = total / sum;
  return tokens.map((t) => t.weight * base);
}

/**
 * The letter the eye should rest on (optimal recognition point), as an index into the word's
 * characters. Leading quotes and brackets are skipped.
 */
export function pivotIndex(word) {
  const chars = [...word];
  let lead = 0;
  while (lead < chars.length && !/[\p{L}\p{N}]/u.test(chars[lead])) lead++;
  if (lead === chars.length) return Math.floor((chars.length - 1) / 2);
  let end = chars.length;
  while (end > lead && !/[\p{L}\p{N}]/u.test(chars[end - 1])) end--;
  const n = end - lead;
  const band = n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
  return lead + Math.min(band, n - 1);
}

/** [start, end) of the sentence that word i is in. */
export function sentenceBounds(tokens, i) {
  let start = Math.min(Math.max(0, i), tokens.length - 1);
  while (start > 0 && !tokens[start].sentenceStart) start--;
  let end = start + 1;
  while (end < tokens.length && !tokens[end].sentenceStart) end++;
  return [start, end];
}

const RESTART_SENTENCE = 2; // words into a sentence after which ← goes back to its start

/** Where ← (dir -1) or → (dir 1) goes from word i: a sentence start. */
export function seekSentence(tokens, i, dir) {
  if (!tokens.length) return 0;
  const [start, end] = sentenceBounds(tokens, i);
  if (dir > 0) return end < tokens.length ? end : i;
  if (i - start >= RESTART_SENTENCE || start === 0) return start;
  return sentenceBounds(tokens, start - 1)[0];
}
