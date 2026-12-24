/**
 * Running a photo edit (lib/photo-edit-run.ts) with a fake program runner: which programs run in which order,
 * the fallback when Real-ESRGAN is missing, and which photos may be edited at all. Runs with `bun test`.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseSteps } from '../lib/photo-edit.ts'
import { latestPhoto, pruneEdits, resolvePhoto, runEdit, findMagick, type EditDeps } from '../lib/photo-edit-run.ts'

// The real path: on macOS the temp folder is behind a link (/var → /private/var), and photos are resolved to real paths
const root = realpathSync(mkdtempSync(join(tmpdir(), 'photo-edit-')))
const inbox = join(root, 'inbox')
const edits = join(root, 'edits')
mkdirSync(inbox)
mkdirSync(edits)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const IDENTIFY = '1000 800 TopLeft'

function fakeDeps(options: { realesrgan?: boolean; failing?: string } = {}): EditDeps & { calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    magick: 'magick',
    identify: ['magick', 'identify'],
    realesrgan: '/opt/re/realesrgan-ncnn-vulkan',
    editsDir: edits,
    hasRealesrgan: () => options.realesrgan ?? true,
    name: () => 'job1',
    run: async cmd => {
      calls.push([...cmd])
      const ok = !options.failing || !cmd[0].includes(options.failing)
      return { ok, stdout: cmd[1] === 'identify' ? IDENTIFY : '' }
    },
  }
}

describe('running an edit', () => {
  test('a quick edit is one ImageMagick run after reading the size', async () => {
    const deps = fakeDeps()
    const result = await runEdit('/in/photo.jpg', parseSteps([{ op: 'grayscale' }]), deps)
    expect(deps.calls.map(c => c[0])).toEqual(['magick', 'magick'])
    expect(deps.calls[0]).toEqual(['magick', 'identify', '-format', '%w %h %[orientation]', '/in/photo.jpg[0]'])
    expect(deps.calls[1].at(-1)).toBe(join(edits, 'job1.jpg'))
    expect(result).toEqual({ output: join(edits, 'job1.jpg'), enhanced: 'none' })
  })

  test('enhance: crop pass, Real-ESRGAN, finishing pass, then the temporary files are gone', async () => {
    const deps = fakeDeps()
    const result = await runEdit('/in/photo.jpg', parseSteps([{ op: 'enhance' }, { op: 'crop', x: 0, y: 0, w: 0.5, h: 0.5 }]), deps)
    expect(deps.calls.map(c => c[0])).toEqual(['magick', 'magick', '/opt/re/realesrgan-ncnn-vulkan', 'magick'])
    expect(deps.calls[1]).toContain('-crop')
    expect(deps.calls[1].at(-1)).toBe(join(edits, 'job1-crop.png'))
    expect(deps.calls[2]).toContain(join(edits, 'job1-crop.png'))
    expect(deps.calls[3][1]).toBe(join(edits, 'job1-big.png'))
    expect(result.enhanced).toBe('realesrgan')
  })

  test('without Real-ESRGAN (or when it fails) ImageMagick enlarges and sharpens instead, and says so', async () => {
    const missing = fakeDeps({ realesrgan: false })
    const result = await runEdit('/in/photo.jpg', parseSteps([{ op: 'enhance' }]), missing)
    expect(missing.calls.map(c => c[0])).toEqual(['magick', 'magick', 'magick'])
    expect(missing.calls[2]).toContain('400%')
    expect(result.enhanced).toBe('fallback')

    const failing = fakeDeps({ failing: 'realesrgan' })
    expect((await runEdit('/in/photo.jpg', parseSteps([{ op: 'enhance' }]), failing)).enhanced).toBe('fallback')
  })

  test('a failing ImageMagick run is an error without internal details', async () => {
    const deps = fakeDeps({ failing: 'magick' })
    await expect(runEdit('/in/photo.jpg', parseSteps([{ op: 'grayscale' }]), deps)).rejects.toThrow('Could not read the photo')
  })
})

describe('which photo', () => {
  test('only image files inside the inbox or the edits folder, no links out', () => {
    const photo = join(inbox, 'a.jpg')
    writeFileSync(photo, 'x')
    expect(resolvePhoto(photo, [inbox, edits])).toBe(photo)
    expect(() => resolvePhoto('/etc/passwd', [inbox, edits])).toThrow('Balaur')
    expect(() => resolvePhoto(join(inbox, '..', 'secret.jpg'), [inbox, edits])).toThrow('Balaur')
    writeFileSync(join(root, 'outside.jpg'), 'x')
    symlinkSync(join(root, 'outside.jpg'), join(inbox, 'link.jpg'))
    expect(() => resolvePhoto(join(inbox, 'link.jpg'), [inbox, edits])).toThrow('Balaur')
    writeFileSync(join(inbox, 'notes.txt'), 'x')
    expect(() => resolvePhoto(join(inbox, 'notes.txt'), [inbox, edits])).toThrow('Balaur')
    expect(() => resolvePhoto(42, [inbox, edits])).toThrow('Balaur')
  })

  test('the latest photo is the newest image in the inbox', () => {
    const old = join(inbox, 'old.jpg')
    const recent = join(inbox, 'recent.png')
    writeFileSync(old, 'x')
    writeFileSync(recent, 'x')
    utimesSync(old, new Date(1_000_000), new Date(1_000_000))
    // Clearly newer than photos other tests left in the inbox (Windows can give files written together the same time)
    const later = new Date(Date.now() + 60_000)
    utimesSync(recent, later, later)
    expect(latestPhoto(inbox)).toBe(recent)
    expect(latestPhoto(join(root, 'nothing-here'))).toBeUndefined()
  })

  test('edits older than the history period are removed', () => {
    const stale = join(edits, 'stale.jpg')
    const fresh = join(edits, 'fresh.jpg')
    writeFileSync(stale, 'x')
    writeFileSync(fresh, 'x')
    const now = Date.now()
    utimesSync(stale, new Date(now - 40 * 86_400_000), new Date(now - 40 * 86_400_000))
    pruneEdits(edits, now)
    expect(latestPhoto(edits)).toBe(fresh)
    expect(existsSync(stale)).toBe(false)
  })
})

describe('findMagick', () => {
  const on = (...found: string[]) => (cmd: string) => (found.includes(cmd) ? `/usr/bin/${cmd}` : null)

  test('ImageMagick 7: magick for edits, magick identify for the size', () => {
    expect(findMagick(undefined, on('magick', 'convert', 'identify'))).toEqual({ magick: 'magick', identify: ['magick', 'identify'] })
  })

  test('ImageMagick 6 (Ubuntu apt): convert and identify', () => {
    expect(findMagick(undefined, on('convert', 'identify'))).toEqual({ magick: 'convert', identify: ['identify'] })
  })

  test('MAGICK_BIN wins and is used as ImageMagick 7', () => {
    expect(findMagick(' /opt/im/magick ', on())).toEqual({ magick: '/opt/im/magick', identify: ['/opt/im/magick', 'identify'] })
  })

  test('nothing installed: magick, so the run fails with "Could not read the photo"', () => {
    expect(findMagick(undefined, on())).toEqual({ magick: 'magick', identify: ['magick', 'identify'] })
  })
})
