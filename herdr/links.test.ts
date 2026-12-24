import { expect, test } from "bun:test";
import { linksToFold, noteLinks, shortNote } from "./mods/shellspace/links.js";

const urls = (body: string) => noteLinks(body).map(link => link.url);
const shown = (body: string) => shortNote(body).text;

test("a link's name is its site and page", () => {
  for (const [url, name] of [
    ["https://github.com/anthropics/claude-code", "github · claude-code"],
    ["https://github.com/a/b/pull/42/files", "github · pull 42"],
    ["https://github.com/a/b/blob/main/src/x_y.ts#L10", "github · x_y.ts"],
    ["https://github.com/a/my-repo/commit/0123456789abcdef0123456789abcdef01234567", "github · my-repo"],
    ["https://docs.google.com/document/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms/edit?usp=sharing", "docs.google · document"],
    ["https://docs.google.com/spreadsheets/d/1BxiM-s0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms/edit#gid=0", "docs.google · spreadsheets"],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube"],
    ["https://youtu.be/dQw4w9WgXcQ", "youtube"],
    ["https://www.notion.so/My-Page-Title-0123456789abcdef0123456789abcdef", "notion · My Page Title"],
    ["https://claude.ai/chat/550e8400-e29b-41d4-a716-446655440000", "claude · chat"],
    ["https://www.bbc.co.uk/news", "bbc.co.uk · news"],
    ["https://shop.example.com.au/products/red-shoes-2024", "shop.example · red shoes 2024"],
    ["https://en.wikipedia.org/wiki/Terminal_(macOS)", "en.wikipedia · Terminal (macOS)"],
    ["https://en.wikipedia.org/wiki/C%2B%2B", "en.wikipedia · C++"],
    ["https://www.google.com/maps/place/Eiffel+Tower", "google · Eiffel Tower"],
    ["http://localhost:3000/admin", "localhost:3000 · admin"],
    ["http://192.168.1.10:8080/", "192.168.1.10:8080"],
    ["https://[::1]:3000/abc", "[::1]:3000 · abc"],
    ["https://a.com", "a.com"],
    ["www.example.com/about-us.html", "example · about-us"],
    ["HTTPS://EXAMPLE.COM/Foo", "example · Foo"],
  ]) expect(shown(url)).toBe(name);
  expect(shown("https://example.com/" + "word-".repeat(20))).toBe("example · word word word word word word w…");
});

test("a name cannot hide the site or break the line", () => {
  expect(shown("https://google.com@evil.com/login")).toBe("evil · login");
  expect(shown("https://evil.com\\@google.com")).toBe("evil · @google.com");
  expect(shown("https://example.com/%E2%80%AEtxt%0Aline")).toBe("example · txt line");
  expect(shown("https://example.com/%E0%A4%A")).toBe("example");
  expect(shown("https://\u202emoc.evil/ [\u200d](https://a.com)")).toBe("moc.evil a.com");
  // An address without a site name still shows something to click.
  expect(shown("https://www./ https://www.?q=1")).toBe("www. www.");
  expect(shown("https://a.com/x\x1b[0m")).toBe("a.com\x1b[0m");
});

test("invisible characters stay in the note but not in the address", () => {
  const url = "https://x.com/abc";
  for (const body of [`${url}\u200b`, `\u200b${url}\u200e`, "https://\u200bx.com/\u00adabc", `[n](${url})\u200b`, `[n](${url})\ufe0f`]) {
    expect(noteLinks(`a ${body} b`)).toMatchObject([{ start: 2, end: 2 + body.length, url }]);
  }
  expect(urls(`${url}.\u200b ${url}\u200b${url}`)).toEqual([url, url, url]);
  expect(shown("https://x.com/\u0645\u06cc\u200c\u062e\u0648")).toBe("x.com · \u0645\u06cc\u200c\u062e\u0648");
});

test("a typed name replaces the site and page", () => {
  expect(shown("See [My doc](https://docs.google.com/x) now")).toBe("See My doc now");
  expect(noteLinks("[w](https://en.wikipedia.org/wiki/T_(x)) end")[0])
    .toEqual({ start: 0, end: 40, url: "https://en.wikipedia.org/wiki/T_(x)", label: "w", named: true });
  expect(shown("[**B** 👨‍👩‍👧](https://a.com)")).toBe("B 👨‍👩‍👧");
  expect(shown("[](https://a.com/x) [https://a.com/x](https://b.com/x)")).toBe("a.com b.com");
  // Without both brackets only the address is a link.
  expect(shown("[a](https://a.com/x")).toBe("[a](a.com");
  expect(shown('[b](https://a.com/x "t")')).toBe('[b](a.com "t")');
  expect(shown("[c](notes.txt) [d](javascript:alert(1))")).toBe("[c](notes.txt) [d](javascript:alert(1))");
});

test("only web addresses are links, without the text around them", () => {
  expect(urls("https:// http://. www. www.x foowww.b.com file:///c:/x javascript:alert(1) example.com a@b.com")).toEqual([]);
  expect(urls("www.x.y")).toEqual(["https://www.x.y"]);
  expect(urls("Sourcehttps://b.com")).toEqual(["https://b.com"]);
  expect(urls("https://a.com/xhttps://b.com[c](https://c.com)")).toEqual(["https://a.com/x", "https://b.com", "https://c.com"]);
  expect(urls("www.a.com,www.b.com|https://c.com;d https://a.com/x,www.y")).toEqual(["https://www.a.com", "https://www.b.com", "https://c.com", "https://a.com/x,www.y"]);
  expect(urls("https://web.archive.org/web/2020/https://b.com")).toEqual(["https://web.archive.org/web/2020/https://b.com"]);
  for (const around of ["(L).", "\"L\",", "L?!...", "`L`", "<L>", "**L**", "~~L~~", "_L_", "_see L_", "_a\nmy_file L_", "<u>L</u>", "([L])", "「L」。", "見てL", "**L**,"]) {
    expect(urls(around.replace("L", "https://x.com/abc"))).toEqual(["https://x.com/abc"]);
  }
  expect(urls("_a https://x.com/b_/c and https://x.com/abc_")).toEqual(["https://x.com/b_/c", "https://x.com/abc"]);
  expect(urls("_a_ my_file _ https://x.com/abc_")).toEqual(["https://x.com/abc_"]);
  // These endings belong to the address.
  for (const url of ["https://x.com/T_(x)", "https://x.com/abc_", "https://x.com/a*", "https://x.com/a/", "https://x.com/?q=[a]"]) {
    expect(urls(url + " x")).toEqual([url]);
  }
  expect(urls("https://a.com,https://b.com https://a.com/?u=https://b.com")).toEqual(["https://a.com", "https://b.com", "https://a.com/?u=https://b.com"]);
});

test("shown text keeps each link's place", () => {
  const body = "a https://a.com/x\r\nb [c](https://b.com) d";
  const { text, links } = shortNote(body);
  expect(text).toBe("a a.com\r\nb c d");
  expect(links.map(({ start, end }) => text.slice(start, end))).toEqual(["a.com", "c"]);
  expect(links.map(({ link }) => body.slice(link.start, link.end))).toEqual(["https://a.com/x", "[c](https://b.com)"]);
  expect(shortNote(body, []).text).toBe(body);
  expect(shortNote("").text).toBe("");
});

test("a typed link shortens after its space, a pasted link at once", () => {
  const url = "https://example.com/page";
  const type = (text: string, before = "", after = "") => {
    let folds = 0;
    for (let at = 0; at < text.length; at++) {
      folds += linksToFold(before + text.slice(0, at) + after, before + text.slice(0, at + 1) + after).length;
    }
    return folds;
  };
  const fold = (before: string, after: string, folded?: { start: number; end: number }[]) =>
    linksToFold(before, after, folded).map(link => after.slice(link.start, link.end));

  expect(type(url)).toBe(0);
  expect(type(url + " ")).toBe(1);
  expect(type(url + "\n")).toBe(1);
  expect(type(url + ". ")).toBe(1);
  expect(type(`**${url}** next words`)).toBe(1);
  expect(type(url + " ", "see ", " now")).toBe(1);
  expect(type(`[name](${url})`)).toBe(1);
  expect(type("more", url + " ")).toBe(0);

  expect(fold("", url)).toEqual([url]);
  expect(fold("a  b", `a ${url} b`)).toEqual([url]);
  expect(fold("a word b", `a ${url} b`)).toEqual([url]);
  expect(fold("", `${url} www.example.com/x`)).toEqual([url, "www.example.com/x"]);
  // An earlier link that Undo opened stays open.
  expect(fold(url + " ", `${url} www.example.com/x`)).toEqual(["www.example.com/x"]);
  // The new text can be shorter than the text it replaces.
  expect(fold("a much longer sentence than the link that replaces it b", `a ${url} b`)).toEqual([url]);
  const old = { start: 2, end: 2 + url.length + 5 };
  expect(linksToFold(`a ${url}/more b`, `a ${url} b`, [], [old])).toMatchObject([{ start: 2, end: 2 + url.length }]);
  expect(linksToFold(`a ${url}/more b`, "a  b", [], [old])).toEqual([]);
  // Undo and deletions never shorten.
  expect(fold(url + " x", url + " ")).toEqual([]);
  expect(fold(url, url)).toEqual([]);
});

test("a short link that grows becomes one link again", () => {
  const body = "https://example.com/page";
  const folded = [{ start: 0, end: body.length }];
  expect(linksToFold(body, body + "s", folded)).toEqual([]);
  expect(linksToFold(body + "s", body + "s ", folded)).toMatchObject([{ start: 0, end: 25 }]);
  expect(linksToFold(body, body + " ", folded)).toEqual([]);
});

test("a long note is read quickly", () => {
  const started = performance.now();
  for (const body of ["https://a.com/" + ")".repeat(2e5), "https://a.com/" + ".".repeat(2e5), "[".repeat(2e5),
    "_ https://a.com/x_ ".repeat(5e3), "https://a.com/x ".repeat(5e3)]) noteLinks(body);
  expect(performance.now() - started).toBeLessThan(2000);
});
