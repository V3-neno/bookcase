"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { BookContent } from "@/lib/chapters";

/** Page size, and whether two pages fit side by side. Shared by the book in hand and the open book. */
export interface Layout {
  w: number;
  h: number;
  spread: boolean;
}

export function bookLayout(): Layout {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let h = Math.min(vh * 0.78, 660);
  let w = h * 0.68;
  const spread = 2 * w <= vw * 0.94;
  if (!spread) {
    w = Math.min(vw * 0.88, w);
    h = Math.min(w / 0.68, vh * 0.8);
    w = h * 0.68;
  }
  return { w, h, spread };
}

export interface CoverBook {
  title: string;
  author: string;
  abstract: string | null;
  form: string;
  genres: string[];
}

/** The front cover: kind of book, genres, title, author and the one-sentence summary. */
export function CoverFace({ book, action }: { book: CoverBook; action: string }) {
  const genres = book.genres.filter((g) => g !== book.form && g !== "Fiction");
  return (
    <span className="fb-frame">
      <span className="fb-kicker">
        {book.form}
        {genres.length > 0 && <> · {genres.join(", ")}</>}
      </span>
      <span className="fb-title">{book.title}</span>
      <span className="fb-ornament" aria-hidden>
        ❦
      </span>
      <span className="fb-author">{book.author}</span>
      {book.abstract && <span className="fb-summary">{book.abstract}</span>}
      <span className="fb-open">{action}</span>
    </span>
  );
}

type Page =
  | { kind: "title" }
  | { kind: "chapter" | "body"; chapter: number; html: string }
  | { kind: "end" };

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV"];

function chapterHead(n: number, title: string) {
  const esc = title.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<header class="r-chapter-head"><span class="r-chapter-no">Chapter ${ROMAN[n] ?? n + 1}</span><h2>${esc}</h2></header>`;
}

/** Splits a paragraph at sentences or a list at items so that the first part fits the page. */
function splitToFit(blockHtml: string, body: HTMLElement, fits: () => boolean): [string, string] | null {
  const tpl = document.createElement("template");
  tpl.innerHTML = blockHtml;
  const el = tpl.content.firstElementChild as HTMLElement | null;
  if (!el) return null;
  const tag = el.tagName;
  const before = body.innerHTML;
  const tryPart = (html: string) => {
    body.innerHTML = before + html;
    const ok = fits();
    body.innerHTML = before;
    return ok;
  };
  if (tag === "P" || tag === "BLOCKQUOTE") {
    const inner = tag === "BLOCKQUOTE" ? (el.firstElementChild?.innerHTML ?? el.innerHTML) : el.innerHTML;
    const sentences = inner.split(/(?<=[.!?][”"’)]?)\s+(?=[A-Z“"(‘])/);
    const wrap = (s: string, cont = false) =>
      tag === "BLOCKQUOTE" ? `<blockquote><p>${s}</p></blockquote>` : `<p${cont ? ' class="cont"' : ""}>${s}</p>`;
    for (let k = sentences.length - 1; k >= 1; k--) {
      const first = wrap(sentences.slice(0, k).join(" "));
      if (tryPart(first)) return [first, wrap(sentences.slice(k).join(" "), true)];
    }
    return null;
  }
  if (tag === "UL" || tag === "OL") {
    const items = [...el.children].map((li) => li.outerHTML);
    const start = Number(el.getAttribute("start") ?? 1);
    const list = (xs: string[], s: number) => (tag === "OL" ? `<ol start="${s}">${xs.join("")}</ol>` : `<ul>${xs.join("")}</ul>`);
    for (let k = items.length - 1; k >= 1; k--) {
      const first = list(items.slice(0, k), start);
      if (tryPart(first)) return [first, list(items.slice(k), start + k)];
    }
    return null;
  }
  return null;
}

/** Lays the chapters out on pages of the measured size. Each chapter starts on a new page. */
function paginate(content: BookContent, body: HTMLElement): { pages: Page[]; chapterStarts: number[] } {
  const fits = () => body.scrollHeight <= body.clientHeight + 1;
  const pages: Page[] = [{ kind: "title" }];
  const chapterStarts: number[] = [];
  content.chapters.forEach((chapter, ci) => {
    chapterStarts[ci] = pages.length;
    let kind: "chapter" | "body" = "chapter";
    let blocks = 0;
    body.innerHTML = chapterHead(ci, chapter.title);
    const flush = () => {
      pages.push({ kind, chapter: ci, html: body.innerHTML });
      body.innerHTML = "";
      kind = "body";
      blocks = 0;
    };
    const queue = [...chapter.blocks];
    while (queue.length) {
      const block = queue.shift()!;
      const before = body.innerHTML;
      body.insertAdjacentHTML("beforeend", block);
      if (fits()) {
        blocks++;
        continue;
      }
      body.innerHTML = before;
      const split = splitToFit(block, body, fits);
      if (split) {
        body.insertAdjacentHTML("beforeend", split[0]);
        queue.unshift(split[1]);
      } else if (blocks === 0) {
        body.insertAdjacentHTML("beforeend", block); // too big for any page and can't be split: clipped
      } else {
        queue.unshift(block);
      }
      flush();
    }
    flush();
  });
  pages.push({ kind: "end" });
  return { pages, chapterStarts };
}

interface Flip {
  to: number;
  dir: 1 | -1;
  phase: "start" | "run";
}

/**
 * The open book. Mounts closed (matching the book in hand), swings the cover open around the
 * spine, then pages turn one leaf at a time. `closing` asks it to close; `onClosed` fires once
 * the cover is shut again.
 */
export function Reader({
  book,
  cloth,
  ink,
  content,
  layout,
  reduced,
  closing,
  onClosed,
}: {
  book: CoverBook;
  cloth: string;
  ink: string;
  content: BookContent | null;
  layout: Layout;
  reduced: boolean;
  closing: boolean;
  onClosed: () => void;
}) {
  const { w, h, spread } = layout;
  const [opened, setOpen] = useState(false);
  const [viewed, setView] = useState(0); // spread index (two pages) or page index (one page)
  const [flipping, setFlip] = useState<Flip | null>(null);
  // While closing: back at the first spread, no page turning, the cover swinging shut
  const open = opened && !closing;
  const view = closing ? 0 : viewed;
  const flip = closing ? null : flipping;
  const [paged, setPaged] = useState<{ pages: Page[]; chapterStarts: number[] } | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);

  // Swing the cover open once the closed book has been painted
  useEffect(() => {
    const t = setTimeout(() => setOpen(true), 40);
    return () => clearTimeout(t);
  }, []);

  // Closing shows the first spread with the cover shut (derived, not stored); without motion
  // there's no transition to wait for
  useEffect(() => {
    if (closing && reduced) onClosed();
  }, [closing, reduced, onClosed]);

  // Pages are cut to the real page size, once the text and the fonts are there
  useLayoutEffect(() => {
    const body = measureRef.current;
    if (!content || !body) return;
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled) setPaged(paginate(content, body));
    });
    return () => {
      cancelled = true;
    };
  }, [content, w, h]);

  const pages = paged?.pages ?? [{ kind: "title" } as Page];
  const last = spread ? Math.ceil(pages.length / 2) : pages.length - 1;
  const leftOf = (s: number) => (s > 0 ? pages[2 * s - 1] ?? null : null);
  const rightOf = (s: number) => pages[2 * s] ?? null;
  const viewOfPage = (p: number) => (spread ? Math.ceil(p / 2) : p);

  const turn = useCallback(
    (to: number) => {
      if (!open || flip || to === view || to < 0 || to > last) return;
      if (reduced) return setView(to);
      setFlip({ to, dir: to > view ? 1 : -1, phase: "start" });
    },
    [open, flip, view, last, reduced],
  );

  useEffect(() => {
    if (flip?.phase !== "start") return;
    const t = setTimeout(() => setFlip((f) => (f ? { ...f, phase: "run" } : f)), 30);
    return () => clearTimeout(t);
  }, [flip?.phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown") turn(view + 1);
      if (e.key === "ArrowLeft" || e.key === "PageUp") turn(view - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turn, view]);

  const renderPage = (page: Page | null, index: number, side: "left" | "right"): ReactNode => {
    if (!page) return null;
    const number = index + 1;
    if (page.kind === "title") {
      return (
        <div className={`r-page r-${side} r-title-page`}>
          <p className="r-kicker">{book.form}</p>
          <h1 className="r-title">{book.title}</h1>
          <p className="r-ornament" aria-hidden>
            ❦
          </p>
          <p className="r-author">{book.author}</p>
          {paged && content && (
            <nav className="r-contents" aria-label="Contents">
              <p className="r-contents-head">Contents</p>
              <ol>
                {content.chapters.map((c, ci) => (
                  <li key={ci}>
                    <button onClick={() => turn(viewOfPage(paged.chapterStarts[ci]))}>
                      <span>{c.title}</span>
                      <span className="r-dots" aria-hidden />
                      <span>{paged.chapterStarts[ci] + 1}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
          {!paged && <p className="r-loading">Opening…</p>}
        </div>
      );
    }
    if (page.kind === "end") {
      return (
        <div className={`r-page r-${side} r-end-page`}>
          <p className="r-ornament" aria-hidden>
            ❦
          </p>
          <p>That is the whole of this page about the book. The book itself is in the public domain:</p>
          {content && (
            <a className="r-read-free" href={content.url}>
              Read {book.title} free at Standard Ebooks
            </a>
          )}
          {content && (
            <div className="r-sources">
              <p>Written only from these sources, and checked sentence by sentence against them:</p>
              <ul>
                {content.sources.map((s) => (
                  <li key={s.title}>{s.url ? <a href={s.url}>{s.title}</a> : s.title}</li>
                ))}
              </ul>
            </div>
          )}
          <span className="r-folio">{number}</span>
        </div>
      );
    }
    const running = side === "left" ? book.title : (content?.chapters[page.chapter]?.title ?? "");
    return (
      <div className={`r-page r-${side}`}>
        {page.kind === "body" && <p className="r-running">{running}</p>}
        <div className="r-body" dangerouslySetInnerHTML={{ __html: page.html }} />
        <span className="r-folio">{number}</span>
      </div>
    );
  };

  // What lies flat, and what is turning
  let baseLeft: ReactNode;
  let baseRight: ReactNode;
  let leaf: ReactNode = null;
  if (spread) {
    const cur = view;
    const to = flip?.to ?? view;
    const forward = (flip?.dir ?? 1) === 1;
    if (flip) {
      baseLeft = renderPage(leftOf(forward ? cur : to), 2 * (forward ? cur : to) - 1, "left");
      baseRight = renderPage(rightOf(forward ? to : cur), 2 * (forward ? to : cur), "right");
      const front = forward ? rightOf(cur) : rightOf(to);
      const back = forward ? leftOf(to) : leftOf(cur);
      const angle = (forward ? flip.phase === "run" : flip.phase === "start") ? -180 : 0;
      leaf = (
        <div
          className="r-leaf"
          style={{ transform: `rotateY(${angle}deg)`, transition: flip.phase === "start" ? "none" : undefined } as CSSProperties}
          onTransitionEnd={(e) => {
            if (e.propertyName !== "transform" || e.target !== e.currentTarget) return;
            setView(flip.to);
            setFlip(null);
          }}
        >
          <div className="r-leaf-front">{renderPage(front, 2 * (forward ? cur : to), "right")}</div>
          <div className="r-leaf-back">{renderPage(back, 2 * (forward ? to : cur) - 1, "left")}</div>
        </div>
      );
    } else {
      baseLeft = renderPage(leftOf(cur), 2 * cur - 1, "left");
      baseRight = renderPage(rightOf(cur), 2 * cur, "right");
    }
  } else {
    const cur = view;
    if (flip) {
      const forward = flip.dir === 1;
      baseRight = renderPage(pages[forward ? flip.to : cur] ?? null, forward ? flip.to : cur, "right");
      const angle = (forward ? flip.phase === "run" : flip.phase === "start") ? -180 : 0;
      leaf = (
        <div
          className="r-leaf r-leaf-single"
          style={{ transform: `rotateY(${angle}deg)`, transition: flip.phase === "start" ? "none" : undefined } as CSSProperties}
          onTransitionEnd={(e) => {
            if (e.propertyName !== "transform" || e.target !== e.currentTarget) return;
            setView(flip.to);
            setFlip(null);
          }}
        >
          <div className="r-leaf-front">{renderPage(pages[forward ? cur : flip.to] ?? null, forward ? cur : flip.to, "right")}</div>
          <div className="r-leaf-back">
            <div className="r-page r-left" />
          </div>
        </div>
      );
    } else {
      baseRight = renderPage(pages[cur] ?? null, cur, "right");
    }
  }

  const shownFirst = spread ? Math.max(1, 2 * view) : view + 1;
  const shownLast = spread ? Math.min(pages.length, 2 * view + 1) : view + 1;

  return (
    <div className="reader-wrap">
      <div
        className={`reader${spread ? " is-spread" : " is-single"}${open ? " is-open" : ""}${view > 0 || flip ? " has-left" : ""}`}
        style={{ "--w": `${w}px`, "--h": `${h}px`, "--cloth": cloth, "--ink": ink } as CSSProperties}
      >
        <div className="r-board" aria-hidden />
        <div className="r-block" aria-hidden />
        <div className="r-block-left" aria-hidden />
        {/* The open cover lies in the same plane as the left pages: it comes first, so the pages
            are drawn over it (the endpaper only shows where there is no left page). Closing ends
            when the cover is shut: the cover always moves, the book itself doesn't on a phone. */}
        <div
          className="r-cover"
          aria-hidden={open}
          onTransitionEnd={(e) => {
            if (e.propertyName === "transform" && e.target === e.currentTarget && closing && !open) onClosed();
          }}
        >
          <div className="r-cover-front fb-front" style={{ cursor: "default" }}>
            <CoverFace book={book} action="Opening…" />
          </div>
          <div className="r-cover-back" />
        </div>
        <div className="r-half r-half-left">{baseLeft}</div>
        <div className="r-half r-half-right">{baseRight}</div>
        {leaf}
        <button className="r-hit r-hit-prev" aria-label="Previous page" onClick={() => turn(view - 1)} disabled={view === 0} />
        <button className="r-hit r-hit-next" aria-label="Next page" onClick={() => turn(view + 1)} disabled={view >= last} />
      </div>

      <div className={`r-controls${open ? " is-visible" : ""}`}>
        <button onClick={() => turn(view - 1)} disabled={view === 0} aria-label="Previous page">
          ‹
        </button>
        <span aria-live="polite">
          {paged ? `${shownFirst === shownLast ? `Page ${shownFirst}` : `Pages ${shownFirst}–${shownLast}`} of ${pages.length}` : "…"}
        </span>
        <button onClick={() => turn(view + 1)} disabled={view >= last} aria-label="Next page">
          ›
        </button>
      </div>

      {/* An off-screen page of the same size, where the text is measured into pages */}
      <div className="r-measure" style={{ "--w": `${w}px`, "--h": `${h}px` } as CSSProperties} aria-hidden>
        <div className="r-page r-right">
          <p className="r-running">Running head</p>
          <div className="r-body" ref={measureRef} />
          <span className="r-folio">0</span>
        </div>
      </div>
    </div>
  );
}
