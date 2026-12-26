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

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.benbousquet.songstar',
  productName: 'Songverse',
  artifactName: 'Songverse-${version}-${os}-${arch}.${ext}',

  directories: { output: 'dist', buildResources: 'build' },

  // Only the built app goes in the archive. The libraries the main process
  // loads at run time are added automatically; the ones excluded below are
  // already compiled into the window's own bundle, so shipping them again
  // would only add weight.
  files: ['out/**', 'package.json', '!node_modules/{react,react-dom,scheduler,three}/**'],

  // Real files beside the archive: `uv` and Python cannot read inside an asar.
  // Both keep the path they have in the project (see `bundled()` in src/main/index.ts).
  extraResources: [
    { from: 'pipeline', to: 'pipeline', filter: ['pyproject.toml', 'uv.lock', 'utabako_pipeline/**/*.py'] },
    { from: 'resources/remote', to: 'resources/remote' },
  ],

  // Nothing here is compiled for a particular machine, so there is nothing to rebuild.
  npmRebuild: false,

  // Where the app looks for newer versions of itself, and where the update
  // descriptions (latest*.yml) say the installers are.
  publish: { provider: 'github', owner: 'benbousquet', repo: 'song-star' },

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
      NSMicrophoneUsageDescription: 'Songverse listens to your singing to score it. Nothing is recorded or sent anywhere.',
    },
  },

  win: { target: [{ target: 'nsis', arch: ['x64'] }] },

  linux: {
    executableName: 'songverse',
    category: 'AudioVideo',
    synopsis: 'Home karaoke with scoring',
    maintainer: 'Songverse <benbousquet@users.noreply.github.com>',
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
    ],
  },
}
