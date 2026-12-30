/**
 * Photo editing on the server (lib/photo-edit.ts): which steps are allowed, and the exact ImageMagick /
 * Real-ESRGAN arguments they become. Runs with `bun test` – no ImageMagick needed.
 */

import { join } from 'path'
import { describe, expect, test } from 'bun:test'
import { magickCommand, orientedSize, parseSteps, planEdit, realesrganCommand } from '../lib/photo-edit.ts'

const SIZE = { width: 1000, height: 800 }

describe('checking the steps', () => {
  test('keeps the known steps with values in range', () => {
    expect(parseSteps([
      { op: 'crop', x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      { op: 'enhance' },
      { op: 'brightness', amount: 20 },
      { op: 'label', text: 'Exit sign – 2nd floor', position: 'bottom' },
      { op: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.2, color: 'red' },
    ])).toHaveLength(5)
  })

  test('refuses unknown steps, values out of range and too many steps', () => {
    expect(() => parseSteps([{ op: 'delete_file' }])).toThrow('Unknown step')
    expect(() => parseSteps([{ op: 'brightness', amount: 80 }])).toThrow('brightness')
    expect(() => parseSteps([{ op: 'crop', x: 0.6, y: 0, w: 0.5, h: 0.5 }])).toThrow('crop')
    expect(() => parseSteps([{ op: 'crop', x: 0, y: 0, w: 0, h: 0.5 }])).toThrow('crop')
    expect(() => parseSteps([{ op: 'rotate', degrees: 45 }])).toThrow('rotate')
    expect(() => parseSteps([{ op: 'box', x: 0, y: 0, w: 0.5, h: 0.5, color: 'url(evil)' }])).toThrow('box')
    expect(() => parseSteps([{ op: 'resize', max_px: 99_999 }])).toThrow('resize')
    expect(() => parseSteps(Array.from({ length: 11 }, () => ({ op: 'grayscale' })))).toThrow('At most')
    expect(() => parseSteps([])).toThrow('At least one')
    expect(() => parseSteps('crop')).toThrow('At least one')
  })

  test('a label cannot reach files or ImageMagick escapes', () => {
    expect(() => parseSteps([{ op: 'label', text: '@/etc/passwd', position: 'top' }])).toThrow('label')
    expect(() => parseSteps([{ op: 'label', text: '%[pixel:p{0,0}]', position: 'top' }])).toThrow('label')
    expect(() => parseSteps([{ op: 'label', text: 'x'.repeat(61), position: 'top' }])).toThrow('label')
    expect(() => parseSteps([{ op: 'label', text: 'Hi', position: 'middle' }])).toThrow('label')
  })
})

describe('turning steps into commands', () => {
  test('without enhance everything is one ImageMagick pass, in order, positions in pixels of the image at that point', () => {
    const plan = planEdit(parseSteps([
      { op: 'crop', x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      { op: 'box', x: 0.1, y: 0.1, w: 0.5, h: 0.5, color: 'red' },
      { op: 'grayscale' },
    ]), SIZE)
    expect(plan.enhance).toBe(false)
    expect(plan.cropOps).toEqual([])
    expect(plan.finishOps.slice(0, 3)).toEqual(['-crop', '500x400+250+200', '+repage'])
    // The box is placed on the cropped 500×400 image
    expect(plan.finishOps).toContain('rectangle 50,40 300,240')
    expect(plan.finishOps.slice(-2)).toEqual(['-colorspace', 'Gray'])
  })

  test('with enhance: crops run first, then Real-ESRGAN (4×), then the other steps on the bigger image', () => {
    const plan = planEdit(parseSteps([
      { op: 'brightness', amount: 10 },
      { op: 'enhance' },
      { op: 'crop', x: 0, y: 0, w: 0.5, h: 0.5 },
      { op: 'blur_area', x: 0, y: 0, w: 0.5, h: 0.5 },
    ]), SIZE)
    expect(plan.enhance).toBe(true)
    expect(plan.cropOps).toEqual(['-crop', '500x400+0+0', '+repage'])
    expect(plan.finishOps.slice(0, 2)).toEqual(['-brightness-contrast', '10x0'])
    // 500×400 cropped, ×4 = 2000×1600; the blur covers its top-left quarter
    expect(plan.finishOps).toContain('1000x800+0+0')
    expect(plan.outputSize).toEqual({ width: 2000, height: 1600 })
  })

  test('rotate by 90 swaps width and height; resize keeps the aspect ratio', () => {
    const rotated = planEdit(parseSteps([{ op: 'rotate', degrees: 90 }, { op: 'resize', max_px: 400 }]), SIZE)
    expect(rotated.finishOps).toEqual(['-rotate', '90', '-resize', '400x400>'])
    expect(rotated.outputSize).toEqual({ width: 320, height: 400 })
  })

  test('a label sits at the top or bottom and resets the gravity after', () => {
    const { finishOps } = planEdit(parseSteps([{ op: 'label', text: 'Sprint plan', position: 'top' }]), SIZE)
    expect(finishOps).toContain('North')
    expect(finishOps).toContain('Sprint plan')
    expect(finishOps.slice(-2)).toEqual(['-gravity', 'NorthWest'])
  })

  test('the photo orientation from the camera counts', () => {
    expect(orientedSize(1000, 800, 'RightTop')).toEqual({ width: 800, height: 1000 })
    expect(orientedSize(1000, 800, 'TopLeft')).toEqual(SIZE)
    expect(orientedSize(1000, 800, 'Undefined')).toEqual(SIZE)
  })

  test('the program calls are argument lists with the files where they belong', () => {
    expect(magickCommand('magick', '/in/a.jpg', ['-colorspace', 'Gray'], '/out/b.jpg'))
      .toEqual(['magick', '/in/a.jpg', '-auto-orient', '-colorspace', 'Gray', '-quality', '88', '/out/b.jpg'])
    expect(realesrganCommand('/home/u/realesrgan/realesrgan-ncnn-vulkan', '/t/in.png', '/t/out.png')).toEqual([
      '/home/u/realesrgan/realesrgan-ncnn-vulkan', '-i', '/t/in.png', '-o', '/t/out.png',
      '-n', 'realesrgan-x4plus', '-s', '4', '-g', '0', '-m', join('/home/u/realesrgan', 'models'), // the OS's own separator
    ])
  })
})
