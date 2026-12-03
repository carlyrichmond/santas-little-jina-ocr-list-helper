import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['@elastic/elasticsearch'],
  // The browser tests build into their own folder (NEXT_DIST_DIR=.next-e2e) so they never touch the `.next` folder
  // of a running `npm run dev`. Unset, this is Next's default.
  distDir: process.env.NEXT_DIST_DIR || '.next',

  // Sent with every page and API response. The app has no sign-in, so the point is to stop it being used in ways a
  // visitor would not expect: framed inside another site (a hidden "Confirm transcript" button, for instance), or a
  // browser guessing a file's type. The camera stays allowed for this origin because capturing a photo needs it, and
  // the features the app never uses are switched off. The photo route adds its own Content-Security-Policy on top.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
