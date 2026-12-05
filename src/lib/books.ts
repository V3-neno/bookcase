import fs from "node:fs";
import path from "node:path";

// The books are files committed to the repo (content/books/<slug>.json and .md), written by
// scripts/fetch-books.ts and page-engine. They are read synchronously, so every page is
// prerendered at build time and the site needs no data service at runtime.

const DIR = path.join(process.cwd(), "content", "books");

export interface Book {
  slug: string;
  title: string;
  subtitle: string | null;
  author: string;
  abstract: string | null;
  /** What kind of book: Novel, Poetry, Play, Nonfiction, Short stories (from the genres and subjects) */
  form: string;
  genres: string[];
  subjects?: string[];
  collections: string[];
  /** The series it belongs to and its place in it, if any */
  series?: { name: string; position: number | null } | null;
  url: string;
  openingFiles: string[];
  /** The review, without its front matter; null until page-engine has written it */
  review: string | null;
  /** Each section of the review and the sources it was checked against, from the front matter */
  sources: { title: string; url?: string }[];
}

/** The review body without the front matter and without the restored-links block (the page links the edition itself). */
function readReview(file: string): { body: string; sources: Book["sources"] } | null {
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, "utf8");
  const match = text.match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/);
  if (!match) return null;
  const [, front, body] = match;
  const sources: Book["sources"] = [];
  for (const m of front.matchAll(/^ {2}- title: (".*")(?:\n {4}url: (".*"))?/gm)) {
    sources.push({ title: JSON.parse(m[1]) as string, url: m[2] ? (JSON.parse(m[2]) as string) : undefined });
  }
  return { body: body.replace(/\n## Links and tools\n[\s\S]*?(?=\n## |\s*$)/, "").trim(), sources };
}

/** The kind of book, from Standard Ebooks' genres (Poetry, Drama, Nonfiction…) and library subjects. */
function formOf(genres: string[], subjects: string[] = []): string {
  if (genres.includes("Poetry")) return "Poetry";
  if (genres.includes("Drama")) return "Play";
  if (genres.includes("Nonfiction") || genres.includes("Philosophy")) return "Nonfiction";
  if (subjects.some((s) => /short stories/i.test(s))) return "Short stories";
  return "Novel";
}

const surname = (author: string) => author.split(" and ")[0].trim().split(/\s+/).at(-1) ?? author;

function load(): Book[] {
  if (!fs.existsSync(DIR)) return [];
  return fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const meta = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")) as Omit<Book, "review" | "sources" | "form">;
      const review = readReview(path.join(DIR, f.replace(/\.json$/, ".md")));
      return { ...meta, form: formOf(meta.genres, meta.subjects), review: review?.body ?? null, sources: review?.sources ?? [] };
    })
    .filter((b) => b.review)
    // Shelved by the author's surname, then title
    .sort((a, b) => surname(a.author).localeCompare(surname(b.author)) || a.title.localeCompare(b.title));
}

const BOOKS = load();

export function allBooks(): Book[] {
  return BOOKS;
}

export function getBook(slug: string): Book | undefined {
  return BOOKS.find((b) => b.slug === slug);
}

/** Cloth colours for spines and covers, picked by a stable hash of the slug. */
const CLOTHS = [
  { cloth: "#6b1f24", ink: "#e8c98a" }, // oxblood
  { cloth: "#1f3b2d", ink: "#d9bf7a" }, // forest
  { cloth: "#1c2a44", ink: "#d8c08a" }, // navy
  { cloth: "#8a5a1c", ink: "#f3e1b6" }, // ochre
  { cloth: "#4a2340", ink: "#e5c690" }, // plum
  { cloth: "#1d4a4f", ink: "#e9d39c" }, // teal
  { cloth: "#2b2725", ink: "#cfb27a" }, // charcoal
  { cloth: "#7c3b22", ink: "#f0d7a3" }, // rust
  { cloth: "#3e4a24", ink: "#e6d49a" }, // olive
  { cloth: "#5b5f6b", ink: "#f1e6c8" }, // slate
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * How a book looks on the shelf: colour, height and thickness, stable per book. The books of a
 * series share a binding (colour, height, bands); only their thickness differs.
 */
export function bookLook(slug: string, series?: Book["series"]) {
  const h = series ? hash(series.name) : hash(slug);
  const { cloth, ink } = CLOTHS[h % CLOTHS.length];
  return {
    cloth,
    ink,
    // Unsigned shifts: h is a uint32, and >> on one above 2^31 goes negative (books 10 px thick)
    height: 205 + (h % 7) * 9, // px
    thickness: 38 + ((hash(slug) >>> 4) % 5) * 7, // px
    bands: 1 + ((h >>> 8) % 3),
  };
}
