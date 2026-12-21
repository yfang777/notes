import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { publisher } from './server/publisher.js'

// Allow local iteration before the worker is deployed. No credentials in Vite's public root.
const dir = join(homedir(), '.config', 'yuan-notes')
const file = join(dir, 'github-app.json')
const grants = new Map()
async function loadApp() {
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function localBlog(req, res, next) {
  if (!req.url.startsWith('/blog/')) return next()
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json')
  const origin = req.headers.origin
  const auth = req.headers.authorization || ''
  if (req.method !== 'POST' || !['http://127.0.0.1:5173', 'http://localhost:5173'].includes(origin) ||
      origin !== 'http://' + req.headers.host || !/^Bearer [a-f0-9]{64}$/.test(auth)) {
    res.writeHead(403).end('{}')
    return
  }
  const key = createHash('sha256').update(auth).digest('hex')
  const store = {
    app: loadApp,
    async register(app) {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(file, JSON.stringify(app), { flag: 'wx', mode: 0o600 })
    },
    grant: () => grants.get(key),
    save: grant => grant ? grants.set(key, grant) : grants.delete(key),
  }
  try {
    if (req.url === '/blog/lock') {
      grants.delete(key)
      return res.end('{}')
    }
    const bytes = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 4 * 1024 * 1024) throw new Response('{}', { status: 413 })
      bytes.push(chunk)
    }
    const data = JSON.parse(Buffer.concat(bytes).toString())
    const result = await publisher(req.url.slice(6), data, store, origin + '/github.html')
    res.end(JSON.stringify(result))
  } catch (error) {
    if (error instanceof Response) res.writeHead(error.status).end(await error.text())
    else res.writeHead(500).end('{}')
  }
}

export default {
  plugins: [{
    name: 'local-github-publisher',
    apply: 'serve',
    configureServer(server) { server.middlewares.use(localBlog) },
  }],
}
