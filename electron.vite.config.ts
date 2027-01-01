import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { build, type Plugin } from 'vite'

const alias = { '@shared': resolve(__dirname, 'src/shared') }

/**
 * The phone remote is a page of its own (src/remote/), built into the one
 * file the app serves: resources/remote/index.html. Building it here, as the
 * app's own build starts, means `electron-vite build` and `electron-vite dev`
 * always leave that file in place. Once per run: while developing, rebuild it
 * after a change with `bun run build:remote` (the app reads the file afresh
 * for every phone, so reloading the phone is enough).
 */
function phoneRemote(): Plugin {
  let built: Promise<unknown> | null = null
  return {
    name: 'phone-remote',
    async buildStart() {
      built ??= build({ configFile: resolve(__dirname, 'vite.remote.config.ts'), logLevel: 'warn' })
      await built
    },
  }
}

export default defineConfig({
  main: { resolve: { alias }, plugins: [phoneRemote()] },
  preload: { resolve: { alias } },
  renderer: { resolve: { alias }, plugins: [react()] },
})
