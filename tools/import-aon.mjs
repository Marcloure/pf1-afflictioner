/**
 * Build compendium sources from downloaded Archives of Nethys affliction pages.
 *
 * Usage: node tools/import-aon.mjs <raw dir> <pf1 sources.mjs>
 *   <raw dir>          folder with curses.txt, diseases.txt, poisons.txt (entry URLs) and pages/*.html
 *   <pf1 sources.mjs>  the PF1e system's module/registry/sources.mjs, read as text to map Paizo product links to source ids
 *
 * Writes packs-src/afflictions/**.json (one file per document) and packs-src/REVIEW.md
 * listing entries whose stat block couldn't be fully parsed.
 */

import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fieldForLabel, parseDefinition } from "../src/parser.mjs";
import { MODULE_ID } from "../src/const.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "packs-src", "afflictions");
const CORE_VERSION = "13.351";

const KINDS = {
  poison: { list: "poisons.txt", folder: "Poisons", img: "icons/magic/death/skull-poison-green.webp" },
  disease: { list: "diseases.txt", folder: "Diseases", img: "icons/magic/death/blood-corruption-vomit-red.webp" },
  curse: { list: "curses.txt", folder: "Curses", img: "icons/magic/perception/eye-ringed-glow-angry-red.webp" },
};

const [rawDir, sourcesFile] = process.argv.slice(2);
if (!rawDir || !sourcesFile) {
  console.error("Usage: node tools/import-aon.mjs <raw dir> <pf1 sources.mjs>");
  process.exit(1);
}

const sourceIds = readSourceIds(sourcesFile);
const sourceNames = readSourceNames(sourcesFile);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, "folders"), { recursive: true });

const review = [];
let count = 0;

for (const [kind, { list, folder, img }] of Object.entries(KINDS)) {
  const folderId = makeId(`folder:${kind}`);
  writeJson(path.join(OUT, "folders", `${kind}.json`), {
    _id: folderId,
    _key: `!folders!${folderId}`,
    name: folder,
    type: "Item",
    folder: null,
    sorting: "a",
    color: null,
    flags: {},
  });
  mkdirSync(path.join(OUT, kind), { recursive: true });

  const urls = readFileSync(path.join(rawDir, list), "utf8").split("\n").filter(Boolean);
  const seen = new Set();
  for (const url of urls) {
    const file = path.join(rawDir, "pages", `${url.replace(/[^A-Za-z0-9]+/g, "_")}.html`);
    let page;
    try {
      page = readFileSync(file, "utf8");
    }
    catch {
      review.push({ kind, name: url, problems: ["page not downloaded"] });
      continue;
    }

    const entry = parseEntry(page);
    if (!entry) {
      review.push({ kind, name: url, problems: ["no stat block found on the page"] });
      continue;
    }
    if (seen.has(entry.name.toLowerCase())) continue;
    seen.add(entry.name.toLowerCase());

    const { definition, warnings } = parseDefinition(entry.fields, { kind });
    if (warnings.length) review.push({ kind, name: entry.name, problems: warnings });

    const id = makeId(`${kind}:${entry.name}`);
    writeJson(path.join(OUT, kind, `${slug(entry.name)}.json`), {
      _id: id,
      _key: `!items!${id}`,
      name: entry.name,
      type: "buff",
      img,
      folder: folderId,
      system: {
        subType: "temp",
        description: { value: entry.description },
        sources: entry.sources,
      },
      flags: { [MODULE_ID]: { definition } },
      _stats: { coreVersion: CORE_VERSION },
    });
    count++;
  }
}

writeReview(review);
console.log(`Wrote ${count} afflictions to ${path.relative(ROOT, OUT)}; ${review.length} need review (packs-src/REVIEW.md).`);

/* -------------------------------------------- */

/**
 * Pull the name, stat-block fields, description HTML and sources out of an AoN entry page.
 */
function parseEntry(page) {
  const block = /LabelName_0">([\s\S]*?)<\/span>\s*<\/td>/.exec(page)?.[1];
  if (!block) return null;

  const name = capitalize(htmlToText(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(block)?.[1] ?? ""));
  if (!name) return null;

  // The stat block comes first; extra sections ("Description", "Alchemical Recipe") follow under <h3> headings
  const [statBlock, ...sectionParts] = block.replace(/<h1[^>]*>[\s\S]*?<\/h1>/, "").split(/<h3[^>]*>/i);

  // Lines are separated by <br>; a line holds one or more "<b>Label</b> value" pairs separated by ";"
  const fields = {};
  const sources = [];
  const statLines = [];
  const prose = [];
  for (const rawLine of statBlock.split(/<br\s*\/?>/i)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!line.startsWith("<b>")) {
      prose.push(line);
      continue;
    }

    const pairs = [...line.matchAll(/<b>([^<]+)<\/b>([\s\S]*?)(?=<b>|$)/g)];
    const kept = [];
    for (const [, label, rawValue] of pairs) {
      const value = decodeEntities(rawValue, { keepMarkup: true }).replace(/;\s*$/, "").trim();
      if (/^source$/i.test(label.trim())) {
        sources.push(...parseSources(value));
        continue;
      }
      const field = fieldForLabel(label);
      if (field) {
        const text = htmlToText(value);
        fields[field.key] = field.prefix ? `${field.prefix} ${text}` : text;
      }
      kept.push(`<strong>${label.trim()}</strong> ${cleanHtml(value)}`);
    }
    if (kept.length) statLines.push(kept.join("; "));
  }

  const sections = sectionParts.map((part) => {
    const [title, content = ""] = part.split(/<\/h3>/i);
    const paragraphs = content
      .split(/<br\s*\/?>/i)
      .map(cleanHtml)
      .filter(Boolean)
      .map((p) => `<p>${p}</p>`);
    return `<h3>${htmlToText(title)}</h3>${paragraphs.join("")}`;
  });

  const description = [
    ...statLines.map((l) => `<p>${l}</p>`),
    ...prose.map((p) => `<p>${cleanHtml(p)}</p>`),
    ...sections,
  ].join("");

  return { name, fields, description, sources };
}

/**
 * "<a href=…/products/btpy8tmc…><i>Ultimate Equipment pg. 111</i></a>, <a…>…</a>" → PF1e source entries
 */
function parseSources(html) {
  const out = [];
  for (const [, href, label] of html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const text = htmlToText(label);
    const pages = /\bpgs?\.\s*([\d,\s–-]+)/i.exec(text)?.[1]?.trim();
    const title = text.replace(/\s*\bpgs?\.\s*[\d,\s–-]+$/i, "").trim();
    const code = /(btpy[a-z0-9]+)/i.exec(href)?.[1]?.toLowerCase();
    const id = (code && sourceIds.get(code)) || sourceNames.get(normalizeTitle(title)) || sourceNames.get(issueKey(title));
    out.push(id ? { id, ...(pages && { pages }) } : { title, ...(pages && { pages }) });
  }
  return out;
}

/**
 * Map Paizo product codes (from the source registry URLs) to PF1e source ids, e.g. "btpy8tmc" → "PZO1123".
 * The registry file is only read as text.
 */
function readSourceIds(file) {
  const text = readFileSync(file, "utf8");
  const map = new Map();
  for (const [, id, body] of text.matchAll(/^\s{4}(\w+): \{([\s\S]*?)^\s{4}\},?$/gm)) {
    const code = /url: "https?:\/\/(?:www\.)?paizo\.com\/[^"]*?(btpy[a-z0-9]+)/i.exec(body)?.[1];
    if (code && !map.has(code.toLowerCase())) map.set(code.toLowerCase(), id);
  }
  return map;
}

/**
 * Map normalized source names to PF1e source ids, for registry entries without a product URL.
 */
function readSourceNames(file) {
  const text = readFileSync(file, "utf8");
  const map = new Map();
  for (const [, id, body] of text.matchAll(/^\s{4}(\w+): \{([\s\S]*?)^\s{4}\},?$/gm)) {
    const name = /name: "([^"]+)"/.exec(body)?.[1];
    if (!name) continue;
    for (const key of [normalizeTitle(name), issueKey(name)]) {
      if (key && !map.has(key)) map.set(key, id);
    }
  }
  return map;
}

function normalizeTitle(title) {
  return title.toLowerCase().replace(/&/g, " and ").replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Adventure path issues by title, since the numbering differs: AoN's "Pathfinder #41: The Thousand Fangs Below"
 * is the registry's "Serpent's Skull #5: The Thousand Fangs Below". Both become "issue: the thousand fangs below".
 */
function issueKey(title) {
  const m = /#\d+:\s*(.+)$/.exec(title);
  return m ? `issue: ${normalizeTitle(m[1])}` : null;
}

/** Keep basic formatting, drop links (keeping their text), attributes and stray markup */
function cleanHtml(html) {
  return decodeEntities(
    html
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1")
      .replace(/<(\/?)b>/gi, "<$1strong>")
      .replace(/<(\/?)(i|em|strong|sup|sub)\b[^>]*>/gi, "<$1$2>")
      .replace(/<(?!\/?(?:i|em|strong|sup|sub)>)[^>]+>/gi, "")
      .replace(/\s+/g, " ")
      .trim(),
    { keepMarkup: true },
  );
}

function htmlToText(html) {
  return decodeEntities(html.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}

function decodeEntities(text, { keepMarkup = false } = {}) {
  const named = { amp: "&", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", times: "×", frac12: "½" };
  const out = text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (all, n) => (keepMarkup && (n === "lt" || n === "gt") ? all : (named[n] ?? { lt: "<", gt: ">" }[n] ?? all)));
  return out;
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function slug(s) {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Stable 16-character id, so rebuilding doesn't change document ids.
 * The salt keeps the module's original id on purpose: changing it would give every compendium entry a new id.
 */
function makeId(key) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = createHash("sha256").update(`pf1-afflictions:${key}`).digest();
  return Array.from(bytes.subarray(0, 16), (b) => chars[b % chars.length]).join("");
}

function writeJson(file, data) {
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function writeReview(entries) {
  const lines = [
    "# Afflictions needing review",
    "",
    "Generated by `tools/import-aon.mjs`. These entries were imported, but part of their stat block couldn't be",
    "parsed, so the affected setting was left empty. Fix them in Foundry (Affliction section on the buff's Details tab)",
    "or improve the parser and re-import.",
    "",
  ];
  for (const kind of Object.keys(KINDS)) {
    const list = entries.filter((e) => e.kind === kind);
    if (!list.length) continue;
    lines.push(`## ${KINDS[kind].folder} (${list.length})`, "");
    for (const e of list) lines.push(`- **${e.name}**: ${e.problems.join("; ")}`);
    lines.push("");
  }
  writeFileSync(path.join(ROOT, "packs-src", "REVIEW.md"), lines.join("\n"));
}
