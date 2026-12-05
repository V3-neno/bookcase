"use client";

import { createPortal } from "react-dom";
import type { BookContent } from "@/lib/chapters";
import { bookLayout, CoverFace, Reader, type Layout } from "./Reader";
import { BAY_H, BAYS, CASE, DEPTH, EYE, EYE_DIST, layoutScene, SCENE_W, type SceneBook, type SceneFiller } from "./scene";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from "react";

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

/** The window's size, kept current; null on the server */
function useViewport(): string | null {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => null,
  );
}

/** The book's size before the window is known (the largest the book in hand gets) */
const DEFAULT_LAYOUT: Layout = { w: 660 * 0.68, h: 660, spread: true };

export interface ShelfBook {
  slug: string;
  title: string;
  author: string;
  abstract: string | null;
  form: string;
  genres: string[];
  series: { name: string; position: number | null } | null;
  look: { cloth: string; ink: string; height: number; thickness: number; bands: number };
}

/** Spines narrower than this (scene px) have no room for the author's name */
const AUTHOR_MIN_THICKNESS = 38;

/** Where the scene is on screen: its top-left corner and its scale (screen px per scene px) */
interface SceneMap {
  x: number;
  y: number;
  k: number;
}

interface Flight {
  book: ShelfBook;
  placed: SceneBook<ShelfBook>;
  map: SceneMap;
  /**
   * pull: sliding out of the shelf (the shelf book itself) · start: the same, handed to the book in
   * hand · out: in hand · square: turning square to open · open: being read · unsquare: just
   * closed · back: flying back to just in front of its slot · home: handed back to the shelf book ·
   * in: sliding into the shelf
   */
  phase: "pull" | "start" | "out" | "square" | "open" | "unsquare" | "back" | "home" | "in";
  /** The open book was asked to close */
  closing?: boolean;
}

/** How far a book comes out of the shelf before it's taken: its back clear of the case */
const pullOf = (b: SceneBook<unknown>) => b.D - b.front + 12;

/**
 * The transform that puts a book's box (a cover-sized element, w × h, turned spine-out) at a place
 * in the scene, or on screen through a SceneMap. Used for the shelf book and the book in hand, so
 * both are the same box seen from the same eye.
 */
function placeBox(b: SceneBook<unknown>, layout: Layout, z: string, map: SceneMap = { x: 0, y: 0, k: 1 }) {
  const s = (b.H / layout.h) * map.k;
  return `translate3d(${map.x + b.cx * map.k}px, ${map.y + b.cy * map.k}px, ${z}) rotateZ(${b.angle}deg) scale3d(${s}, ${s}, ${s}) rotateY(90deg) translate3d(${-layout.w / 2}px, ${-layout.h / 2}px, 0)`;
}

/**
 * A full bookcase. The first click on a book takes it off the shelf: it slides out, flies to the
 * middle of the screen and turns to show its cover (kind of book, genres, title, author, summary).
 * A click on the cover opens it, and the page is read inside the book, turning pages. Every spine
 * is a real link to the book's page, so without JavaScript (and for crawlers) it goes there directly.
 */
export function Bookcase({ books }: { books: ShelfBook[] }) {
  const [flight, setFlight] = useState<Flight | null>(null);
  const [contents, setContents] = useState<Record<string, BookContent>>({});
  const bookRefs = useRef(new Map<string, HTMLAnchorElement>());
  const sceneRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLButtonElement>(null);
  const reduced = usePrefersReducedMotion();
  const viewport = useViewport();
  // The books' size in hand, also the size every shelf book is drawn at (then scaled down), so the
  // shelf book and the book in hand are the same drawing
  const layout = useMemo(() => (viewport ? bookLayout() : DEFAULT_LAYOUT), [viewport]);
  const shelves = useMemo(() => layoutScene(books), [books]);

  const measure = (): SceneMap => {
    const r = sceneRef.current?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, k: r.width / SCENE_W } : { x: 0, y: 0, k: 1 };
  };

  const takeOut = (placed: SceneBook<ShelfBook>) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.: just follow the link
    e.preventDefault();
    if (flight) return;
    const { book } = placed;
    setFlight({ book, placed, map: measure(), phase: reduced ? "out" : "pull" });
    // Fetch the text now, so it's there by the time the cover opens
    if (!contents[book.slug]) {
      fetch(`/books/${book.slug}/content`)
        .then((r) => (r.ok ? (r.json() as Promise<BookContent>) : null))
        .then((c) => c && setContents((all) => ({ ...all, [book.slug]: c })))
        .catch(() => {});
    }
  };

  // Phases that start from a pose the book is already in move on once that pose has been painted.
  // A short timer rather than animation frames, which a browser may hold back.
  useEffect(() => {
    const next = { start: "out", unsquare: "out", home: "in" } as const;
    const phase = flight?.phase;
    if (phase !== "start" && phase !== "unsquare" && phase !== "home") return;
    const timer = setTimeout(() => setFlight((f) => (f?.phase === phase ? { ...f, phase: next[phase] } : f)), 40);
    return () => clearTimeout(timer);
  }, [flight?.phase]);

  useEffect(() => {
    if (flight?.phase === "out") coverRef.current?.focus({ preventScroll: true });
  }, [flight?.phase]);

  const putBack = useCallback(() => {
    setFlight((f) => {
      if (!f || f.phase === "back" || f.phase === "home" || f.phase === "in" || f.phase === "pull") return f;
      // An open book is closed first; the next request puts it back
      if (f.phase === "open") return { ...f, closing: true };
      if (reduced) return null;
      // The page may have moved since: fly back to where the scene is now
      const r = sceneRef.current?.getBoundingClientRect();
      return { ...f, map: r ? { x: r.left, y: r.top, k: r.width / SCENE_W } : f.map, phase: "back" };
    });
  }, [reduced]);

  const closed = useCallback(() => setFlight((f) => (f ? { ...f, phase: "unsquare", closing: false } : f)), []);

  useEffect(() => {
    if (!flight) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && putBack();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flight, putBack]);

  // Keep the page still behind the book (scrollbars are hidden, so nothing shifts)
  useEffect(() => {
    if (!flight) return;
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, [flight]);

  // The shelf book reached a pose: out of the shelf (hand it over), or back in (done)
  const shelfArrived = (slug: string) => {
    if (flight?.book.slug !== slug) return;
    if (flight.phase === "pull") setFlight({ ...flight, phase: "start" });
    else if (flight.phase === "in") {
      setFlight(null);
      bookRefs.current.get(slug)?.focus({ preventScroll: true });
    }
  };

  // The book in hand reached a pose: square and ready to open, or in front of its slot again
  const arrived = () => {
    if (flight?.phase === "square") setFlight({ ...flight, phase: "open" });
    else if (flight?.phase === "back") setFlight({ ...flight, phase: "home" });
  };

  const inHand = flight && !["pull", "home", "in"].includes(flight.phase);

  return (
    <div className={`room${flight ? " has-flight" : ""}`}>
      <div className="case-fit">
        <div className="case">
          <div className="scene" ref={sceneRef}>
            <div className="world">
              {BAYS.map((top, s) => (
                <Bay key={s} top={top} />
              ))}
              {shelves.map((items, s) =>
                items.map((item, i) =>
                  item.kind === "filler" ? (
                    <FillerBox key={`${s}-${i}`} f={item} bottomShelf={s === BAYS.length - 1} />
                  ) : (
                    <ShelfBookBox
                      key={item.book.slug}
                      placed={item}
                      layout={layout}
                      out={flight?.book.slug === item.book.slug ? flight.phase : null}
                      onClick={takeOut(item)}
                      onArrived={() => shelfArrived(item.book.slug)}
                      ref={(el) => {
                        if (el) bookRefs.current.set(item.book.slug, el);
                        else bookRefs.current.delete(item.book.slug);
                      }}
                    />
                  ),
                ),
              )}
              <CaseFront />
            </div>
          </div>
        </div>
      </div>

      {/* Rendered on <body>: inside .room "position: fixed" would be relative to the bookcase */}
      {flight &&
        inHand &&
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
                onOpen={() => setFlight((f) => (f?.phase === "out" ? { ...f, phase: reduced ? "open" : "square" } : f))}
                onArrived={arrived}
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

/** One shelf's opening: the back panel, the side walls, the board above and the board below, in depth. */
function Bay({ top }: { top: number }) {
  const w = CASE.innerRight - CASE.innerLeft;
  return (
    <>
      <div className="bay-back" style={{ left: CASE.innerLeft, top, width: w, height: BAY_H, transform: `translateZ(${-DEPTH}px)` }} />
      <div className="bay-wall bay-wall-left" style={{ left: CASE.innerLeft, top, width: DEPTH, height: BAY_H }} />
      <div className="bay-wall bay-wall-right" style={{ left: CASE.innerRight - DEPTH, top, width: DEPTH, height: BAY_H }} />
      <div className="bay-ceiling" style={{ left: CASE.innerLeft, top, width: w, height: DEPTH }} />
      {/* a pixel below the books' feet, so no book's side ends exactly in the plane of the floor */}
      <div className="bay-floor" style={{ left: CASE.innerLeft, top: top + BAY_H - DEPTH + 1, width: w, height: DEPTH }} />
    </>
  );
}

/** The front of the case: crown, base, sides, and the front edges of the shelves */
function CaseFront() {
  return (
    <>
      <div className="case-edge case-edge-1" style={{ top: BAYS[0] + BAY_H }} />
      <div className="case-edge case-edge-2" style={{ top: BAYS[1] + BAY_H }} />
      <div className="case-stile case-stile-left" />
      <div className="case-stile case-stile-right" />
      <div className="case-top" />
      <div className="case-base" />
    </>
  );
}

/** An unlabelled book: a box with a spine, two covers and a top (the pages, in their boards). */
function FillerBox({ f, bottomShelf }: { f: SceneFiller; bottomShelf: boolean }) {
  const style = {
    "--cloth": f.cloth,
    "--lb": f.label ?? undefined,
    "--t": `${f.T}px`,
    "--h": `${f.H}px`,
    "--d": `${f.D}px`,
    transform: `translate3d(${f.cx}px, ${f.cy}px, ${f.front - f.D / 2}px) rotateZ(${f.angle}deg) translate3d(${-f.T / 2}px, ${-f.H / 2}px, 0)`,
  } as CSSProperties;
  return (
    <div className="filler-box" style={style} aria-hidden>
      <span className={`filler-spine ${f.leather ? "leather" : "cloth"} finish-${f.finish}${f.label ? " labelled" : ""}`} />
      <span className="filler-side filler-side-left" />
      <span className="filler-side filler-side-right" />
      {/* the top shows only from above: on the bottom shelf, or on a book lying flat */}
      {(bottomShelf || f.angle !== 0) && <span className="filler-top" />}
    </div>
  );
}

/** What's printed on a spine: the same on the shelf and in hand. Drawn at the shelf book's size. */
function SpineFace({ book, thickness }: { book: ShelfBook; thickness: number }) {
  return (
    <>
      {/* long titles a size smaller, so they fit the spine in two lines at most */}
      <span className="spine-title" style={{ fontSize: book.title.length > 30 ? 12 : book.title.length > 18 ? 13.5 : 15 }}>
        {book.title}
      </span>
      {thickness >= AUTHOR_MIN_THICKNESS && <span className="spine-author">{book.author.split(" and ")[0].split(" ").at(-1)}</span>}
    </>
  );
}

/**
 * A reviewed book as a box: front and back cover, spine, the pages' edge and top. The element is
 * cover-sized (w × h of the book in hand); the shelf and the hand scale and turn it.
 */
function BookFaces({ book, placed, layout, cover }: { book: ShelfBook; placed: SceneBook<unknown>; layout: Layout; cover: ReactNode }) {
  return (
    <>
      {cover}
      <span className="fb-spine" aria-hidden>
        <span
          className={`fb-spine-inner ${seedLeather(book.slug) ? "leather" : "cloth"}`}
          style={{ "--h": `${placed.H}px`, "--t": `${placed.T}px`, "--spine-fit": `${layout.h / placed.H}` } as CSSProperties}
        >
          <SpineFace book={book} thickness={placed.T} />
        </span>
      </span>
      <span className="fb-pages" aria-hidden />
      <span className="fb-top" aria-hidden />
      <span className="fb-back" aria-hidden />
    </>
  );
}

const seedLeather = (slug: string) => {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h % 3 === 0;
};

const boxVars = (book: ShelfBook, placed: SceneBook<unknown>, layout: Layout) =>
  ({
    "--cloth": book.look.cloth,
    "--ink": book.look.ink,
    "--w": `${layout.w}px`,
    "--h": `${layout.h}px`,
    "--d": `${(placed.T / placed.H) * layout.h}px`,
  }) as CSSProperties;

function ShelfBookBox({
  placed,
  layout,
  out,
  onClick,
  onArrived,
  ref,
}: {
  placed: SceneBook<ShelfBook>;
  layout: Layout;
  /** This book's flight phase, if it's the one taken out */
  out: Flight["phase"] | null;
  onClick: (e: MouseEvent<HTMLAnchorElement>) => void;
  onArrived: () => void;
  ref: (el: HTMLAnchorElement | null) => void;
}) {
  const { book } = placed;
  // Out of its row from the moment it's taken until it slides back in; hidden meanwhile, it waits
  // there for the book in hand to come back to it
  const pulled = out !== null && out !== "in";
  const hidden = out !== null && out !== "pull" && out !== "home" && out !== "in";
  // On the shelf the box is drawn at its shelf size: 62 books drawn at the size of the book in
  // hand (then scaled down) were too much to paint. The one taken out is drawn like the book in
  // hand from the moment it leaves its row, so the two are the same picture at the hand-over. Its
  // place and size on screen don't change with it; only the cover's print, on a side that's
  // between its neighbours then, comes and goes.
  const taken = out !== null;
  const drawn: Layout = taken ? layout : { w: placed.D, h: placed.H, spread: false };
  const style = {
    ...boxVars(book, placed, drawn),
    "--out": pulled ? `${pullOf(placed)}px` : undefined,
    transform: placeBox(placed, drawn, `calc(${placed.front - placed.D / 2}px + var(--out))`),
  } as CSSProperties;
  return (
    <a
      ref={ref}
      href={`/books/${book.slug}`}
      className={`shelf-book pose-${placed.pose}${hidden ? " is-out" : ""}`}
      style={style}
      onClick={onClick}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "--out" && onArrived()}
      aria-label={`${book.title} by ${book.author}: take it off the shelf`}
      aria-haspopup="dialog"
    >
      <BookFaces book={book} placed={placed} layout={drawn} cover={<span className="fb-front" aria-hidden>{taken && <CoverFace book={book} action="Open the book →" />}</span>} />
    </a>
  );
}

/** The book in hand: taken from the shelf, cover up, squaring up to open, or on its way back. */
function FlyingBook({
  flight,
  layout,
  reduced,
  coverRef,
  onOpen,
  onArrived,
}: {
  flight: Flight;
  layout: Layout;
  reduced: boolean;
  coverRef: React.RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
  onArrived: () => void;
}) {
  const { book, placed, map, phase } = flight;
  const { w, h } = layout;
  const d = (placed.T / placed.H) * h;
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const centre = `translate3d(${cx}px, ${cy}px, 0)`;
  const local = `translate3d(${-w / 2}px, ${-h / 2}px, 0)`;
  // Out of the shelf: where the shelf book was handed over, seen from the same eye (the scene's
  // perspective and its origin, mapped to the screen), so the two are the same picture
  const atShelf = placeBox(placed, layout, `${(placed.front - placed.D / 2 + pullOf(placed)) * map.k}px`, map);
  const transform = reduced
    ? `${centre} ${local}`
    : phase === "out"
      ? `${centre} rotateY(-14deg) rotateX(3deg) ${local}`
      : phase === "square" || phase === "unsquare"
        ? // square to the reader, the front cover in the screen plane: where the open book takes over
          `${centre} translateZ(${-d / 2}px) ${local}`
        : atShelf;

  // In reduced motion there's no flight to end
  useEffect(() => {
    if (reduced && phase === "back") onArrived();
  }, [reduced, phase, onArrived]);

  return (
    <div
      className="fb-scene"
      style={{ perspective: `${EYE_DIST * map.k}px`, perspectiveOrigin: `${map.x + EYE.x * map.k}px ${map.y + EYE.y * map.k}px` }}
    >
      <div
        className="flybook"
        style={{ ...boxVars(book, placed, layout), transform, "--shade": phase === "start" || phase === "back" ? undefined : 0 } as CSSProperties}
        onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "transform" && onArrived()}
      >
        <BookFaces
          book={book}
          placed={placed}
          layout={layout}
          cover={
            <button ref={coverRef} className="fb-front" onClick={onOpen} aria-label={`Open ${book.title}`}>
              <CoverFace book={book} action="Open the book →" />
            </button>
          }
        />
      </div>
    </div>
  );
}
