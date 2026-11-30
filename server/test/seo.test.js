import { test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setPoolForTests } from '../db.js'
import { createFakePool } from './helpers/fakePool.js'
import { mountSeoRoutes, sitemap, renderMetadata } from '../routes/seo.js'

test('sitemap escapes slugs and uses canonical origin', () => {
  const xml = sitemap([{ slug: 'a&b', published_at: '2026-11-20T00:00:00Z' }])
  assert.match(xml, /https:\/\/bizdwaar\.in\/s\/a%26b/)
  assert.match(xml, /<lastmod>2026-11-20T00:00:00.000Z<\/lastmod>/)
  assert.match(xml, /xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9"/)
})

test('metadata escapes user content and JSON-LD script terminators', () => {
  const attack = '</script><script>alert(1)</script>'
  const html = renderMetadata('<head><title>old</title></head>', { title: attack, description: '" onclick="bad', url: 'https://bizdwaar.in/', schema: { name: attack } })
  assert.ok(!html.includes(attack))
  assert.ok(!html.includes('onclick="bad'))
  assert.ok(!html.includes('<title>old</title>'))
})

test('SEO HTTP endpoints distinguish published pages, private pages and DB errors', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bizdwaar-seo-'))
  const index = path.join(dir, 'index.html')
  await writeFile(index, '<html><head><title>Old</title><meta name="description" content="Old"></head><body><div id="root"></div></body></html>')
  const pool = createFakePool()
  setPoolForTests(pool)
  pool.tables.businesses.push(
    { id: '1', slug: 'live', status: 'published', name: 'Live', published_at: new Date('2026-11-20'), published_profile: { businessName: 'Public Name', description: 'Public description' }, approved_profile: { description: 'PRIVATE DRAFT' } },
    { id: '2', slug: 'draft', status: 'draft', name: 'Draft' }
  )
  const app = express()
  mountSeoRoutes(app, index)
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  try {
    const sm = await fetch(base + '/sitemap.xml')
    assert.equal(sm.status, 200)
    assert.match(sm.headers.get('content-type'), /application\/xml/)
    const xml = await sm.text()
    assert.ok(xml.includes('https://bizdwaar.in/'))
    assert.ok(xml.includes('/s/live'))
    assert.ok(!xml.includes('/s/draft'))
    const robots = await fetch(base + '/robots.txt')
    assert.match(robots.headers.get('content-type'), /text\/plain/)
    assert.match(await robots.text(), /Sitemap: https:\/\/bizdwaar.in\/sitemap.xml/)
    const home = await (await fetch(base + '/')).text()
    assert.match(home, /rel="canonical" href="https:\/\/bizdwaar.in\/"/)
    const live = await fetch(base + '/s/live')
    assert.equal(live.status, 200)
    const html = await live.text()
    assert.match(html, /Public Name/)
    assert.match(html, /https:\/\/bizdwaar.in\/s\/live/)
    assert.ok(!html.includes('PRIVATE DRAFT'))
    assert.equal((await fetch(base + '/s/draft')).status, 404)
    assert.equal((await fetch(base + '/s/missing')).status, 404)
    assert.equal((await fetch(base + '/owner/admin')).headers.get('x-robots-tag'), 'noindex')
    setPoolForTests({ execute: async () => { throw new Error('test unavailable') } })
    assert.equal((await fetch(base + '/sitemap.xml')).status, 503)
  } finally {
    setPoolForTests(pool)
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  }
})
