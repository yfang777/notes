import { parseLogin, seal, unlock } from './vault.js'
import { GitHubError } from './github.js'

const $ = id => document.getElementById(id)
const loginKey = 'notes:login:v1'
const form = $('access')
const token = $('token')
const password = $('password')
const submit = $('connect')
const change = $('change-login')
const load = $('import-login')
const file = $('login-file')
const error = $('auth-error')
let selected, saveOnSuccess

export function resetLogin() {
  show(localStorage.getItem(loginKey))
}

function show(value, imported = false) {
  selected = value
  saveOnSuccess = !value || imported
  form.reset()
  error.hidden = true
  $('setup').hidden = $('password-info').hidden = !!value
  token.disabled = !!value
  token.required = !value
  password.autocomplete = value ? 'current-password' : 'new-password'
  password.placeholder = value ? '' : 'At least 12 characters'
  password.minLength = value ? 1 : 12
  $('password-label').textContent = value ? 'Notes password' : 'Create a Notes password'
  submit.textContent = imported ? 'Unlock and save login' : value ? 'Unlock' : 'Set up and open Notes'
  load.hidden = !!value
  change.hidden = !value && !localStorage.getItem(loginKey)
  change.textContent = value && !imported ? 'Set up again' : 'Back'
  change.onclick = value && !imported ? () => show(null) : resetLogin
  if (!form.hidden) (value ? password : token).focus()
}

function report(message) {
  error.textContent = message
  error.hidden = false
}

export function setupAccess(connect) {
  // Remove plaintext session credentials from previous versions.
  sessionStorage.removeItem('notes:github-token')
  load.onclick = () => file.click()
  file.onchange = async () => {
    const chosen = file.files[0]
    file.value = ''
    if (!chosen) return
    try {
      if (chosen.size > 1024) throw new Error()
      const value = (await chosen.text()).trim()
      parseLogin(value)
      show(value, true)
    } catch {
      report('Choose a login file downloaded from Notes.')
    }
  }

  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled) return
    error.hidden = true
    const label = submit.textContent
    const controls = [password, load, change, submit, $('local'), $('close')]
    for (const el of controls) el.disabled = true
    token.disabled = true
    submit.textContent = 'Connecting…'
    try {
      let value = selected
      let credential = token.value.trim()
      try {
        if (value) credential = await unlock(value, password.value)
        else value = await seal(credential, password.value)
      } catch (err) {
        report(err.message)
        return
      } finally {
        password.value = ''
      }
      // A bad password, invalid token or failed import must leave the old login intact.
      await connect(credential, () => {
        try {
          if (saveOnSuccess) localStorage.setItem(loginKey, value)
        } catch {
          throw new GitHubError('Cannot save the encrypted login. Check browser storage.')
        }
      })
      token.value = ''
    } catch (err) {
      report(err instanceof GitHubError ? err.message : 'Cannot reach GitHub. Check your connection and try again.')
    } finally {
      for (const el of controls) el.disabled = false
      token.disabled = !!selected
      submit.textContent = label
      if (!error.hidden) password.focus()
    }
  }

  $('account').oncancel = event => { if (submit.disabled) event.preventDefault() }
  $('account').onclose = () => form.reset()
  $('export-login').onclick = () => {
    const value = localStorage.getItem(loginKey)
    if (!value) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([value], { type: 'application/octet-stream' }))
    link.download = 'notes-login.key'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  $('forget-login').onclick = () => {
    if ($('logout').disabled || !confirm('Remove the saved login from this browser and lock Notes? Your notes will stay on GitHub.')) return
    localStorage.removeItem(loginKey)
    location.reload()
  }
  resetLogin()
}
