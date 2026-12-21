import { EventSourceParserStream } from 'eventsource-parser/stream'

const interrupted = 'Reply interrupted. Try sending your message again.'

function problem(code, status) {
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429) {
    return 'Usage limit reached. Open Manage usage to check your ChatGPT limits.'
  }
  if (code === 'subscription_sharing_usage_unavailable' || status === 403) {
    return 'ChatGPT plan usage is unavailable. Check your plan and permissions.'
  }
  if (status === 401) return 'Sign out and sign back in with ChatGPT.'
  if (code === 'context_length_exceeded') return 'Try a shorter selection or start a new chat.'
  return 'ChatGPT could not complete the request. Try again.'
}

export async function request(action, data = {}, signal) {
  const res = await fetch('/chat/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal,
  })
  if (!res.ok) {
    const { error, code } = await res.json()
    throw new Error(error || problem(code, res.status))
  }
  return action === 'ask' ? res.body : res.json()
}

export async function readReply(body, update) {
  let text = ''
  const stream = body.pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream({ maxBufferSize: 4 * 1024 * 1024 }))
  for await (const { data } of stream) {
    if (data === '[DONE]') break
    const event = JSON.parse(data)
    switch (event.type) {
      case 'notes.error':
        throw new Error(event.message)
      case 'response.output_text.delta':
        text += event.delta
        update(text)
        break
      case 'response.completed':
        if (!text.trim()) throw new Error('The reply was empty. Try a different question.')
        return text
      case 'response.failed': case 'error':
        throw new Error(problem(event.response?.error?.code || event.error?.code || event.code))
      case 'response.incomplete': throw new Error(interrupted)
    }
  }
  throw new Error(interrupted)
}
