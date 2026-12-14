import { watch } from 'node:fs'
import { mkdir, copyFile } from 'node:fs/promises'
import process from 'node:process'
import { build as vite } from 'vite'
import { build } from 'esbuild'
import { verify } from './verify-dist.mjs'

async function rebuild() {
  await vite()
  await Promise.all(['content', 'background'].map(entry => build({
    entryPoints: ['src/' + entry + '/index.ts'],
    bundle: true, target: 'chrome116', platform: 'browser',
    format: entry === 'content' ? 'iife' : 'esm', outfile: 'dist/' + entry + '.js',
  })))
  for (const [pkg, files] of Object.entries({
    'monaco-editor': ['LICENSE', 'ThirdPartyNotices.txt'], dompurify: ['LICENSE', 'LICENSE-MPL'],
    marked: ['LICENSE.md'], '@vscode/diff': ['LICENSE'],
  })) {
    const dir = 'dist/licenses/' + pkg + '/'
    await mkdir(dir, { recursive: true })
    for (const file of files) await copyFile('node_modules/' + pkg + '/' + file, dir + file)
  }
  await verify()
}
await rebuild()
if (process.argv.includes('--watch')) {
  let timer
  let next = Promise.resolve()
  for (const path of ['src', 'public', 'sidepanel.html', 'vite.config.ts']) {
    watch(path, { recursive: true }, () => {
      clearTimeout(timer)
      timer = setTimeout(() => { next = next.then(rebuild).catch(console.error) }, 200)
    })
  }
}
