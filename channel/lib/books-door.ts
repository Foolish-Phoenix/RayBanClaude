/**
 * The door for the Balaur Books app: its own token (books routes only), its own WebSocket (/books/ws) and its own
 * pairing link. The Books app never holds the glasses app's token and never counts as the glasses app being connected.
 */

/** The Books app's URL scheme (balaurbooks://pair?…) */
export const BOOKS_APP_SCHEME = 'balaurbooks'

/** The WebSocket messages a Books app may send – nothing that reaches Claude or the phone actions */
export const BOOKS_WS_TYPES: ReadonlySet<string> = new Set([
  'books_list', 'books_check', 'book_position', 'book_retry', 'book_delete', 'ping',
])

export interface BooksPairing {
  readonly host: string
  readonly port: number
  readonly token: string
  /** Tailscale address, when it differs from host – the app uses it away from home */
  readonly remote?: string | null
}

/** balaurbooks://pair?host=…&port=…&token=…[&remote=…] */
export function booksPairingUrl(p: BooksPairing): string {
  const q = new URLSearchParams({
    host: p.host,
    port: String(p.port),
    token: p.token,
    ...(p.remote && p.remote !== p.host ? { remote: p.remote } : {}),
  })
  return `${BOOKS_APP_SCHEME}://pair?${q.toString()}`
}

/** Which token a bearer value is: the channel's, the Books app's, or neither */
export type TokenKind = 'channel' | 'books' | null
