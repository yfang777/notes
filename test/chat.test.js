import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { formulas } from '../math.js'
import { attachment, replyBlocks } from '../chat-content.js'
import { readReply } from '../chat-stream.js'
import { chatServer } from '../server/chat-server.js'
import { origin, resource } from '../server/chat-auth.js'

test('context is limited to the chosen text and contains source math without image or link URLs', () => {
  const contents = replyBlocks('Chosen $x$.\n\n$$x = a\n= b$$')
  contents[0].content[0].marks = [{ type: 'link', attrs: { href: 'https://example.com/private' } }]
  contents.push({ type: 'image', attrs: { src: 'data:image/png;base64,private' } })
  const editor = new Editor({ element: null, extensions: [StarterKit, Image, ...formulas()],
    content: { type: 'doc', content: contents } })
  const current = { note: { title: 'The title' }, editor }
  assert.equal(attachment(current, 'selection'), '')
  editor.commands.setTextSelection({ from: 1, to: 7 })
  assert.equal(attachment(current, 'selection'), 'Chosen')
  assert.equal(attachment(current, 'note').trim(), 'The title\n\nChosen $x$.\n$$x = a\n= b$$')
  editor.destroy()
})

test('a reply can only insert text, breaks, and editable inline or display math', () => {
  const blocks = replyBlocks('<img src="x">\n\\(x\\)\n\n\\[x = 2\n= 1+1\\]')
  assert.deepEqual(blocks, [
    { type: 'paragraph', content: [
      { type: 'text', text: '<img src="x">' }, { type: 'hardBreak' }, { type: 'inlineMath', attrs: { latex: 'x' } },
    ] },
    { type: 'blockMath', attrs: { latex: 'x = 2\n= 1+1' } },
  ])
})

test('bare LaTeX stays copyable as text, including multiline row spacing', () => {
  const lines = String.raw`\begin{aligned}
x &= \frac{2}{4} \\[3pt]
&= \frac{1}{2}
\end{aligned}`.split('\n')
  const blocks = replyBlocks(lines.join('\n'))
  assert.equal(blocks.length, 1)
  assert.deepEqual(blocks[0].content, lines.flatMap((text, index) => [
    ...(index ? [{ type: 'hardBreak' }] : []), { type: 'text', text },
  ]))
})

const stream = (...events) => events.map(event => 'data: ' + JSON.stringify(event) + '\r\n\r\n').join('')
const delta = { type: 'response.output_text.delta', delta: '∇' }
const complete = { type: 'response.completed' }

test('stream only commits a completed answer, even with split UTF-8 or a late plan limit', async () => {
  const bytes = Buffer.from(stream(delta, complete))
  const chunks = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const updates = []
  const update = value => updates.push(value)
  assert.equal(await readReply(chunks, update), '∇')
  assert.deepEqual(updates, ['∇'])
  const fail = { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }
  await assert.rejects(readReply(new Response(stream(delta, fail)).body, update), /limit reached/)
  await assert.rejects(readReply(new Response(stream(delta)).body, update), /interrupted/)
  await assert.rejects(readReply(new Response(stream(delta, { type: 'response.incomplete' })).body, update), /interrupted/)
})

test('local companion rejects other origins and forwards only plan requests using the authorized session', async t => {
  const calls = []
  let paired
  const auth = {
    status(browser) { paired = browser; return {} },
    start() { return { url: 'https://auth.openai.com/' } },
    callback(browser, params) {
      assert.equal(browser, paired)
      if (params.get('code') === 'rejected') return { url: 'https://auth.openai.com/authorize?state=fresh' }
      assert.equal(params.get('code'), 'sample')
    },
    access(browser, session) {
      assert.equal(browser.length, 43)
      assert.equal(session, 'test')
      return 'test-access'
    },
  }
  const server = chatServer(process.cwd(), auth, async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/responses')) return new Response(stream(delta, complete))
    return Response.json({ models: [
      { slug: 'first', display_name: 'First', visibility: 'list' },
      { slug: 'hidden', visibility: 'hide' },
      { slug: 'second', visibility: 'list' },
    ] })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const headers = { host: new URL(origin).host, origin, 'content-type': 'application/json' }
  function call(path, data, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: server.address().port, path,
        method: data ? 'POST' : 'GET', headers: { ...headers, ...extra } }, res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { body += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(data))
    })
  }
  assert.equal((await call('/chat/models', {})).status, 403)
  const status = await call('/chat/status', {})
  const cookie = status.headers['set-cookie'][0]
  assert.ok(cookie.includes('HttpOnly; SameSite=Strict; Path=/chat/'))
  headers.cookie = cookie.split(';')[0]
  const start = await call('/chat/start', {})
  const handshake = start.headers['set-cookie'][0]
  assert.ok(handshake.includes('HttpOnly; SameSite=Lax; Path=/auth/callback; Max-Age=600'))
  const path = '/auth/callback?code=sample'
  assert.equal((await call(path)).headers.location, '/auth/failed')
  const binding = { cookie: handshake.split(';')[0] }
  const retry = await call('/auth/callback?code=rejected', undefined, binding)
  assert.equal(retry.status, 303)
  assert.equal(retry.headers.location, 'https://auth.openai.com/authorize?state=fresh')
  assert.equal(retry.headers['set-cookie'][0], handshake)
  assert.equal(retry.headers['referrer-policy'], 'no-referrer')
  const done = await call(path, undefined, binding)
  assert.equal(done.headers.location, '/auth/done')
  assert.match(done.headers['set-cookie'][0], /Max-Age=0/)
  assert.equal((await call('/server/chat-auth.js')).status, 404)
  assert.equal((await call('/chat/models', {}, { origin: 'https://example.org' })).status, 403)
  assert.equal((await call('/chat/models', {}, { host: 'example.org' })).status, 403)
  assert.equal((await call('/chat/models', {}, { 'content-type': 'text/plain' })).status, 403)
  assert.equal(calls.length, 0)
  const catalog = await call('/chat/models', { session: 'test' })
  assert.deepEqual(JSON.parse(catalog.body).choices.map(c => c.value), ['first', 'second'])
  const reply = await call('/chat/ask', { model: 'first', session: 'test', messages: ['one', 'two', 'three'], extra: 'ignore' })
  assert.equal(reply.body, stream(delta, complete))
  assert.equal(calls[1].options.headers.Authorization, 'Bearer test-access')
  assert.equal(calls[1].url, resource + '/responses')
  const body = JSON.parse(calls[1].options.body)
  assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'model', 'store', 'stream'])
  assert.equal(body.store, false)
  assert.equal(body.stream, true)
  assert.deepEqual(body.input, [{ role: 'user', content: 'three' }])

  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
  const withImages = { provider: 'chatgpt', model: 'first', session: 'test', messages: ['one', 'two', 'three'], images: [image] }
  assert.equal((await call('/chat/ask', withImages)).status, 200)
  const multimodal = JSON.parse(calls[2].options.body)
  assert.equal(multimodal.images, undefined)
  assert.deepEqual(multimodal.input, [
    { role: 'user', content: [
      { type: 'input_text', text: 'three' },
      { type: 'input_image', image_url: image, detail: 'auto' },
    ] },
  ])
  for (const images of [
    image, Array(5).fill(image), ['https://example.com/x.png'], [{ type: 'input_image', image_url: image }],
    [image.replace('png', 'jpeg')], [image + '!'], ['data:image/svg+xml;base64,AAAA'],
    ['data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024 + 4)],
  ]) {
    assert.equal((await call('/chat/ask', { ...withImages, images })).status, 400)
  }
  assert.equal((await call('/chat/ask', { ...withImages, messages: ['x'.repeat(512 * 1024)] })).status, 400)
  assert.equal(calls.length, 3)
})

test('coding replies keep dollar signs and markup literal inside a fenced block', () => {
  const code = 'echo "$x$"\n<img src="https://example.net/a">'
  const blocks = replyBlocks('Use $x$.\n\n```sh\n' + code + '\n```\n\nDone.')
  assert.equal(blocks[0].content[1].type, 'inlineMath')
  assert.deepEqual(blocks[1], { type: 'codeBlock', content: [{ type: 'text', text: code }] })
  assert.equal(blocks[2].content[0].text, 'Done.')
})
