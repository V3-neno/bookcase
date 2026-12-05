import { allBooks, getBook } from "@/lib/books";
import { bookContent } from "@/lib/chapters";

// A book's chapters as JSON, for reading it inside the bookcase. Prerendered at build time
// (it only reads committed files), so it's a static file on the CDN.

export function generateStaticParams() {
  return allBooks().map((b) => ({ slug: b.slug }));
}

export async function GET(_request: Request, { params }: RouteContext<"/books/[slug]/content">) {
  const { slug } = await params;
  const book = getBook(slug);
  if (!book?.review) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(bookContent(book));
}
