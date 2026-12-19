import test from 'node:test'
import assert from 'node:assert/strict'
import { createSync } from '../sync.js'

const note = { id: 'a', title: 'One', doc: { type: 'doc', content: [] } }

function notebook() {
  const rows = new Map()
  const remote = {
    async read(versions) {
      return [...rows.values()].filter(row => row.revision !== versions.get(row.id))
    },
    async write({ id, base, change, body }) {
      const last = rows.get(id)
      if (last && last.revision !== base) {
        return last.change === change ? { revision: last.revision } : { conflict: last }
      }
      const revision = crypto.randomUUID()
      rows.set(id, { id, change, revision, body })
      return { revision }
    },
  }
  const tab = (storage = new Map()) => {
    const changes = []
    const sync = createSync(remote, {
      getItem: k => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
      removeItem: k => storage.delete(k),
    }, 'owner', (...args) => changes.push(args), () => {})
    return { ...sync, changes }
  }
  return { remote, rows, tab }
}

test('keeps edits typed while the previous write is in flight', async () => {
  const { tab, rows } = notebook()
  const a = tab()
  a.save('a', note)
  const first = a.sync()
  a.save('a', { ...note, title: 'Two' })
  await first
  assert.equal(a.dirty(), true)
  await a.sync()
  assert.equal(rows.size, 1)
  assert.equal(rows.get('a').body.title, 'Two')
})

test('a stale update preserves both versions and a stale delete keeps the new one', async () => {
  const { tab, rows } = notebook()
  const a = tab(), b = tab(), c = tab()
  a.save('a', note)
  await a.sync()
  await b.load()
  await c.load()
  a.save('a', { ...note, title: 'From A' })
  await a.sync()
  b.save('a', { ...note, title: 'From B' })
  await b.sync()
  await b.sync()
  c.save('a', null)
  await c.sync()
  assert.equal(c.changes.at(-1)[1].title, 'From A')
  assert.equal(c.changes.at(-1)[2], false)
  assert.deepEqual([...rows.values()].map(row => row.body.title), ['From A', 'From B (conflict copy)'])
  a.save('a', null)
  await a.sync()
  await b.sync(true)
  assert.deepEqual(b.changes.at(-1), ['a', null])
  assert.ok(b.has('a'), 'deleted note ID still excluded from imports')
})

test('resumes an interrupted save after reload without creating duplicate notes', async () => {
  const { tab, remote, rows } = notebook()
  const storage = new Map()
  const a = tab(storage)
  const write = remote.write
  remote.write = async row => {
    await write(row)
    throw new Error('Lost connection before acknowledgment')
  }
  a.save('a', note)
  await a.sync()
  assert.ok(a.dirty())
  remote.write = write
  const b = tab(storage)
  await b.load()
  assert.equal(b.dirty(), false)
  assert.equal(rows.size, 1)
  assert.equal(storage.size, 0)
  assert.deepEqual(b.changes, [['a', note]])
})
