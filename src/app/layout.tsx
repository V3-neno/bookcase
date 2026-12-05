import type { Metadata } from "next";
import Link from "next/link";
import { EB_Garamond, Inter } from "next/font/google";
import "./globals.css";

const garamond = EB_Garamond({ variable: "--font-garamond", subsets: ["latin"] });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "The Bookcase", template: "%s · The Bookcase" },
  description: "Public-domain classics on a shelf, each with a page written only from its publisher's description and its own text.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${garamond.variable} ${inter.variable} antialiased`}>
      <body>
        <header className="site-header">
          <Link href="/" className="wordmark">
            The <span>Bookcase</span>
          </Link>
          <p className="site-tagline">Public-domain classics, reviewed from their sources</p>
        </header>
        {children}
        <footer className="site-footer">
          <p>
            Every book here is in the public domain. Descriptions and texts come from{" "}
            <a href="https://standardebooks.org">Standard Ebooks</a>, who dedicate their own work to the public domain (CC0); read
            any of these books free there.
          </p>
          <p>
            Each page is written by software only from those sources, and every sentence is checked against them before it is
            published. Nothing here is a personal opinion; where the sources don&rsquo;t say something, neither does the page.
          </p>
        </footer>
      </body>
    </html>
  );
}
