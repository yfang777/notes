import { Editor, InputRule } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import { Markdown } from '@tiptap/markdown'
import { Image } from '@tiptap/extension-image'
import {
  createIcons, createElement, Plus, Search, FileUp,
  ChevronDown, Bold, Italic, Underline, Link2, List, ListOrdered,
  ListCollapse, Sigma, Ellipsis, Download, Trash2,
  Pin, PinOff, FileText, Pencil, Pilcrow, Cloud, Globe,
} from 'lucide'
import 'katex/dist/katex.min.css'
import { formulas, editFormula, mathKey, mathInput, previewDraft, pasteMath, rerenderMath } from './math.js'
import { createSync } from './sync.js'
import { setupAccess, NotesError } from './access.js'
import { setupPublisher } from './publish.js'

createIcons({ icons: {
  Plus, Search, FileUp, ChevronDown,
  Bold, Italic, Underline, Link2, List, ListOrdered, ListCollapse, Sigma,
  Ellipsis, Download, Trash2, Pencil, Pilcrow, Cloud, Globe,
} })

const $ = selector => document.querySelector(selector)
const title = $('#title')
const search = $('#search')
const nav = $('nav')
const options = $('#options')
const draft = $('#draft')
document.addEventListener('scroll', () => { draft.hidden = true }, true)
const noteName = note => note.title.trim() || 'Untitled'
const notes = []
const lastKey = 'notes:last:shared:v1'
let current, editor, remote, sync, chat

function save(note) {
  if (!notes.includes(note)) notes.push(note)
  sync.save(note.id, note)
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

function toggleBlock(label = [], body = [], open = true) {
  return {
    type: 'details', attrs: { open }, content: [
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
  previewDraft(editor, draft)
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
      handleTextInput: mathInput,
      handleKeyDown(view, event) {
        if (!view.editable || event.isComposing) return false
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
  chat?.noteChanged()
  if (!note.title && editor.isEmpty) title.focus()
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
$('#new').onclick = () => openNote(makeNote())
$('#pencil').onmousedown = event => event.preventDefault()
$('#pin').onclick = () => {
  current.pinned = !current.pinned
  save(current)
  updatePin()
}
$('#delete').onclick = () => {
  if (!notes.includes(current) || !confirm('Delete “' + noteName(current) + '” from all synced devices?')) return
  sync.save(current.id, null)
  notes.splice(notes.indexOf(current), 1)
  openNote(notes[0] ?? blankNote())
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
  if (!editor || $('dialog[open]')) return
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
setupPublisher(
  () => ({ id: current.id, title: current.title.trim(), doc: editor.getJSON() }),
  (action, data) => remote.blog(action, data),
)
const info = $('#account-info')
const warning = $('#save-error')
const access = $('#access')
let failure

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
  $('#sync-status').textContent = failed ? 'Sync paused' : pending ? 'Syncing…' : 'Synced'
  warning.hidden = !failed && !storageError
  warning.textContent = storageError ? 'Draft storage full. Keep this tab open.'
    : pending ? 'Not synced. Keep this tab open. Check Sync in …' : 'Sync paused. Check …'
  $('#logout').disabled = pending > 0
  if (dialog.open && sync) updateAccount()
}

function updateAccount() {
  access.hidden = failure?.status !== 401
  info.textContent = failure ? (failure instanceof NotesError ? failure.message : 'Cannot reach Notes. Check your connection.')
    : sync.dirty() ? 'Saving your edits…' : 'Your notes are up to date.'
}

// Keep old browser drafts available. Import only what the user selects, as new copies.
function browserDrafts() {
  const drafts = []
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith('notes:v1:')) continue
    try {
      const draft = JSON.parse(localStorage.getItem(key))
      if (draft?.doc || draft?.markdown || draft?.title) drafts.push(draft)
    } catch { /* An unreadable legacy draft should not block the notebook. */ }
  }
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith('notes:pending:github:')) continue
      for (const [, draft] of JSON.parse(sessionStorage.getItem(key))) if (draft.body) drafts.push(draft.body)
    }
  } catch { /* Leave any unrecognized data intact. */ }
  return drafts
}

function showAccount() {
  $('#credentials').append(access)
  updateAccount()
  const available = browserDrafts()
  $('#migration').hidden = !available.length
  const choices = $('#choices')
  choices.replaceChildren()
  for (const draft of available) {
    const label = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    label.append(box, ' ' + noteName(draft))
    choices.append(label)
  }
  const selected = () => available.filter((_, i) => choices.children[i].firstChild.checked)
  choices.onchange = () => { $('#upload').disabled = !selected().length }
  choices.onchange()
  $('#upload').onclick = () => {
    const copies = selected().map(note => makeNote({ ...note, id: crypto.randomUUID(), title: noteName(note) + ' (imported)' }))
    dialog.close()
    if (copies.length) openNote(copies[0])
    sync.sync()
  }
  dialog.showModal()
}

$('#cloud').onclick = showAccount
$('#close').onclick = () => dialog.close()
$('#refresh').onclick = () => sync.sync(true)

async function connect(client) {
  if (sync) {
    Object.assign(remote, client)
    await sync.sync(true)
    return
  }
  const initial = []
  const next = createSync(client, sessionStorage, client.account, (...args) => {
    if (sync) applyRemote(...args)
    else initial.push(args)
  }, syncStatus)
  await next.load()
  remote = client
  sync = next
  for (const args of initial.splice(0)) applyRemote(...args)
  $('#gate').hidden = true
  $('main').hidden = false
  openNote(notes.find(note => note.id === localStorage.getItem(lastKey)) ?? notes[0] ?? blankNote())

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

$('#gate').hidden = false
setupAccess(connect)

const localChat = import.meta.env.MODE === 'chat' && location.origin === 'http://127.0.0.1:5173'
if (localChat || import.meta.env.MODE === 'production') {
  import('./chat.js').then(({ setupChat }) => {
    chat = setupChat(() => ({
      note: current, editor,
      setTitle(value) {
        title.value = value
        title.dispatchEvent(new Event('input'))
      },
    }), () => remote.localClaude(), localChat ? null : (...args) => remote.cloudChat(...args))
  })
}
