// The file only contains an encrypted, repository-scoped login. Passwords stay in memory.
const format = 'notes-login-v1:'
const encoder = new TextEncoder()
const context = encoder.encode(format + 'yfang777/notes-data')

async function derive(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function seal(token, password) {
  if (password.length < 12 || !password.trim()) throw new Error('Choose a Notes password of at least 12 characters.')
  if (password === token) throw new Error('Choose a separate Notes password.')
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(token) || token.length > 512) {
    throw new Error('Use a fine-grained GitHub token for notes-data.')
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(password, salt)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context }, key, encoder.encode(token))
  return format + btoa(String.fromCharCode(...salt, ...iv, ...new Uint8Array(data)))
}

export function parseLogin(value) {
  if (!value.startsWith(format) || value.length > 1024) throw new Error('Invalid Notes login file.')
  const bytes = Uint8Array.from(atob(value.slice(format.length)), c => c.charCodeAt(0))
  if (bytes.length <= 44) throw new Error('Invalid Notes login file.')
  return { salt: bytes.slice(0, 16), iv: bytes.slice(16, 28), data: bytes.slice(28) }
}

export async function unlock(value, password) {
  try {
    const { salt, iv, data } = parseLogin(value)
    const key = await derive(password, salt)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: context }, key, data)
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('Incorrect Notes password or damaged login file.')
  }
}
