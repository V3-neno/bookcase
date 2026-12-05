import { Marked, type Token } from "marked";
import type { Book } from "./books";

// A review as the chapters of a book: split at its ## headings, each chapter a list of HTML
// blocks (paragraphs, lists, quotes, subheadings) that the reader pages through. The blocks
// are cut into pages in the browser, where the real page size is known.

export interface Chapter {
  title: string;
  blocks: string[];
}

export interface BookContent {
  slug: string;
  title: string;
  author: string;
  form: string;
  url: string;
  chapters: Chapter[];
  sources: { title: string; url?: string }[];
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Raw HTML in the text is shown as text, never rendered
const marked = new Marked({ gfm: true, renderer: { html: ({ text }) => escapeHtml(text) } });

export function bookContent(book: Book): BookContent {
  const chapters: Chapter[] = [{ title: "Introduction", blocks: [] }];
  for (const token of marked.lexer(book.review ?? "") as Token[]) {
    if (token.type === "space") continue;
    if (token.type === "heading" && token.depth <= 2) {
      chapters.push({ title: token.text, blocks: [] });
      continue;
    }
    chapters[chapters.length - 1].blocks.push(marked.parser([token]).trim());
  }
  return {
    slug: book.slug,
    title: book.title,
    author: book.author,
    form: book.form,
    url: book.url,
    chapters: chapters.filter((c) => c.blocks.length > 0),
    sources: book.sources,
  };
}
