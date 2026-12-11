import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { photoFileName, photosRoot } from '../lib/photos.ts'

describe('photos sent to the server', () => {
  test('file name carries date, time and the cleaned caption', () => {
    const date = new Date(2026, 11, 11, 14, 5, 9)
    expect(photoFileName(date, 'Oak boards / garage!', '.jpg')).toBe('2026-12-11 140509 Oak boards garage.jpg')
    expect(photoFileName(date, undefined, '.png')).toBe('2026-12-11 140509.png')
  })

  test('folder comes from PHOTOS_DIR', () => {
    // resolve(): on Windows the same folder is D:\\srv\\photos\\glasses
    expect(photosRoot({ PHOTOS_DIR: '/srv/photos/glasses' })).toBe(resolve('/srv/photos/glasses'))
    expect(photosRoot({})).toContain('Balaur Photos')
  })
})
