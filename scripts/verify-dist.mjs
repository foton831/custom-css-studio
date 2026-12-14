import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'

export async function verify() {
  const read = path => readFile('dist/' + path, 'utf8')
  const manifest = JSON.parse(await read('manifest.json'))
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.minimum_chrome_version, '116')
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*'])
  assert.deepEqual(manifest.permissions, ['storage', 'scripting', 'sidePanel', 'activeTab'])
  assert(!manifest.host_permissions && !manifest.content_scripts && !manifest.externally_connectable)
  assert.equal(manifest.content_security_policy.extension_pages,
    "script-src 'self'; object-src 'none'; worker-src 'self'; connect-src 'self'; base-uri 'none';")
  assert.deepEqual(Object.keys(manifest.icons), ['16', '32', '48', '128'])
  for (const [size, path] of Object.entries(manifest.icons)) {
    const png = await readFile('dist/' + path)
    assert.equal(png.readUInt32BE(16), Number(size))
    assert.equal(png.readUInt32BE(20), Number(size))
  }
  const html = await read(manifest.side_panel.default_path)
  assert.doesNotMatch(html, /(?:src|href)=["'](?:https?:|\/\/)|<script(?![^>]*src=)|\son\w+=/i)
  for (const [, path] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert((await read(path)).length)
  assert((await read(manifest.background.service_worker)).length)
  assert.doesNotMatch(await read('content.js'), /(?:^|\n)\s*(?:import|export)\b|\bimport\s*\(/)
  const files = await readdir('dist/assets')
  assert(files.some(file => file.endsWith('.ttf')), 'Missing icon font')
  assert((await read('licenses/monaco-editor/ThirdPartyNotices.txt')).length)
  const entry = await read(html.match(/<script[^>]*src="([^"]+)"/)[1])
  for (const name of ['editor.worker', 'css.worker']) {
    const worker = files.find(file => file.startsWith(name + '-') && file.endsWith('.js'))
    assert(worker && entry.includes(worker) && (await read('assets/' + worker)).length, 'Missing ' + name)
  }
  for (const path of ['background.js', 'content.js', ...files.filter(f => f.endsWith('.js')).map(f => 'assets/' + f)]) {
    const code = await read(path)
    assert.doesNotMatch(code, /\beval\s*\(|\bnew Function\s*\(|\b(?:import|importScripts|Worker)\s*\(\s*["'`](?:https?:)?\/\/|https?:\/\/(?:localhost|127\.0\.0\.1):\d+/i, path)
  }
  console.log('Verified local MV3 bundle and ' + files.length + ' assets.')
}
