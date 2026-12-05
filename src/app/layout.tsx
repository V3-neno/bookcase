import type { Metadata } from "next";
import { EB_Garamond, Inter } from "next/font/google";
import "./globals.css";

const garamond = EB_Garamond({ variable: "--font-garamond", subsets: ["latin"] });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "The Bookcase", template: "%s · The Bookcase" },
  description: "Public-domain classics on a shelf, each with a page written only from its publisher's description and its own text.",
};

// No header or footer: the bookcase is the page. Each book's sources are on its last page.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${garamond.variable} ${inter.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
