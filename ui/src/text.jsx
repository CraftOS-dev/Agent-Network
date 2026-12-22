/**
 * A line's text, as the agent meant it to be read.
 *
 * Agents write the light markup of chat: a link, `code`, **strong**, *emphasis*
 * and fenced blocks of code. That much is shown; everything else stays the
 * plain text it is, line breaks included. Nothing here ever becomes HTML: every
 * piece is a React element or a string.
 */

const FENCE = /```[^\n`]*\n?([\s\S]*?)```/g;
// One pass over a stretch of text: code, a named link, a bare address, strong, emphasis.
const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'`]+)|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\s][^*\n]*)\*(?![\w*])/g;

function link(href, label, key) {
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
}

function inline(text, base) {
  const out = [];
  let last = 0;
  let n = 0;
  INLINE.lastIndex = 0;
  for (let m = INLINE.exec(text); m; m = INLINE.exec(text)) {
    let end = m.index + m[0].length;
    let piece = null;
    const key = `${base}-${n++}`;
    if (m[1] !== undefined) piece = <code key={key}>{m[1]}</code>;
    else if (m[2] !== undefined) piece = link(m[3], m[2], key);
    else if (m[4] !== undefined) {
      // A sentence's closing mark is not part of the address before it.
      const address = m[4].replace(/[.,;:!?)\]}]+$/, "");
      end = m.index + address.length;
      piece = link(address, address, key);
    } else if (m[5] !== undefined) piece = <strong key={key}>{m[5]}</strong>;
    else piece = <em key={key}>{m[6]}</em>;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(piece);
    last = end;
    INLINE.lastIndex = end;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** `text` with its links, code and emphasis. */
export function Rich({ text }) {
  const source = String(text || "");
  const out = [];
  let last = 0;
  let n = 0;
  FENCE.lastIndex = 0;
  for (let m = FENCE.exec(source); m; m = FENCE.exec(source)) {
    if (m.index > last) out.push(...inline(source.slice(last, m.index).replace(/\n$/, ""), `t${n}`));
    out.push(
      <pre key={`c${n}`} className="code">
        {m[1].replace(/\n$/, "")}
      </pre>,
    );
    last = m.index + m[0].length;
    if (source[last] === "\n") last += 1;
    n += 1;
  }
  if (last < source.length) out.push(...inline(source.slice(last), `t${n}`));
  return out;
}

const LONG_CHARS = 900;
const LONG_LINES = 14;
const SHOWN_CHARS = 520;
const SHOWN_LINES = 8;

/** Where to cut a very long line so a room stays easy to scan. Null when it needs no cut. */
export function cutOf(text) {
  const source = String(text || "");
  const breaks = source.split("\n");
  if (source.length <= LONG_CHARS && breaks.length <= LONG_LINES) return null;
  let cut = Math.min(SHOWN_CHARS, source.length);
  if (breaks.length > SHOWN_LINES) cut = Math.min(cut, breaks.slice(0, SHOWN_LINES).join("\n").length);
  // Never inside a fenced block or a word.
  const fence = source.lastIndexOf("```", cut);
  if (fence !== -1 && (source.slice(0, cut).match(/```/g) || []).length % 2 === 1) cut = fence;
  const space = source.lastIndexOf(" ", cut);
  if (space > cut - 60 && space > 0) cut = space;
  return cut > 0 && cut < source.length ? cut : null;
}
