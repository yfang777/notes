import test from 'node:test'
import assert from 'node:assert/strict'
import { readBlog, publishPost } from '../blog.js'
import { renderArticle, articlePage } from '../article.js'

const site = 'https://api.github.com/repos/yfang777/yfang777'
const token = 'github_pat_TEST_ONLY'
const owner = { id: 77881709 }
const snapshot = { head: 'parent', base: 'base' }
const branch = { commit: { sha: snapshot.head, commit: { tree: { sha: snapshot.base } } } }

test('preview only reads the public index, without any authorization', async () => {
  const html = '<main aria-label="Blog">文章</main>'
  const responses = {
    '/branches/main': branch,
    '/git/trees/base?recursive=1': { tree: [
      { path: 'blog.html', type: 'blob', sha: 'index' },
      { path: 'assets/article.css', type: 'blob' },
    ] },
    '/git/blobs/index': { content: Buffer.from(html).toString('base64') },
  }
  const result = await readBlog((url, options) => {
    assert.ok(url.startsWith(site))
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.Authorization, undefined)
    assert.equal(options.body, undefined)
    return Response.json(responses[url.slice(site.length)])
  })
  assert.equal(result.html, html)
  assert.equal(result.head, snapshot.head)
})

function fixture() {
  const writes = []
  const repo = { owner, full_name: 'yfang777/yfang777', private: false,
    permissions: { push: true }, default_branch: 'main' }
  const request = (url, { method, headers, body }) => {
    assert.equal(headers.Authorization, 'Bearer ' + token)
    if (url === 'https://api.github.com/user') return Response.json(owner)
    assert.ok(url.startsWith(site))
    if (url === site) return Response.json(repo)
    if (url === site + '/branches/main') return Response.json(branch)
    writes.push([method, url.slice(site.length), JSON.parse(body)])
    return Response.json({ sha: method === 'POST' && url.endsWith('trees') ? 'tree' : 'next' })
  }
  const publish = (slug = 'ddpm', state = snapshot) => publishPost(token, state, slug, 'article', 'index', request)
  return { repo, publish, writes }
}

test('publish advances main once with exactly one post and the index', async () => {
  const { publish, writes } = fixture()
  assert.deepEqual(await publish(), { sha: 'next' })
  assert.deepEqual(writes, [
    ['POST', '/git/trees', { base_tree: 'base', tree: [
      { path: 'blog/ddpm.html', mode: '100644', type: 'blob', content: 'article' },
      { path: 'blog.html', mode: '100644', type: 'blob', content: 'index' },
    ] }],
    ['POST', '/git/commits', { message: 'Publish blog/ddpm.html', tree: 'tree', parents: ['parent'] }],
    ['PATCH', '/git/refs/heads/main', { sha: 'next', force: false }],
  ])
})

test('invalid paths, stale previews and wrong repositories cannot publish', async () => {
  const { publish, repo, writes } = fixture()
  await assert.rejects(publish('../index'), /Invalid article URL/)
  await assert.rejects(publish('ddpm', { ...snapshot, head: 'stale' }), /blog changed/)
  repo.full_name = 'yfang777/notes-data'
  await assert.rejects(publish(), /write access/)
  assert.deepEqual(writes, [])
})

test('article renders math and closed toggles, without raw HTML or private editor data', () => {
  const note = { id: crypto.randomUUID(), title: '<script> & test', doc: { type: 'doc', content: [
    { type: 'details', attrs: { open: true }, content: [
      { type: 'detailsSummary', content: [{ type: 'inlineMath', attrs: { latex: 'x^2' } }] },
      { type: 'detailsContent', content: [{ type: 'paragraph', content: [
        { type: 'text', text: '<img>', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
      ] }] },
    ] },
    { type: 'blockMath', attrs: { latex: '\\RR' } },
  ] } }
  const html = articlePage(note.title, renderArticle(note), '')
  assert.match(html, /<details><summary><span class="katex">/)
  assert.match(html, /<span class="katex-display">/)
  assert.match(html, /&lt;img&gt;/)
  assert.doesNotMatch(html, /<script|javascript:|katex-error|<img>/)
  assert.equal(html.includes(note.id), false)
})
