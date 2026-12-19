/**
 * Fresh conversation after a quiet hour: a long conversation makes every answer slower, so after an hour without
 * messages update.sh clears Claude's conversation (/clear). The channel writes when it last saw activity and
 * whether the app is recording a meeting (then nothing is cleared). Memory and notes are files – a clear keeps them.
 */

import * as C from './constants.ts'

export interface IdleState {
  /** Last message in or out (ms since epoch) */
  last: number
  /** The app said it started recording a meeting (ms since epoch), null = not recording */
  recordingSince: number | null
}

/** A recording flag older than this is stale (the app went away without saying it stopped) */
function isRecording(state: IdleState, now: number): boolean {
  return state.recordingSince !== null && now - state.recordingSince < C.RECORDING_FLAG_MAX_MS
}

/**
 * The file update.sh reads: seconds since epoch, so bash can compare without parsing dates.
 * Example: { last: 1700000000000, recordingSince: null } → "last=1700000000\nrecording=0\n"
 */
export function idleFileText(state: IdleState, now: number): string {
  return `last=${Math.floor(state.last / C.MS_PER_SECOND)}\nrecording=${isRecording(state, now) ? 1 : 0}\n`
}

/** After a quiet hour Claude's conversation may have been cleared – send memory and the mode prompt again */
export function isAfterQuietHour(state: IdleState, now: number): boolean {
  return now - state.last >= C.IDLE_CLEAR_MS
}
