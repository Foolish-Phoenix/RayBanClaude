// Stands in for scripts/book-words.py: answers each request with the WAV's byte count as one word, or misbehaves on
// request. FAKE_EAR=slow never answers; FAKE_EAR=dead exits at once; FAKE_EAR=error answers with an error.
import { statSync } from 'fs'

const mode = process.env.FAKE_EAR ?? ''
if (mode === 'dead') process.exit(1)
console.log(JSON.stringify({ ready: true }))
const decoder = new TextDecoder()
const reader = Bun.stdin.stream().getReader()
const answer = (line: string): void => {
  const req = JSON.parse(line) as { id: number, wav: string }
  if (mode === 'slow') return
  if (mode === 'error') return console.log(JSON.stringify({ id: req.id, error: 'RuntimeError' }))
  console.log(JSON.stringify({ id: req.id, words: [{ word: `bytes${statSync(req.wav).size}`, start: 0.5, end: 1 }] }))
}
const pump = async (rest: string): Promise<void> => {
  const { value, done } = await reader.read()
  if (done) return
  const lines = (rest + decoder.decode(value)).split('\n')
  lines.slice(0, -1).filter(Boolean).forEach(answer)
  return pump(lines[lines.length - 1] ?? '')
}
await pump('')
