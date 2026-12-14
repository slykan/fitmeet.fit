import type { MetadataRoute } from 'next'
import { posts } from '@/lib/posts'
import { guides } from '@/lib/guides'
import { tools } from '@/lib/tools'
import { getPublicShareEvents } from '@/app/events/share/share-seo'

export const dynamic = 'force-static'

const BASE = 'https://fitmeet.fit'

function siteUrl(path = '') {
  if (!path) return `${BASE}/`
  return `${BASE}${path.endsWith('/') ? path : `${path}/`}`
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date()

  const staticPages: MetadataRoute.Sitemap = [
    { url: siteUrl(),                       lastModified: now, changeFrequency: 'weekly',  priority: 1.0 },
    { url: siteUrl('/blog'),                lastModified: now, changeFrequency: 'weekly',  priority: 0.9 },
    { url: siteUrl('/market'),              lastModified: now, changeFrequency: 'weekly',  priority: 0.8 },
    { url: siteUrl('/guides'),              lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: siteUrl('/tools'),               lastModified: now, changeFrequency: 'monthly', priority: 0.8 },
    { url: siteUrl('/help'),                lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: siteUrl('/about'),               lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: siteUrl('/contact'),             lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
    { url: siteUrl('/press'),               lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
    { url: siteUrl('/press/brand-details'), lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: siteUrl('/privacy'),             lastModified: now, changeFrequency: 'yearly',  priority: 0.3 },
    { url: siteUrl('/help/huawei-health'), lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: siteUrl('/csae'),                lastModified: now, changeFrequency: 'yearly',  priority: 0.2 },
  ]

  const blogPages: MetadataRoute.Sitemap = posts.map((post) => ({
    url: siteUrl(`/blog/${post.slug}`),
    lastModified: new Date(post.publishedAt),
    changeFrequency: 'monthly',
    priority: 0.8,
  }))

  // /events/share/?id= and /market/share/?id= are rendered in the browser (noindex). The sitemap uses the
  // pre-rendered copies: /events/share/<id>/ (same list as generateStaticParams) (/market/item/<id>/ is noindex, not listed).
  const guidePages: MetadataRoute.Sitemap = guides.map((g) => ({
    url: siteUrl(`/guides/${g.slug}`),
    lastModified: new Date(g.updatedAt),
    changeFrequency: 'monthly',
    priority: 0.9,
  }))

  const toolPages: MetadataRoute.Sitemap = tools.map((t) => ({
    url: siteUrl(`/tools/${t.slug}`),
    lastModified: now,
    changeFrequency: 'monthly',
    priority: 0.8,
  }))

  const eventPages: MetadataRoute.Sitemap = (await getPublicShareEvents(60)).map((event) => ({
    url: siteUrl(`/events/share/${event.id}`),
    lastModified: new Date(event.created_at ?? Date.now()),
    changeFrequency: 'daily',
    priority: 0.7,
  }))

  return [...staticPages, ...guidePages, ...toolPages, ...blogPages, ...eventPages]
}
