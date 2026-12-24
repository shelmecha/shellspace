// Links in sticky notes. A note always stores the full text; both versions show
// each link by its name only. This file also runs in the Herdr script runtime,
// so it uses the language alone and no URL class.

/** @typedef {{ start: number, end: number, url: string, label: string, named: boolean }} NoteLink */

const opener = /\[([^[\]\r\n]*)\]\((?=https?:\/\/|www\.)|https?:\/\/|(?<![a-z0-9])www\./giu;
const namedLink = /^\[[^[\]\r\n]*\]\((?:https?:\/\/|www\.)/i;
// An italic mark without its partner yet. A "_" inside a word is not a mark.
const openItalic = /(?:^|[^\p{L}\p{N}_])_(?![\s_])(?:[^_]|(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}]))*$/u;
const brackets = { ")": "(", "]": "[", "}": "{" };
const sentenceEnd = /[.,;:!?'`|’”»…。，、！？；：）」』】]/;
const labelLimit = 32;
// Characters without a shape. Pages and chat apps add them to copied addresses.
const unseen = /(?!\u200c|\u200d)\p{Cf}/u;

/** The end of the unbroken text at `start`, up to a closing bracket that has no partner. */
function addressEnd(body, start, closed) {
  let depth = 0;
  let at = start;
  for (; at < body.length && !/[\s<>"\p{Cc}]/u.test(body[at]); at++) {
    if (!closed) {
      // Addresses without a space between them are still separate.
      if (/[,;|]/.test(body[at]) && /^https?:\/\//i.test(body.slice(at + 1, at + 9))) break;
      if (at > start && /[a-z0-9\p{Cf}]h/iu.test(body.slice(at - 1, at + 1)) && /^https?:\/\//i.test(body.slice(at, at + 8))) break;
      if (body[at] === "[" && namedLink.test(body.slice(at, at + 200))) break;
    } else if (body[at] === "(") depth++;
    else if (body[at] === ")" && depth-- === 0) break;
  }
  return at;
}

/** Drops sentence punctuation, unpaired brackets and closing format marks after an address that follows `before`. */
function trimAddress(body, start, end, before) {
  const text = body.slice(start, end);
  const surplus = {};
  for (; end > start; end--) {
    const last = body[end - 1];
    if (sentenceEnd.test(last) || unseen.test(last)) continue;
    if (last === "_" && openItalic.test(before)) continue;
    if ((last === "*" || last === "~") && body[end - 2] === last) { end--; continue; }
    if (!Object.hasOwn(brackets, last)) break;
    surplus[last] ??= text.split(last).length - text.split(brackets[last]).length;
    if (surplus[last]-- <= 0) break;
  }
  return end;
}

function addressParts(address) {
  const match = address.match(/^(?:https?:\/\/)?([^/\\?#]*)([^?#]*)/i);
  // Text before "@" is a sign-in name, never the site.
  return { host: match[1].slice(match[1].lastIndexOf("@") + 1).toLowerCase(), path: match[2] };
}

function isAddress(address) {
  const { host } = addressParts(address);
  return /^https?:/i.test(address) ? /[\p{L}\p{N}]/u.test(host) : /^www\.[^.]+\.[^.]/i.test(host);
}

function oneLine(text) {
  return text.replace(/(?:(?!\u200c|\u200d)[\p{Cc}\p{Cf}\s])+/gu, " ").trim();
}

function limited(text, limit) {
  const characters = Array.from(text);
  return characters.length > limit ? characters.slice(0, limit - 1).join("").trimEnd() + "…" : text;
}

const twoPartEnding = /^(?:ac|co|com|edu|go|gob|gov|ne|net|or|org)$/;

function siteName(host) {
  const bare = host.replace(/^www\./, "") || host;
  if (bare === "youtu.be") return "youtube";
  if (bare.startsWith("[") || /^[\d.]+(?::\d+)?$/.test(bare)) return bare;
  const parts = bare.replace(/\.?(?::\d+)?$/, "").split(".");
  if (parts.length < 2) return bare;
  const country = parts.length > 2 && parts.at(-1).length === 2 && twoPartEnding.test(parts.at(-2));
  const name = parts.slice(0, country ? -2 : -1).join(".");
  return name.length > 3 ? name : parts.join(".");
}

// Steps in an address that say what to do with a page, not which page it is.
const plainSteps = /^(?:.|[a-z]{2}-[a-z]{2}|.*=.*|checks|commits?|dp|edit|files|home|index|preview|share|status|view|watch)$/i;

function isCode(word) {
  return word.length >= 25 || (word.length >= 8 && /\d/.test(word) && /\p{L}/u.test(word));
}

function pageWords(step) {
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(step)) return "";
  const name = step.replace(/\.(?:html?|php|aspx?)$/i, "");
  if (plainSteps.test(name)) return "";
  if (/\.[a-z]\w{0,4}$/i.test(name)) return name;
  const words = name.split(/[-_ ]+/).filter(Boolean);
  const title = words.length;
  while (words.length && isCode(words.at(-1))) words.pop();
  const readable = words.length === title ? word => !isCode(word)
    : word => /^(?:\p{Lu}?\p{Ll}+|\p{Lu}+|\d{1,6})$/u.test(word);
  if (!/\p{L}/u.test(words.join("")) || !words.every(readable)) return "";
  return words.length > 2 || /[_ ]/.test(name) ? words.join(" ") : words.join("-");
}

function pageName(path) {
  const steps = path.split(/[/\\]/).filter(Boolean).map(part => {
    // Some sites write a space as "+". The one in "C++" is a real plus.
    const step = part.replace(/(?<=[\p{L}\p{N}])\+(?=[\p{L}\p{N}])/gu, " ");
    try { return oneLine(decodeURIComponent(step)); } catch { return oneLine(step); }
  });
  for (let at = steps.length - 1; at >= 0; at--) {
    const words = pageWords(steps[at]);
    if (words) return words;
    const before = at > 0 && /^\d{1,6}(?:\.\d+)?$/.test(steps[at]) ? pageWords(steps[at - 1]) : "";
    if (before) return `${before} ${steps[at]}`;
  }
  return "";
}

function linkLabel(name, address) {
  const typed = oneLine(name.replace(/\*\*|~~|<\/?[iu]>/g, ""));
  if (/[^\p{M}\u200c\u200d]/u.test(typed) && !/^(?:https?:\/\/|www\.)/i.test(typed)) return limited(typed, 2 * labelLimit);
  const { host, path } = addressParts(address);
  const page = pageName(path);
  return limited(siteName(host), labelLimit) + (page ? ` · ${limited(page, labelLimit)}` : "");
}

/**
 * The links in a note, in order. `start` and `end` are string positions.
 * @param {string} body
 * @returns {NoteLink[]}
 */
export function noteLinks(body) {
  /** @type {NoteLink[]} */
  const links = [];
  const search = new RegExp(opener);
  // The text up to the last link, with every link as one letter.
  let plain = "";
  for (let match; (match = search.exec(body));) {
    const named = match[1] !== undefined;
    const from = named ? search.lastIndex : match.index;
    let end = addressEnd(body, from, named);
    // Without its closing bracket, only the address itself can be a link.
    if (named && body[end] !== ")") continue;
    // A site name has no comma, so the next site can follow one directly.
    const site = named ? null : body.slice(from, end).match(/^(?:https?:\/\/)?[^/\\?#,;|]*(?=[,;|])/i);
    if (site) end = from + site[0].length;
    if (!named) end = trimAddress(body, from, end, plain + body.slice(links.at(-1)?.end ?? 0, from));
    const address = body.slice(from, end).replace(new RegExp(unseen, "gu"), "");
    if (!isAddress(address)) continue;
    if (named) end++;
    // A character without its own width stays with the link it touches.
    let start = match.index;
    while (start > (links.at(-1)?.end ?? 0) && unseen.test(body[start - 1])) start--;
    end += body.slice(end).match(/^[\p{Cf}\p{M}]*/u)[0].length;
    plain += body.slice(links.at(-1)?.end ?? 0, start) + "x";
    links.push({
      start, end, named,
      url: /^www\./i.test(address) ? `https://${address}` : address,
      label: linkLabel(match[1] ?? "", address),
    });
    search.lastIndex = links.at(-1).end;
  }
  return links;
}

/**
 * The text a note shows, with each link's place in it.
 * @param {string} body
 * @param {Omit<NoteLink, "named">[]} [links] The links to shorten.
 */
export function shortNote(body, links = noteLinks(body)) {
  let text = "";
  let from = 0;
  const shown = links.map(link => {
    text += body.slice(from, link.start);
    const start = text.length;
    text += link.label;
    from = link.end;
    return { start, end: text.length, link };
  });
  return { text: text + body.slice(from), links: shown };
}

/**
 * The links to shorten after an edit. A typed link waits for the space after it;
 * a pasted link does not. An edit that adds nothing never shortens.
 * @param {string} before
 * @param {string} after
 * @param {{ start: number, end: number }[]} [folded] Links in `after` that are short already.
 * @param {{ start: number, end: number }[]} [was] Links in `before` that were short.
 */
export function linksToFold(before, after, folded = [], was = []) {
  const grown = after.length - before.length;
  const most = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < most && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (suffix < most && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  // A short link is one piece. When it is gone, text that looks the same is new.
  const ends = new Map(folded.map(range => [range.start, range.end]));
  for (const { start, end } of was) {
    if (ends.get(start) === end || ends.get(start + grown) === end + grown) continue;
    prefix = Math.min(prefix, start);
    suffix = Math.min(suffix, before.length - end);
  }
  if (grown <= 0 && prefix + suffix >= after.length) return [];
  // Repeated characters leave more than one possible place for the new text.
  const start = Math.min(prefix, before.length - suffix);
  const end = Math.max(prefix + grown, after.length - suffix);
  const pasted = grown > 1 || before.length - suffix > prefix;
  return noteLinks(after).filter(link => {
    if (folded.some(range => range.start === link.start && range.end === link.end)) return false;
    if (pasted && link.start < end && link.end > start) return true;
    if (link.named && link.end > start && link.end <= end) return true;
    const space = after.slice(link.end).search(/\s/) + link.end;
    return space >= Math.max(start, link.end) && space < end;
  });
}
