"use client";

import { createPortal } from "react-dom";
import type { BookContent } from "@/lib/chapters";
import { bookLayout, CoverFace, Reader, type Layout } from "./Reader";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";

/** How the book is held: turned a little, so its thickness shows */
const IN_HAND = "translate(-50%, -50%) rotateY(-14deg) rotateX(3deg)";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** The reader's reduced-motion setting, kept current if they change it while the page is open. */
function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(REDUCED_MOTION);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

export interface ShelfBook {
  slug: string;
  title: string;
  author: string;
  abstract: string | null;
  form: string;
  genres: string[];
  look: { cloth: string; ink: string; height: number; thickness: number; bands: number };
}

const MIN_SHELVES = 4;
/** Spines narrower than this have no room for the author's name */
const AUTHOR_MIN_THICKNESS = 45;
/** Unlabelled books per strip; the ones that don't fit wrap out of view */
const STRIP_BOOKS = 34;

const FILLER_CLOTHS = ["#3b2a20", "#2c332d", "#33283a", "#28303f", "#3e3324", "#2b2826", "#432a1e", "#263835", "#3a2f2a", "#30302a"];

type Item =
  | { kind: "filler"; cloth: string; height: number; thickness: number; bands: number; lean: boolean }
  | { kind: "bookend" }
  | { kind: "stack"; books: { cloth: string; width: number }[] };

const seeded = (a: number, b: number) => Math.imul(a * 2654435761 + b * 40503 + 97, 2246822519) >>> 0;

/** The unlabelled books (and now and then a bookend or a flat stack) in one strip, stable per strip. */
function strip(seed: number): Item[] {
  const items: Item[] = [];
  const decorAt = seed % 3 === 0 ? 1 + (seed % 5) : -1;
  for (let i = 0; i < STRIP_BOOKS; i++) {
    if (i === decorAt) {
      items.push({ kind: "bookend" });
      if (seed % 2 === 0) {
        items.push({
          kind: "stack",
          books: [0, 1, 2].map((k) => ({ cloth: FILLER_CLOTHS[seeded(seed, k + 50) % FILLER_CLOTHS.length], width: 118 + (seeded(seed, k) % 5) * 9 })),
        });
      }
    }
    const h = seeded(seed, i);
    items.push({
      kind: "filler",
      cloth: FILLER_CLOTHS[h % FILLER_CLOTHS.length],
      height: 176 + (h % 10) * 9,
      thickness: 24 + ((h >>> 5) % 7) * 6,
      bands: (h >>> 9) % 4,
      lean: i > 0 && (h >>> 13) % 23 === 0,
    });
  }
  return items;
}

function Strip({ seed, lead = false }: { seed: number; lead?: boolean }) {
  return (
    <span className={`strip${lead ? " strip-lead" : ""}`} aria-hidden>
      {strip(seed).map((it, i) =>
        it.kind === "bookend" ? (
          <span key={i} className="bookend" />
        ) : it.kind === "stack" ? (
          <span key={i} className="stack">
            {it.books.map((b, k) => (
              <span key={k} className="stack-book" style={{ "--cloth": b.cloth, width: `${b.width}px` } as CSSProperties} />
            ))}
          </span>
        ) : (
          <span
            key={i}
            className={`filler${it.lean ? " leaning" : ""}`}
            style={{ "--cloth": it.cloth, "--h": `${it.height}px`, "--t": `${it.thickness}px` } as CSSProperties}
          >
            {Array.from({ length: it.bands }, (_, b) => (
              <span key={b} className="rib" />
            ))}
          </span>
        ),
      )}
    </span>
  );
}

interface Flight {
  book: ShelfBook;
  /** Where the spine was on screen when it was taken out */
  from: DOMRect;
  /** start: on the shelf · out: in hand, cover up · open: open and being read · back: going back */
  phase: "start" | "out" | "open" | "back";
  /** The open book was asked to close (its cover swings shut, then it's back in hand) */
  closing?: boolean;
}

/**
 * A full bookcase. The first click on a book takes it off the shelf: it flies to the middle of
 * the screen and turns to show its cover (kind of book, genres, title, author, summary). A click
 * on the cover opens it, and the page is read inside the book, turning pages. Every spine is a
 * real link to the book's page, so without JavaScript (and for crawlers) it goes there directly.
 */
export function Bookcase({ books }: { books: ShelfBook[] }) {
  const [flight, setFlight] = useState<Flight | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [contents, setContents] = useState<Record<string, BookContent>>({});
  const spineRefs = useRef(new Map<string, HTMLAnchorElement>());
  const coverRef = useRef<HTMLButtonElement>(null);
  const reduced = usePrefersReducedMotion();

  const takeOut = (book: ShelfBook) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.: just follow the link
    e.preventDefault();
    if (flight) return;
    setLayout(bookLayout());
    setFlight({ book, from: e.currentTarget.getBoundingClientRect(), phase: "start" });
    // Fetch the text now, so it's there by the time the cover opens
    if (!contents[book.slug]) {
      fetch(`/books/${book.slug}/content`)
        .then((r) => (r.ok ? (r.json() as Promise<BookContent>) : null))
        .then((c) => c && setContents((all) => ({ ...all, [book.slug]: c })))
        .catch(() => {});
    }
  };

  // start → out once the book has been painted at its shelf position, so the transition runs
  // from there. A short timer, not animation frames: browsers may hold frames back (background
  // tabs, embedded frames), which left the book stuck on the shelf.
  useEffect(() => {
    if (flight?.phase !== "start") return;
    const timer = setTimeout(() => setFlight((f) => (f?.phase === "start" ? { ...f, phase: "out" } : f)), 40);
    return () => clearTimeout(timer);
  }, [flight?.phase]);

  useEffect(() => {
    if (flight?.phase === "out") coverRef.current?.focus({ preventScroll: true });
  }, [flight?.phase]);

  const putBack = useCallback(() => {
    setFlight((f) => {
      if (!f || f.phase === "back") return f;
      // An open book is closed first; the next request puts it back
      if (f.phase === "open") return { ...f, closing: true };
      // The spine may have scrolled since: fly back to where it is now
      const spine = spineRefs.current.get(f.book.slug);
      return { ...f, from: spine?.getBoundingClientRect() ?? f.from, phase: "back" };
    });
  }, []);

  const closed = useCallback(() => setFlight((f) => (f ? { ...f, phase: "out", closing: false } : f)), []);

  useEffect(() => {
    if (!flight) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && putBack();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flight, putBack]);

  // Keep the page still behind the book
  useEffect(() => {
    if (!flight) return;
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, [flight]);

  const landed = () => {
    if (flight?.phase !== "back") return;
    const slug = flight.book.slug;
    setFlight(null);
    spineRefs.current.get(slug)?.focus({ preventScroll: true });
  };

  // Shelve in reading order, spread evenly over the shelves
  const shelfCount = Math.max(MIN_SHELVES, Math.ceil(books.length / 6));
  const per = Math.ceil(books.length / shelfCount) || 1;
  const shelves = Array.from({ length: shelfCount }, (_, s) => books.slice(s * per, (s + 1) * per));

  return (
    <div className="room">
      <p className="room-hint">Take a book off the shelf</p>
      <div className="case">
        <div className="case-crown" aria-hidden />
        <div className="case-body">
          {shelves.map((shelf, s) => (
            <div className="shelf" key={s}>
              <ul className="shelf-row" aria-label={shelf.length ? `Shelf ${s + 1}` : undefined}>
                <li className="strip-cell strip-cell-lead">
                  <Strip seed={s * 100 + 1} lead />
                </li>
                {shelf.map((book, i) => (
                  <li key={book.slug} className="book-cell">
                    <Spine
                      book={book}
                      out={flight?.book.slug === book.slug}
                      onClick={takeOut(book)}
                      ref={(el) => {
                        if (el) spineRefs.current.set(book.slug, el);
                        else spineRefs.current.delete(book.slug);
                      }}
                    />
                    <Strip seed={s * 100 + i + 2} />
                  </li>
                ))}
              </ul>
              <div className="shelf-board" aria-hidden />
            </div>
          ))}
        </div>
        <div className="case-plinth" aria-hidden />
      </div>

      {/* Rendered on <body>: inside .room (which has a perspective) "position: fixed" would be
          relative to the bookcase, not the screen, and the book would land off-centre */}
      {flight &&
        layout &&
        createPortal(
          <div
            className={`stage stage-${flight.phase}`}
            role="dialog"
            aria-modal="true"
            aria-label={`${flight.book.title} by ${flight.book.author}`}
          >
            <button className="stage-backdrop" aria-label="Put the book back" onClick={putBack} tabIndex={-1} />
            {flight.phase === "open" ? (
              <Reader
                book={flight.book}
                cloth={flight.book.look.cloth}
                ink={flight.book.look.ink}
                content={contents[flight.book.slug] ?? null}
                layout={layout}
                reduced={reduced}
                closing={Boolean(flight.closing)}
                onClosed={closed}
              />
            ) : (
              <FlyingBook
                flight={flight}
                layout={layout}
                reduced={reduced}
                coverRef={coverRef}
                onOpen={() => setFlight((f) => (f?.phase === "out" ? { ...f, phase: "open" } : f))}
                onLanded={landed}
              />
            )}
            <button className="stage-close" onClick={putBack}>
              {flight.phase === "open" ? "Close the book" : "Put it back"} <span aria-hidden>✕</span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}


function Spine({
  book,
  out,
  onClick,
  ref,
}: {
  book: ShelfBook;
  out: boolean;
  onClick: (e: MouseEvent<HTMLAnchorElement>) => void;
  ref: (el: HTMLAnchorElement | null) => void;
}) {
  const { cloth, ink, height, thickness, bands } = book.look;
  const style = { "--cloth": cloth, "--ink": ink, "--h": `${height}px`, "--t": `${thickness}px` } as CSSProperties;
  return (
    <a
      ref={ref}
      href={`/books/${book.slug}`}
      className={`book${out ? " is-out" : ""}`}
      style={style}
      onClick={onClick}
      aria-label={`${book.title} by ${book.author}: take it off the shelf`}
      aria-haspopup="dialog"
    >
      <span className="book-spine">
        <span className="rib rib-top" aria-hidden />
        {bands > 1 && <span className="rib" aria-hidden />}
        <span className="spine-label">
          <span className="book-spine-title">{book.title}</span>
        </span>
        {bands > 2 && <span className="rib" aria-hidden />}
        {thickness >= AUTHOR_MIN_THICKNESS && <span className="book-spine-author">{book.author.split(" ").at(-1)}</span>}
        <span className="rib rib-bottom" aria-hidden />
      </span>
      <span className="book-side" aria-hidden />
      <span className="book-top" aria-hidden />
    </a>
  );
}

/** The book in hand: on its way off the shelf, cover up, or on its way back. */
function FlyingBook({
  flight,
  layout,
  reduced,
  coverRef,
  onOpen,
  onLanded,
}: {
  flight: Flight;
  layout: Layout;
  reduced: boolean;
  coverRef: React.RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
  onLanded: () => void;
}) {
  const { book, from, phase } = flight;
  const { w, h } = layout;
  // The book's real thickness, in the cover's scale
  const scale = from.height / h;
  const depth = book.look.thickness / scale;

  // On the shelf: the spine faces the reader, at the spine's place and size
  const dx = from.left + from.width / 2 - window.innerWidth / 2;
  const dy = from.top + from.height / 2 - window.innerHeight / 2;
  const onShelf = `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(${scale}) rotateY(90deg)`;
  const transform = reduced ? "translate(-50%, -50%)" : phase === "out" ? IN_HAND : onShelf;

  // In reduced motion there's no flight to end, so "back" ends at once
  useEffect(() => {
    if (reduced && phase === "back") onLanded();
  }, [reduced, phase, onLanded]);

  const { cloth, ink } = book.look;
  return (
    <div
      className="flybook"
      style={
        {
          "--cloth": cloth,
          "--ink": ink,
          "--w": `${w}px`,
          "--h": `${h}px`,
          "--d": `${depth}px`,
          transform,
          opacity: reduced && phase !== "out" ? 0 : 1,
        } as CSSProperties
      }
      onTransitionEnd={(e) => e.propertyName === "transform" && e.target === e.currentTarget && onLanded()}
    >
      <button ref={coverRef} className="fb-front" onClick={onOpen} aria-label={`Open ${book.title}`}>
        <CoverFace book={book} action="Open the book →" />
      </button>
      <span className="fb-spine" aria-hidden>
        <span className="fb-spine-title">{book.title}</span>
      </span>
      <span className="fb-pages" aria-hidden />
      <span className="fb-top" aria-hidden />
      <span className="fb-back" aria-hidden />
    </div>
  );
}
