import { Bookcase, type ShelfBook } from "@/components/Bookcase";
import { allBooks, bookLook } from "@/lib/books";

export default function Home() {
  const books: ShelfBook[] = allBooks().map((b) => ({
    slug: b.slug,
    title: b.title,
    author: b.author,
    abstract: b.abstract,
    form: b.form,
    genres: b.genres,
    series: b.series ?? null,
    look: bookLook(b.slug, b.series),
  }));
  return (
    <main>
      <h1 className="sr-only">The Bookcase: public-domain classics</h1>
      <Bookcase books={books} />
    </main>
  );
}
