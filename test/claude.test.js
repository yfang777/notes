import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { localClaude, claudeEvents } from '../server/claude.js'
import { chatServer } from '../server/chat-server.js'
import { origin } from '../server/chat-auth.js'
import { readReply } from '../chat-stream.js'

const collect = async stream => {
  let data = ''
  for await (const chunk of stream) data += chunk
  return data
}
const reply = async stream => readReply(new Response(await collect(stream)).body, () => {})
const payload = { input: [{ role: 'user', content: 'sample-question' }], instructions: 'math', model: 'sonnet' }
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
const signal = AbortSignal.timeout(15000)

async function fakeCLI(t, account = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'notes-test-cli-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const bin = join(dir, 'claude-test')
  const profile = { loggedIn: true, apiProvider: 'firstParty', subscriptionType: 'max',
    authMethod: 'claude.ai', email: 'sample@example.org', ...account }
  const script = [
    '#!' + process.execPath,
    'const args = process.argv.slice(2)',
    'const print = obj => console.log(JSON.stringify(obj))',
    'if (args.includes("auth")) { print(' + JSON.stringify(profile) + '); process.exit(0) }',
    'const input = require("node:fs").readFileSync(0,"utf8")',
    'const assert = require("node:assert/strict")',
    'assert(!args.join(" ").includes("sample-question"))',
    'assert(!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN)',
    'assert(args.includes("--tools") && args[args.indexOf("--tools")+1] === "")',
    'assert(args.includes("--strict-mcp-config") && args.includes("--no-session-persistence"))',
    'assert(args.includes("--disable-slash-commands") && args.includes("--no-chrome"))',
    'const body = JSON.parse(input)',
    'if (args.includes("--input-format")) {',
    '  assert.equal(args[args.indexOf("--input-format")+1], "stream-json")',
    '  assert.equal(body.type, "user")',
    '  assert.equal(body.message.role, "user")',
    '  const [first, second, transcript] = body.message.content',
    '  assert.equal(body.message.content.length, 3)',
    '  assert.equal(first.type, "image")',
    '  assert.deepEqual(first.source, { type:"base64", media_type:"image/png", data:"' + png + '" })',
    '  assert.deepEqual(first, second)',
    '  assert(!args.join(" ").includes(first.source.data))',
    '  assert.equal(transcript.type, "text")',
    '  assert.deepEqual(JSON.parse(transcript.text), [{role:"user", content:"sample-question"}])',
    '} else assert.equal(body[0].content, "sample-question")',
    'print({type:"system", subtype:"init", tools:[], mcp_servers:[], apiKeySource:"none"})',
    'print({type:"stream_event", event:{delta:{type:"text_delta",text:"Hello"}}})',
    'print({type:"stream_event", event:{delta:{type:"text_delta",text:"!"}}})',
    'print({type:"result",subtype:"success",is_error:false,result:"Hello!"})',
  ].join('\n')
  await writeFile(bin, script, { mode: 0o700 })
  return localClaude(bin)
}

test('Claude CLI uses the subscription, receives stdin only, and streams one copy of the answer', async t => {
  const cli = await fakeCLI(t)
  const status = await cli.connect('local')
  assert.equal(status.plan, 'max')
  assert.doesNotMatch(JSON.stringify(status), /sample@example/)
  assert.equal((await cli.connect('local')).session, status.session)
  const body = await collect(cli.ask('local', status.session, payload, signal))
  const updates = []
  assert.equal(await readReply(new Response(body).body, text => updates.push(text)), 'Hello!')
  assert.deepEqual(updates, ['Hello', 'Hello!'])
  await assert.rejects(reply(cli.ask('other', status.session, payload, signal)), /Reopen chat/)
  await assert.rejects(reply(cli.ask('local', status.session, { ...payload, model: '--tools' }, signal)), /listed/)
  cli.disconnect('local')
  await assert.rejects(reply(cli.ask('local', status.session, payload, signal)), /Reopen chat/)
})

test('Claude refuses expired, API-key and unsigned sessions, hides provider errors, and rejects partial results', async t => {
  for (const profile of [
    { loggedIn: false }, { authMethod: 'api_key' }, { apiProvider: 'bedrock' },
    { loggedIn: true, loginExpiresAt: '2000-01-01T00:00:00Z' },
  ]) {
    const cli = await fakeCLI(t, profile)
    await assert.rejects(cli.connect('local'), { code: 'claude_login' })
  }
  await assert.rejects(collect(claudeEvents([JSON.stringify({ type: 'result', is_error: true,
    result: '401 expired secret-token' })])), error => /fresh login/.test(error.message) && !/secret-token/.test(error.message))
  await assert.rejects(collect(claudeEvents([])), /stopped/)
  await assert.rejects(collect(claudeEvents([JSON.stringify({ type:'system', subtype:'init', tools:['Bash'] })])), /configuration/)
  const only = JSON.stringify({ type: 'result', subtype: 'success', result: 'done' })
  const body = await collect(claudeEvents([only]))
  assert.equal(await readReply(new Response(body).body, () => {}), 'done')
})

test('Claude access requires an unlocked Notes session and never falls back to ChatGPT', async t => {
  const calls = []
  const send = async (url, options) => {
    calls.push(url)
    assert.match(url, /\/changes$/)
    assert.deepEqual(JSON.parse(options.body), { known: {} })
    return Response.json({}, { status: options.headers.Authorization === 'Bearer ' + 'a'.repeat(64) ? 200 : 401 })
  }
  const cli = await fakeCLI(t)
  const server = chatServer(process.cwd(), {}, send, cli)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const headers = { host: new URL(origin).host, origin, 'content-type':'application/json' }
  function post(path, body = { known: {} }, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ hostname:'127.0.0.1', port:server.address().port, path:'/chat/' + path,
        method:'POST', headers:{ ...headers, ...extra } }, res => {
        collect(res).then(text => resolve({ status:res.statusCode, headers:res.headers, text }), reject)
      })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
  }
  assert.equal((await post('claude')).status, 400)
  assert.equal((await post('claude', undefined, { origin:'https://example.org' })).status, 403)
  assert.equal(calls.length, 0)
  assert.equal((await post('claude', undefined, { authorization:'Bearer ' + 'b'.repeat(64) })).status, 400)
  const start = await post('claude', undefined, { authorization:'Bearer ' + 'a'.repeat(64) })
  assert.equal(start.status, 200)
  headers.cookie = start.headers['set-cookie'][0].split(';')[0]
  const { session } = JSON.parse(start.text)
  const input = { session, provider:'claude', model:'sonnet', messages:['sample-question'] }
  const res = await post('ask', input)
  assert.equal(await readReply(new Response(res.text).body, () => {}), 'Hello!')
  const images = Array(2).fill('data:image/png;base64,' + png)
  const vision = await post('ask', { ...input, messages: ['previous', 'old reply', 'sample-question'], images })
  assert.equal(await readReply(new Response(vision.text).body, () => {}), 'Hello!')
  assert.equal((await post('ask', { ...input, images: ['file:///tmp/screenshot.png'] })).status, 400)
  assert.equal(calls.length, 2)
  assert.equal((await post('claude-lock', {})).status, 200)
  const locked = await post('ask', input)
  await assert.rejects(readReply(new Response(locked.text).body, () => {}), /Reopen chat/)
})
