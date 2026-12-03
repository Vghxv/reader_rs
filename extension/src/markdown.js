// Note body → safe HTML: Markdown (marked) + math (KaTeX), sanitized with DOMPurify.
import { marked } from '../vendor/marked/marked.esm.js';
import DOMPurify from '../vendor/dompurify/purify.es.mjs';
import katex from '../vendor/katex/katex.mjs';
import { extractMath, PH_RE } from './math.js';
import { TAG_RE, cleanTag, tagKey } from './tags.js';

marked.setOptions({ gfm: true, breaks: true });

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

const cache = new Map();
const CACHE_MAX = 2000;

export function renderMarkdown(src) {
  const hit = cache.get(src);
  if (hit !== undefined) return hit;
  const { text, math } = extractMath(src);
  const html = markTags(DOMPurify.sanitize(marked.parse(text)));
  const out = html.replace(PH_RE, (_, i) => {
    const m = math[Number(i)];
    return katex.renderToString(m.tex, { displayMode: m.display, throwOnError: false, output: 'html' });
  });
  if (cache.size > CACHE_MAX) cache.clear();
  cache.set(src, out);
  return out;
}

/** Wraps #tags in text (not in code or links) in clickable chips. */
function markTags(html) {
  if (!html.includes('#')) return html;
  const t = document.createElement('template');
  t.innerHTML = html;
  const walker = document.createTreeWalker(t.content, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.nodeValue.includes('#') && !n.parentElement?.closest('code, pre, a')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const v = node.nodeValue;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of v.matchAll(TAG_RE)) {
      const tag = cleanTag(m[2]);
      const start = m.index + m[1].length;
      frag.append(v.slice(last, start));
      const chip = document.createElement('span');
      chip.className = 'tag';
      chip.dataset.tag = tagKey(tag);
      chip.title = `Show only #${tag}`;
      chip.textContent = `#${tag}`;
      frag.append(chip);
      last = start + 1 + tag.length;
    }
    if (last === 0) continue;
    frag.append(v.slice(last));
    node.replaceWith(frag);
  }
  return t.innerHTML;
}
