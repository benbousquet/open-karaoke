/** Answers the relay gives in its own name: plain text, JSON, and small pages of its own. */

/** On anything that is not a page: nothing in it may run, load or be framed. */
export const INERT = "default-src 'none'; sandbox; frame-ancestors 'none'"
/** On the relay's own small pages (privacy, terms, messages): their own style, and nothing else. */
const PLAIN_PAGE = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const common = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }

export const text = (status: number, message: string): Response =>
  new Response(message, { status, headers: { ...common, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': INERT } })

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...common, 'Content-Type': 'application/json; charset=utf-8', 'Content-Security-Policy': INERT, ...headers } })

/** Text made safe to put inside a page. */
export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/**
 * One of the relay's own pages. `body` is HTML written here, in this code;
 * anything that came from outside must go through `escapeHtml` first.
 */
export function page(status: number, title: string, body: string, headers: HeadersInit = {}): Response {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Open Karaoke</title>
<style>body{margin:0;min-height:100vh;background:#061422;color:#eaf6ff;font:1rem/1.6 system-ui,sans-serif}main{max-width:40rem;margin:0 auto;padding:32px 24px 64px}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2rem}a{color:#8fd3ff}p.small{opacity:.7;font-size:.9rem}</style>
<main><h1>${escapeHtml(title)}</h1>${body}</main></html>`
  const all = new Headers(headers)
  for (const [name, value] of Object.entries({ ...common, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PLAIN_PAGE })) all.set(name, value)
  return new Response(html, { status, headers: all })
}

/** Send the browser somewhere else. */
export function redirect(to: string, cookies: string[] = []): Response {
  const headers = new Headers({ ...common, Location: to })
  for (const line of cookies) headers.append('Set-Cookie', line)
  return new Response(null, { status: 302, headers })
}

/** A request's body as text, or false if it is bigger than `most` bytes. Stops reading at the limit. */
export async function limited(request: Request, most: number): Promise<string | false> {
  if (Number(request.headers.get('Content-Length') ?? 0) > most) return false
  if (!request.body) return ''
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > most) {
      await reader.cancel()
      return false
    }
    parts.push(value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return new TextDecoder().decode(whole)
}

/** A small JSON object from a request's body, or null if it is not one. */
export async function jsonBody(request: Request, most = 4096): Promise<Record<string, unknown> | null> {
  const body = await limited(request, most)
  if (body === false) return null
  try {
    const value: unknown = JSON.parse(body || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
