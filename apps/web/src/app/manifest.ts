import { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Safaar | Red Sea Riviera Transfers & Limousine',
    short_name: 'Safaar',
    description:
      'Guaranteed fixed-rate airport transfers & resort chauffeurs in USD & EUR with 30% deposit across Hurghada, El Gouna, Marsa Alam & Luxor.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F7F6F2',
    theme_color: '#0F2936',
    orientation: 'portrait-primary',
    scope: '/',
    categories: ['travel', 'transportation', 'lifestyle'],
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
