import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateKeyPair, SignJWT } from 'jose'
import { chatAuth, origin, resource } from '../server/chat-auth.js'

const issuer = 'https://auth.openai.com'
const meta = {
  issuer,
  authorization_endpoint: issuer + '/authorize',
  token_endpoint: issuer + '/token',
  revocation_endpoint: issuer + '/revoke',
  jwks_uri: issuer + '/jwks',
}
const { publicKey, privateKey } = await generateKeyPair('RS256')
const browser = 'test-browser'
const client = 'oaiapp_test'
const callback = (params, extra = {}) => new URLSearchParams({
  state: params.get('state'), code: 'test-code', client_id: client, ...extra,
})

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'notes-login-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const log = []
  const provider = { subject: 'one', scope: 'openid chatgpt.tokens.use.direct' }
  async function send(url, options) {
    if (url === issuer + '/.well-known/openid-configuration') return Response.json(meta)
    const form = Object.fromEntries(options.body)
    log.push(form)
    if (url === meta.revocation_endpoint) return new Response('', { status: provider.revokeStatus ?? 200 })
    assert.equal(url, meta.token_endpoint)
    assert.equal(form.resource, resource)
    if (form.grant_type === 'refresh_token') {
      return Response.json({ access_token: 'renewed', refresh_token: 'rotated', expires_in: 3600 })
    }
    const id = await new SignJWT({ nonce: provider.nonce, email: 'test@example.com' })
      .setProtectedHeader({ alg: 'RS256' }).setSubject(provider.subject).setIssuer(issuer)
      .setAudience(form.client_id).setExpirationTime('1h').sign(privateKey)
    if (provider.rejected) return Response.json({
      error: 'invalid_grant', error_description: provider.description ?? 'private details',
    }, { status: 400, headers: { 'x-request-id': provider.requestId || 'invalid' } })
    if (provider.identityOnly) return Response.json({ id_token: id, scope: 'openid profile email' })
    return Response.json({
      id_token: id, access_token: 'test-access', refresh_token: 'test-refresh',
      scope: provider.scope, expires_in: provider.noExpiry ? undefined : provider.expires || 3600,
    })
  }
  const auth = chatAuth(dir, send, publicKey)
  async function begin(id) {
    const { url } = await auth.start(browser, id)
    const params = new URL(url).searchParams
    provider.nonce = params.get('nonce')
    return params
  }
  return { auth, dir, begin, provider, log, restart: () => chatAuth(dir, send, publicKey) }
}

test('local OAuth binds one-time state to the initiating browser and validates the issued identity', async t => {
  const { auth, begin, provider, log } = await fixture(t)
  const params = await begin()
  assert.equal(params.get('redirect_uri'), origin + '/auth/callback')
  assert.equal(params.get('client_id'), 'dynamic_agent_client')
  assert.equal(params.get('agent_name_hint'), 'Notes')
  assert.equal(params.get('code_challenge_method'), 'S256')
  await assert.rejects(auth.callback('other', callback(params)))
  await assert.rejects(auth.callback(browser, callback(params, { state: 'wrong' })))
  await assert.rejects(auth.callback(browser, callback(params, { error: 'access_denied' })))
  await assert.rejects(auth.callback(browser, callback(params)))
  await assert.rejects(auth.callback(browser, callback(await begin(), { client_id: '' })))
  assert.equal(log.length, 0)
  const next = await begin()
  provider.nonce = 'wrong'
  await assert.rejects(auth.callback(browser, callback(next)), /verified/)
  assert.deepEqual((await auth.status(browser)).accounts, [])
})

test('registration survives restart, refresh is serialized, logout revokes rotated credentials and reuses client', async t => {
  const { dir, auth, begin, provider, log, restart } = await fixture(t)
  provider.expires = 5
  const params = await begin()
  await auth.callback(browser, callback(params))
  assert.equal(log[0].client_id, client)
  assert.equal(log[0].grant_type, 'authorization_code')
  assert.equal(log[0].redirect_uri, params.get('redirect_uri'))
  assert.equal(createHash('sha256').update(log[0].code_verifier).digest('base64url'), params.get('code_challenge'))
  const after = restart()
  const status = await after.status(browser)
  const { session, selected } = status
  assert.ok(status.enabled && selected && session)
  assert.equal(status.accounts[0].label, 'test@example.com')
  assert.doesNotMatch(JSON.stringify(status), /test-access|test-refresh|oaiapp_test/)
  assert.equal((await after.status('other')).session, undefined)
  await assert.rejects(after.access(browser, 'stale session'))
  for (const name of await readdir(dir)) assert.equal((await stat(join(dir, name))).mode & 0o777, 0o600)
  assert.deepEqual(await Promise.all([after.access(browser, session), after.access(browser, session)]), ['renewed', 'renewed'])
  assert.equal(log.length, 2)
  assert.deepEqual(log[1], { grant_type: 'refresh_token', refresh_token: 'test-refresh', client_id: client, resource })
  await after.logout(browser, session)
  assert.deepEqual(log[2], { token: 'rotated', token_type_hint: 'refresh_token', client_id: client })
  await assert.rejects(after.access(browser, session))
  const reauth = await begin(selected)
  assert.equal(reauth.get('client_id'), client)
  assert.equal(reauth.get('ext_agent_host_id'), params.get('ext_agent_host_id'))
  assert.ok(!reauth.has('agent_name_hint'))
  await assert.rejects(auth.callback(browser, callback(reauth, { client_id: 'other' })))
  provider.subject = 'two'
  await assert.rejects(auth.callback(browser, callback(await begin(selected))), /verified/)
  provider.subject = 'one'
  const returned = callback(await begin(selected))
  returned.delete('client_id')
  await auth.callback(browser, returned)
  assert.equal((await auth.status(browser)).selected, selected)
  await assert.rejects(auth.access(browser, session))
})

test('identity alone cannot use plan inference, and failed revocation still signs out locally', async t => {
  const { auth, begin, provider } = await fixture(t)
  provider.scope = 'openid email'
  provider.revokeStatus = 503
  await auth.callback(browser, callback(await begin()))
  const { session, enabled } = await auth.status(browser)
  assert.equal(enabled, false)
  await assert.rejects(auth.access(browser, session), /not enabled/)
  await assert.rejects(auth.logout(browser, session), /locally/)
  assert.equal((await auth.status(browser)).session, undefined)
})

test('a verified identity without access tokens stays signed in with plan usage disabled', async t => {
  const { auth, begin, provider, restart } = await fixture(t)
  provider.identityOnly = true
  await auth.callback(browser, callback(await begin()))
  const { session, enabled } = await restart().status(browser)
  assert.ok(session)
  assert.equal(enabled, false)
  await assert.rejects(auth.access(browser, session), /not enabled/)
})

test('diagnostics distinguish sign-in failures without copying codes, emails or provider descriptions', async t => {
  const { auth, begin, provider } = await fixture(t)
  const warn = t.mock.method(console, 'warn', () => {})
  provider.rejected = true
  provider.description = 'PKCE verification for private@example.com failed with test-code'
  provider.requestId = 'req_0123456789abcdef0123456789abcdef'
  await auth.callback(browser, callback(await begin()))
  const diagnostic = JSON.parse(warn.mock.calls[0].arguments[1])
  assert.deepEqual(diagnostic.mentions, ['PKCE'])
  assert.equal(diagnostic.requestId, provider.requestId)
  assert.equal(diagnostic.error, 'invalid_grant')
  provider.requestId = 'do-not-log-me'
  provider.description = 'Rejected'
  await auth.callback(browser, callback(await begin()))
  const second = JSON.parse(warn.mock.calls[1].arguments[1])
  assert.equal(second.requestId, undefined)
  assert.deepEqual(second.mentions, [])
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(c => c.arguments)), /private@|test-code|do-not-log-me/)
})

test('a failed first exchange reuses the issued registration with a fresh code, nonce, state and PKCE', async t => {
  const { auth, begin, provider, log } = await fixture(t)
  const first = await begin()
  const original = callback(first)
  provider.rejected = true
  const recovery = await auth.callback(browser, original)
  const next = new URL(recovery.url).searchParams
  assert.equal(next.get('client_id'), client)
  assert.ok(!next.has('agent_name_hint'))
  for (const key of ['state', 'nonce', 'code_challenge']) assert.notEqual(next.get(key), first.get(key))
  for (const key of ['redirect_uri', 'resource', 'scope', 'ext_agent_host_id']) assert.equal(next.get(key), first.get(key))
  const status = await auth.status(browser)
  assert.ok(status.pending && status.retrying)
  assert.equal(status.session, undefined)
  assert.deepEqual(status.accounts, [])
  await assert.rejects(auth.callback(browser, original), /expired/)
  await assert.rejects(auth.callback('other', callback(next)), /expired/)
  provider.nonce = next.get('nonce')
  provider.rejected = false
  const second = callback(next, { code: 'new-code' })
  second.delete('client_id')
  await auth.callback(browser, second)
  assert.deepEqual(log.map(item => [item.client_id, item.code]), [[client, 'test-code'], [client, 'new-code']])
  assert.equal(createHash('sha256').update(log[1].code_verifier).digest('base64url'), next.get('code_challenge'))
  assert.ok((await auth.status(browser)).enabled)
})

test('a retry cannot switch registration IDs or continue after cancel', async t => {
  const { auth, begin, provider, log } = await fixture(t)
  provider.rejected = true
  const retry = async () => new URL((await auth.callback(browser, callback(await begin()))).url).searchParams
  await assert.rejects(auth.callback(browser, callback(await retry(), { client_id: 'other' })), /different registration/)
  const last = await retry()
  await auth.cancel(browser)
  await assert.rejects(auth.callback(browser, callback(last)), /expired/)
  assert.equal(log.length, 2)
})

test('reopening a detached sign-in keeps the registration and invalidates the first window', async t => {
  const { auth, begin, provider, log } = await fixture(t)
  provider.rejected = true
  const recovery = await auth.callback(browser, callback(await begin()))
  const previous = new URL(recovery.url).searchParams
  await assert.rejects(auth.start('other', '', true), /ended/)
  const current = new URL((await auth.start(browser, '', true)).url).searchParams
  assert.equal(current.get('client_id'), client)
  assert.equal(current.get('ext_agent_host_id'), previous.get('ext_agent_host_id'))
  for (const key of ['state', 'nonce', 'code_challenge']) assert.notEqual(current.get(key), previous.get(key))
  await assert.rejects(auth.callback(browser, callback(previous)), /expired/)
  assert.equal(log.length, 1)
  provider.rejected = false
  provider.nonce = current.get('nonce')
  const code = callback(current, { code: 'fresh' })
  code.delete('client_id')
  await auth.callback(browser, code)
  assert.ok((await auth.status(browser)).enabled)
  await assert.rejects(auth.start(browser, '', true), /Sign out/)
})

test('a second rejected exchange stops safely without exposing private data or affecting other browsers', async t => {
  const { auth, begin, provider } = await fixture(t)
  provider.rejected = true
  const recovery = await auth.callback(browser, callback(await begin()))
  const params = callback(new URL(recovery.url).searchParams, { code: 'new-code' })
  await assert.rejects(auth.callback(browser, params), /one-time/)
  const status = await auth.status(browser)
  assert.equal(status.pending, false)
  assert.match(status.problem, /one-time/)
  assert.doesNotMatch(JSON.stringify(status), /test-code|private details/)
  assert.equal((await auth.status('another')).problem, undefined)
  await assert.rejects(auth.callback(browser, params), /expired/)
  provider.rejected = false
  provider.noExpiry = true
  const retry = await begin()
  assert.equal((await auth.status(browser)).problem, undefined)
  await auth.callback(browser, callback(retry))
  const { session } = await auth.status(browser)
  assert.equal(await auth.access(browser, session), 'test-access')
})
