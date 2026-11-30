import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';

// Brand type: Inter for paragraphs and UI (also EUI's font), Space Mono for machine-read text.
// The font files are bundled in app/fonts, so building and running need no network access. See app/fonts/README.md.
const inter = localFont({
  src: './fonts/inter-latin-variable.woff2',
  weight: '100 900', // a variable font: one file covers every weight
  variable: '--font-inter',
  display: 'swap',
});
const spaceMono = localFont({
  src: './fonts/space-mono-latin-400.woff2',
  weight: '400',
  variable: '--font-space-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: "Santa's List Helper",
  description: "Read children's Christmas lists with jina-ocr-v1 and Elasticsearch",
  appleWebApp: { capable: true, title: "Santa's Lists" },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#101C3F', // brand Developer Blue, matches the masthead
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceMono.variable}`}>
      <body>
        <main>{children}</main>
      </body>
    </html>
  );
}
