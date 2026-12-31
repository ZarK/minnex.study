// A reading of a page image by a local vision model (Ollama). The model sees only the image:
// never another reading of the same page, so that two readings stay independent.

import { readFile } from 'node:fs/promises'

export const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'

const LANGUAGE_NOTES = {
  nob: 'The text is Norwegian printed about 1920, with the spelling of its time (for example "aa" where modern Norwegian writes "å", "blev", "efter", "sig", "mændene").',
  spa: 'The text is Spanish printed in the nineteenth or early twentieth century, with the spelling and accents of its time (for example "á" as a preposition, "fué", "dió").',
  ara: 'The text is Arabic printed about 1900. Write it in Arabic script, right to left, with the letters, hamzas and any vowel marks exactly as printed. A final yāʾ printed without dots is ى and one printed with two dots is ي: write each as printed. Do not add a hamza, vowel mark or dot that is not printed, and do not leave out one that is.',
  eng: 'The text is English printed before 1930, with the spelling of its time.',
}

export function transcriptionPrompt(language) {
  return [
    'Transcribe the printed text in this image exactly as printed, line by line.',
    LANGUAGE_NOTES[language] ?? '',
    'Rules: keep every word, letter, accent and punctuation mark as printed; keep the line breaks of the print, one printed line per output line; keep a hyphen at the end of a line where the print has one; do not correct, modernise, complete or translate anything; do not add comments, headings or formatting.',
    'Output only the transcribed text.',
  ].filter(Boolean).join('\n')
}

/** One reading of one image. Returns the text the model wrote and the time it took. */
export async function readImage(imagePath, { model, language, prompt = transcriptionPrompt(language), maxTokens = 3000, timeoutMs = 600000 }) {
  const image = (await readFile(imagePath)).toString('base64')
  const started = Date.now()
  const response = await fetch(`${OLLAMA_URL}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, prompt, images: [image], stream: false, think: false, keep_alive: '10m', options: { temperature: 0, seed: 1, num_predict: maxTokens, num_ctx: 8192 } }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`The vision model ${model} answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
  const body = await response.json()
  return { text: cleanModelText(body.response ?? ''), seconds: (Date.now() - started) / 1000, truncated: body.done_reason === 'length' }
}

/** Models sometimes wrap the text in a code fence; the fence is not part of the reading. */
export function cleanModelText(text) {
  return text.replace(/^\s*```[a-z]*\s*\n/u, '').replace(/\n```\s*$/u, '').replace(/\r\n/gu, '\n').trim()
}
