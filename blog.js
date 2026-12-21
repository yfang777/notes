import { githubApi, GitHubError } from './github.js'

const site = '/repos/yfang777/yfang777'
const branch = site + '/branches/main'
const stripDate = text => text.trim().replace(/^\d{4}[.-]\d{2}(?:[.-]\d{2})?\s+/, '')
const postPath = /^blog\/([a-z0-9]+(?:-[a-z0-9]+)*)\.html$/

export function slugify(text) {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').slice(0, 90).replace(/^-|-$/g, '')
}

// Use a stable public reference across devices and title changes, without publishing the note ID.
export async function postKey(id) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('blog/' + id))
  return Array.from(new Uint8Array(bytes, 0, 16), b => b.toString(16).padStart(2, '0')).join('')
}

export async function readBlog(request = fetch) {
  // Load only public files. Never send a note, slug, or private sync token for a preview.
  const api = githubApi(request)
  const { commit } = await api(branch)
  const base = commit.commit.tree.sha
  const listing = await api(site + '/git/trees/' + base + '?recursive=1')
  const paths = new Map(listing.tree.map(file => [file.path, file]))
  if (listing.truncated || paths.get('blog.html')?.type !== 'blob' || !paths.has('assets/article.css')) {
    throw new GitHubError('Could not verify the blog layout. No files were changed.')
  }
  const blob = await api(site + '/git/blobs/' + paths.get('blog.html').sha)
  const html = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(blob.content), c => c.charCodeAt(0)))
  return { head: commit.sha, base, paths, html }
}

// The original DDPM article predates data-post-key. Only the imported note owns this URL.
const originalDDPM = 'b0710880fed3150fa3dc17a08b358188'
export function matchPost(posts, key, label, findLink) {
  const matches = posts.filter(post => post.dataset.postKey === key)
  const legacy = posts.filter(post => {
    const link = findLink(post)
    if (key === originalDDPM) return link?.getAttribute('href') === 'blog/ddpm.html'
    return !post.dataset.postKey && link?.getAttribute('href') !== 'blog/ddpm.html' &&
      stripDate(link?.textContent || '') === label
  })
  if (matches.length > 1 || (!matches.length && legacy.length > 1)) {
    throw new GitHubError('More than one article matches this note. Check the blog before publishing.')
  }
  if (matches.length) return matches[0]
  if (key === originalDDPM && (!legacy.length || legacy[0].dataset.postKey)) {
    throw new GitHubError('Could not verify the original DDPM article. Check the blog before publishing.')
  }
  return legacy[0]
}

export async function prepareListing(snapshot, { id, title }) {
  const key = await postKey(id)
  const document = new DOMParser().parseFromString(snapshot.html, 'text/html')
  const main = document.querySelector('main[aria-label="Blog"]')
  if (!main) throw new GitHubError('The blog index layout has changed.')
  const posts = [...main.querySelectorAll('article.blog-post')]
  const label = stripDate(title) || title
  const findLink = post => post.querySelector('.pub-title a')
  const existing = matchPost(posts, key, label, findLink)
  const oldPath = existing && findLink(existing)?.getAttribute('href')
  if (existing && (!postPath.test(oldPath) || snapshot.paths.get(oldPath)?.type !== 'blob')) {
    throw new GitHubError('Could not verify the original article path.')
  }
  const slug = existing ? oldPath.match(postPath)[1] : slugify(label) || 'post-' + key.slice(0, 8)
  const description = existing ? [...existing.querySelector('.pub-text').childNodes]
    .filter(node => node.nodeType === 3).map(node => node.textContent.trim()).join(' ').trim() : ''
  const entry = existing || document.createElement('article')

  function validate(name) {
    const path = 'blog/' + name + '.html'
    if (!postPath.test(path)) return 'Use lowercase letters, numbers and single hyphens.'
    if (existing && path !== oldPath) return 'Keep the original article URL.'
    if (!existing && (snapshot.paths.has(path) || posts.some(post => findLink(post)?.getAttribute('href') === path))) {
      return 'This URL is already in use. Choose another.'
    }
    return ''
  }

  function index(name, summary) {
    const error = validate(name)
    if (error) throw new GitHubError(error)
    if (!existing) {
      const date = new Date()
      entry.className = 'pub blog-post'
      entry.dataset.viewKey = 'yfang-info-blog-' + name
      entry.innerHTML = '<div class="post-meta"><time></time><span class="view-count" hidden></span></div>' +
        '<div class="pub-text"><h2 class="pub-title"><a></a></h2></div>'
      const time = entry.querySelector('time')
      time.dateTime = date.toISOString().slice(0, 10)
      time.textContent = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
      if (!entry.parentNode) main.prepend(entry, '\n    ')
    }
    entry.dataset.postKey = key
    const link = findLink(entry)
    link.setAttribute('href', 'blog/' + name + '.html')
    link.textContent = label
    const text = entry.querySelector('.pub-text')
    text.replaceChildren(link.closest('h2'), '\n        ' + summary.trim() + '\n      ')
    return '<!DOCTYPE html>\n' + document.documentElement.outerHTML + '\n'
  }
  return { slug, description, update: !!existing, validate, index }
}
