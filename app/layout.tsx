import type { Metadata, Viewport } from 'next';
import { Inter, Space_Mono } from 'next/font/google';
import './globals.css';

// Brand type: Inter for paragraphs and UI (also EUI's font), Space Mono for machine-read text.
const inter = Inter({ subsets: ['latin', 'latin-ext'], variable: '--font-inter', display: 'swap' });
const spaceMono = Space_Mono({
  subsets: ['latin', 'latin-ext'],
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
