import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRemoteJWKSet, jwtVerify } from 'jose'

export const origin = 'http://127.0.0.1:5173'
export const resource = 'https://api.openai.com/v1'
const issuer = 'https://auth.openai.com'
const redirect = origin + '/auth/callback'
const dynamicClient = 'dynamic_agent_client'
const permission = 'chatgpt.tokens.use.direct'
const challenge = value => createHash('sha256').update(value).digest('base64url')
export const random = () => randomBytes(32).toString('base64url')
export class ChatError extends Error {}
class RejectedCode extends ChatError {
  constructor(response, problem) {
    super('ChatGPT rejected the new one-time code too. Notes stopped retrying.')
    // Keep a support reference and fixed categories only. Never copy a raw
    // provider description, authorization code or callback URL into a log.
    const requestId = response.headers.get('x-request-id')
    const description = typeof problem.error_description === 'string' ? problem.error_description : ''
    const topics = [
      [/pkce|code[ _-]?(verifier|challenge)/i, 'PKCE'],
      [/redirect[ _-]?uri|callback URL/i, 'redirect URI'],
      [/client[ _-]?id|registration/i, 'registration'],
      [/already (used|redeemed)|reused/i, 'code reuse'],
      [/expir/i, 'expiry'],
      [/permission|workspace|eligib/i, 'permissions'],
    ].filter(([pattern]) => pattern.test(description)).map(([, name]) => name)
    this.diagnostic = {
      time: new Date().toISOString(), status: response.status, error: 'invalid_grant',
      mentions: topics, requestId: /^(?:req_)?[a-f\d-]{16,64}$/i.test(requestId) ? requestId : undefined,
    }
  }
}

// Use only local messages for the chat box and logs. Provider responses, OAuth
// callback URLs and JOSE errors can contain credentials or personal data.
function signInFailure(error) {
  if (error instanceof ChatError) return error
  if (error.code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
    const claim = ['iss', 'aud', 'exp', 'nonce', 'sub', 'nbf'].includes(error.claim) ? error.claim : 'identity'
    return new ChatError('ChatGPT identity could not be verified (' + claim + ').')
  }
  if (error.code === 'ERR_JWT_EXPIRED') return new ChatError('ChatGPT returned an expired identity. Check the clock on this Mac.')
  if (error.code?.startsWith('ERR_J')) return new ChatError('Notes could not verify the ChatGPT signature.')
  if (['EACCES', 'EPERM', 'ENOSPC'].includes(error.code)) return new ChatError('Notes could not save the connection on this Mac.')
  if (error.name === 'TimeoutError') return new ChatError('ChatGPT did not respond in time.')
  return new ChatError('Notes could not complete the connection to ChatGPT.')
}

async function read(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')) }
  catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
}

async function save(path, value) {
  const tmp = path + '.' + random()
  await writeFile(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  await rename(tmp, path)
}

// Keep every renewable credential on the loopback server, outside the project.
// A Notes password alone never selects another browser's ChatGPT registration.
export function chatAuth(directory, send = fetch, keys) {
  let config
  async function discover() {
    if (config) return config
    const res = await send(issuer + '/.well-known/openid-configuration', {
      redirect: 'error', signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) throw new ChatError('Could not reach ChatGPT sign-in. Try again.')
    const meta = await res.json()
    if (meta.issuer !== issuer || ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'revocation_endpoint']
      .some(name => new URL(meta[name]).origin !== issuer)) throw new ChatError('Invalid sign-in configuration.')
    keys ??= createRemoteJWKSet(new URL(meta.jwks_uri))
    config = meta
    return config
  }

  async function post(endpoint, fields) {
    return send((await discover())[endpoint], {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      method: 'POST', body: new URLSearchParams(fields), redirect: 'error', signal: AbortSignal.timeout(20000),
    })
  }

  async function exchange(fields, previous) {
    const res = await post('token_endpoint', { ...fields, resource })
    if (!res.ok) {
      const problem = await res.json().catch(() => ({}))
      if (problem?.error === 'invalid_grant') {
        if (previous) throw new ChatError('ChatGPT authorization expired. Sign out and reconnect.')
        throw new RejectedCode(res, problem)
      }
      throw new ChatError('ChatGPT could not complete the token exchange (HTTP ' + res.status + ').')
    }
    const data = await res.json()
    const scope = data.scope ?? previous?.scope ?? ''
    if (!previous && !data.id_token) throw new ChatError('ChatGPT did not return an identity token.')
    if (typeof scope !== 'string') throw new ChatError('ChatGPT returned an unexpected permission format.')
    const plan = scope.split(/\s+/).includes(permission)
    if (plan && !data.access_token) throw new ChatError('ChatGPT granted plan access but did not return an access token.')
    // The OAuth lifetime is optional. In its absence renew conservatively.
    const seconds = data.expires_in ?? 300
    if (plan && !(seconds > 0)) throw new ChatError('ChatGPT returned an expired access token.')
    return {
      idToken: data.id_token,
      tokens: {
        access: data.access_token, refresh: data.refresh_token || previous?.refresh,
        expires: Date.now() + seconds * 1000, scope,
      },
    }
  }

  const attempts = new Map()
  const queues = new Map()
  // Serialize refresh, credential rotation and sign-out for each browser.
  function run(browser, action) {
    const path = join(directory, challenge(browser) + '.json')
    const task = (queues.get(browser) || Promise.resolve()).catch(() => {}).then(async () => {
      const record = await read(path, { accounts: [] })
      const selected = record.accounts.find(a => a.id === record.selected)
      let pending = attempts.get(browser)
      if (pending?.expires <= Date.now()) {
        attempts.delete(browser)
        pending = undefined
      }
      return action({ record, selected, pending, persist: () => save(path, record) })
    })
    queues.set(browser, task)
    return task.finally(() => { if (queues.get(browser) === task) queues.delete(browser) })
  }

  function authorize(browser, host, account, retryClient) {
    const url = new URL(config.authorization_endpoint)
    const client = account?.client ?? retryClient
    const state = random(), nonce = random(), verifier = random()
    url.search = new URLSearchParams({
      client_id: client ?? dynamicClient,
      ...(client ? {} : { agent_name_hint: 'Notes' }),
      ext_agent_host_id: host, response_type: 'code', redirect_uri: redirect,
      scope: 'openid profile email offline_access resource.invoke ' + permission, resource,
      state, nonce, code_challenge: challenge(verifier), code_challenge_method: 'S256',
    })
    attempts.set(browser, {
      state, nonce, verifier, host, account, client, retry: !!retryClient, expires: Date.now() + 10 * 60_000,
    })
    return { url: url.href }
  }

  async function finish(browser, { record, pending, persist }, params) {
    const { account, nonce, verifier } = pending
    const code = params.get('code')
    const client = params.get('client_id') ?? pending.client
    if (params.get('error') === 'access_denied') throw new ChatError('ChatGPT did not grant Notes access.')
    if (params.has('error')) throw new ChatError('ChatGPT could not authorize Notes.')
    if (!code) throw new ChatError('ChatGPT did not return a sign-in code.')
    if (!client || client === dynamicClient) throw new ChatError('ChatGPT did not return a registration ID for Notes.')
    if (pending.client && client !== pending.client) throw new ChatError('ChatGPT returned a different registration.')
    let result
    try {
      result = await exchange({
        grant_type: 'authorization_code', client_id: client, code, code_verifier: verifier, redirect_uri: redirect,
      })
    } catch (error) {
      // A registration can be issued even when its first code fails. Keep just
      // that ID for one new authorization, never reuse the old code or PKCE.
      if (!(error instanceof RejectedCode)) throw error
      console.warn('Notes token exchange:', JSON.stringify(error.diagnostic))
      if (pending.retry) throw error
      return authorize(browser, pending.host, account, client)
    }
    const { idToken, tokens } = result
    const { payload } = await jwtVerify(idToken, keys, {
      issuer, audience: client, algorithms: ['RS256'], requiredClaims: ['exp', 'sub', 'nonce'],
    })
    if (payload.nonce !== nonce) throw new ChatError('The sign-in attempt could not be verified (nonce).')
    if (!payload.sub || (account && payload.sub !== account.subject)) {
      throw new ChatError('The selected account could not be verified.')
    }
    const existing = record.accounts.find(a => a.client === client)
    if (existing && existing.subject !== payload.sub) throw new ChatError('Account mismatch.')
    const profile = existing || { id: randomUUID(), client, subject: payload.sub }
    profile.label = payload.email || payload.name || 'ChatGPT account'
    if (!existing) record.accounts.push(profile)
    record.selected = profile.id
    record.session = randomUUID()
    record.tokens = tokens
    await persist()
  }

  const enabled = tokens => !!tokens?.scope.split(/\s+/).includes(permission)
  return {
    status: browser => run(browser, ({ record, pending }) => ({
      accounts: record.accounts.map(({ id, label }) => ({ id, label })),
      selected: record.selected,
      session: record.session,
      enabled: enabled(record.tokens),
      pending: !!pending?.state,
      retrying: !!pending?.retry,
      problem: pending?.problem,
    })),

    start: (browser, id, restart = false) => run(browser, async ({ record, pending }) => {
      if (record.session) throw new ChatError('Sign out before changing accounts.')
      if (restart) {
        if (!pending?.state) throw new ChatError('This sign-in has ended. Start again from Notes.')
        // Only the server knows which registration this attempt was using.
        // A stale response from the previous window must no longer work.
        return authorize(browser, pending.host, pending.account, pending.retry ? pending.client : undefined)
      }
      const account = record.accounts.find(a => a.id === id)
      if (id && !account) throw new ChatError('Unknown account.')
      await discover()
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const hostPath = join(directory, 'host.json')
      try { await writeFile(hostPath, JSON.stringify('urn:uuid:' + randomUUID()), { flag: 'wx', mode: 0o600 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
      return authorize(browser, await read(hostPath), account)
    }),

    cancel: browser => run(browser, () => { attempts.delete(browser) }),

    callback: (browser, params) => run(browser, async context => {
      const { pending } = context
      if (!pending?.state || params.get('state') !== pending.state) throw new ChatError('Invalid or expired sign-in.')
      attempts.delete(browser)
      try {
        return await finish(browser, context, params)
      } catch (error) {
        const failure = signInFailure(error)
        attempts.set(browser, { problem: failure.message, expires: Date.now() + 600_000 })
        throw failure
      }
    }),

    access: (browser, session) => run(browser, async ({ record, selected, persist }) => {
      if (!session || session !== record.session) throw new ChatError('Account changed. Reopen chat.')
      if (enabled(record.tokens) && record.tokens.expires <= Date.now() + 60_000) {
        if (!record.tokens.refresh) throw new ChatError('Please sign in with ChatGPT again.')
        const { tokens } = await exchange({
          grant_type: 'refresh_token', client_id: selected.client, refresh_token: record.tokens.refresh,
        }, record.tokens)
        record.tokens = tokens
        await persist()
      }
      if (!enabled(record.tokens)) throw new ChatError('ChatGPT plan usage is not enabled for Notes.')
      return record.tokens.access
    }),

    logout: (browser, session) => run(browser, async ({ record, selected, persist }) => {
      if (!session || session !== record.session) throw new ChatError('Account changed. Reopen chat.')
      const token = record.tokens.refresh
      delete record.tokens
      delete record.session
      await persist()
      if (!token) return
      try {
        const result = await post('revocation_endpoint', { token, client_id: selected.client, token_type_hint: 'refresh_token' })
        if (result.ok) return
      } catch {}
      throw new ChatError('Signed out locally. Check connected apps in ChatGPT to revoke access.')
    }),
  }
}
