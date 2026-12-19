import { Editor, InputRule } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import { Markdown } from '@tiptap/markdown'
import { Image } from '@tiptap/extension-image'
import {
  createIcons, createElement, Plus, Search, FileUp,
  ChevronDown, Bold, Italic, Underline, Link2, List, ListOrdered,
  ListCollapse, Sigma, Ellipsis, Download, Trash2,
  Pin, PinOff, FileText, Pencil, Pilcrow, Cloud,
} from 'lucide'
import { formulas, editFormula, mathKey, previewDraft, pasteMath, rerenderMath } from './math.js'
import { createSync } from './sync.js'
import { connectGitHub, GitHubError } from './github.js'

createIcons({ icons: {
  Plus, Search, FileUp, ChevronDown,
  Bold, Italic, Underline, Link2, List, ListOrdered, ListCollapse, Sigma,
  Ellipsis, Download, Trash2, Pencil, Pilcrow, Cloud,
} })

const $ = selector => document.querySelector(selector)
const title = $('#title')
const search = $('#search')
const nav = $('nav')
const options = $('#options')
const prefix = 'notes:v1:'
const key = id => prefix + id
const noteName = note => note.title.trim() || 'Untitled'
const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
const preferCloud = 'notes:prefer-github'
const tokenKey = 'notes:github-token'
const localNotes = () => Object.keys(localStorage).filter(k => k.startsWith(prefix))
  .map(k => JSON.parse(localStorage.getItem(k)))
const notes = []
let current, editor, remote, sync
let lastKey = 'notes:last'

function save(note) {
  if (!notes.includes(note)) notes.push(note)
  if (sync) {
    sync.save(note.id, note)
    return
  }
  try {
    localStorage.setItem(key(note.id), JSON.stringify(note))
    $('#save-error').hidden = true
  } catch {
    $('#save-error').hidden = false
  }
}

function blankNote() {
  return { id: crypto.randomUUID(), date: new Date(), title: '', markdown: '' }
}
function makeNote(data = {}) {
  const note = { ...blankNote(), ...data }
  save(note)
  return note
}

function renderList() {
  nav.replaceChildren()
  const query = search.value.trim().toLowerCase()
  const matches = notes.filter(note => noteName(note).toLowerCase().includes(query))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) ||
      noteName(a).localeCompare(noteName(b), undefined, { numeric: true, sensitivity: 'base' }))
  if (!matches.length) {
    const empty = document.createElement('p')
    empty.textContent = 'No matching notes'
    nav.append(empty)
  }
  for (const note of matches) {
    const button = document.createElement('button')
    const name = document.createElement('span')
    name.textContent = noteName(note)
    button.title = name.textContent
    button.append(createElement(FileText), name)
    if (note.pinned) {
      button.append(createElement(Pin, { class: 'pinned', 'aria-label': 'Pinned' }))
    }
    if (note === current) button.setAttribute('aria-current', 'page')
    button.onclick = () => openNote(note)
    nav.append(button)
  }
}

function toggleBlock(label = [], body = []) {
  return {
    type: 'details', attrs: { open: true }, content: [
      { type: 'detailsSummary', content: label },
      { type: 'detailsContent', content: body.length ? body : [{ type: 'paragraph' }] },
    ],
  }
}
const proof = toggleBlock([{ type: 'text', text: 'Proof' }])
const Proof = Details.extend({
  addKeyboardShortcuts() {
    const shortcuts = this.parent()
    return {
      ...shortcuts,
      Enter: context => {
        const { editor } = context
        const { $head } = editor.state.selection
        if (editor.isActive('detailsSummary') && $head.node(-1).attrs.open) {
          const body = $head.node(-1).lastChild
          if (body.firstChild.isTextblock && !body.firstChild.content.size) {
            return editor.commands.setTextSelection($head.after() + 2)
          }
        }
        return shortcuts.Enter(context)
      },
    }
  },
  addInputRules() {
    return [new InputRule({
      find: /^\/proof $/,
      handler: ({ commands, range }) => { commands.insertContentAt(range, proof) },
    })]
  },
}).configure({ persist: true, openWithoutDelay: true })

function updateToolbar() {
  previewDraft(editor)
  for (const id of ['bold', 'italic', 'underline', 'link', 'bulletList', 'orderedList']) {
    $('#' + id).setAttribute('aria-pressed', editor.isActive(id))
  }
  $('#format').value = editor.isActive('detailsSummary') ? 'toggle' : editor.getAttributes('heading').level ?? 0
}

function openNote(note) {
  editor?.destroy() // Scope undo history to the active note.
  current = note
  localStorage.setItem(lastKey, note.id)
  title.value = note.title
  document.title = noteName(note) + ' · Notes'
  editor = new Editor({
    element: $('#editor'),
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false } }),
      Markdown, Image.configure({ allowBase64: true }),
      Proof, DetailsContent, DetailsSummary.extend({ content: 'inline*' }),
      ...formulas((node, pos) => editFormula(editor, node, pos)),
    ],
    content: note.doc ?? note.markdown,
    contentType: note.doc ? 'json' : 'markdown',
    editorProps: {
      attributes: { 'aria-label': 'Note body', role: 'textbox', 'aria-multiline': 'true' },
      handleKeyDown(view, event) {
        if (!view.editable) return false
        if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return mathKey(editor, event)
        rerenderMath(editor, event.shiftKey)
        return true
      },
      handlePaste(view, event) {
        return pasteMath(editor, event.clipboardData.getData('text/plain'))
      },
    },
    onUpdate({ editor }) {
      note.doc = editor.getJSON()
      delete note.markdown
      save(note)
    },
  })
  editor.on('transaction', updateToolbar)
  updateToolbar()
  updatePin()
  $('#scroll').scrollTop = 0
}

function updatePin() {
  $('#pin').replaceChildren(createElement(current.pinned ? PinOff : Pin), current.pinned ? 'Unpin note' : 'Pin note')
}

title.oninput = () => {
  current.title = title.value.replace(/\r?\n/g, ' ')
  document.title = noteName(current) + ' · Notes'
  save(current)
}
title.onkeydown = event => {
  if (event.key === 'Enter') {
    event.preventDefault()
    editor.commands.focus('start')
  }
}
$('#new').onclick = () => {
  openNote(makeNote())
  title.focus()
}
$('#pencil').onmousedown = event => event.preventDefault()
$('#pin').onclick = () => {
  current.pinned = !current.pinned
  save(current)
  updatePin()
}
$('#delete').onclick = () => {
  const where = sync ? 'all synced devices' : 'this browser'
  if (!notes.includes(current) || !confirm('Delete “' + noteName(current) + '” from ' + where + '?')) return
  if (sync) sync.save(current.id, null)
  else localStorage.removeItem(key(current.id))
  notes.splice(notes.indexOf(current), 1)
  openNote(notes[0] ?? (sync ? blankNote() : makeNote()))
}
$('#export').onclick = () => {
  const link = document.createElement('a')
  const md = '# ' + noteName(current) + '\n\n' + editor.getMarkdown() + '\n'
  link.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
  link.download = noteName(current) + '.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
$('#import').onclick = () => $('#file').click()
$('#file').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  const text = await file.text()
  const heading = text.match(/^# (.+)\r?\n+/)
  openNote(makeNote({
    title: heading?.[1] ?? file.name.replace(/\.[^.]+$/, ''),
    markdown: text.slice(heading?.[0].length ?? 0),
  }))
  event.target.value = ''
}
options.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return
  search.value = ''
  renderList()
})
options.addEventListener('click', event => {
  if (event.target.closest('button')) options.hidePopover()
}, true)
search.oninput = renderList
search.onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    nav.querySelector('button')?.click()
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    nav.querySelector('button')?.focus()
  }
}
nav.onkeydown = event => {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus()
  else (event.target.previousElementSibling ?? search).focus()
}
document.addEventListener('keydown', event => {
  if (!editor || $('#account').open) return
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    if (!options.matches(':popover-open')) options.showPopover()
    search.focus()
    search.select()
  }
})

$('#toolbar').onmousedown = event => {
  if (event.target.closest('button')) event.preventDefault()
}
for (const id of ['bold', 'italic', 'underline', 'bulletList', 'orderedList']) {
  const command = 'toggle' + id[0].toUpperCase() + id.slice(1)
  $('#' + id).onclick = () => editor.chain().focus()[command]().run()
}
function makeToggle() {
  const { $from, $to } = editor.state.selection
  const range = $from.blockRange($to)
  if (!range || !range.parent.canReplaceWith(range.startIndex, range.endIndex, editor.schema.nodes.details)) return false

  // Use the first line as the label and fold any other selected blocks underneath it.
  const blocks = editor.state.doc.slice(range.start, range.end).content.toJSON() ?? []
  const first = range.parent.child(range.startIndex)
  const useLabel = ['paragraph', 'heading'].includes(first.type.name)
  const label = useLabel ? blocks.shift().content : []
  const end = range.start + 2 + (useLabel ? first.content.size : 0)
  return editor.chain().focus().insertContentAt({ from: range.start, to: range.end }, toggleBlock(label, blocks))
    .setTextSelection(end).run()
}

$('#format').onchange = event => {
  const value = event.target.value
  if (value === 'toggle') {
    if (!makeToggle()) updateToolbar()
    return
  }
  const chain = editor.chain().focus()
  if (editor.isActive('detailsSummary')) chain.unsetDetails()
  if (value === '0') chain.setParagraph().run()
  else chain.setHeading({ level: Number(value) }).run()
}
$('#math').onclick = () => editFormula(editor)
$('#proof').onclick = () => editor.chain().focus().insertContent(proof).run()
$('#link').onclick = () => {
  const href = prompt('Link URL (leave empty to remove)', editor.getAttributes('link').href ?? 'https://')
  if (href === null) return
  const chain = editor.chain().focus().extendMarkRange('link')
  if (!href) chain.unsetLink().run()
  else if (editor.state.selection.empty && !editor.isActive('link')) {
    chain.insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run()
  } else chain.setLink({ href }).run()
}

const dialog = $('#account')
const info = $('#account-info')
const warning = $('#save-error')
const access = $('#access')
const token = $('#token')
const authError = $('#auth-error')
let failure

function errorText(error) {
  return error instanceof GitHubError ? error.message : 'Cannot reach GitHub. Check your connection and try again.'
}

function applyRemote(id, body, conflict) {
  const index = notes.findIndex(note => note.id === id)
  if (index >= 0) notes.splice(index, 1)
  if (body) notes.push(body)
  if (conflict) notes.push(conflict)
  if (current?.id === id || (current && !notes.includes(current))) {
    openNote(conflict || body || notes[0] || blankNote())
  }
  if (options.matches(':popover-open')) renderList()
  if (conflict !== undefined) {
    alert(conflict ? 'Another device changed this note. Your edits are in a conflict copy.'
      : 'Another device changed this note. Its latest version was kept.')
  }
}

function syncStatus({ pending, failed, storageError }) {
  failure = failed
  $('#sync-status').textContent = failed ? 'GitHub sync paused' : pending ? 'Syncing…' : 'Synced · GitHub'
  warning.hidden = !failed && !storageError
  warning.textContent = storageError ? 'Draft storage full. Keep this tab open.'
    : pending ? 'Not synced. Keep this tab open. Check GitHub sync in …' : 'GitHub sync paused. Check …'
  $('#logout').disabled = pending > 0
  if (dialog.open && sync) updateAccount()
}

function updateAccount() {
  $('#logout').hidden = $('#refresh').hidden = !sync
  access.hidden = !!sync && !failure
  info.textContent = failure ? errorText(failure)
    : sync ? 'Connected to yfang777/notes-data. Changes sync automatically.'
    : 'Connect to private yfang777/notes-data, then choose which local notes to copy.'
}

function showAccount() {
  $('#credentials').append(access)
  authError.hidden = true
  updateAccount()
  const existing = new Map(notes.map(note => [note.id, note]))
  const available = sync && local ? localNotes().filter(note => {
    if (!sync.has(note.id)) return true
    const synced = existing.get(note.id)
    return synced && note.importRevision > (synced.importRevision ?? 1)
  }) : []
  $('#migration').hidden = !available.length
  if (available.length && !failure) info.textContent += ' Local originals stay in this browser.'
  const choices = $('#choices')
  choices.replaceChildren()
  const selected = () => available.filter((note, i) => choices.children[i].firstChild.checked)
  for (const note of available) {
    const label = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    const update = existing.has(note.id)
    box.checked = !update
    label.append(box, (update ? 'Update from this Mac · ' : '') + noteName(note))
    choices.append(label)
  }
  choices.onchange = () => { $('#upload').disabled = !selected().length }
  choices.onchange()
  $('#upload').onclick = () => {
    const toCopy = selected().filter(note => !sync.has(note.id) ||
      (existing.has(note.id) && notes.includes(existing.get(note.id))))
    const updates = toCopy.filter(note => existing.has(note.id))
    if (updates.length && !confirm('Replace the synced version of “' +
      updates.map(noteName).join('”, “') + '” with the newer import from this Mac?')) return
    dialog.close()
    for (const note of toCopy) {
      const index = notes.indexOf(existing.get(note.id))
      if (index >= 0) notes[index] = note
      save(note)
    }
    if (toCopy.length) openNote(toCopy[0])
    sync.sync()
  }
  dialog.showModal()
}

$('#cloud').onclick = showAccount
$('#close').onclick = () => dialog.close()
dialog.onclose = () => { token.value = '' }
$('#retry').onclick = () => location.reload()
$('#refresh').onclick = () => sync.sync(true)
$('#local').onclick = () => {
  sessionStorage.removeItem(tokenKey)
  localStorage.removeItem(preferCloud)
  location.reload()
}
$('#logout').onclick = () => {
  if (sync.dirty()) return
  sessionStorage.removeItem(tokenKey)
  location.reload()
}

function showNotes() {
  $('#gate').hidden = true
  $('main').hidden = false
  openNote(notes.find(note => note.id === localStorage.getItem(lastKey)) ?? notes[0] ?? blankNote())
}

async function connect(value) {
  const github = await connectGitHub(value)
  if (sync) {
    if (github.account !== remote.account) throw new GitHubError('This is a different repository.')
    sessionStorage.setItem(tokenKey, value)
    Object.assign(remote, github)
    await sync.sync(true)
    return
  }

  // Keep the local editor intact until the entire private notebook is available.
  const initial = []
  const next = createSync(github, sessionStorage, github.account, (...args) => {
    if (sync) applyRemote(...args)
    else initial.push(args)
  }, syncStatus)
  await next.load()
  sessionStorage.setItem(tokenKey, value)
  remote = github
  sync = next
  if (dialog.open) dialog.close()
  lastKey = 'notes:last:' + github.account
  if (local) localStorage.setItem(preferCloud, '1')
  current = null
  notes.length = 0
  for (const args of initial.splice(0)) applyRemote(...args)
  showNotes()
  if (local && !notes.length && localNotes().some(note => !sync.has(note.id))) showAccount()

  const refresh = () => { if (!document.hidden) sync.sync(true) }
  setInterval(refresh, 30000)
  window.addEventListener('focus', refresh)
  window.addEventListener('online', refresh)
  document.addEventListener('visibilitychange', () => sync.sync(!document.hidden))
  window.addEventListener('beforeunload', event => {
    if (!sync.dirty()) return
    event.preventDefault()
    event.returnValue = true
  })
}

async function login(value) {
  authError.hidden = true
  token.value = ''
  token.disabled = $('#connect').disabled = $('#local').disabled = $('#close').disabled = true
  $('#connect').textContent = 'Connecting…'
  try {
    await connect(value)
  } catch (error) {
    authError.textContent = errorText(error)
    authError.hidden = false
    $('#retry').hidden = dialog.open || !sessionStorage.getItem(tokenKey)
  } finally {
    token.disabled = $('#connect').disabled = $('#local').disabled = $('#close').disabled = false
    $('#connect').textContent = 'Connect to GitHub'
  }
}

dialog.oncancel = event => { if (token.disabled) event.preventDefault() }
access.onsubmit = event => {
  event.preventDefault()
  login(token.value.trim())
}

// Stage local imports once, without using the GitHub write queue. Deletions stay deleted.
if (import.meta.env.DEV && local) {
  const imports = import.meta.glob('./.local-imports/*.json', { eager: true, import: 'default' })
  for (const { replaceAt, ...note } of Object.values(imports)) {
    const marker = 'notes:imported:' + note.id
    const backup = 'notes:backup:' + note.id
    const target = key(note.id)
    try {
      const revision = note.importRevision ?? 1
      const previous = Number(localStorage.getItem(marker))
      if (revision > previous) {
        const original = localStorage.getItem(target)
        if (original && previous) localStorage.setItem(marker + ':before:' + revision, original)
        if (!original || previous) localStorage.setItem(target, JSON.stringify(note))
        localStorage.setItem('notes:last', note.id)
        localStorage.setItem(marker, String(revision))
      }
      // The backup doubles as the completion marker. Never prune a later edit or new note.
      if (replaceAt !== location.origin || localStorage.getItem(backup) || !localStorage.getItem(target)) continue
      const others = Object.keys(localStorage).filter(k => k.startsWith(prefix) && k !== target)
      localStorage.setItem(backup, JSON.stringify(others.map(k => JSON.parse(localStorage.getItem(k)))))
      for (const k of others) localStorage.removeItem(k)
      localStorage.setItem('notes:last', note.id)
    } catch {
      warning.hidden = false
      warning.textContent = 'Local import paused. Check available browser storage.'
    }
  }
}

const savedToken = sessionStorage.getItem(tokenKey)
if (local && !savedToken && !localStorage.getItem(preferCloud)) {
  notes.push(...localNotes())
  showNotes()
} else {
  $('#gate').hidden = false
  $('#local').hidden = !local
  $('#message').textContent = 'Private notebook · yfang777/notes-data'
  if (savedToken) login(savedToken)
}
