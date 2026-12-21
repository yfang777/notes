import './post.css'
import postStyle from './post.css?inline'
import { renderArticle, articlePage } from './article.js'
import { readBlog, prepareListing } from './blog.js'
import { prepareConnection } from './connect-blog.js'
import { GitHubError } from './github.js'
import { NotesError } from './access.js'

const $ = id => document.getElementById(id)
const message = (error, fallback) => error instanceof GitHubError || error instanceof NotesError ? error.message : fallback

export function setupPublisher(getNote, api) {
  const dialog = $('publish-dialog')
  const preview = $('post-preview')
  const settings = $('post-settings')
  const slug = $('post-slug')
  const description = $('post-description')
  const status = $('post-status')
  const auth = $('post-auth')
  const connect = $('post-connect')
  const install = $('post-install')
  const close = $('post-close')
  const reload = $('post-retry')
  const link = $('post-link')
  const confirm = $('post-confirm')
  let session

  function validate() {
    const { listing } = session
    const error = listing.validate(slug.value)
    status.textContent = error || (listing.update
      ? 'This will update the existing article, including all collapsed answers.'
      : 'The full note will be public, including all collapsed answers.')
    confirm.disabled = !!error
  }

  function ready() {
    auth.hidden = connect.hidden = install.hidden = reload.hidden = true
    confirm.hidden = false
    validate()
  }

  async function openPreview() {
    session?.connection?.stop()
    const note = getNote()
    session = { note }
    settings.hidden = reload.hidden = link.hidden = confirm.hidden = true
    auth.hidden = connect.hidden = install.hidden = true
    close.textContent = 'Cancel'
    preview.replaceChildren()
    preview.hidden = true
    if (!dialog.open) dialog.showModal()
    if (!note.title || !hasContent(note.doc)) {
      status.textContent = 'Add a title and some content before publishing.'
      return
    }
    try {
      session.body = renderArticle(note)
      preview.innerHTML = session.body
      for (const heading of preview.querySelectorAll('[id]')) heading.removeAttribute('id')
      preview.hidden = false
      preview.scrollTop = 0
    } catch (error) {
      status.textContent = error.message
      return
    }
    status.textContent = 'Checking yfang.info…'
    try {
      const [snapshot, config] = await Promise.all([readBlog(), api('status')])
      const listing = await prepareListing(snapshot, note)
      if (session?.note !== note) return
      Object.assign(session, { snapshot, listing })
      slug.value = listing.slug
      slug.readOnly = listing.update
      description.value = listing.description
      confirm.textContent = listing.update ? 'Update post' : 'Publish post'
      settings.hidden = false
      validate()
      if (config.connected) return ready()

      const connection = await prepareConnection(config, api, ready, error => {
        auth.textContent = message(error, 'Could not connect to GitHub.')
        connect.hidden = true
        reload.hidden = false
        if (error.status === 403 && config.slug) {
          install.href = 'https://github.com/apps/' + config.slug + '/installations/new'
          install.hidden = false
        }
      })
      if (session?.note !== note) return
      session.connection = connection
      auth.textContent = config.setup
        ? 'Create the private GitHub App, then select only yfang777/yfang777 during installation.'
        : 'Sign in as yfang777 to publish to your website.'
      connect.textContent = config.setup ? 'Set up GitHub' : 'Connect GitHub'
      auth.hidden = connect.hidden = false
      connect.onclick = () => {
        connection.open()
        auth.textContent = 'Finish in the GitHub tab. Choose only yfang777/yfang777 if prompted.'
        connect.hidden = true
        reload.hidden = false
      }
    } catch (error) {
      if (session?.note !== note) return
      status.textContent = message(error, 'Could not load the blog. Check your connection.')
      reload.hidden = false
    }
  }

  confirm.onclick = async () => {
    const { note, body, snapshot, listing } = session
    if (JSON.stringify(getNote()) !== JSON.stringify(note)) {
      status.textContent = 'This note changed. Reload the preview before publishing.'
      reload.hidden = false
      settings.hidden = confirm.hidden = true
      return
    }
    reload.hidden = confirm.disabled = true
    close.disabled = settings.disabled = true
    status.textContent = 'Publishing to yfang.info…'
    try {
      const result = await api('publish', {
        head: snapshot.head, base: snapshot.base, slug: slug.value,
        article: articlePage(note.title, body, postStyle),
        index: listing.index(slug.value, description.value),
      })
      status.textContent = result.unchanged ? 'The published article is already up to date.'
        : 'Saved to GitHub. The article will appear when GitHub Pages finishes deploying.'
      settings.hidden = confirm.hidden = true
      close.textContent = 'Done'
      link.href = 'https://yfang.info/blog/' + slug.value + '.html'
      link.hidden = false
    } catch (error) {
      status.textContent = message(error, 'Could not confirm publication. Check the blog and reload the preview.')
      reload.hidden = false
      confirm.hidden = settings.hidden = true
    } finally {
      close.disabled = settings.disabled = false
    }
  }

  $('publish').onclick = reload.onclick = openPreview
  slug.oninput = validate
  preview.onclick = event => {
    if (event.target.closest('a')) event.preventDefault()
  }
  close.onclick = () => dialog.close()
  dialog.oncancel = event => {
    if (close.disabled) event.preventDefault()
  }
  dialog.onclose = () => {
    session?.connection?.stop()
    session = null
    description.value = slug.value = ''
    preview.replaceChildren()
  }
}

function hasContent(node) {
  return node.text?.trim() || node.attrs?.latex || node.type === 'image' || node.content?.some(hasContent)
}
