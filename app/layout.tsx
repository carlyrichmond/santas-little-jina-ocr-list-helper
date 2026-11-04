import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: "Santa's List Helper",
  description: "Read children's Christmas lists with jina-ocr-v1 and Elasticsearch",
  appleWebApp: { capable: true, title: "Santa's Lists" },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#C61E25',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="banner">
          <div className="banner-inner">
            <Link href="/" className="banner-title">
              🎄
              {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
              <img className="jina-logo" src="/jina-logo.webp" alt="Jina" />
              Bells
            </Link>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
