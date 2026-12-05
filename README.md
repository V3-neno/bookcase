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
