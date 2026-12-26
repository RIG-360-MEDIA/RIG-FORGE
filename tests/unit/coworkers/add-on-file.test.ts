// The add-on a person downloads: complete, made for this Forge only, and the same bytes for the same version.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import JSZip from 'jszip'

import { addOnFile } from '../../../lib/coworkers/add-on-file'

const HERE = ['https://forge.example', 'https://forge.example', 'https://desk.example', 'not an address']

test('it holds every part Chrome needs, with this Forge\'s addresses and nothing of the coworker\'s own browser', async () => {
  const zip = await JSZip.loadAsync((await addOnFile(HERE))!)
  const names = Object.keys(zip.files).sort()
  assert.deepEqual(names, readdirSync('coworkers/extension').filter((n) => n !== 'own.js').sort())
  assert.equal(await zip.file('config.js')!.async('string'), 'export const FORGE_HOSTS = ["forge.example","desk.example"]\n')
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as { background: { service_worker: string }; action: { default_popup: string } }
  for (const name of [manifest.background.service_worker, manifest.action.default_popup]) assert.ok(names.includes(name), name)
  // Whatever a part asks for is in the file too: a missing one would stop the whole add-on.
  for (const name of names.filter((n) => /\.(js|html)$/.test(n))) {
    const text = await zip.file(name)!.async('string')
    for (const m of text.matchAll(/(?:from |import |import\(|src=|importScripts\()['"]\.?\/?([\w-]+\.js)['"]/g)) assert.ok(names.includes(m[1]!), `${name} asks for ${m[1]}`)
  }
})

test('without an address there is no file; the same version is the same bytes', async () => {
  assert.equal(await addOnFile([]), null)
  assert.equal(await addOnFile(['nonsense']), null)
  assert.deepEqual(await addOnFile(HERE), await addOnFile(HERE))
  assert.ok(readFileSync('coworkers/extension/config.js', 'utf8').includes('FORGE_HOSTS = []'), 'the code itself names no place')
})
