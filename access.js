const origin = 'https://yuan-notes-sync.aromaticvanilla256.chatgpt.site'
const localBlog = import.meta.env?.DEV && !import.meta.env.VITE_REMOTE_PUBLISHER
const sessionKey = 'notes:session:v1'

export class NotesError extends Error {
  constructor(status) {
    super({
      401: 'Please unlock Notes again.',
      400: 'This note could not be saved. Export a copy before closing.',
      413: 'This note is too large. Export a copy before closing.',
      429: 'Too many requests. Please try again later.',
    }[status] || 'Cannot reach Notes. Check your connection and try again.')
    this.status = status
  }
}

async function request(route, body, session, send = fetch) {
  const blog = route.startsWith('/blog/')
  const response = await send((blog && localBlog ? '' : origin) + route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(session && { Authorization: 'Bearer ' + session }),
    },
    body: JSON.stringify(body),
    credentials: 'omit', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) {
    const error = new NotesError(response.status)
    if (blog) error.message = (await response.json().catch(() => ({}))).message || error.message
    throw error
  }
  return response.json()
}

export function notebook(session, send = fetch) {
  return {
    account: 'shared:v1',
    async read(versions) {
      const { rows } = await request('/changes', { known: Object.fromEntries(versions) }, session, send)
      return rows
    },
    write: ({ id, change, base, body }) => request('/save', { id, change, base, body }, session, send),
    blog: (action, body = {}) => request('/blog/' + action, body, session, send),
    logout: async () => {
      if (localBlog) await request('/blog/lock', {}, session, send).catch(() => {})
      return request('/logout', {}, session, send)
    },
  }
}

export function setupAccess(connect) {
  const form = document.getElementById('access')
  const input = document.getElementById('password')
  const submit = document.getElementById('connect')
  const remember = document.getElementById('remember')
  const error = document.getElementById('auth-error')
  const account = document.getElementById('account')
  let current

  async function login(saved) {
    if (submit.disabled) return
    error.hidden = true
    submit.disabled = input.disabled = remember.disabled = true
    submit.textContent = 'Opening…'
    try {
      const attempt = saved || request('/login', { password: input.value, remember: remember.checked })
      input.value = ''
      const { session, expires } = await attempt
      const client = notebook(session)
      await connect(client)
      current = client
      if (remember.checked) localStorage.setItem(sessionKey, JSON.stringify({ session, expires }))
      else localStorage.removeItem(sessionKey)
    } catch (err) {
      if (err.status === 401) localStorage.removeItem(sessionKey)
      error.textContent = err.status === 401 && !saved ? 'Incorrect password.'
        : err instanceof NotesError ? err.message : 'Cannot reach Notes. Check your connection and try again.'
      error.hidden = false
    } finally {
      submit.disabled = input.disabled = remember.disabled = false
      submit.textContent = 'Unlock'
      if (!error.hidden) input.focus()
    }
  }

  form.onsubmit = event => {
    event.preventDefault()
    login()
  }
  account.onclose = () => { input.value = '' }
  document.getElementById('logout').onclick = async event => {
    if (event.target.disabled) return
    event.target.disabled = true
    localStorage.removeItem(sessionKey)
    try { await current.logout() } catch { /* Locally locked even if the service is offline. */ }
    location.reload()
  }

  // Older browser-only logins are never submitted to the shared service.
  sessionStorage.removeItem('notes:github-token')
  let saved
  try { saved = JSON.parse(localStorage.getItem(sessionKey)) } catch { /* Sign in normally. */ }
  if (saved?.session && saved.expires > Date.now()) {
    remember.checked = true
    login(saved)
  } else {
    localStorage.removeItem(sessionKey)
    input.focus()
  }
}
