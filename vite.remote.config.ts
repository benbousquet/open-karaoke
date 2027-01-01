/**
 * Builds the phone remote (src/remote/) into ONE file: resources/remote/index.html.
 *
 * The app's own server reads that file, writes the words of every language
 * into it and serves it at /r/<token> (see `assembleRemote()` in
 * src/shared/remotePage.ts). The cloud relay (cloud/) bundles the same file
 * and serves it from its own address, which carries only the page, its API
 * and song covers, under a policy that allows scripts and styles written in
 * the page and nothing fetched. So the page may not ask for anything else:
 * its script and styles are written into the document itself.
 *
 * Run by `electron-vite build` and `electron-vite dev` (see
 * electron.vite.config.ts), or on its own with `bun run build:remote`.
 */
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { inlineIntoPage } from './src/remote/build/onePage'

/** Writes every built script and stylesheet into the page, and drops the separate files. */
function oneFile(): Plugin {
  return {
    name: 'remote-one-file',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const pages = Object.values(bundle).filter((file) => file.type === 'asset' && file.fileName.endsWith('.html'))
      for (const page of pages) {
        if (page.type !== 'asset') continue
        let html = String(page.source)
        for (const [key, file] of Object.entries(bundle)) {
          if (file === page) continue
          const before = html
          if (file.type === 'chunk') html = inlineIntoPage(html, file.fileName, 'script', file.code)
          else if (file.fileName.endsWith('.css')) html = inlineIntoPage(html, file.fileName, 'style', String(file.source))
          // Anything the page still asks for by name would be a request the relay does not carry.
          if (html === before) this.error(`The phone remote must be one file, but "${file.fileName}" could not be written into the page.`)
          delete bundle[key]
        }
        page.source = html
      }
    },
  }
}

export default defineConfig({
  root: resolve(__dirname, 'src/remote'),
  // Relative, so nothing in the page depends on the address it is served from.
  base: './',
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
  plugins: [react(), oneFile()],
  // The page is served by the app, never from a folder of static files.
  publicDir: false,
  build: {
    outDir: resolve(__dirname, 'resources/remote'),
    emptyOutDir: true,
    // Phones a few years old open this page: Safari 15 and the Chrome of the same time.
    target: ['es2020', 'safari15', 'chrome100'],
    cssCodeSplit: false,
    // No helper that fetches the page's own parts ahead of time: there are no parts.
    modulePreload: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    reportCompressedSize: false,
  },
})
