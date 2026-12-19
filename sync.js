// Each note has an independent revision. A tab keeps only its unacknowledged
// changes between reloads, scoped to the verified private repository.
export function createSync(remote, storage, account, apply, status) {
  const key = 'notes:pending:' + account
  const pending = new Map(JSON.parse(storage.getItem(key) || '[]'))
  const versions = new Map()
  let timer, running, failed = null, storageError = false

  function persist() {
    try {
      if (pending.size) storage.setItem(key, JSON.stringify([...pending]))
      else storage.removeItem(key)
      storageError = false
    } catch {
      storageError = true
    }
    status({ pending: pending.size, failed, storageError })
  }

  function save(id, body) {
    const base = pending.get(id)?.base ?? versions.get(id)
    pending.set(id, { id, base, body: body && { ...body }, change: crypto.randomUUID() })
    persist()
    clearTimeout(timer)
    timer = setTimeout(sync, 3000)
  }

  async function read() {
    for (const row of await remote.read(versions)) {
      if (pending.has(row.id)) continue
      versions.set(row.id, row.revision)
      apply(row.id, row.body)
    }
  }

  async function write() {
    for (const id of [...pending.keys()]) {
      const draft = pending.get(id)
      const { revision, conflict: latest } = await remote.write(draft)
      const current = pending.get(id)
      if (latest) {
        pending.delete(id)
        versions.set(id, latest.revision)
        const copy = current.body && {
          ...current.body, id: crypto.randomUUID(),
          title: (current.body.title || 'Untitled') + ' (conflict copy)',
        }
        if (copy) save(copy.id, copy)
        apply(id, latest.body, copy || false)
      } else {
        versions.set(id, revision)
        // Someone may have typed again while the request was in flight.
        if (current === draft) pending.delete(id)
        else current.base = revision
      }
      persist()
    }
  }

  async function sync(refresh = false) {
    clearTimeout(timer)
    if (running) {
      await running
      if (pending.size && !failed) return sync(refresh)
      return
    }
    running = (async () => {
      try {
        await write()
        if (refresh) await read()
        failed = null
      } catch (error) {
        failed = error
      } finally {
        running = null
        persist()
      }
    })()
    return running
  }

  return {
    save, sync,
    has: id => versions.has(id) || pending.has(id),
    dirty: () => pending.size > 0,
    async load() {
      await read()
      for (const { id, body } of pending.values()) apply(id, body)
      if (pending.size) await sync()
      else persist()
    },
  }
}
