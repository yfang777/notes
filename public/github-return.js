// GitHub may isolate its tab from the opener. Only the initiating origin and nonce can receive this reply.
const query = new URLSearchParams(location.search)
history.replaceState(null, '', location.pathname)
const state = query.get('state')
const done = () => {
  document.querySelector('p').textContent = 'Return to Notes to continue. You can close this tab.'
  window.close()
}
if (/^[0-9a-f-]{36}$/.test(state)) {
  const channel = new BroadcastChannel('notes:github:' + state)
  const timeout = setTimeout(done, 30000)
  channel.onmessage = ({ data }) => {
    clearTimeout(timeout)
    channel.close()
    if (data.next && new URL(data.next).origin === 'https://github.com') location.replace(data.next)
    else done()
  }
  channel.postMessage({ state, code: query.get('code'), installed: query.has('installation_id') })
} else done()
