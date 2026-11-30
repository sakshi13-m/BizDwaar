import { readFile } from 'node:fs/promises'
import { getPool } from '../db.js'
import Business, { publicSnapshot } from '../models/Business.js'

const origin = 'https://bizdwaar.in'
const homeTitle = 'Bizdwaar | Free AI-Powered Business Pages for Small Businesses'
const homeDescription = 'Create a free online business page with Bizdwaar. Build your product catalogue with AI, showcase your offerings and manage customer enquiries without coding.'
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const json = value => JSON.stringify(value).replace(/</g, '\\u003c')
const pageUrl = slug => origin + '/s/' + encodeURIComponent(slug)

export function sitemap(rows) {
  const entries = rows.filter(row => typeof row.slug === 'string' && row.slug.length > 0).map(row => {
    const date = row.published_at ? new Date(row.published_at) : null
    const lastmod = date && Number.isFinite(date.getTime()) ? '<lastmod>' + date.toISOString() + '</lastmod>' : ''
    return '<url><loc>' + escape(pageUrl(row.slug)) + '</loc>' + lastmod + '</url>'
  })
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + origin + '/</loc></url>' + entries.join('') + '</urlset>\n'
}

export function renderMetadata(html, { title, description, url, schema, noindex = false }) {
  const tags = '<title>' + escape(title) + '</title>\n' +
    '<meta name="description" content="' + escape(description) + '">\n' +
    (noindex ? '<meta name="robots" content="noindex">' : '<link rel="canonical" href="' + escape(url) + '">\n' +
      '<meta property="og:type" content="website">\n<meta property="og:site_name" content="Bizdwaar">\n' +
      '<meta property="og:title" content="' + escape(title) + '">\n<meta property="og:description" content="' + escape(description) + '">\n<meta property="og:url" content="' + escape(url) + '">\n' +
      '<meta name="twitter:card" content="summary">\n<meta name="twitter:title" content="' + escape(title) + '">\n<meta name="twitter:description" content="' + escape(description) + '">\n' +
      (schema ? '<script type="application/ld+json">' + json(schema) + '</script>' : ''))
  return html.replace(/<title>[\s\S]*?<\/title>/i, '').replace(/<meta\s+name="description"[^>]*>/i, '').replace('</head>', () => tags + '\n</head>')
}

export function mountSeoRoutes(app, indexPath) {
  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /api/\nSitemap: ' + origin + '/sitemap.xml\n')
  })
  app.get('/sitemap.xml', async (req, res) => {
    try {
      const [rows] = await getPool().execute('SELECT slug, published_at FROM businesses WHERE status = ? ORDER BY published_at DESC LIMIT 49999', ['published'])
      res.set('Cache-Control', 'public, max-age=300').type('application/xml').send(sitemap(rows))
    } catch (err) {
      console.error('Sitemap generation failed:', err.message)
      res.set('Cache-Control', 'no-store').status(503).type('text/plain').send('Sitemap temporarily unavailable')
    }
  })
  if (!indexPath) return
  const send = async (res, metadata, status = 200) => {
    const html = await readFile(indexPath, 'utf8')
    if (metadata.noindex) res.set('X-Robots-Tag', 'noindex')
    res.status(status).type('html').send(renderMetadata(html, metadata))
  }
  app.get(['/', '/index.html'], async (req, res, next) => {
    try {
      await send(res, { title: homeTitle, description: homeDescription, url: origin + '/', schema: { '@context': 'https://schema.org', '@graph': [
        { '@type': 'Organization', name: 'Bizdwaar', url: origin },
        { '@type': 'WebSite', name: 'Bizdwaar', url: origin }
      ] } })
    } catch (err) { next(err) }
  })
  app.get('/s/:slug', async (req, res, next) => {
    try {
      const business = await Business.findOne({ slug: req.params.slug, status: 'published' })
      if (!business) return await send(res, { title: 'Business not found | Bizdwaar', description: 'This business page is unavailable.', noindex: true }, 404)
      const { profile } = publicSnapshot(business)
      const name = profile.businessName || business.name
      const description = profile.description || 'Explore this business on Bizdwaar.'
      const url = pageUrl(business.slug)
      await send(res, { title: name + ' | Bizdwaar', description, url, schema: { '@context': 'https://schema.org', '@type': 'WebPage', name, description, url } })
    } catch (err) { next(err) }
  })
  app.get(['/owner', '/owner/*', '/enquiry/:slug'], async (req, res, next) => {
    try { await send(res, { title: 'Bizdwaar', description: '', noindex: true }) } catch (err) { next(err) }
  })
}
