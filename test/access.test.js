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

test('cloud chat uses the active Notes session and sends only the prompt to the fixed service', async () => {
  const ask = { provider: 'claude', model: 'claude-sonnet-4-6', messages: ['formula'] }
  const calls = []
  const client = notebook('private-session', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer private-session')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert(!options.body.includes('private-session'))
    calls.push([url, JSON.parse(options.body)])
    if (url.endsWith('/status')) return Response.json({ models: [], used: 0, limit: 10000000 })
    return new Response('stream')
  })
  assert.equal((await client.cloudChat('status')).limit, 10000000)
  assert.equal(await new Response(await client.cloudChat('ask', ask)).text(), 'stream')
  await assert.rejects(client.cloudChat('../save'), /Invalid/)
  const service = 'https://yuan-notes-sync.aromaticvanilla256.chatgpt.site/chat/'
  assert.deepEqual(calls, [[service + 'status', {}], [service + 'ask', ask]])
})

test('expired cloud sessions and exhausted budget produce actionable errors', async () => {
  const expired = notebook('old', async () => new Response('private', { status: 401 }))
  await assert.rejects(expired.cloudChat('ask'), /Unlock Notes/)
  const spent = notebook('paid', async () => Response.json({ error: 'Monthly budget reached.' }, { status: 429 }))
  await assert.rejects(spent.cloudChat('ask'), /Monthly budget/)
})
