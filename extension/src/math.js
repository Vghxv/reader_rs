// Finds LaTeX math in note text so it can be kept away from the Markdown parser.
// Supports $$…$$ and \[…\] (display), $…$ and \(…\) (inline). Code spans and fenced
// code blocks are left alone. `\$` is a literal dollar sign. A `$` only opens inline
// math when it is not followed by a space, and only closes when not preceded by a space
// and not followed by a digit, so "costs $5 and $10" stays text.

export const PH = (i) => `KXMATHPH${i}XK`;
export const PH_RE = /KXMATHPH(\d+)XK/g;

const CODE_PH = (i) => `KXCODEPH${i}XK`;
const CODE_RE = /KXCODEPH(\d+)XK/g;

/**
 * @param {string} src
 * @returns {{text: string, math: {tex: string, display: boolean}[]}}
 */
export function extractMath(src) {
  // 1. Protect code.
  const code = [];
  let text = src.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?(\n\2[^\n]*(?=\n|$)|$)/g, (m) => {
    code.push(m);
    return CODE_PH(code.length - 1);
  });
  text = text.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (m) => {
    code.push(m);
    return CODE_PH(code.length - 1);
  });

  // 2. Pull out math.
  const math = [];
  const take = (tex, display) => {
    math.push({ tex: tex.trim(), display });
    return PH(math.length - 1);
  };
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => take(tex, true));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => take(tex, true));
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => take(tex, false));
  text = text.replace(/(^|[^\\$])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (_, pre, tex) => pre + take(tex, false));
  text = text.replace(/\\\$/g, '$');

  // 3. Put code back.
  text = text.replace(CODE_RE, (_, i) => code[Number(i)]);
  return { text, math };
}
