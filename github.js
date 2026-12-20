export const owner = 77881709 // yfang777
export class GitHubError extends Error {}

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
