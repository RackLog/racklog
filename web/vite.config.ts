import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/** Every file below `dir`, as paths relative to it. */
function filesIn(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesIn(path, base) : [relative(base, path).split(sep).join('/')]
  })
}

/**
 * Lists the files of the build in precache.json and stamps the service
 * worker with a hash of that list. The worker stores the files on install,
 * so the whole app works without a connection, and the stamp makes browsers
 * install the worker again after every new build.
 */
function precacheList(): Plugin {
  let outDir = 'dist'
  return {
    name: 'racklog-precache',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const skipped = ['sw.js', 'precache.json']
      // The QR writer's WebAssembly (about 670 KB) is only needed to show a
      // sign-off link, which needs a connection anyway; it loads on demand.
      const onDemand = (file: string) => /(^|\/)zxing_writer[^/]*\.wasm$/.test(file)
      const files = filesIn(outDir)
        .filter((file) => !skipped.includes(file) && !file.endsWith('.map') && !onDemand(file))
        .map((file) => (file === 'index.html' ? '/' : `/${file}`))
        .sort()
      // index.html has no hash in its name, so its content goes into the stamp.
      const build = createHash('sha256')
        .update(files.join('\n'))
        .update(readFileSync(join(outDir, 'index.html')))
        .digest('hex')
        .slice(0, 16)

      writeFileSync(join(outDir, 'precache.json'), JSON.stringify({ build, files }))
      const worker = join(outDir, 'sw.js')
      writeFileSync(worker, readFileSync(worker, 'utf8').replace('__BUILD__', build))
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), precacheList()],
    server: {
      // The dev server forwards API calls to the Go backend, so the browser
      // sees one origin and the refresh-token cookie works as in production.
      proxy: {
        '/api': env.RACKLOG_API_URL || 'http://localhost:8080',
      },
    },
  }
})
