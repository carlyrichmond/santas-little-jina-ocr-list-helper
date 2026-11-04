import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Santa's List Helper",
    short_name: "Santa's Lists",
    description: "Read children's Christmas lists with jina-ocr-v1",
    start_url: '/',
    display: 'standalone',
    background_color: '#F6F9FC',
    theme_color: '#C61E25',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
    ],
  };
}
