// Server only. A publishing grant is bound to one Notes session and the website owner.
const owner = 77881709
const repo = '/repos/yfang777/yfang777'
const github = 'https://api.github.com'
const exchange = 'https://github.com/login/oauth/access_token'
const changed = 'The blog changed. Reload the preview before publishing.'
const reconnect = 'Connect GitHub again to publish.'
const abort = (message, status = 400) => { throw Response.json({ message }, { status }) }

async function githubRequest(send, path, token, data, method = data ? 'POST' : 'GET') {
  const url = path === exchange ? exchange : github + path
  const response = await send(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      Accept: 'application/json', 'User-Agent': 'Yuan-Notes-Publisher',
      'X-GitHub-Api-Version': '2026-03-10',
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(data && { 'Content-Type': 'application/json' }),
    },
    body: data && JSON.stringify(data),
  })
  if ([409, 422].includes(response.status)) abort(changed, 409)
  if (response.status === 401) abort(reconnect, 401)
  if ([403, 404].includes(response.status)) abort('Check GitHub App access to yfang777/yfang777.', 403)
  if (!response.ok) abort('GitHub could not complete the request. Please try again.', 502)
  return response.json()
}

async function verifyOwner(api) {
  if ((await api('/user')).id !== owner) abort('Sign in to GitHub as yfang777.', 403)
  const site = await api(repo)
  if (site.owner?.id !== owner || site.full_name !== 'yfang777/yfang777' || site.private !== false ||
      site.default_branch !== 'main' || site.archived || site.disabled || !site.permissions?.push) {
    abort('Install the GitHub App with write access to yfang777/yfang777.', 403)
  }
}

async function commitPost(api, { head, base, slug, article, index }) {
  if (typeof slug !== 'string' || slug.length > 90 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
      typeof article !== 'string' || typeof index !== 'string' || !article || !index) {
    abort('Invalid article or URL.')
  }
  const path = 'blog/' + slug + '.html'
  const { commit } = await api(repo + '/branches/main')
  if (commit.sha !== head || commit.commit.tree.sha !== base) abort(changed, 409)
  const file = (path, content) => ({ path, mode: '100644', type: 'blob', content })
  const tree = await api(repo + '/git/trees', {
    base_tree: base, tree: [file(path, article), file('blog.html', index)],
  })
  if (tree.sha === base) return { unchanged: true }
  const next = await api(repo + '/git/commits', {
    message: 'Publish ' + path, tree: tree.sha, parents: [head],
  })
  await api(repo + '/git/refs/heads/main', { sha: next.sha, force: false }, 'PATCH')
  return { sha: next.sha }
}

export async function publisher(action, data, store, callback, send = fetch) {
  const request = async (...args) => {
    try { return await githubRequest(send, ...args) }
    catch (error) {
      if (action === 'publish' && [401, 403].includes(error.status)) await store.save(null)
      throw error
    }
  }
  const app = await store.app()
  if (action === 'register') {
    if (app) abort('GitHub is already configured. Reopen the preview.', 409)
    if (typeof data.code !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(data.code)) abort('Invalid GitHub registration.')
    const result = await request('/app-manifests/' + data.code + '/conversions', null, {})
    if (result.owner?.id !== owner || !result.client_id || !result.client_secret ||
        !/^[a-z0-9-]+$/.test(result.slug || '') || result.permissions?.contents !== 'write' ||
        Object.keys(result.permissions).some(key => !['contents', 'metadata'].includes(key))) {
      abort('Create a private GitHub App as yfang777 with only Contents write access.', 403)
    }
    // Only the OAuth client is needed. Discard the app private key and webhook secret.
    const { client_id, client_secret, slug } = result
    await store.register({ client_id, client_secret, slug })
    return { clientId: client_id, slug }
  }
  if (!app) {
    if (action === 'status') return { setup: true }
    abort('Set up GitHub first.', 403)
  }
  const { client_id, client_secret, slug } = app
  const grant = await store.grant()
  const expired = !grant || grant.expires <= Date.now() + 60000
  if (action === 'status') {
    return { clientId: client_id, slug, connected: !expired || !!grant?.refresh }
  }
  if (action !== 'connect' && action !== 'publish') abort('Unknown publishing action.')
  let token = grant?.access
  if (action === 'connect' || expired) {
    if (action === 'connect' && (typeof data.code !== 'string' || !data.code ||
        typeof data.verifier !== 'string' || !/^[0-9a-f]{64}$/.test(data.verifier))) {
      abort('Invalid GitHub sign-in.')
    }
    if (action === 'publish' && !grant?.refresh) abort(reconnect, 401)
    const credentials = await request(exchange, null, {
      client_id, client_secret,
      ...(action === 'connect'
        ? { code: data.code, redirect_uri: callback, code_verifier: data.verifier }
        : { grant_type: 'refresh_token', refresh_token: grant.refresh }),
    })
    if (!credentials.access_token) {
      await store.save(null)
      abort(reconnect, 401)
    }
    token = credentials.access_token
    await verifyOwner(path => request(path, token))
    await store.save({
      access: token, refresh: credentials.refresh_token,
      expires: credentials.expires_in ? Date.now() + credentials.expires_in * 1000 : Number.MAX_SAFE_INTEGER,
    })
    if (action === 'connect') return { connected: true }
  } else {
    await verifyOwner(path => request(path, token))
  }
  return commitPost((path, body, method) => request(path, token, body, method), data)
}
