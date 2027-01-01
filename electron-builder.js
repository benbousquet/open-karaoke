// How the app is packaged into installers. Run with `bun run dist`.
//
// The display name is set here and NOT as `productName` in package.json on
// purpose: Electron names the settings folder after package.json, and the app
// keeps its settings in the folder named after its first name, `utabako`.

// A signing certificate arrives through these variables (see "Releasing" in
// the README). Without one the Mac app is signed "ad-hoc": no identity, but a
// whole and valid seal. Left unsigned instead, a downloaded copy is reported
// by macOS as damaged, with no way to open it.
const hasMacCertificate = Boolean(process.env.CSC_LINK || process.env.CSC_NAME)

const fs = require('node:fs')
const path = require('node:path')

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.benbousquet.songstar',
  productName: 'Open Karaoke',
  artifactName: 'Open-Karaoke-${version}-${os}-${arch}.${ext}',

  directories: { output: 'dist', buildResources: 'build' },

  // Only the built app goes in the archive. The libraries the main process
  // loads at run time are added automatically; the ones excluded below are
  // already compiled into the window's own bundle, so shipping them again
  // would only add weight.
  files: ['out/**', 'package.json', '!node_modules/{react,react-dom,scheduler,three}/**'],

  // Real files beside the archive: `uv` and Python cannot read inside an asar.
  // The first two keep the path they have in the project (see `bundled()` in
  // src/main/index.ts). The third is `uv` itself, the program that runs the
  // song processor: each installer carries the copy made for its own system
  // and processor, so nobody has to install it. `beforePack` below fetches it.
  extraResources: [
    { from: 'pipeline', to: 'pipeline', filter: ['pyproject.toml', 'uv.lock', 'utabako_pipeline/**/*.py'] },
    { from: 'resources/remote', to: 'resources/remote' },
    { from: 'vendor/uv/${os}-${arch}', to: 'bin', filter: ['uv', 'uv.exe'] },
  ],

  // Runs once for each app that is packed (twice on a Mac: Apple silicon and Intel).
  beforePack: async (context) => {
    const { Arch } = require('electron-builder')
    const { fetchUv } = await import('./scripts/fetch-uv.mjs')
    await fetchUv(context.electronPlatformName, Arch[context.arch])
  },

  // A missing folder above is skipped without a word, and the app would then
  // ship unable to make songs. So look, and stop the build if `uv` is not there.
  afterPack: async (context) => {
    const mac = context.electronPlatformName === 'darwin'
    const resources = mac ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources') : path.join(context.appOutDir, 'resources')
    const uv = path.join(resources, 'bin', context.electronPlatformName === 'win32' ? 'uv.exe' : 'uv')
    if (!fs.existsSync(uv)) throw new Error(`uv was not packed into the app: ${uv} is missing.`)
  },

  // Nothing here is compiled for a particular machine, so there is nothing to rebuild.
  npmRebuild: false,

  // Where the app looks for newer versions of itself, and where the update
  // descriptions (latest*.yml) say the installers are.
  publish: { provider: 'github', owner: 'benbousquet', repo: 'open-karaoke' },

  mac: {
    category: 'public.app-category.music',
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] }, // the form the updater installs from
    ],
    ...(hasMacCertificate ? {} : { identity: '-' }),
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    extendInfo: {
      NSMicrophoneUsageDescription: 'Open Karaoke listens to your singing to score it, and can record your voice so you can play it back. Recordings are kept on this computer only and are never sent anywhere; recording can be switched off in Settings.',
    },
  },

  win: { target: [{ target: 'nsis', arch: ['x64'] }] },

  linux: {
    executableName: 'open-karaoke',
    category: 'AudioVideo',
    synopsis: 'Home karaoke with scoring',
    maintainer: 'Open Karaoke <benbousquet@users.noreply.github.com>',
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
    ],
  },
}
