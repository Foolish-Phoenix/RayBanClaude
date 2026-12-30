/**
 * Prints the Balaur Books pairing QR code in the terminal (the photoserver has no screen): run on the server
 *   cd ~/raybanclaude/channel && bun scripts/books-pair.ts
 * and point the iPhone camera at it. The code carries the Books app's own token (book routes only), never the
 * glasses app's.
 */

import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { renderUnicodeCompact } from 'uqr'
import * as C from '../lib/constants.ts'
import { booksPairingUrl } from '../lib/books-door.ts'
import { findTailscaleIp, listLanIps } from '../lib/network.ts'
import { STATE_DIR } from '../lib/paths.ts'

const tokenFile = join(STATE_DIR, '.books-token')
const token = process.env.BALAUR_BOOKS_TOKEN?.trim() || (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '')
if (!token) {
  console.error('No Balaur Books token yet – the channel makes one when it starts. Start (or restart) Balaur first.')
  process.exit(1)
}
const port = Number(process.env.RAYBANCLAUDE_PORT) || C.DEFAULT_PORT
const ips = listLanIps()
const remote = findTailscaleIp(ips)
const host = ips.find(ip => ip.address !== remote)?.address ?? remote
if (!host) {
  console.error('No network address found on this machine.')
  process.exit(1)
}
const link = booksPairingUrl({ host, port, token, remote })
console.log(renderUnicodeCompact(link, { border: 2 }))
console.log(`Balaur Books → ${host}:${port}${remote && remote !== host ? ` (on the go: ${remote})` : ''}`)
console.log('Scan with the iPhone camera and tap “Open in Balaur Books”. The token is in the code – do not share a photo of it.')
