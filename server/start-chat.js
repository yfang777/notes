import { homedir } from 'node:os'
import { join } from 'node:path'
import { chatAuth, origin } from './chat-auth.js'
import { chatServer } from './chat-server.js'
import { localClaude } from './claude.js'

const { port, hostname } = new URL(origin)
const auth = chatAuth(join(homedir(), '.config', 'yuan-notes', 'chatgpt'))
const server = chatServer(join(import.meta.dirname, '..', 'dist-chat'), auth, fetch, localClaude())
server.on('error', error => {
  if (error.code !== 'EADDRINUSE') throw error
  console.error('Port ' + port + ' is in use. Stop the other Notes server and run npm run chat again.')
  process.exitCode = 1
})
server.listen(Number(port), hostname, () => console.log('Notes with local chat is available at ' + origin))
