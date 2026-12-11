siteTitle = "progrium.xyz";
siteDescription = "Jeff Lindsay, aka progrium. Simple tools that make computers more programmable.";

// The one-line "now" on the homepage. Edit freely.
now = "🐇 getting h9 ready for a first preview";


// Listmonk's public subscription form: its base URL and the list's UUID
// (Lists → the list → UUID). The list must be public.
newsletterHost = "https://list.progrium.io";
newsletterList = "2d986725-cabc-4de4-81ea-294cee946cf6";
newsletterAction = `${newsletterHost}/subscription/form`;

// The footer's "edit" link points at a page's source file in this repo.
sourceRepo = "https://github.com/progrium/progrium.xyz/blob/main";
// taragen doesn't expose a page's source file, so rebuild it from the page.
// A generated page links to its template: each param value in the path goes
// back to its [name]. The extension comes from how the source starts:
// frontmatter is Markdown, a tag is HTML, anything else is JSX.
sourceFile = (p) => {
  if (!p.src) return null;
  let segs = p.path.split("/").filter(Boolean);
  if (p.params) {
    const names = Object.keys(p.params);
    segs = segs.map(s => {
      const name = names.find(n => String(p.params[n]) === s);
      return name ? `[${name}]` : s;
    });
  }
  const ext = p.params ? ".jsx" : p.src.startsWith("---") ? ".md" : p.src.trimStart().startsWith("<") ? ".html" : ".jsx";
  const base = segs.join("/");
  return p.isDir ? `${base ? base + "/" : ""}index${ext}` : `${base}${ext}`;
};
sourceURL = (p) => { const f = sourceFile(p); return f && `${sourceRepo}/${f.replace(/\[/g, "%5B").replace(/\]/g, "%5D")}`; };

elsewhere = [
  ["email", "mailto:progrium+web@gmail.com"],
  ["github", "https://github.com/progrium"],
  ["mastodon", "https://mas.to/@progrium"],
  ["bsky", "https://bsky.app/profile/progrium.bsky.social"],
  ["x", "https://x.com/progrium"],
];

// Projects live in projects/<slug>.md. Frontmatter is the entry on /projects;
// a file with a body also gets its own page. Callers pass the listing in:
// projectList(pages("projects"))
projectGroups = ["now", "earlier", "communities", "other"];
hasStory = (p) => stripTags(p.body).trim() !== "";
startYear = (p) => Number(String(p.years || "").slice(0, 4)) || 0;
projectList = (list) => list.filter(p => !p.isDir && p.group)
  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || startYear(b) - startYear(a) || a.title.localeCompare(b.title));
projectHref = (p) => hasStory(p) ? p.path : `/projects#${p.slug}`;

// ---------- dates ----------
months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
monthName = (mm) => months[Number(mm) - 1];
shortDate = (date) => `${months[Number(date.slice(5, 7)) - 1].slice(0, 3)} ${date.slice(8, 10)}`;
today = () => new Date().toISOString().slice(0, 10);

// ---------- entries ----------
// What kind of thing a page is. Articles live in /articles, docs in /docs.
// In /logs, an entry with a `link` is a share; everything else is a log.
// `podcast: true` makes an entry a podcast episode: it shows its YouTube
// link like a video, with the transcript as its body.
kindOf = (p) => {
  if (p.path.startsWith("/articles/")) return "article";
  if (p.path.startsWith("/docs/")) return "doc";
  if (p.path.startsWith("/logs/")) {
    if (p.podcast) return "podcast";
    if (p.link) return youtubeID(p.link) ? "video" : "link";
    return "log";
  }
  return "page";
};
// Generated pages carry a params object. (Real pages from pages() currently
// expose params as a function, so `!p.params` alone doesn't work.)
isGenerated = (p) => !!p.params && typeof p.params === "object";
isEntry = (p) => !isGenerated(p) && !p.isDir && !!p.date && !p.contentType && ["article", "log", "link", "video", "podcast", "doc"].includes(kindOf(p));
// Globals run in their own VM without pages(), so callers pass the listing in:
// entries(pages({ path: [...] }))
entries = (list) => list.filter(isEntry).reverse();

stripTags = (html) => (html || "").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
paragraphs = (html) => ((html || "").match(/<p[\s>][\s\S]*?<\/p>/g) || []);
firstSentence = (text) => {
  const m = text.match(/^[\s\S]*?[.!?…](\s|$)/);
  return (m ? m[0] : text).trim();
};
clip = (text, n) => text.length > n ? text.slice(0, n).replace(/\s+\S*$/, "") + "…" : text;
// How many opening paragraphs an article shows on the homepage.
// Set `excerpt_paragraphs: 3` in an article's front matter to change it.
excerptLength = (p) => { const n = Number(p.excerpt_paragraphs); return Number.isInteger(n) && n > 0 ? n : 2; };
minutes = (p) => Math.max(1, Math.round(stripTags(p.body).split(/\s+/).length / 230));
dek = (p) => p.description || clip(firstSentence(stripTags(paragraphs(p.body)[0] || "")), 180);
// The meta/social-card description. A derived one always trails off with an
// ellipsis (a final period gives way to it) so it reads as a teaser.
cardDek = (p) => {
  if (p.description) return p.description;
  const d = dek(p);
  return d && !d.endsWith("…") ? d.replace(/\.$/, "") + "…" : d;
};
// A log's name, wherever a title is needed: its first sentence.
// A log's emoji, prefixed to its title in plain-text contexts.
emojiTitle = (p, t) => p.emoji ? `${p.emoji} ${t}` : t;
entryTitle = (p) => p.title || clip(firstSentence(stripTags(paragraphs(p.body)[0] || "")), 90) || p.date;

domain = (url) => { const m = (url || "").match(/^https?:\/\/(?:www\.)?([^/]+)/); return m ? m[1] : ""; };
youtubeID = (url) => {
  const m = (url || "").match(/(?:youtube\.com\/(?:watch\?v=|embed\/|live\/)|youtu\.be\/)([\w-]{6,})/);
  return m ? m[1] : null;
};


groupByYear = (list) => list.reduce((groups, p) => {
  const y = p.date.slice(0, 4);
  const last = groups[groups.length - 1];
  if (last && last.year === y) last.items.push(p);
  else groups.push({ year: y, items: [p] });
  return groups;
}, []);

// ---------- share cards ----------
wrap = (text, font, width) => text.split(/\s+/).reduce((lines, word) => {
  const last = lines[lines.length - 1];
  if (last !== undefined && measureText(`${last} ${word}`, font) <= width) lines[lines.length - 1] = `${last} ${word}`;
  else lines.push(word);
  return lines;
}, []);
