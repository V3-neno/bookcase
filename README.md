# The Bookcase

Public-domain classics on a 3D bookcase. Each book has a page written only from its sources (the publisher's description and the book's own opening) and checked sentence by sentence against them.

## How it works

```
Standard Ebooks (GitHub)  ──►  scripts/fetch-books.ts  ──►  pipeline/sources/<slug>/*.md  +  pipeline/jobs/<slug>.json
                                                                          │
                                         page-engine (run locally) ◄──────┘
                                                   │
                                                   ▼
                                    content/books/<slug>.md + .json  ──►  Next.js static site on Vercel
```

- **Sources.** [Standard Ebooks](https://standardebooks.org) produces public-domain books and dedicates its own work, including its book descriptions, to the public domain (CC0). Each book's metadata and text are read from its public GitHub repository, not scraped from the website. Per book: the publisher's description, the book details (title, author, genre, reading lists) and about 5,000 characters of the opening.
- **Pages.** [page-engine](https://github.com/V3-neno/page-engine) (private) writes each page from those sources: outline, section by section, a fact-check per section, a grounding check on every number and quote, a coverage check, guarded proofreading. It runs on a developer's machine; the finished pages are committed. The site has no runtime dependency on it and no API keys.
- **Site.** Next.js (App Router, Cache Components). Every page is prerendered from the files in `content/books/`.

## Reading a book

The bookcase is a 3D scene: every book is a box (spine, covers, top), seen from one eye level with the middle shelf, so you see the sides of the books and, on the bottom shelf, their tops. A series stands together, in order, in one binding. Click a spine and the book slides out of its row (its neighbours hide its sides, as they would), then comes to the middle of the screen, cover up: kind of book, genres, title, author and Standard Ebooks' one-sentence summary. Click the cover and it opens: the review is laid out as a book, its sections as chapters (with a contents page), cut into pages at the real page size in the browser, and read by turning pages (arrow keys, the margins, or the buttons below). Esc closes the book; Esc again puts it back on the shelf. Phones get one page at a time; reduced-motion settings get the same book without the animations.

Each book's text is a static JSON file (`/books/<slug>/content`), fetched when the book leaves the shelf. Every spine is still a link to `/books/<slug>`, a plain page with the whole review: that's what search engines, shared links and browsers without JavaScript get.

## Adding books

Needs `../page-engine` built (`npm run build` there) and an AI Gateway key in its `.env` as `AI_GATEWAY_API_KEY`.

```bash
npx tsx scripts/fetch-books.ts --count 5                          # five random books not on the shelf yet
npx tsx scripts/fetch-books.ts --repo mary-shelley_frankenstein   # or a specific one (its GitHub repo name)

node --env-file=../page-engine/.env ../page-engine/dist/cli.js compose pipeline/jobs/*.json \
  --store .page-engine --out content/books --concurrency 4
```

page-engine only recomposes a book when its sources or job changed, so rerunning over every job is cheap. A page that fails its checks is not written; the book then stays off the shelf (the site only shows books with a page). Cost is about $0.07 per book with the job's default models.

The page layout comes from the `brief` in each job (written by `fetch-books.ts`): what the book is, background and reception, what reading it is like, who it suits.

## Development

```bash
npm run dev
npm run build
```
