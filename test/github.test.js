import test from 'node:test'
import assert from 'node:assert/strict'
import { connectGitHub } from '../github.js'

const token = 'github_pat_TEST_ONLY'
const owner = { id: 77881709 }
const id = crypto.randomUUID()
const path = 'notes/' + id + '.json'
const body = { id, title: '公式 ∑', markdown: '测试 $x^2$ 📝'.repeat(1500) }
const draft = { id, body, change: crypto.randomUUID() }

function fixture() {
  const repo = { id: 21, owner, private: true, full_name: 'yfang777/notes-data', default_branch: 'main' }
  const calls = []
  const files = new Map()
  const request = async (url, options) => {
    const { pathname } = new URL(url)
    assert.equal(new URL(url).origin, 'https://api.github.com')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer ' + token)
    assert.ok(!url.includes(token))
    calls.push(options.method + ' ' + pathname)
    if (pathname === '/user') return Response.json(owner)
    const root = '/repos/yfang777/notes-data'
    assert.ok(pathname.startsWith(root))
    const route = pathname.slice(root.length)
    if (!route) return Response.json(repo)
    if (route === '/git/trees/main') {
      return Response.json({ tree: [...files].map(([path, file]) => ({ type: 'blob', path, sha: file.sha })) })
    }
    if (route.startsWith('/git/blobs/')) {
      const sha = route.split('/').pop()
      return Response.json([...files.values()].find(file => file.sha === sha))
    }
    if (route === '/contents/' + path && options.method === 'PUT') {
      const { sha, content, branch } = JSON.parse(options.body)
      assert.equal(branch, 'main')
      if (sha !== files.get(path)?.sha) return Response.json({}, { status: sha ? 409 : 422 })
      const file = { sha: crypto.randomUUID(), content }
      files.set(path, file)
      return Response.json({ content: file })
    }
    assert.fail('Unexpected request to ' + pathname)
  }
  return { repo, calls, files, request, connect: () => connectGitHub(token, request) }
}

test('rejects the wrong account, public storage, and a repository made public after connection', async () => {
  const f = fixture()
  await assert.rejects(connectGitHub(token, () => Response.json({ id: 2 })), /yfang777/)
  const remote = await f.connect()
  f.repo.private = false
  await assert.rejects(f.connect(), /private/)
  await assert.rejects(remote.write(draft), /private/)
  assert.ok(!f.calls.some(call => call.startsWith('PUT')))
})

test('saves one file per note, preserves Unicode and skips unchanged blobs', async () => {
  const f = fixture()
  const remote = await f.connect()
  const { revision } = await remote.write(draft)
  assert.equal(f.files.size, 1)
  const [row] = await remote.read(new Map())
  assert.deepEqual(row, { ...draft, revision })
  assert.deepEqual(await remote.read(new Map([[id, revision]])), [])
  assert.equal(f.calls.filter(call => call.includes('/git/blobs/')).length, 1)
  const other = await f.connect()
  await other.write({ id, change: crypto.randomUUID(), base: revision, body: null })
  const [deleted] = await remote.read(new Map([[id, revision]]))
  assert.equal(deleted.body, null)
})

test('distinguishes a lost response from a concurrent update using the change ID', async () => {
  const f = fixture()
  const saved = await (await f.connect()).write(draft)
  assert.deepEqual(await (await f.connect()).write(draft), saved)
  const stale = { ...draft, base: 'outdated', change: crypto.randomUUID() }
  const { conflict } = await (await f.connect()).write(stale)
  assert.deepEqual(conflict, { ...draft, ...saved })
})

test('empty repository is valid, invalid files cannot silently replace notes', async () => {
  const f = fixture()
  const remote = await connectGitHub(token, (url, options) => {
    if (url.includes('/git/trees/')) return Response.json({}, { status: 409 })
    if (url.includes('/branches?')) return Response.json([])
    return f.request(url, options)
  })
  assert.deepEqual(await remote.read(new Map()), [])
  f.files.set(path, { sha: 'broken', content: btoa('unreadable') })
  await assert.rejects((await f.connect()).read(new Map()), /Cannot read/)
})
