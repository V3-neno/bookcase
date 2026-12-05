// Picks books at random from Standard Ebooks and writes, for each one:
//   pipeline/sources/<slug>/description.md   the publisher's description (CC0)
//   pipeline/sources/<slug>/details.md       title, author, genres, reading lists (CC0 metadata)
//   pipeline/sources/<slug>/opening.md       the opening chapters (public domain text)
//   pipeline/jobs/<slug>.json                a page-engine job for the review
//   content/books/<slug>.json                what the site shows besides the review
//
// Everything is read from Standard Ebooks' public GitHub repositories (raw files and the
// GitHub API), not by scraping their website. Standard Ebooks dedicates its own work to the
// public domain (CC0) and the texts are public domain.
//
//   npx tsx scripts/fetch-books.ts --count 8          random books not fetched yet
//   npx tsx scripts/fetch-books.ts --repo mary-shelley_frankenstein

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import * as cheerio from "cheerio";
import TurndownService from "turndown";

const ROOT = join(import.meta.dirname, "..");
const PIPELINE = join(ROOT, "pipeline");
const CONTENT = join(ROOT, "content", "books");
const USER_AGENT = "bookcase-builder/0.1";
const RAW = "https://raw.githubusercontent.com/standardebooks";
const API = "https://api.github.com";
/** About how much of the opening the review is written from: enough to show what reading it is like, not enough to retell it */
const OPENING_CHARS = 5_000;

/** How a book page is organised. The sources still decide what it says. */
const BRIEF = [
  "A book page in four parts, each its own section:",
  "1. What the book is: author, form (novel, poems, play, essay…), genre, and its premise in a few sentences.",
  "2. Background: when and how it came to be written and published, how it was received, and its place on reading lists.",
  "3. What reading it is like: the voice, style and mood of the opening, with one or two short quotations. Do not retell the opening scene by scene.",
  "4. Who it suits: the kind of reader the sources suggest it is for, and where to read it free.",
  "No spoilers beyond the premise.",
].join("\n");
/** Not books: Standard Ebooks' tooling and website repositories */
const NOT_BOOKS = /^(tools|web|manual|standard-blackletter|sublime-text-se-plugin|vim-se|epubcheck|.*\.github.*)$/;

const turndown = new TurndownService({ headingStyle: "atx", emDelimiter: "*" });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sequential, spaced requests: a handful per book, never in parallel. */
async function get(url: string, accept = "*/*"): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    await sleep(400);
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: accept }, signal: AbortSignal.timeout(20_000) });
    if (res.ok) return res.text();
    if ((res.status === 403 || res.status === 429 || res.status >= 500) && attempt < 2) {
      await sleep(5_000 * (attempt + 1));
      continue;
    }
    throw new Error(`${res.status} for ${url}`);
  }
}

/** All book repositories, cached in pipeline/catalog.json (the GitHub API allows 60 requests an hour without a token). */
async function catalog(): Promise<string[]> {
  const path = join(PIPELINE, "catalog.json");
  if (existsSync(path)) return JSON.parse(await readFile(path, "utf8")) as string[];
  const names: string[] = [];
  for (let page = 1; page < 40; page++) {
    const batch = JSON.parse(await get(`${API}/orgs/standardebooks/repos?per_page=100&page=${page}&sort=full_name`, "application/vnd.github+json")) as {
      name: string;
      archived: boolean;
    }[];
    names.push(...batch.filter((r) => !r.archived && r.name.includes("_") && !NOT_BOOKS.test(r.name)).map((r) => r.name));
    if (batch.length < 100) break;
  }
  await mkdir(PIPELINE, { recursive: true });
  await writeFile(path, JSON.stringify(names, null, 1));
  return names;
}

interface BookMeta {
  slug: string;
  repo: string;
  title: string;
  subtitle: string | null;
  author: string;
  abstract: string | null;
  genres: string[];
  subjects: string[];
  collections: string[];
  /** The series it belongs to, and its place in it (Standard Ebooks' collection-type "series") */
  series: { name: string; position: number | null } | null;
  language: string;
  url: string;
  transcriptionSources: string[];
  fetchedAt: string;
}

/** Numbered sets that are really a series of novels (Standard Ebooks types them "set", like reading lists) */
const SERIES_SETS = new Set(["Chronicles of Barsetshire", "Palliser Novels"]);

function seriesOf($: cheerio.CheerioAPI): BookMeta["series"] {
  for (const el of $('meta[property="belongs-to-collection"]').toArray()) {
    const id = $(el).attr("id");
    const type = id ? $(`meta[property="collection-type"][refines="#${id}"]`).text().trim() : "";
    if (!id || (type !== "series" && !SERIES_SETS.has($(el).text().trim()))) continue;
    const position = Number($(`meta[property="group-position"][refines="#${id}"]`).text().trim());
    return { name: $(el).text().trim(), position: Number.isFinite(position) && position > 0 ? position : null };
  }
  return null;
}

function readOpf(xml: string, repo: string): { meta: BookMeta; descriptionHtml: string; spine: string[] } {
  const $ = cheerio.load(xml, { xml: true });
  const text = (sel: string) => $(sel).first().text().trim();
  const url = text("dc\\:identifier");
  if (!url.startsWith("https://standardebooks.org/ebooks/")) throw new Error(`${repo}: no Standard Ebooks identifier`);
  const slug = url.slice("https://standardebooks.org/ebooks/".length).replace(/\//g, "-");
  const meta: BookMeta = {
    slug,
    repo,
    title: text('dc\\:title[id="title"]') || text("dc\\:title"),
    subtitle: text('dc\\:title[id="subtitle"]') || null,
    author: $('dc\\:creator[id^="author"]').map((_, el) => $(el).text().trim()).get().join(" and ") || "Unknown",
    abstract: text('meta[property="schema:abstract"]') || null,
    genres: $('meta[property="schema:genre"]').map((_, el) => $(el).text().trim()).get(),
    subjects: $("dc\\:subject").map((_, el) => $(el).text().trim()).get(),
    collections: $('meta[property="belongs-to-collection"]').map((_, el) => $(el).text().trim()).get(),
    series: seriesOf($),
    language: text("dc\\:language") || "en",
    url,
    transcriptionSources: $("dc\\:source").map((_, el) => $(el).text().trim()).get(),
    fetchedAt: new Date().toISOString(),
  };
  // The description is HTML escaped inside the XML; .text() unescapes it
  const descriptionHtml = text("dc\\:description");
  const spine = $("spine itemref").map((_, el) => $(el).attr("idref") ?? "").get().filter(Boolean);
  return { meta, descriptionHtml, spine };
}

/** Chapters marked as the body of the book, in reading order, until about OPENING_CHARS. */
async function opening(repo: string, spine: string[]): Promise<{ markdown: string; files: string[] }> {
  const parts: string[] = [];
  const files: string[] = [];
  let chars = 0;
  for (const id of spine) {
    if (chars >= OPENING_CHARS) break;
    if (/^(titlepage|imprint|halftitlepage|colophon|uncopyright|toc|endnotes|loi|dedication|epigraph)/.test(id)) continue;
    const xhtml = await get(`${RAW}/${repo}/master/src/epub/text/${id}`);
    const $ = cheerio.load(xhtml, { xml: true });
    if (!($("body").attr("epub:type") ?? "").includes("bodymatter")) continue; // front or back matter
    $("a[epub\\:type='noteref']").remove();
    const md = turndown.turndown($("body").html() ?? "").replace(/\n{3,}/g, "\n\n").trim();
    parts.push(md);
    files.push(id);
    chars += md.length;
  }
  return { markdown: cutAtParagraph(parts.join("\n\n"), OPENING_CHARS), files };
}

/** The text up to the last paragraph break before `max` characters: never mid-sentence. */
function cutAtParagraph(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n\n", max);
  return text.slice(0, cut > max / 2 ? cut : max).trim();
}

function detailsMarkdown(m: BookMeta, openingFiles: string[]): string {
  const lines = [
    `- Title: ${m.title}${m.subtitle ? ` (${m.subtitle})` : ""}`,
    `- Author: ${m.author}`,
    m.genres.length ? `- Genre: ${m.genres.join(", ")}` : "",
    m.series ? `- Series: ${m.series.name}${m.series.position ? `, book ${m.series.position}` : ""}` : "",
    m.collections.length ? `- Appears on these lists: ${m.collections.filter((c) => c !== m.series?.name).join("; ")}` : "",
    m.abstract ? `- In one sentence: ${m.abstract}` : "",
    `- The text is in the public domain and free to read at Standard Ebooks: ${m.url}`,
    `- The opening of the book quoted in these sources: ${openingFiles.map((f) => f.replace(/\.xhtml$/, "").replace(/-/g, " ")).join(", ")}`,
  ];
  return `# Book details\n\n${lines.filter(Boolean).join("\n")}\n`;
}

async function fetchBook(repo: string): Promise<BookMeta> {
  const opf = await get(`${RAW}/${repo}/master/src/epub/content.opf`);
  const { meta, descriptionHtml, spine } = readOpf(opf, repo);
  const description = turndown.turndown(descriptionHtml).trim();
  if (description.length < 200) throw new Error(`${repo}: description too short (${description.length} chars)`);
  const open = await opening(repo, spine);
  if (open.markdown.length < 1_500) throw new Error(`${repo}: too little body text found`);

  const dir = join(PIPELINE, "sources", meta.slug);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "description.md"), `# ${meta.title}: the publisher's description\n\n${description}\n`);
  await writeFile(join(dir, "details.md"), detailsMarkdown(meta, open.files));
  await writeFile(join(dir, "opening.md"), `# The opening of ${meta.title}\n\n${open.markdown}\n`);

  await mkdir(join(PIPELINE, "jobs"), { recursive: true });
  await writeFile(
    join(PIPELINE, "jobs", `${meta.slug}.json`),
    JSON.stringify(
      {
        id: meta.slug,
        title: `${meta.title} by ${meta.author}`,
        topic: "Book review",
        audience:
          "Readers deciding whether to read this book: what it is, its background, what the opening is like, and what kind of reader it suits, as far as the sources say.",
        language: "en",
        brief: BRIEF,
        sources: [
          { file: `../sources/${meta.slug}/description.md`, title: `${meta.title}: the publisher's description`, url: meta.url },
          { file: `../sources/${meta.slug}/details.md`, title: "Book details" },
          { file: `../sources/${meta.slug}/opening.md`, title: `The opening of ${meta.title} (public domain text)` },
        ],
        models: {
          default: "anthropic/claude-haiku-5-5",
          check: "anthropic/claude-sonnet-5-5",
          coverage: "anthropic/claude-sonnet-5-5",
        },
        // The book page links its edition itself; restored links read awkwardly ("[Jane Austen’s](…)")
        limits: { restoreLinks: "none" },
      },
      null,
      2,
    ),
  );
  await mkdir(CONTENT, { recursive: true });
  await writeFile(join(CONTENT, `${meta.slug}.json`), JSON.stringify({ ...meta, openingFiles: open.files }, null, 2));
  return meta;
}

async function main() {
  const { values } = parseArgs({ options: { count: { type: "string", default: "0" }, repo: { type: "string", multiple: true } } });
  const want = Number(values.count);
  const repos = [...(values.repo ?? [])];
  if (want > 0) {
    const all = await catalog();
    const have = new Set(
      existsSync(join(PIPELINE, "jobs")) ? (await import("node:fs")).readdirSync(join(PIPELINE, "jobs")) : [],
    );
    const pool = all.filter((r) => !repos.includes(r));
    // Fisher–Yates shuffle, then take what we need (skipping books that fail to fetch)
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    let picked = 0;
    for (const repo of pool) {
      if (picked >= want) break;
      try {
        const m = await fetchBook(repo);
        if (have.has(`${m.slug}.json`)) continue;
        console.log(`fetched ${m.title} by ${m.author} (${m.slug})`);
        picked++;
      } catch (err) {
        console.log(`skipped ${repo}: ${(err as Error).message}`);
      }
    }
  }
  for (const repo of values.repo ?? []) {
    const m = await fetchBook(repo);
    console.log(`fetched ${m.title} by ${m.author} (${m.slug})`);
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
