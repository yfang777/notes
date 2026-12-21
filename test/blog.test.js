import test from 'node:test'
import assert from 'node:assert/strict'
import { readBlog, matchPost, postKey } from '../blog.js'
import { githubManifest } from '../github.js'
import { publisher } from '../server/publisher.js'
import { renderArticle, articlePage } from '../article.js'

const site = 'https://api.github.com/repos/yfang777/yfang777'
const token = 'mock-access'
const owner = { id: 77881709 }
const snapshot = { head: 'parent', base: 'base' }
const branch = { commit: { sha: snapshot.head, commit: { tree: { sha: snapshot.base } } } }

test('GitHub App setup supplies the homepage and callbacks without declaring a webhook', () => {
  const website = 'https://yfang777.github.io/notes/'
  for (const base of [website, 'http://127.0.0.1:5173/', 'http://localhost:5173/']) {
    const callback = base + 'github.html'
    const manifest = githubManifest(crypto.randomUUID(), callback)
    assert.equal(manifest.url, website)
    assert.equal(Object.hasOwn(manifest, 'hook_attributes'), false)
    assert.equal(manifest.redirect_url, callback)
    assert.equal(manifest.setup_url, callback)
    assert.ok(manifest.callback_urls.includes(callback))
    assert.equal(manifest.public, false)
    assert.deepEqual(manifest.default_permissions, { contents: 'write' })
  }
})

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

function fixture() {
  const writes = []
  const app = { client_id: 'id', client_secret: 'secret', slug: 'notes' }
  const siteRepo = { owner, full_name: 'yfang777/yfang777', private: false,
    permissions: { push: true }, default_branch: 'main' }
  const state = { owner, app, grant: null, siteRepo }
  const store = {
    app: () => state.app, register: app => { state.app = app },
    grant: () => state.grant, save: grant => { state.grant = grant },
  }
  const send = (url, { method, headers, body, redirect }) => {
    assert.equal(redirect, 'error')
    const payload = body && JSON.parse(body)
    if (url === 'https://api.github.com/app-manifests/registration/conversions') {
      return Response.json({ ...app, owner: state.owner, permissions: { contents: 'write', metadata: 'read' }, pem: 'discard' })
    }
    if (url === 'https://github.com/login/oauth/access_token') {
      assert.equal(payload.client_secret, app.client_secret)
      if (payload.grant_type === 'refresh_token') {
        assert.equal(payload.refresh_token, 'refresh')
        state.refreshed = true
      } else {
        assert.equal(payload.code, 'code')
        assert.equal(payload.redirect_uri, 'https://yfang777.github.io/notes/github.html')
        assert.equal(payload.code_verifier, 'a'.repeat(64))
      }
      return Response.json({ access_token: token, expires_in: 28800, refresh_token: 'refresh' })
    }
    assert.equal(headers.Authorization, 'Bearer ' + token)
    if (url === 'https://api.github.com/user') {
      if (state.revoked) return Response.json({}, { status: 401 })
      return Response.json(state.owner)
    }
    assert.ok(url.startsWith(site))
    if (url === site) return Response.json(siteRepo)
    if (url === site + '/branches/main') return Response.json(branch)
    writes.push([method, url.slice(site.length), payload])
    return Response.json({ sha: url.endsWith('trees') ? 'tree' : 'next' })
  }
  const call = (action, data = {}) => publisher(action, data, store, 'https://yfang777.github.io/notes/github.html', send)
  const connect = () => call('connect', { code: 'code', verifier: 'a'.repeat(64) })
  const publish = (args = {}) => call('publish', { ...snapshot, slug: 'ddpm', article: 'article', index: 'index', ...args })
  return { state, writes, call, connect, publish }
}

test('setup stores only the OAuth client on the server and cannot replace it', async () => {
  const { state, call, connect, writes } = fixture()
  const expected = state.app
  state.app = null
  assert.deepEqual(await call('status'), { setup: true })
  state.owner = { id: 42 }
  await assert.rejects(call('register', { code: 'registration' }), { status: 403 })
  state.owner = owner
  assert.deepEqual(await call('register', { code: 'registration' }), { clientId: 'id', slug: 'notes' })
  assert.deepEqual(state.app, expected)
  await assert.rejects(call('register', { code: 'registration' }), { status: 409 })
  assert.deepEqual(await connect(), { connected: true })
  assert.deepEqual(await call('status'), { connected: true, clientId: 'id', slug: 'notes' })
  assert.deepEqual(writes, [])
})

test('a Notes session or unauthorized GitHub account alone cannot publish', async () => {
  const { state, connect, publish, writes, call } = fixture()
  await assert.rejects(publish(), { status: 401 })
  await assert.rejects(call('connect', { code: 'code' }), { status: 400 })
  state.owner = { id: 42 }
  await assert.rejects(connect(), { status: 403 })
  assert.equal(state.grant, null)
  state.owner = owner
  state.siteRepo.permissions.push = false
  await assert.rejects(connect(), { status: 403 })
  assert.equal(state.grant, null)
  assert.deepEqual(writes, [])
})

test('refreshes an expired token and updates only the post and index, advancing main once', async () => {
  const { state, connect, publish, writes } = fixture()
  await connect()
  state.grant.expires = 1
  assert.deepEqual(await publish(), { sha: 'next' })
  assert.equal(state.refreshed, true)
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
  const { state, connect, publish, writes } = fixture()
  await connect()
  await assert.rejects(publish({ slug: '../index' }), { status: 400 })
  await assert.rejects(publish({ head: 'stale' }), { status: 409 })
  state.siteRepo.full_name = 'yfang777/notes-data'
  await assert.rejects(publish(), { status: 403 })
  assert.deepEqual(writes, [])
})

test('DDPM keeps its original URL after renaming, without letting a copy claim it', async () => {
  const article = { dataset: {}, getAttribute: () => 'blog/ddpm.html', textContent: 'DDPM' }
  const key = 'b0710880fed3150fa3dc17a08b358188'
  const find = (id, title) => matchPost([article], id, title, link => link)
  assert.equal(find(key, 'Completely renamed'), article)
  assert.equal(find(await postKey('a copy'), 'DDPM'), undefined)
  article.dataset.postKey = await postKey('new')
  assert.throws(() => find(key, 'DDPM'), /verify/)
  assert.equal(find(article.dataset.postKey, 'Renamed'), article)
})

test('legacy articles accept month and day dates and reject ambiguous links', () => {
  const article = { dataset: {}, getAttribute: () => 'blog/post.html', textContent: '2026.04 Example' }
  const find = () => matchPost([article], 'key', 'Example', link => link)
  assert.equal(find(), article)
  article.textContent = '2026.10.14 Example'
  assert.equal(find(), article)
  assert.throws(() => matchPost([article, article], 'key', 'Example', link => link), /More than one/)
})

test('revoked access clears the grant and offers reconnection without writing', async () => {
  const { state, connect, publish, call, writes } = fixture()
  await connect()
  state.revoked = true
  await assert.rejects(publish(), { status: 401 })
  assert.equal((await call('status')).connected, false)
  assert.deepEqual(writes, [])
})
