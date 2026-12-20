import test from 'node:test'
import assert from 'node:assert/strict'
import { notebook, NotesError } from '../access.js'

test('only session credentials go to the notes service and all operations use its fixed origin', async () => {
  const calls = []
  const session = 'fake-session'
  const client = notebook(session, async (url, options) => {
    assert.equal(new URL(url).origin, 'https://yuan-notes-sync.aromaticvanilla256.chatgpt.site')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers.Authorization, 'Bearer ' + session)
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.ok(!url.includes(session))
    calls.push([new URL(url).pathname, JSON.parse(options.body)])
    return Response.json({ rows: [], revision: 'v2' })
  })
  assert.deepEqual(await client.read(new Map([['id', 'v1']])), [])
  const row = { id: 'id', base: 'v1', change: 'new', body: { title: '你好 ∑' } }
  await client.write(row)
  await client.logout()
  assert.deepEqual(calls, [['/changes', { known: { id: 'v1' } }], ['/save', row], ['/logout', {}]])
})

test('expired sessions pause sync without passing response text to the UI', async () => {
  const client = notebook('expired', () => new Response('private error', { status: 401 }))
  await assert.rejects(client.read(new Map()), error => error instanceof NotesError && error.status === 401 && !error.message.includes('private error'))
})
