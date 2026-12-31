// The opening splash moves on real signals and says what failed, over a small stand-in document.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { advanceSplash, dismissSplash, failSplash, openLibrary } from '../src/splash.ts'

function standInPage() {
  const properties = new Map()
  const status = { textContent: 'Opening your library', attributes: new Map(), setAttribute(name, value) { this.attributes.set(name, value) } }
  const retry = { hidden: true, listeners: [], addEventListener(name, listener) { this.listeners.push(name) }, focus() { page.focused = 'retry' } }
  const splash = {
    dataset: {},
    removed: false,
    style: { setProperty: (name, value) => properties.set(name, value) },
    querySelector: (selector) => (selector.includes('status') ? status : retry),
    remove() { this.removed = true },
  }
  const main = { focus: () => { page.focused = 'main' } }
  const page = { properties, status, retry, splash, focused: null }
  globalThis.document = {
    getElementById: (id) => (id === 'study-splash' && !splash.removed ? splash : null),
    querySelector: (selector) => (selector === 'main' ? main : null),
  }
  return page
}

const answers = (health, resources) => async (path) => {
  const answer = path === '/health' ? health : resources
  if (answer instanceof Error) throw answer
  return { ok: answer < 400, status: answer }
}

test('the waypoint moves only as each step answers', async () => {
  const page = standInPage()
  assert.equal(await openLibrary(answers(200, 200)), true)
  assert.equal(page.properties.get('--splash-progress'), String(2 / 3))
  advanceSplash(3)
  assert.equal(page.properties.get('--splash-progress'), '1')
})

test('a server that does not answer says so, and offers to try again', async () => {
  const page = standInPage()
  assert.equal(await openLibrary(answers(new Error('refused'), 200)), false)
  assert.equal(page.splash.dataset.state, 'failed')
  assert.match(page.status.textContent, /Couldn't reach Minnex Study/u)
  assert.equal(page.status.attributes.get('role'), 'alert')
  assert.equal(page.retry.hidden, false)
  assert.equal(page.focused, 'retry')
})

test('a library that cannot be read offers to try again or restart', async () => {
  const page = standInPage()
  assert.equal(await openLibrary(answers(200, 500)), false)
  assert.match(page.status.textContent, /Couldn't open your library\. Try again or restart\./u)
})

test('not being signed in is no failure of the library', async () => {
  standInPage()
  assert.equal(await openLibrary(answers(200, 401)), true)
})

test('the workspace takes the keyboard when the splash goes, and a second call does nothing', () => {
  const page = standInPage()
  dismissSplash()
  assert.equal(page.splash.removed, true)
  assert.equal(page.focused, 'main')
  failSplash('too late')
  assert.equal(page.splash.dataset.state, undefined)
})

test('a request that never answers ends in a message, not in waiting', async () => {
  const page = standInPage()
  const hanging = async (path, options) => {
    assert.ok(options.signal, `${path} has a time limit`)
    throw new DOMException('timed out', 'TimeoutError')
  }
  assert.equal(await openLibrary(hanging), false)
  assert.equal(page.splash.dataset.state, 'failed')
})

test('the page holds the splash markup, so it shows before any script runs', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.ok(html.indexOf('id="study-splash"') < html.indexOf('id="root"'))
  assert.match(html, /The world, remembered\./u)
  assert.match(html, /prefers-reduced-motion: reduce/u)
  assert.doesNotMatch(html, /<script>/u, 'the shipped page allows no inline script')
})
