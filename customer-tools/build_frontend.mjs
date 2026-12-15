// Developer-side build only; never run this as a customer installer.
import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend')
const output = process.argv[2]
if (!output || !path.isAbsolute(output) || fs.existsSync(output)) {
  throw new Error('Specify a new absolute output directory; existing files are preserved.')
}
// Clear only this child process's browser-exposed variables. Never change .env.
for (const key of Object.keys(process.env)) {
  if (key.startsWith('VITE_')) delete process.env[key]
}
const require = createRequire(path.join(root, 'package.json'))
const viteEntry = path.join(path.dirname(require.resolve('vite/package.json')), 'dist/node/index.js')
const { build } = await import(pathToFileURL(viteEntry).href)
await build({
  root,
  envDir: false,
  build: { outDir: output, emptyOutDir: false, sourcemap: false },
})
