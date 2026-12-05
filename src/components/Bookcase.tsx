"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";

export interface ShelfBook {
  slug: string;
  title: string;
  author: string;
  abstract: string | null;
  genres: string[];
  look: { cloth: string; ink: string; height: number; thickness: number; bands: number };
}

/** Reviewed books per shelf; the rest of each shelf is dressed with unlabelled books. */
const PER_SHELF = 5;
const MIN_SHELVES = 2;
/** Spines narrower than this have no room for the author's name */
const AUTHOR_MIN_THICKNESS = 45;

const FILLER_CLOTHS = ["#3a2a22", "#2f3530", "#352b3a", "#2b3140", "#3d3326", "#2a2a2a", "#40291f", "#283a37"];

/** Decorative books, stable for a given shelf: same every render, no titles, not links. */
function fillers(shelf: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const h = Math.imul(shelf * 131 + i * 977 + 7, 2654435761) >>> 0;
    return {
      cloth: FILLER_CLOTHS[h % FILLER_CLOTHS.length],
      height: 180 + (h % 9) * 9,
      thickness: 26 + ((h >> 5) % 6) * 6,
      bands: (h >> 9) % 3,
    };
  });
}

/** A 3D bookcase: every reviewed book is a link; hovering or focusing one pulls it off the shelf. */
export function Bookcase({ books }: { books: ShelfBook[] }) {
  const caseRef = useRef<HTMLDivElement>(null);
  // Nothing is pulled out until the reader picks a book; the plaque shows the first one meanwhile
  const [selected, setSelected] = useState<ShelfBook | null>(null);
  const shown = selected ?? books[0] ?? null;

  // A gentle tilt toward the pointer. Skipped for reduced motion and touch-only devices.
  useEffect(() => {
    const el = caseRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const x = e.clientX / window.innerWidth - 0.5;
        const y = e.clientY / window.innerHeight - 0.5;
        el.style.setProperty("--tilt-y", `${(x * 7).toFixed(2)}deg`);
        el.style.setProperty("--tilt-x", `${(4 - y * 4).toFixed(2)}deg`);
      });
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  const shelves: ShelfBook[][] = [];
  for (let i = 0; i < books.length; i += PER_SHELF) shelves.push(books.slice(i, i + PER_SHELF));
  while (shelves.length < MIN_SHELVES) shelves.push([]);

  return (
    <div className="bookcase-scene">
      <div className="bookcase" ref={caseRef}>
        <div className="bookcase-crown" aria-hidden />
        {shelves.map((shelf, s) => (
          <div className="shelf" key={s}>
            <ul className="shelf-books" aria-label={shelf.length ? `Shelf ${s + 1}` : undefined}>
              {shelf.map((book) => (
                <li key={book.slug}>
                  <Spine book={book} onSelect={() => setSelected(book)} isSelected={selected?.slug === book.slug} />
                </li>
              ))}
              <li className="dressing" aria-hidden>
                <span className="bookend" />
                <span className="stack">
                  {fillers(s + 50, 3).map((f, i) => (
                    <span key={i} className="stack-book" style={{ "--cloth": f.cloth, width: `${120 + f.thickness}px` } as CSSProperties} />
                  ))}
                </span>
                {fillers(s, 16).map((f, i) => (
                  <span
                    key={i}
                    className={`filler${i === 3 ? " leaning" : ""}`}
                    style={{ "--cloth": f.cloth, "--h": `${f.height}px`, "--t": `${f.thickness}px` } as CSSProperties}
                  >
                    {Array.from({ length: f.bands }, (_, b) => (
                      <span key={b} className="book-band" />
                    ))}
                  </span>
                ))}
              </li>
            </ul>
            <div className="shelf-plank" aria-hidden />
          </div>
        ))}
        <div className="bookcase-base" aria-hidden />
      </div>

      <div className="plaque" aria-live="polite">
        {shown ? (
          <>
            <p className="plaque-kicker">{shown.genres.slice(0, 2).join(" · ") || "Book"}</p>
            <h2 className="plaque-title">{shown.title}</h2>
            <p className="plaque-author">{shown.author}</p>
            {shown.abstract && <p className="plaque-abstract">{shown.abstract}</p>}
            <Link className="plaque-link" href={`/books/${shown.slug}`}>
              Open the review <span aria-hidden>→</span>
            </Link>
          </>
        ) : (
          <p className="plaque-abstract">The shelves are empty for now.</p>
        )}
      </div>
    </div>
  );
}

function Spine({ book, onSelect, isSelected }: { book: ShelfBook; onSelect: () => void; isSelected: boolean }) {
  const { cloth, ink, height, thickness, bands } = book.look;
  const style = { "--cloth": cloth, "--ink": ink, "--h": `${height}px`, "--t": `${thickness}px` } as CSSProperties;
  return (
    <Link
      href={`/books/${book.slug}`}
      className={`book${isSelected ? " is-selected" : ""}`}
      style={style}
      onPointerEnter={onSelect}
      onFocus={onSelect}
      aria-label={`${book.title} by ${book.author}`}
    >
      <span className="book-spine">
        {Array.from({ length: bands }, (_, i) => (
          <span key={i} className="book-band" aria-hidden />
        ))}
        <span className="book-spine-title">{book.title}</span>
        {thickness >= AUTHOR_MIN_THICKNESS && <span className="book-spine-author">{book.author.split(" ").at(-1)}</span>}
      </span>
      <span className="book-cover" aria-hidden />
      <span className="book-pages" aria-hidden />
    </Link>
  );
}
