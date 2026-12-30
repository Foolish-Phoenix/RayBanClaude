/**
 * Glasses photos the user sends to the server ("send this to the server"): saved into one folder
 * (PHOTOS_DIR, default ~/Balaur Photos) under a name with the date and the caption.
 */

import { homedir } from 'os'
import { join, resolve } from 'path'
import { MAX_PHOTO_NAME_CAPTION_CHARS } from './constants.ts'
import { cleanNoteName } from './notes.ts'

export const DEFAULT_PHOTOS_DIR = join(homedir(), 'Balaur Photos')

export function photosRoot(env: Readonly<Record<string, string | undefined>>): string {
  const configured = env.PHOTOS_DIR?.trim()
  return configured ? resolve(configured) : DEFAULT_PHOTOS_DIR
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Example: (11 Dec 2026 14:05:09, "Oak boards in the garage") → "2026-12-11 140509 Oak boards in the garage.jpg" */
export function photoFileName(date: Date, caption: string | undefined, ext: string): string {
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  const words = cleanNoteName((caption ?? '').slice(0, MAX_PHOTO_NAME_CAPTION_CHARS))
  return `${stamp}${words ? ` ${words}` : ''}${ext}`
}
