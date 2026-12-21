import { createElement, MessageCircle } from 'lucide'
import { closeHistory } from '@tiptap/pm/history'
import katex from 'katex'
import { displayLatex } from './latex.js'
import { macros } from './macros.js'
import { attachment, replyBlocks } from './chat-content.js'
import { setupImages } from './chat-images.js'
import { isCorrection, prepareCorrection } from './chat-correct.js'
import { request, readReply } from './chat-stream.js'
import template from './chat.html?raw'
import './chat.css'

const $ = id => document.getElementById('chat-' + id)
function el(type, text) {
  const element = document.createElement(type)
  if (text) element.textContent = text
  return element
}

function layout(onOpen, onOptions) {
  const chat = document.getElementById('chat')
  const button = el('button')
  button.className = 'icon'
  button.ariaLabel = 'Chat'
  button.title = 'Chat · Right-click for options'
  button.setAttribute('aria-controls', 'chat')
  button.ariaExpanded = 'false'
  button.append(createElement(MessageCircle))
  document.getElementById('tools').prepend(button)
  const settings = $('settings'), question = $('question')
  $('form').onclick = event => {
    if (event.target === $('form')) question.focus()
  }
  function toggle() {
    settings.hidePopover()
    chat.hidden = !chat.hidden
    button.ariaExpanded = String(!chat.hidden)
    if (chat.hidden) return button.focus()
    if ($('session').hidden || question.disabled) chat.focus()
    else question.focus()
    onOpen()
  }

  function options(event) {
    if (event.type === 'contextmenu' && event.target !== button && !button.contains(event.target)) {
      if (event.target === question ? question.selectionStart !== question.selectionEnd : !window.getSelection().isCollapsed) return
    }
    event.preventDefault()
    if (chat.hidden) toggle()
    const rect = chat.getBoundingClientRect()
    const pointer = event.type === 'contextmenu' && event.clientX > 0
    onOptions(event.target.closest('.chat-answer'))
    settings.showPopover()
    const x = pointer ? event.clientX : rect.right - settings.offsetWidth
    const y = pointer ? event.clientY : rect.top
    settings.style.left = Math.max(8, Math.min(x, innerWidth - settings.offsetWidth - 8)) + 'px'
    settings.style.top = Math.max(8, Math.min(y, innerHeight - settings.offsetHeight - 8)) + 'px'
    if (!pointer) {
      const controls = settings.querySelectorAll('button:enabled, select:enabled')
      Array.from(controls).find(control => control.getClientRects().length)?.focus()
    }
  }
  settings.onchange = () => {
    settings.hidePopover()
    if (!$('session').hidden) question.focus()
  }
  settings.onclick = event => {
    if (event.target.closest('button, a')) settings.hidePopover()
  }
  button.onclick = toggle
  button.oncontextmenu = chat.oncontextmenu = options
  chat.onkeydown = event => {
    if (event.isComposing || settings.matches(':popover-open')) return
    if (event.key === 'F10' && event.shiftKey) return options(event)
    if (event.key !== 'Escape') return
    if (!$('stop').hidden) $('stop').click()
    else toggle()
  }
}

function render(target, blocks) {
  function add(parent, node) {
    if (node.type === 'codeBlock') return parent.append(el('pre', node.content[0].text))
    if (node.type === 'text') return parent.append(node.text)
    if (node.type === 'hardBreak') return parent.append(el('br'))
    if (node.type === 'paragraph') {
      const p = el('p')
      node.content.forEach(child => add(p, child))
      return parent.append(p)
    }
    const displayMode = node.type === 'blockMath'
    const formula = el(displayMode ? 'div' : 'span')
    const latex = node.attrs.latex
    try {
      katex.render(displayMode ? displayLatex(latex) : latex, formula,
        { macros: { ...macros }, displayMode, maxSize: 20, throwOnError: false, trust: false })
    } catch { formula.textContent = latex }
    parent.append(formula)
  }
  target.replaceChildren()
  blocks.forEach(node => add(target, node))
}

export function setupChat(current, connectClaude, cloudChat) {
  document.body.insertAdjacentHTML('beforeend', template)
  const chat = document.getElementById('chat')
  const scroll = $('scroll'), messages = $('messages'), question = $('question')
  const preview = $('preview'), attach = $('attach'), model = $('model')
  const provider = $('provider')
  provider.value = localStorage.getItem('notes:chat-provider') === 'chatgpt' ? 'chatgpt' : 'claude'
  let answerText = '', correctionUndo
  let session, noteId, active, timer, waiting, loading, signInWindow
  function ask(data, signal) {
    return cloudChat ? cloudChat('ask', data, signal) : request('ask', { ...data, session }, signal)
  }
  const status = (message = '') => {
    $('status').textContent = message
    $('status').hidden = !message
  }
  const bottom = () => { scroll.scrollTop = scroll.scrollHeight }
  const images = setupImages($, status)
  const resetAttachment = () => {
    preview.hidden = true
    preview.open = false
    preview.querySelector('pre').textContent = ''
    attach.value = ''
  }
  attach.onchange = () => {
    status()
    if (!attach.value) return resetAttachment()
    const value = attachment(current(), attach.value)
    if (!value.trim()) {
      const emptyNote = attach.value === 'note'
      resetAttachment()
      return status(emptyNote ? 'This note has no text to attach.' : 'Select text in the editor before attaching it.')
    }
    preview.querySelector('summary').textContent = attach.selectedOptions[0].text + ' · ' + value.length + ' characters'
    preview.querySelector('pre').textContent = value
    preview.hidden = false
    preview.open = true
    question.focus()
  }

  function options(target) {
    if (cloudChat && session && !active) cloudChat('status').then(showBudget).catch(() => {})
    $('reply-options').hidden = !target || !answerText
    $('compose-options').hidden = $('session').hidden || !!active
  }
  $('copy').onclick = async () => {
    if (!answerText) return
    try { await navigator.clipboard.writeText(answerText) }
    catch { status('Could not copy. Select the reply and press ⌘C.') }
  }
  $('insert').onclick = () => {
    if (!answerText) return
    const { editor } = current()
    const end = editor.state.doc.content.size
    editor.chain().focus().command(({ tr }) => {
      closeHistory(tr)
      return true
    }).insertContentAt(end, replyBlocks(answerText)).run()
  }

  function turn(text, thumbnails = []) {
    const user = el('div', text), answer = el('div')
    user.className = 'chat-user'
    answer.setAttribute('aria-busy', 'true')
    if (thumbnails.length) {
      const strip = el('div')
      strip.className = 'chat-sent-images'
      thumbnails.forEach((src, i) => {
        const image = new Image()
        image.src = src
        image.alt = 'Attached image ' + (i + 1)
        strip.append(image)
      })
      user.prepend(strip)
    }
    answer.className = 'chat-answer'
    answerText = ''
    correctionUndo = undefined
    messages.replaceChildren(user, answer)
    bottom()
    return answer
  }
  function busy(controller) {
    active = controller
    images.busy(!!active)
    $('stop').hidden = !active
    if (!active) $('form').hidden = false
    for (const control of [question, attach, model]) control.disabled = !!active
    provider.disabled = !!active || !!loading
  }
  function noteChanged() {
    const next = current().note?.id
    if (next && next === noteId) return
    active?.abort()
    $('settings').hidePopover()
    busy()
    noteId = next
    question.value = ''
    resetAttachment()
    images.clear()
    answerText = ''
    correctionUndo = undefined
    messages.replaceChildren()
    if (!$('session').hidden) status()
  }
  $('new').onclick = () => {
    noteId = undefined
    noteChanged()
    question.focus()
  }
  $('stop').onclick = () => active?.abort()
  question.onkeydown = event => {
    if (correctionUndo && !question.value && !event.isComposing && !event.shiftKey &&
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      const { editor, note } = current()
      const { doc, title, target } = correctionUndo
      correctionUndo = undefined
      if (editor.state.doc === doc && note.title === title) {
        event.preventDefault()
        if (editor.commands.undo()) target.textContent = 'Corrections undone.'
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    if (!active) $('form').requestSubmit()
  }
  $('form').onsubmit = async event => {
    event.preventDefault()
    const draft = question.value
    const urls = images.items.map(item => item.url)
    const thumbnails = images.items.map(item => item.thumbnail)
    const prompt = draft.trim() || (urls.length ? 'Explain the attached ' + (urls.length === 1 ? 'image.' : 'images.') : '')
    if (!prompt || images.pending || active) return
    let correct
    if (isCorrection(prompt)) {
      try {
        if (attach.value && attachment(current(), attach.value) !== preview.querySelector('pre').textContent) {
          return status('The attached text changed. Reattach it before correcting.')
        }
        correct = prepareCorrection(current, attach.value === 'selection')
      } catch (error) { return status(error.message) }
    }
    const controller = new AbortController()
    if (loading) {
      busy(controller)
      chat.focus()
      const connected = await loading
      if (controller !== active) return
      if (!connected || controller.signal.aborted) {
        busy()
        if (!$('session').hidden) question.focus()
        return
      }
    }
    if (!session || !model.value) return
    const context = preview.querySelector('pre').textContent
    const input = context ? prompt + '\n\nAttached note text:\n' + context : prompt
    busy(controller)
    $('retry').hidden = true
    status()
    question.value = ''
    $('form').hidden = true
    if (!chat.hidden && (document.activeElement === document.body || chat.contains(document.activeElement))) chat.focus()
    const target = turn(draft, correct ? [] : thumbnails)
    preview.hidden = true
    try {
      if (correct) {
        const count = await correct(async text => {
          const body = await ask({
            provider: provider.value, model: model.value, action: 'correct', messages: [text],
          }, controller.signal)
          return readReply(body, () => {})
        }, controller.signal)
        if (controller !== active) return
        target.textContent = count ? 'Corrections applied. ⌘Z to undo.' : 'No corrections needed.'
        target.removeAttribute('aria-busy')
        if (count) {
          const { editor, note } = current()
          correctionUndo = { doc: editor.state.doc, title: note.title, target }
        }
        resetAttachment()
        bottom()
        return
      }
      const body = await ask({
        provider: provider.value, model: model.value, messages: [input],
        ...(urls.length && { images: urls }),
      }, controller.signal)
      const answer = await readReply(body, value => {
        if (controller !== active) return
        const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 50
        target.textContent = value
        if (follow) bottom()
      })
      controller.signal.throwIfAborted()
      if (controller !== active) return
      const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 50
      render(target, replyBlocks(answer))
      answerText = answer
      target.removeAttribute('aria-busy')
      resetAttachment()
      images.clear()
      $('form').hidden = false
      if (follow) bottom()
    } catch (error) {
      if (controller !== active) return
      status(controller.signal.aborted ? '' : error.message)
      if (!cloudChat && !controller.signal.aborted && provider.value === 'claude' && !correct) $('retry').hidden = false
      messages.replaceChildren()
      question.value = draft
      preview.hidden = !context
    } finally {
      if (controller === active) {
        busy()
        if (!chat.hidden && (document.activeElement === document.body || chat.contains(document.activeElement))) question.focus()
      }
    }
  }

  // A reload or a provider redirect can detach the popup while it is still
  // open. Keep listening and only replace the attempt on an explicit click.
  function showWaiting(retrying) {
    const reachable = signInWindow && !signInWindow.closed
    let action = retrying
      ? 'Choose the same account again in the ChatGPT window to finish connecting.'
      : 'Finish connecting Notes in the ChatGPT window.'
    if (!reachable) action = 'Check your other browser windows. If the sign-in window is gone, you can restart in a new tab.'
    const message = action + ' If ChatGPT says a permission is unavailable, cancel here.'
    if ($('instructions').textContent !== message) $('instructions').textContent = message
    const label = reachable ? 'Show sign-in window' : 'Restart in new tab'
    if ($('return').textContent !== label) $('return').textContent = label
    $('return').onclick = reachable ? focusSignIn : () => signIn('restart')
  }

  function changeSession(next, switching = false) {
    if (!switching && next === session) return
    // Preserve text and screenshots entered while the first connection opens.
    if (session || switching) {
      noteId = undefined
      noteChanged()
    }
    session = next
    model.replaceChildren()
  }
  provider.onchange = () => {
    localStorage.setItem('notes:chat-provider', provider.value)
    clearTimeout(timer)
    waiting = false
    signInWindow = undefined
    changeSession(undefined, true)
    $('claude-setup').hidden = true
    $('new').hidden = $('session').hidden = $('login').hidden = $('account').hidden = $('usage').hidden = true
    refresh()
  }
  function refresh() {
    loading ??= connect().finally(() => {
      loading = undefined
      $('check').disabled = false
      provider.disabled = !!active
    })
    return loading
  }
  // Cloud chat uses the current Notes session for every request. The browser
  // receives a catalog and budget only, never a provider key or OAuth grant.
  function showBudget({ used, limit }) {
    const remaining = Math.max(0, limit - used) / 1000000
    $('label').textContent = '$' + remaining.toFixed(2) + ' of $' + limit / 1000000 + ' left this month'
  }
  async function connectCloud() {
    const { models, used, limit } = await cloudChat('status')
    const lastModel = model.value
    for (const option of provider.options) {
      option.disabled = !models.some(item => item.provider === option.value)
      if (option.value === 'chatgpt') option.text = 'OpenAI'
    }
    if (!models.length) {
      changeSession(undefined)
      $('session').hidden = $('account').hidden = true
      $('retry').hidden = false
      status('Cloud chat needs an API key in Notes sync settings.')
      return false
    }
    if (!models.some(item => item.provider === provider.value)) provider.value = models[0].provider
    changeSession('cloud')
    const choices = models.filter(item => item.provider === provider.value)
    model.replaceChildren(...choices.map(item => new Option(item.name, item.value)))
    if (choices.some(item => item.value === lastModel)) model.value = lastModel
    showBudget({ used, limit })
    $('usage').hidden = $('logout').hidden = true
    $('account').hidden = $('session').hidden = false
    status(used < limit ? '' : 'Monthly budget reached. Resets on the first of the month (UTC).')
    if (!active && document.activeElement === document.body) question.focus()
    return true
  }

  async function connect() {
    provider.disabled = true
    $('check').disabled = true
    clearTimeout(timer)
    $('retry').hidden = true
    const claude = provider.value === 'claude'
    $('logout').hidden = !!cloudChat || claude
    $('usage').href = claude ? 'https://claude.ai/settings/usage' : 'https://chatgpt.com/settings/usage'
    try {
      if (cloudChat) return await connectCloud()
      if (claude) {
        status()
        const state = await connectClaude()
        changeSession(state.session)
        $('claude-setup').hidden = true
        const lastModel = model.value
        model.replaceChildren(...state.choices.map(m => new Option(m.name, m.value)))
        if (state.choices.some(m => m.value === lastModel)) model.value = lastModel
        $('label').textContent = 'Claude ' + state.plan[0].toUpperCase() + state.plan.slice(1) + ' · This Mac'
        $('new').hidden = $('session').hidden = $('account').hidden = $('usage').hidden = false
        status()
        if (!active && document.activeElement === document.body) question.focus()
        bottom()
        return true
      }
      const state = await request('status')
      changeSession(state.session)
      const wasWaiting = waiting
      waiting = state.pending
      $('login').hidden = !!session
      $('account').hidden = !session
      $('usage').hidden = !state.enabled
      $('new').hidden = $('session').hidden = !state.enabled || !model.value
      const choices = $('accounts')
      choices.replaceChildren(...state.accounts.map(a => new Option(a.label, a.id)), new Option('Add another account', ''))
      choices.value = state.selected || ''
      choices.hidden = !state.accounts.length || waiting
      $('plan-hint').hidden = waiting
      $('wait').hidden = !waiting
      $('signin').classList.toggle('primary', !waiting)
      $('signin').textContent = waiting ? 'Cancel sign-in' : 'Continue with ChatGPT'
      $('label').textContent = state.accounts.find(a => a.id === state.selected)?.label || ''
      status()
      if (waiting) {
        showWaiting(state.retrying)
        timer = setTimeout(refresh, 1500)
        return
      }
      signInWindow = undefined
      if (!session) {
        if (state.problem) status(state.problem)
        else if (wasWaiting) status('The sign-in attempt expired or was canceled.')
        return
      }
      if (!state.enabled) return status('Plan access is off. Sign out and reconnect with ChatGPT plan usage enabled.')
      if (!model.value) {
        const catalog = await request('models', { session })
        model.replaceChildren(...catalog.choices.map(m => new Option(m.name, m.value)))
        status()
      }
      $('new').hidden = $('session').hidden = false
      if (!active && document.activeElement === document.body) question.focus()
      bottom()
      return true
    } catch (error) {
      if (cloudChat) {
        if (!session) $('session').hidden = true
        $('retry').hidden = false
        status(error.message)
        return false
      }
      const signInNeeded = claude && !session && error.code === 'claude_login'
      if (!session) $('session').hidden = true
      $('claude-setup').hidden = !signInNeeded
      status(signInNeeded ? '' : error.message)
      $('retry').hidden = signInNeeded
    }
  }
  $('check').onclick = $('retry').onclick = refresh
  window.addEventListener('focus', () => {
    if (!$('claude-setup').hidden && !document.getElementById('chat').hidden) refresh()
  })
  function focusSignIn() {
    if (signInWindow && !signInWindow.closed) return signInWindow.focus()
    // A click on “Show” must never accidentally start a new authorization.
    return refresh()
  }
  $('signin').onclick = () => signIn(waiting ? 'cancel' : 'start')
  async function signIn(action) {
    if (loading) return
    clearTimeout(timer)
    provider.disabled = $('return').disabled = $('signin').disabled = true
    let popup
    try {
      if (action === 'cancel') {
        await request('cancel')
        waiting = false
      } else {
        const restart = action === 'restart'
        popup = window.open('about:blank', '_blank', restart ? '' : 'popup,width=550,height=750')
        if (!popup) throw new Error('Allow pop-ups here to sign in with ChatGPT.')
        popup.opener = null
        const { url } = await request('start', { id: $('accounts').value, restart })
        popup.location.replace(url)
        signInWindow = popup
      }
      await refresh()
    } catch (error) {
      popup?.close()
      status(error.message)
      if (waiting) timer = setTimeout(refresh, 5000)
    } finally { provider.disabled = $('return').disabled = $('signin').disabled = false }
  }
  $('logout').onclick = async () => {
    if (loading) return
    provider.disabled = $('logout').disabled = true
    active?.abort()
    $('session').hidden = true
    status('Signing out…')
    let warning
    try { await request('logout', { session }) }
    catch (error) { warning = error.message }
    await refresh()
    if (warning) status(warning)
    $('logout').disabled = false
  }
  noteChanged()
  layout(() => { if (!active) refresh() }, options)
  return { noteChanged }
}
