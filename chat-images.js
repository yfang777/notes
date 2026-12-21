import { maxImageBytes, maxImages } from './chat-content.js'

// Re-encode locally to discard file metadata and keep small text legible.
// Only the normalized image goes to chat. The transcript retains a thumbnail.
async function prepare(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a PNG, JPEG, or WebP image.')
  }
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose an image under 20 MB.')
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Could not open this image.') })
  const canvas = document.createElement('canvas')
  function draw(edge) {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  }
  try {
    draw(2560)
    const tooLarge = url => url.length > 4 * Math.ceil(maxImageBytes / 3) + url.indexOf(',') + 1
    let url = canvas.toDataURL('image/png')
    if (tooLarge(url)) url = canvas.toDataURL('image/jpeg', 0.92)
    if (tooLarge(url)) {
      draw(1800)
      url = canvas.toDataURL('image/jpeg', 0.85)
    }
    if (tooLarge(url) || url === 'data:,') throw new Error('Try a smaller screenshot.')
    draw(160)
    return { url, thumbnail: canvas.toDataURL('image/jpeg', 0.9) }
  } finally {
    bitmap.close()
  }
}

export function setupImages($, status) {
  const session = $('session'), picker = $('files'), add = $('add-image')
  const tray = $('images'), question = $('question'), zoom = $('zoom'), large = zoom.querySelector('img')
  let images = [], pending = false, sending = false
  zoom.onclick = () => zoom.close()
  zoom.onclose = () => {
    large.removeAttribute('src')
    $('remove').onclick = null
    question.focus()
  }

  function update() {
    add.disabled = pending || sending || images.length >= maxImages
    tray.hidden = sending || !images.length
  }
  function render() {
    tray.replaceChildren()
    images.forEach(({ url, thumbnail }, index) => {
      const view = document.createElement('button')
      view.type = 'button'
      const img = new Image()
      img.alt = 'Preview image ' + (index + 1)
      img.src = thumbnail
      view.append(img)
      view.onclick = () => {
        large.src = url
        $('remove').onclick = () => {
          images.splice(index, 1)
          render()
        }
        zoom.showModal()
      }
      tray.append(view)
    })
    update()
  }

  async function attach(files) {
    if (sending || !files.length) return
    if (pending) return status('Wait for the current images to finish loading.')
    if (images.length + files.length > maxImages) return status(`Attach up to ${maxImages} images per message.`)
    const draft = images
    pending = true
    update()
    status()
    try {
      const batch = []
      for (const file of files) {
        batch.push(await prepare(file))
        if (draft !== images) return
      }
      images.push(...batch)
      status()
    } catch (error) {
      if (draft === images) status(error.message)
    } finally {
      if (draft === images) {
        pending = false
        render()
      }
    }
  }

  add.onclick = () => picker.click()
  question.addEventListener('keydown', event => {
    if (event.key !== 'Backspace' || event.isComposing || question.value || !images.length || sending) return
    event.preventDefault()
    images.pop()
    render()
  })
  picker.onchange = () => {
    attach([...picker.files])
    picker.value = ''
    question.focus()
  }
  session.onpaste = event => {
    if (!event.clipboardData.files.length) return
    event.preventDefault()
    attach([...event.clipboardData.files])
  }
  session.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = sending ? 'none' : 'copy'
    if (!sending) session.classList.add('dragging')
  }
  session.ondragleave = event => {
    if (!session.contains(event.relatedTarget)) session.classList.remove('dragging')
  }
  session.ondrop = event => {
    session.classList.remove('dragging')
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    attach([...event.dataTransfer.files])
    question.focus()
  }

  return {
    get items() { return images },
    get pending() { return pending },
    busy(value) { sending = value; update() },
    clear() {
      images = []
      pending = false
      if (zoom.open) zoom.close()
      render()
    },
  }
}
