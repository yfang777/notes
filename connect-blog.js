import { GitHubError, githubManifest } from './github.js'

const callback = new URL('github.html', location.href).href

function register(state) {
  const form = document.createElement('form')
  form.method = 'post'
  form.target = '_blank'
  form.rel = 'noopener noreferrer'
  form.action = 'https://github.com/settings/apps/new?state=' + state
  const input = document.createElement('input')
  input.type = 'hidden'
  input.name = 'manifest'
  input.value = JSON.stringify(githubManifest(state, callback))
  form.append(input)
  document.body.append(form)
  form.submit()
  form.remove()
}

async function authorization(clientId, state, verifier) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const proof = btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  const query = new URLSearchParams({
    client_id: clientId, redirect_uri: callback, state, login: 'yfang777', scope: 'offline_access',
    code_challenge: proof, code_challenge_method: 'S256',
  })
  return 'https://github.com/login/oauth/authorize?' + query
}

// Registration, installation and authorization are distinct. An installation ID grants no access.
export async function prepareConnection(config, api, onReady, onError) {
  const verifier = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
  const state = crypto.randomUUID()
  const login = config.clientId && await authorization(config.clientId, state, verifier)
  let channel, timeout
  function stop(next) {
    clearTimeout(timeout)
    channel?.postMessage({ next })
    channel?.close()
    channel = null
  }
  function listen(step, nonce) {
    const active = new BroadcastChannel('notes:github:' + nonce)
    channel = active
    timeout = setTimeout(() => {
      stop()
      onError(new GitHubError('GitHub sign-in timed out. Reopen the preview to retry.'))
    }, 600000)
    active.onmessage = async ({ data }) => {
      if (data.state !== nonce || channel !== active) return
      active.onmessage = null
      try {
        if (step === 'install') {
          if (!data.installed) throw new GitHubError('GitHub App installation was canceled.')
          const nextState = crypto.randomUUID()
          const url = await authorization(config.clientId, nextState, verifier)
          if (channel !== active) return
          stop(url)
          listen('connect', nextState)
          return
        }
        if (!data.code) throw new GitHubError('GitHub authorization was canceled.')
        const result = await api(step, { code: data.code, verifier })
        if (channel !== active) return
        if (step === 'register') {
          config = result
          const nextState = crypto.randomUUID()
          stop('https://github.com/apps/' + config.slug + '/installations/new?state=' + nextState)
          listen('install', nextState)
          return
        }
        stop()
        onReady()
      } catch (error) {
        if (channel !== active) return
        stop()
        onError(error)
      }
    }
  }
  return {
    stop,
    open() {
      stop()
      listen(config.setup ? 'register' : 'connect', state)
      if (config.setup) register(state)
      else window.open(login, '_blank', 'noopener,noreferrer')
    },
  }
}
