"use client";

import { createPortal } from "react-dom";
import type { BookContent } from "@/lib/chapters";
import { bookLayout, CoverFace, Reader, type Layout } from "./Reader";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";

/** How the book is held: turned a little, so its thickness shows */
const IN_HAND = "translate(-50%, -50%) rotateY(-14deg) rotateX(3deg)";
/** How far in front of its slot the book stops, square, before it slides in */
const PULL_OUT = 90;
/** Square to the reader, front cover in the screen plane: where the open book takes over */
const FRONTAL = "translate(-50%, -50%) translateZ(calc(var(--d) * -0.5))";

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

const SHELVES = 3;
/** Spines narrower than this have no room for the author's name */
const AUTHOR_MIN_THICKNESS = 45;
/** Unlabelled books per strip; the ones that don't fit wrap out of view */
const STRIP_BOOKS = 34;

/** Cloths for the unlabelled books: the same family as the reviewed ones, a little quieter */
const FILLER_CLOTHS = [
  "#4f2422", "#2b4335", "#26344d", "#5c4a2a", "#3f2e47", "#353c3f", "#5a3a26", "#2a4846",
  "#463f33", "#5b2f2a", "#33402d", "#6a5a43", "#2f2f38", "#4a3324",
];
const JACKETS = ["#cdbf9f", "#b9a682", "#d6cbb1", "#a89878"];

/** A small seeded random generator (mulberry32): the same shelf for the same books, on server and client */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedOf(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

type Pose = "upright" | "lean" | "flat";
/** The angle a pose puts the book at, around the screen axis */
const LEAN_DEG = 7;
const POSE_ANGLE: Record<Pose, number> = { upright: 0, lean: -LEAN_DEG, flat: 90 };

/**
 * The gap at the foot of a book leaning left by `deg` (turned about its bottom-left corner) so it
 * touches its neighbour: at the neighbour's top if the neighbour is shorter, at its own top if not.
 */
const leanGap = (height: number, neighbour: number, deg: number) => Math.min(height, neighbour) * Math.sin((deg * Math.PI) / 180);

interface Placed {
  book: ShelfBook;
  pose: Pose;
  /** How much of the shelf the unlabelled books after it take (flex weight) */
  after: number;
  /** For a book lying flat: the unlabelled books under it */
  under: { cloth: string; width: number; height: number }[];
  /** For a leaning book: the upright book it rests against */
  support: { cloth: string; height: number; thickness: number } | null;
}

/** Shuffles the books over the shelves and gives each a pose and some room. Stable for the same books. */
function arrange(books: ShelfBook[]): { lead: number; placed: Placed[] }[] {
  const random = rng(seedOf(books.map((b) => b.slug).join("|")));
  const order = [...books];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const per = Math.ceil(order.length / SHELVES) || 1;
  return Array.from({ length: SHELVES }, (_, s) => ({
    lead: 0.15 + random() * 1.2,
    placed: order.slice(s * per, (s + 1) * per).map((book) => {
      const r = random();
      const pose: Pose = r < 0.17 ? "flat" : r < 0.36 ? "lean" : "upright";
      return {
        book,
        pose,
        after: 0.4 + random() * 1.4,
        under:
          pose === "flat"
            ? Array.from({ length: 1 + Math.floor(random() * 2) }, () => ({
                cloth: FILLER_CLOTHS[Math.floor(random() * FILLER_CLOTHS.length)],
                width: book.look.height + 6 + Math.floor(random() * 22),
                height: 26 + Math.floor(random() * 16),
              }))
            : [],
        support:
          pose === "lean"
            ? {
                cloth: FILLER_CLOTHS[Math.floor(random() * FILLER_CLOTHS.length)],
                height: Math.round(book.look.height * (0.82 + random() * 0.2)),
                thickness: 30 + Math.floor(random() * 4) * 6,
              }
            : null,
      };
    }),
  }));
}

type Item =
  | { kind: "filler"; cloth: string; jacket: string | null; height: number; thickness: number; bands: number; label: number; lean: number | null }
  | { kind: "bookend" }
  | { kind: "stack"; books: { cloth: string; width: number; height: number }[] };

/** The unlabelled books (and now and then a bookend or a flat stack) in one strip, stable per strip. */
function strip(seed: number): Item[] {
  const random = rng(seed);
  const items: Item[] = [];
  const decorAt = random() < 0.4 ? 1 + Math.floor(random() * 6) : -1;
  for (let i = 0; i < STRIP_BOOKS; i++) {
    const prev = items[items.length - 1];
    // Only narrow decor inside a strip: something wide that doesn't fit would wrap out of view and
    // take the rest of the strip with it, leaving an empty stretch of shelf. Flat stacks are placed
    // under the reviewed books that lie flat, where their size is known.
    if (i === decorAt) items.push({ kind: "bookend" });
    const height = 178 + Math.floor(random() * 10) * 8;
    // Leans (left) only against an upright book right before it, never into empty space
    const leans = prev?.kind === "filler" && prev.lean === null && random() < 0.06;
    items.push({
      kind: "filler",
      cloth: FILLER_CLOTHS[Math.floor(random() * FILLER_CLOTHS.length)],
      jacket: random() < 0.12 ? JACKETS[Math.floor(random() * JACKETS.length)] : null,
      height,
      // 20–44 px: thin enough that what's left at a strip's end is small and the books can take it up
      thickness: 20 + Math.floor(random() * 7) * 4,
      bands: Math.floor(random() * 4),
      label: Math.floor(random() * 3),
      lean: leans && prev?.kind === "filler" ? leanGap(height, prev.height, 5) : null,
    });
  }
  return items;
}

function Strip({ seed, lead = false }: { seed: number; lead?: boolean }) {
  const items = useMemo(() => strip(seed), [seed]);
  return (
    <span className={`strip${lead ? " strip-lead" : ""}`} aria-hidden>
      {/* The first item of a line never wraps, even when it doesn't fit, and would be cut to a
          sliver; with this zero-width start, a book that doesn't fit wraps out of view instead */}
      <span className="strip-start" />
      {items.map((it, i) =>
        it.kind === "bookend" ? (
          <span key={i} className="bookend" />
        ) : it.kind === "stack" ? (
          <span key={i} className="stack">
            {it.books.map((b, k) => (
              <span key={k} className="stack-book" style={{ "--cloth": b.cloth, width: `${b.width}px`, height: `${b.height}px` } as CSSProperties} />
            ))}
          </span>
        ) : (
          <span
            key={i}
            className={`filler${it.lean !== null ? " leaning" : ""}${it.jacket ? " jacketed" : ""}`}
            style={
              {
                "--cloth": it.jacket ?? it.cloth,
                "--band": it.cloth,
                "--h": `${it.height}px`,
                "--t": `${it.thickness}px`,
                marginLeft: it.lean !== null ? `${it.lean}px` : undefined,
              } as CSSProperties
            }
          >
            {Array.from({ length: it.bands }, (_, b) => (
              <span key={b} className="rib" />
            ))}
            {it.label > 0 && <span className={`faux-label faux-${it.label}`} />}
          </span>
        ),
      )}
    </span>
  );
}

interface Flight {
  book: ShelfBook;
  pose: Pose;
  /** Where the spine was on screen when it was taken out */
  from: DOMRect;
  /**
   * start: on the shelf · out: in hand · square: turning square to open · open: being read ·
   * unsquare: just closed, square · back: flying to just in front of its slot, already square to
   * the eye · home: sliding straight in
   */
  phase: "start" | "out" | "square" | "open" | "unsquare" | "back" | "home";
  /** The open book was asked to close */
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
  const shelves = useMemo(() => arrange(books), [books]);

  const takeOut = (placed: Placed) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.: just follow the link
    e.preventDefault();
    if (flight) return;
    const { book, pose } = placed;
    setLayout(bookLayout());
    setFlight({ book, pose, from: e.currentTarget.getBoundingClientRect(), phase: "start" });
    // Fetch the text now, so it's there by the time the cover opens
    if (!contents[book.slug]) {
      fetch(`/books/${book.slug}/content`)
        .then((r) => (r.ok ? (r.json() as Promise<BookContent>) : null))
        .then((c) => c && setContents((all) => ({ ...all, [book.slug]: c })))
        .catch(() => {});
    }
  };

  // Phases that start from a pose the book is already in (start: on the shelf, unsquare: square)
  // move on once that pose has been painted. A short timer rather than animation frames, which a
  // browser may hold back.
  useEffect(() => {
    if (flight?.phase !== "start" && flight?.phase !== "unsquare") return;
    const timer = setTimeout(() => setFlight((f) => (f?.phase === "start" || f?.phase === "unsquare" ? { ...f, phase: "out" } : f)), 40);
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
      // The spine may have moved since: fly back to where it is now
      const spine = spineRefs.current.get(f.book.slug);
      return { ...f, from: spine?.getBoundingClientRect() ?? f.from, phase: "back" };
    });
  }, []);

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

  // The book in hand reached a pose: back on the shelf, or square and ready to open
  const arrived = () => {
    if (flight?.phase === "square") return setFlight({ ...flight, phase: "open" });
    if (flight?.phase === "back") return setFlight({ ...flight, phase: "home" });
    if (flight?.phase !== "home") return;
    const slug = flight.book.slug;
    setFlight(null);
    spineRefs.current.get(slug)?.focus({ preventScroll: true });
  };

  return (
    <div className={`room${flight ? " has-flight" : ""}`}>
      <div className="case">
        <div className="case-crown" aria-hidden />
        <div className="case-body">
          <div className="case-back" aria-hidden />
          <div className="case-wall case-wall-left" aria-hidden />
          <div className="case-wall case-wall-right" aria-hidden />
          <div className="case-post case-post-left" aria-hidden />
          <div className="case-post case-post-right" aria-hidden />
          {shelves.map((shelf, s) => (
            <div className="shelf" key={s}>
              <ul className="shelf-row" aria-label={`Shelf ${s + 1}`}>
                <li className="strip-cell" style={{ flexGrow: shelf.lead }}>
                  <Strip seed={s * 1000 + 1} lead />
                </li>
                {shelf.placed.map((placed, i) => (
                  <li key={placed.book.slug} className="book-cell" style={{ flexGrow: placed.after }}>
                    <span className={`pose pose-${placed.pose}`}>
                      {placed.support && (
                        <span
                          className="filler support"
                          aria-hidden
                          style={
                            {
                              "--cloth": placed.support.cloth,
                              "--h": `${placed.support.height}px`,
                              "--t": `${placed.support.thickness}px`,
                            } as CSSProperties
                          }
                        >
                          <span className="rib" />
                          <span className="faux-label faux-1" />
                        </span>
                      )}
                      {placed.pose === "flat" && (
                        <span className="under" aria-hidden>
                          {placed.under.map((u, k) => (
                            <span
                              key={k}
                              className="stack-book"
                              style={{ "--cloth": u.cloth, width: `${u.width}px`, height: `${u.height}px` } as CSSProperties}
                            />
                          ))}
                        </span>
                      )}
                      {(() => {
                        const spine = (
                          <Spine
                            book={placed.book}
                            out={flight?.book.slug === placed.book.slug}
                            leanGap={placed.support ? leanGap(placed.book.look.height, placed.support.height, LEAN_DEG) : 0}
                            onClick={takeOut(placed)}
                            ref={(el) => {
                              if (el) spineRefs.current.set(placed.book.slug, el);
                              else spineRefs.current.delete(placed.book.slug);
                            }}
                          />
                        );
                        if (placed.pose !== "flat") return spine;
                        // Lying flat: a slot as wide as the book is tall, the book turned inside it
                        const size = { "--h": `${placed.book.look.height}px`, "--t": `${placed.book.look.thickness}px` } as CSSProperties;
                        return (
                          <span className="flat-slot" style={size}>
                            <span className="flat-turn">{spine}</span>
                          </span>
                        );
                      })()}
                    </span>
                    <Strip seed={s * 1000 + i + 2} />
                  </li>
                ))}
              </ul>
              <div className="shelf-board" aria-hidden />
            </div>
          ))}
        </div>
        <div className="case-plinth" aria-hidden />
      </div>

      {/* Rendered on <body>: inside .room "position: fixed" would be relative to the bookcase */}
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

/** What's printed on a spine: the same on the shelf and in hand, so the hand-over can't be seen. */
function SpineFace({ book }: { book: ShelfBook }) {
  const { thickness, bands } = book.look;
  return (
    <>
      <span className="rib rib-top" aria-hidden />
      {bands > 1 && <span className="rib" aria-hidden />}
      <span className="spine-label">
        <span className="book-spine-title">{book.title}</span>
      </span>
      {bands > 2 && <span className="rib" aria-hidden />}
      {thickness >= AUTHOR_MIN_THICKNESS && <span className="book-spine-author">{book.author.split(" ").at(-1)}</span>}
      <span className="rib rib-bottom" aria-hidden />
    </>
  );
}

function Spine({
  book,
  out,
  leanGap = 0,
  onClick,
  ref,
}: {
  book: ShelfBook;
  out: boolean;
  /** For a leaning book: the gap at its foot that makes it touch the book it rests on */
  leanGap?: number;
  onClick: (e: MouseEvent<HTMLAnchorElement>) => void;
  ref: (el: HTMLAnchorElement | null) => void;
}) {
  const { cloth, ink, height, thickness } = book.look;
  const style = {
    "--cloth": cloth,
    "--ink": ink,
    "--h": `${height}px`,
    "--t": `${thickness}px`,
    marginLeft: leanGap ? `${leanGap}px` : undefined,
  } as CSSProperties;
  return (
    <a
      ref={ref}
      href={`/books/${book.slug}`}
      className={`book${out ? " is-out" : ""}${leanGap ? " leaning" : ""}`}
      style={style}
      onClick={onClick}
      aria-label={`${book.title} by ${book.author}: take it off the shelf`}
      aria-haspopup="dialog"
    >
      <span className="book-spine">
        <SpineFace book={book} />
      </span>
    </a>
  );
}

/** The book in hand: on its way off the shelf, cover up, squaring up to open, or on its way back. */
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
  const { book, from, phase, pose } = flight;
  const { w, h } = layout;
  // The spine's real on-screen height and thickness (zoom and perspective included), from its
  // bounding box: a box turned by a is (H·cos a + T·sin a) tall and (H·sin a + T·cos a) wide.
  const angle = POSE_ANGLE[pose];
  const rad = (angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const spineLength = pose === "flat" ? from.width : (from.height * c - from.width * s) / (c * c - s * s);
  const spineWidth = pose === "flat" ? from.height : (from.width * c - from.height * s) / (c * c - s * s);
  const scale = spineLength / h;
  const depth = spineWidth / scale;

  // On the shelf: the spine faces the reader, at the spine's place, size and angle
  const dx = from.left + from.width / 2 - window.innerWidth / 2;
  const dy = from.top + from.height / 2 - window.innerHeight / 2;
  // Turned spine-out, the spine face sits half a cover-width in front of the screen, and
  // perspective would draw it larger than the shelf spine: a visible pop when the book lands.
  // scale3d, not scale(): scale() leaves z alone, and after the turn the book's width runs along z.
  // Pushed back by exactly half the scaled width, the spine lies in the screen plane, at the
  // shelf spine's real size and place (measured: within a pixel).
  //
  // The return comes in two steps: square to the screen, it stops `pull` px in front of its slot,
  // then slides straight in while its sides fade into the shelf's shadow (CSS, .stage-home). Seen
  // off-centre, perspective shows a book's side even when it's exactly square; squaring it to the
  // eye instead would stretch its spine by up to 9% and make it jump in size as it lands.
  const atSlot = (pull: number) =>
    `translate(-50%, -50%) translate(${dx}px, ${dy}px) translateZ(${pull - (scale * w) / 2}px) scale3d(${scale}, ${scale}, ${scale}) rotateZ(${angle}deg) rotateY(90deg)`;
  const onShelf = atSlot(0);
  const transform = reduced
    ? "translate(-50%, -50%)"
    : phase === "out"
      ? IN_HAND
      : phase === "square" || phase === "unsquare"
        ? FRONTAL
        : phase === "back"
          ? atSlot(PULL_OUT)
          : onShelf;

  // In reduced motion there's no flight to end, so "back" and "home" end at once
  useEffect(() => {
    if (reduced && (phase === "back" || phase === "home")) onArrived();
  }, [reduced, phase, onArrived]);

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
          // the spine face is drawn at shelf size, then scaled with the book
          "--spine-scale": `${scale}`,
          transform,
          opacity: reduced && phase !== "out" ? 0 : 1,
        } as CSSProperties
      }
      onTransitionEnd={(e) => e.propertyName === "transform" && e.target === e.currentTarget && onArrived()}
    >
      <button ref={coverRef} className="fb-front" onClick={onOpen} aria-label={`Open ${book.title}`}>
        <CoverFace book={book} action="Open the book →" />
      </button>
      <span className="fb-spine" aria-hidden>
        <span className="fb-spine-inner" style={{ "--h": `${book.look.height}px`, "--t": `${book.look.thickness}px` } as CSSProperties}>
          <SpineFace book={book} />
        </span>
      </span>
      <span className="fb-pages" aria-hidden />
      <span className="fb-top" aria-hidden />
      <span className="fb-back" aria-hidden />
    </div>
  );
}
