import type { MetadataRoute } from 'next';

const publicRoutes = [
  '/',
  '/pricing',
  '/legal-insights',
];

export default function sitemap(): MetadataRoute.Sitemap {
  const staticPages = publicRoutes.map((route) => ({
    url: `https://draftee.in${route}`,
  }));
  return staticPages;
}
