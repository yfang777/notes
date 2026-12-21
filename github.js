export class GitHubError extends Error {}

export function githubManifest(state, callback) {
  const website = 'https://yfang777.github.io/notes/'
  // Omit hook_attributes entirely. GitHub requires a webhook URL even for an inactive hook.
  return {
    name: 'Yuan Notes ' + state.slice(0, 8), url: website, public: false,
    description: 'Publish posts from Notes to yfang777/yfang777.',
    redirect_url: callback, setup_url: callback,
    callback_urls: [website + 'github.html', 'http://127.0.0.1:5173/github.html', 'http://localhost:5173/github.html'],
    default_permissions: { contents: 'write' }, default_events: [],
  }
}

export function githubApi(request = fetch) {
  let retryAt = 0
  return async function api(path) {
    if (Date.now() < retryAt) throw new GitHubError('GitHub rate limit reached. Try again later.')
    const result = await request('https://api.github.com' + path, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2026-03-10',
      },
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
    throw new GitHubError('Could not load the public blog. Try again.')
  }
}
