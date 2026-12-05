import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { allBooks, bookLook, getBook } from "@/lib/books";

export function generateStaticParams() {
  return allBooks().map((b) => ({ slug: b.slug }));
}

export async function generateMetadata({ params }: PageProps<"/books/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const book = getBook(slug);
  if (!book) return {};
  return {
    title: `${book.title} by ${book.author}`,
    description: book.abstract ?? `A page about ${book.title} by ${book.author}, written from its public-domain sources.`,
  };
}

export default async function BookPage({ params }: PageProps<"/books/[slug]">) {
  const { slug } = await params;
  const book = getBook(slug);
  if (!book?.review) notFound();
  const look = bookLook(book.slug, book.series);
  const coverStyle = { "--cloth": look.cloth, "--ink": look.ink } as CSSProperties;

  return (
    <main className="book-page">
      <aside className="book-aside">
        <div className="cover-stage">
          <div className="cover" style={coverStyle} aria-hidden>
            <div className="cover-frame">
              <p className="cover-title">{book.title}</p>
              <p className="cover-author">{book.author}</p>
            </div>
          </div>
        </div>
        <dl className="facts">
          {book.genres.length > 0 && (
            <>
              <dt>Genre</dt>
              <dd>{book.genres.join(", ")}</dd>
            </>
          )}
          {book.collections.length > 0 && (
            <>
              <dt>On these lists</dt>
              {book.collections.map((c) => (
                <dd key={c}>{c}</dd>
              ))}
            </>
          )}
        </dl>
        <a className="read-free" href={book.url}>
          Read it free at Standard Ebooks
        </a>
      </aside>

      <article className="sheet">
        <Link href="/" className="sheet-back">
          ← Back to the bookcase
        </Link>
        <h1>{book.title}</h1>
        <p className="byline">
          {book.subtitle ? `${book.subtitle} · ` : ""}
          {book.author}
        </p>
        <div className="rule" />
        <div className="review">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{book.review}</ReactMarkdown>
        </div>
        <section className="provenance">
          <h2>Where this page comes from</h2>
          <ul>
            {book.sources.map((s) => (
              <li key={s.title}>{s.url ? <a href={s.url}>{s.title}</a> : s.title}</li>
            ))}
          </ul>
          <p>
            Written only from these sources and checked sentence by sentence against them. The description and the text are from
            Standard Ebooks and in the public domain.
          </p>
        </section>
      </article>
    </main>
  );
}
