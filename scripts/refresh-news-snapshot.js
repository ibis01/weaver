const fs = require("fs");
const path = require("path");

const feeds = [
  ["CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/"],
  ["Cointelegraph", "https://cointelegraph.com/rss"],
  ["Decrypt", "https://decrypt.co/feed"],
];

// WP-01S-R: decode() repairs for two CodeQL findings at this site.
//
// 1. js/double-escaping — the old chain decoded `&amp;` FIRST, so a
//    double-encoded value like "&amp;lt;" became "&lt;" and then "<":
//    one pass performed two levels of unescaping. Entity decoding now
//    ends with `&amp;` LAST, which gives single-pass semantics (one
//    pass decodes exactly one encoding level).
// 2. js/incomplete-multi-character-sanitization — the old chain
//    stripped tags BEFORE entity decoding, so "&lt;script&gt;"
//    re-materialized "<script" AFTER the sanitizer had run (removed
//    sequence reintroduced). The structure is now decode-then-strip:
//    entities are decoded first (once), and ALL markup removal happens
//    in a single final pass — well-formed tags are removed cleanly and
//    any surviving angle bracket is removed by splitting on the
//    metacharacters themselves, so no tag-like sequence (paired or
//    unterminated "<script") can survive the function.
function decode(value) {
  // Single-pass entity decoding, `&amp;` strictly last.
  let out = String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
  // Final single markup-removal pass, AFTER decoding: remove
  // well-formed tags (clean text, no stray tag letters), then remove
  // every remaining angle-bracket metacharacter by splitting on them
  // — an unterminated "<script" fragment cannot survive this.
  // The tag pattern uses [^<] (matches ">"), so nested markup like
  // "<scr<script>ipt>" collapses instead of re-forming a tag after
  // the strip.
  out = out
    .replace(/<[^<]*>/g, "")
    .split("<")
    .join("")
    .split(">")
    .join("");
  return out.replace(/\s+/g, " ").trim();
}
function tag(item, name) {
  const match = item.match(
    new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"),
  );
  return match ? decode(match[1]) : "";
}

(async () => {
  const articles = [];
  for (const [source, url] of feeds) {
    const response = await fetch(url, {
      headers: { "User-Agent": "WeaverSnapshot/1.0" },
    });
    if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
    const xml = await response.text();
    for (const item of xml.match(/<item\b[\s\S]*?<\/item>/gi) || []) {
      const title = tag(item, "title");
      const link = tag(item, "link");
      const description = tag(item, "description");
      const pubDate = tag(item, "pubDate");
      if (title && /^https?:\/\//i.test(link))
        articles.push({ source, title, link, description, pubDate });
    }
  }
  const unique = [
    ...new Map(articles.map((item) => [item.link, item])).values(),
  ]
    .sort((a, b) => (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0))
    .slice(0, 60);
  if (!unique.length) throw new Error("No RSS articles were normalized");
  fs.writeFileSync(
    path.join(__dirname, "../data/news.json"),
    `${JSON.stringify(unique, null, 2)}\n`,
  );
  console.log(`Wrote ${unique.length} news articles`);
})();
