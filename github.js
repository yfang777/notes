export const owner = 77881709 // yfang777
const repository = 'yfang777/notes-data'
const root = '/repos/' + repository
const notePath = /^notes\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\.json$/

export class GitHubError extends Error {}

// GitHub's Contents API takes Base64 of the UTF-8 bytes, including CJK and math.
function encode(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n')
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

export function githubApi(token, request = fetch) {
  let retryAt = 0
  return async function api(path, payload, method = payload ? 'PUT' : 'GET') {
    if (Date.now() < retryAt) throw new GitHubError('GitHub rate limit reached. Try again later.')
    const result = await request('https://api.github.com' + path, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token && { Authorization: 'Bearer ' + token }),
        'X-GitHub-Api-Version': '2026-03-10',
        ...(payload && { 'Content-Type': 'application/json' }),
      },
      body: payload && JSON.stringify(payload),
      redirect: 'error', cache: 'no-store', credentials: 'omit',
      signal: AbortSignal.timeout(30000),
    })
    if (result.ok) return result.json()
    const { status, headers } = result
    if (status === 429 || (status === 403 &&
      (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0'))) {
      retryAt = Math.max(Date.now() + 1000 * (Number(headers.get('retry-after')) || 60),
        Number(headers.get('x-ratelimit-reset')) * 1000)
      throw new GitHubError('GitHub rate limit reached. Try again later.')
    }
    const message = {
      401: 'Token invalid or expired. Connect with a new token.',
      403: 'Access denied. Check Contents read and write permissions.',
      404: 'Cannot access the repository or file. Check the token permissions.',
    }[status] || 'GitHub could not complete the request. Try again.'
    throw Object.assign(new GitHubError(message), { status })
  }
}

export async function connectGitHub(token, request = fetch) {
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(token)) {
    throw new GitHubError('Use a fine-grained GitHub token for notes-data.')
  }
  const api = githubApi(token, request)
  let nextWrite = 0
  if ((await api('/user')).id !== owner) {
    throw new GitHubError('This notebook requires a token from yfang777.')
  }

  async function checkRepo() {
    const repo = await api(root)
    if (repo.private !== true || repo.owner?.id !== owner || repo.full_name !== repository) {
      throw new GitHubError('Sync blocked. yfang777/notes-data must be private.')
    }
    if (repo.archived || repo.disabled) throw new GitHubError('The notes repository is read-only.')
    return repo
  }
  const initial = await checkRepo()

  async function verify() {
    const repo = await checkRepo()
    if (repo.id !== initial.id || repo.default_branch !== initial.default_branch) {
      throw new GitHubError('Repository or branch changed. Reconnect to GitHub.')
    }
  }

  // A tree lists all file revisions in one request, without downloading note bodies.
  async function files() {
    const branch = encodeURIComponent(initial.default_branch)
    let listing
    try {
      listing = await api(root + '/git/trees/' + branch + '?recursive=1')
    } catch (error) {
      if ([404, 409].includes(error.status) && !(await api(root + '/branches?per_page=1')).length) {
        return new Map() // A new repository may not have its first commit yet.
      }
      throw error
    }
    if (listing.truncated) throw new GitHubError('GitHub returned an incomplete file list.')
    const map = new Map()
    for (const file of listing.tree) {
      const match = notePath.exec(file.path)
      if (match && file.type === 'blob') map.set(match[1], file.sha)
    }
    return map
  }

  async function get(id, revision) {
    const blob = await api(root + '/git/blobs/' + revision)
    try {
      const bytes = Uint8Array.from(atob(blob.content), char => char.charCodeAt(0))
      const { change, body } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      if (body === null || (body?.id === id && typeof body.title === 'string' &&
        (body.doc?.type === 'doc' || typeof body.markdown === 'string'))) {
        return { id, revision, change, body }
      }
    } catch { /* Preserve the local version when a file is malformed. */ }
    throw new GitHubError('Cannot read notes/' + id + '.json. Check its history on GitHub.')
  }

  return {
    account: 'github:' + initial.id,
    async read(versions) {
      await verify()
      const tree = await files()
      const changes = []
      for (const [id, sha] of tree) {
        if (versions.get(id) !== sha) changes.push(await get(id, sha))
      }
      for (const [id, sha] of versions) {
        if (sha && !tree.has(id)) changes.push({ id, revision: null, body: null })
      }
      return changes
    },

    async write({ id, base, change, body }) {
      const path = 'notes/' + id + '.json'
      if (!notePath.test(path)) throw new GitHubError('Invalid note ID.')
      if (nextWrite > Date.now()) await new Promise(resolve => setTimeout(resolve, nextWrite - Date.now()))
      await verify() // Never send a note if the data repository has become public.
      nextWrite = Date.now() + 1000
      try {
        const result = await api(root + '/contents/' + path, {
          message: body ? 'Save note' : 'Delete note',
          branch: initial.default_branch, sha: base,
          content: encode({ change, body }),
        })
        return { revision: result.content.sha }
      } catch (error) {
        if (![409, 422].includes(error.status)) throw error
        const sha = (await files()).get(id)
        if (sha === base) throw error
        const latest = sha ? await get(id, sha) : { id, revision: null, body: null }
        // An earlier request may have committed even though its response was lost.
        if (latest.change === change) return { revision: sha }
        return { conflict: latest }
      }
    },
  }
}
