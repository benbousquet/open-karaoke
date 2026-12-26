import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// Mistakes in how the app is packaged only show once it is installed on
// someone's computer. These check the settings that have a reason behind them.
const root = path.resolve(__dirname, '../..')
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8')
const packageJson = JSON.parse(read('package.json')) as Record<string, unknown> & { dependencies: Record<string, string>; scripts: Record<string, string> }

type Config = {
  appId: string
  productName: string
  files: string[]
  extraResources: Array<{ from: string; to: string; filter?: string[] }>
  publish: { provider: string; owner: string; repo: string }
  mac: { identity?: string; extendInfo: Record<string, string>; target: Array<{ target: string; arch: string[] }> }
}
function loadConfig(env: Record<string, string | undefined> = {}): Config {
  const saved = { CSC_LINK: process.env.CSC_LINK, CSC_NAME: process.env.CSC_NAME }
  delete process.env.CSC_LINK
  delete process.env.CSC_NAME
  for (const [key, value] of Object.entries(env)) if (value !== undefined) process.env[key] = value
  try {
    const require = createRequire(__filename)
    const file = path.join(root, 'electron-builder.js')
    delete require.cache[require.resolve(file)]
    return require(file) as Config
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

describe('packaging', () => {
  afterEach(() => {
    delete process.env.CSC_LINK
    delete process.env.CSC_NAME
  })

  it('keeps the settings folder where it has always been', () => {
    // Electron names the settings folder after `productName` if there is one,
    // else `name`. Adding a productName here would move everyone's scores and
    // settings out from under them. The display name belongs in electron-builder.js.
    expect(packageJson.productName).toBeUndefined()
    expect(packageJson.name).toBe('utabako')
    expect(loadConfig().productName).toBe('Songverse')
    // The identity outlives the name: Windows finds the copy to upgrade by it, and macOS ties the microphone permission to it.
    expect(loadConfig().appId).toBe('com.benbousquet.songstar')
  })

  it('has a version a release can be made from', () => {
    // CI releases whatever version is written here, the first time it sees it.
    // The packager and the updater both need the full three-part form.
    expect(packageJson.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/)
  })

  it('starts from the file the build writes', () => {
    expect(packageJson.main).toBe('./out/main/index.js')
    expect(loadConfig().files).toContain('out/**')
  })

  it('ships the song processor and the phone remote as real files, at the paths the app looks for', () => {
    const resources = loadConfig().extraResources
    const pipeline = resources.find((entry) => entry.from === 'pipeline')
    expect(pipeline?.to).toBe('pipeline')
    // What `uv` needs to set the processor up, and nothing from a developer's machine (.venv is 1 GB).
    expect(pipeline?.filter).toEqual(['pyproject.toml', 'uv.lock', 'utabako_pipeline/**/*.py'])
    expect(resources.find((entry) => entry.from === 'resources/remote')?.to).toBe('resources/remote')

    const main = read('src/main/index.ts')
    expect(main).toContain("bundled('pipeline')")
    expect(main).toContain("bundled('resources', 'remote', 'index.html')")
    expect(main).not.toMatch(/path\.join\(app\.getAppPath\(\), '(pipeline|resources)/)
  })

  it('includes what the main process loads at run time', () => {
    // These are not compiled into the app's code, so they must stay "dependencies".
    for (const name of ['electron-updater', 'node-stream-zip', 'qrcode']) expect(packageJson.dependencies[name]).toBeDefined()
    const excluded = loadConfig().files.filter((pattern) => pattern.startsWith('!')).join(' ')
    for (const name of ['electron-updater', 'node-stream-zip', 'qrcode']) expect(excluded).not.toContain(name)
  })

  it('looks for updates in the same place the releases are published', () => {
    const { publish } = loadConfig()
    expect(publish).toEqual({ provider: 'github', owner: 'benbousquet', repo: 'song-star' })
    expect(read('src/main/updater.ts')).toContain(`https://github.com/${publish.owner}/${publish.repo}/releases/latest`)
    expect(packageJson.repository).toBe(`github:${publish.owner}/${publish.repo}`)
  })

  it('gives the Mac app a whole seal when there is no certificate, and uses the certificate when there is', () => {
    // Without either, a downloaded copy is reported as damaged and cannot be opened at all.
    expect(loadConfig().mac.identity).toBe('-')
    expect(loadConfig({ CSC_LINK: 'base64-certificate' }).mac.identity).toBeUndefined()
    expect(loadConfig({ CSC_NAME: 'Developer ID Application: Someone' }).mac.identity).toBeUndefined()
  })

  it('says why it wants the microphone, which macOS requires before it will ask', () => {
    expect(loadConfig().mac.extendInfo.NSMicrophoneUsageDescription).toMatch(/singing/)
    expect(read('build/entitlements.mac.plist')).toContain('com.apple.security.device.audio-input')
  })

  it('builds a zip for the Mac, which is what the updater installs from', () => {
    const targets = loadConfig().mac.target
    expect(targets.find((entry) => entry.target === 'zip')?.arch).toEqual(['arm64', 'x64'])
    expect(targets.find((entry) => entry.target === 'dmg')?.arch).toEqual(['arm64', 'x64'])
  })

  it('finds the song processor’s ffmpeg in the same folder the processor puts it', () => {
    // Two programs in two languages have to agree on this. Each names the folders literally.
    const app = read('src/main/keyshift.ts')
    const processor = read('pipeline/utabako_pipeline/download.py')
    expect(app).toMatch(/'Library', 'Caches', 'Utabako', 'bin', 'ffmpeg'/)
    expect(processor).toMatch(/"Library" \/ "Caches" \/ "Utabako" \/ "bin"/)
    expect(app).toMatch(/LOCALAPPDATA.*'Utabako', 'bin', 'ffmpeg\.exe'/s)
    expect(processor).toMatch(/LOCALAPPDATA.*"Utabako" \/ "bin"/s)
    expect(app).toMatch(/XDG_CACHE_HOME.*'utabako', 'bin', 'ffmpeg'/s)
    expect(processor).toMatch(/XDG_CACHE_HOME.*"utabako" \/ "bin"/s)
  })
})
