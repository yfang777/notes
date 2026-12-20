import './post.css'
import postStyle from './post.css?inline'
import { renderArticle, articlePage } from './article.js'
import { readBlog, prepareListing, publishPost } from './blog.js'
import { GitHubError } from './github.js'

const $ = id => document.getElementById(id)

export function setupPublisher(getNote) {
  const dialog = $('publish-dialog')
  const preview = $('post-preview')
  const settings = $('post-settings')
  const slug = $('post-slug')
  const description = $('post-description')
  const token = $('post-token')
  const status = $('post-status')
  const close = $('post-close')
  const reload = $('post-retry')
  const link = $('post-link')
  const confirm = $('post-confirm')
  let session

  function validate() {
    const { listing } = session
    const error = listing.validate(slug.value)
    status.textContent = error || (listing.update
      ? 'This will replace the public article, including all collapsed answers.'
      : 'The full note will be public, including all collapsed answers.')
    confirm.disabled = !!error || !token.value.trim()
  }

  async function openPreview() {
    const note = getNote()
    session = { note }
    settings.hidden = reload.hidden = link.hidden = confirm.hidden = true
    close.textContent = 'Cancel'
    token.value = ''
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
      const snapshot = await readBlog()
      const listing = await prepareListing(snapshot, note)
      if (session?.note !== note) return
      Object.assign(session, { snapshot, listing })
      slug.value = listing.slug
      slug.readOnly = listing.update
      description.value = listing.description
      confirm.textContent = listing.update ? 'Update post' : 'Publish post'
      settings.hidden = confirm.hidden = false
      validate()
    } catch (error) {
      if (session?.note !== note) return
      status.textContent = error instanceof GitHubError ? error.message : 'Could not load the blog. Check your connection.'
      reload.hidden = false
    }
  }

  confirm.onclick = async () => {
    const { note, body, snapshot, listing } = session
    if (JSON.stringify(getNote()) !== JSON.stringify(note)) {
      status.textContent = 'This note changed. Reload the preview before publishing.'
      reload.hidden = false
      settings.hidden = confirm.hidden = true
      token.value = ''
      return
    }
    const credential = token.value.trim()
    token.value = ''
    reload.hidden = confirm.disabled = true
    close.disabled = settings.disabled = true
    status.textContent = 'Publishing to yfang.info…'
    try {
      const article = articlePage(note.title, body, postStyle)
      const index = listing.index(slug.value, description.value)
      const result = await publishPost(credential, snapshot, slug.value, article, index)
      status.textContent = result.unchanged ? 'The published article is already up to date.'
        : 'Saved to GitHub. The article will appear when GitHub Pages finishes deploying.'
      settings.hidden = confirm.hidden = true
      close.textContent = 'Done'
      link.href = 'https://yfang.info/blog/' + slug.value + '.html'
      link.hidden = false
    } catch (error) {
      status.textContent = error instanceof GitHubError ? error.message
        : 'Could not confirm publication. Check the blog and reload the preview.'
      reload.hidden = false
    } finally {
      close.disabled = settings.disabled = false
    }
  }

  $('publish').onclick = reload.onclick = openPreview
  slug.oninput = token.oninput = validate
  preview.onclick = event => {
    if (event.target.closest('a')) event.preventDefault()
  }
  close.onclick = () => dialog.close()
  dialog.oncancel = event => {
    if (close.disabled) event.preventDefault()
  }
  dialog.onclose = () => {
    session = null
    token.value = description.value = slug.value = ''
    preview.replaceChildren()
  }
}

function hasContent(node) {
  return node.text?.trim() || node.attrs?.latex || node.type === 'image' || node.content?.some(hasContent)
}
