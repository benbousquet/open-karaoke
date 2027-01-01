// Fetches `uv`, the program that runs the song processor, so every installer
// can carry its own copy and nobody has to install it.
//
//   node scripts/fetch-uv.mjs                 this computer's system and processor
//   node scripts/fetch-uv.mjs darwin x64      another one (to build for it)
//
// electron-builder calls this by itself before it packs each app (see
// `beforePack` in electron-builder.js), so there is normally no need to.
//
// The version and the checksum of each download are written down here. A file
// that does not match its checksum is refused, so what ships is exactly what
// was tried. To move to a newer uv, change VERSION and copy the four sha256
// values from https://github.com/astral-sh/uv/releases (each download has a
// `.sha256` file beside it), then run `bun run dist:dir && bun run smoke`.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const VERSION = '0.14.0'

/** One entry per installer we build. `folder` is electron-builder's `${os}-${arch}`. */
export const BUILDS = {
  'darwin-arm64': { folder: 'mac-arm64', archive: 'uv-aarch64-apple-darwin.tar.gz', sha256: '9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1' },
  'darwin-x64': { folder: 'mac-x64', archive: 'uv-x86_64-apple-darwin.tar.gz', sha256: '07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45' },
  'win32-x64': { folder: 'win-x64', archive: 'uv-x86_64-pc-windows-msvc.zip', sha256: '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f' },
  'linux-x64': { folder: 'linux-x64', archive: 'uv-x86_64-unknown-linux-gnu.tar.gz', sha256: '5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9' },
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Where the fetched copies are kept (not in git); electron-builder.js copies from here. */
export const VENDOR = path.join(root, 'vendor', 'uv')

/**
 * Makes sure `vendor/uv/<os>-<arch>/uv` (`uv.exe` for Windows) is the pinned
 * version, downloading it if it is not there yet. Returns the file's path.
 */
export async function fetchUv(platform = process.platform, arch = process.arch) {
  const build = BUILDS[`${platform}-${arch}`]
  if (!build) throw new Error(`No uv download is written down for ${platform} ${arch}. Add one to BUILDS in scripts/fetch-uv.mjs.`)

  const program = platform === 'win32' ? 'uv.exe' : 'uv'
  const folder = path.join(VENDOR, build.folder)
  const file = path.join(folder, program)
  const stamp = path.join(folder, 'fetched.txt')
  const wanted = `uv ${VERSION} ${build.sha256}\n`
  if (fs.existsSync(file) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === wanted) return file

  const url = `https://github.com/astral-sh/uv/releases/download/${VERSION}/${build.archive}`
  console.log(`  • fetching uv ${VERSION} for ${build.folder}`)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not download ${url}: ${response.status} ${response.statusText}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== build.sha256) throw new Error(`${build.archive} is not the file that was expected.\n  expected sha256 ${build.sha256}\n  received sha256 ${sha256}`)

  // Unpacked in a folder of its own, and only the one program is taken out of it.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'open-karaoke-uv-'))
  try {
    const archive = path.join(work, build.archive)
    fs.writeFileSync(archive, bytes)
    const unpacked = path.join(work, 'unpacked')
    fs.mkdirSync(unpacked)
    // The .tar.gz files hold a folder named after themselves; the .zip holds the programs directly.
    const inside = build.archive.endsWith('.zip') ? program : `${build.archive.replace(/\.tar\.gz$/, '')}/${program}`
    // Windows' own tar reads .zip files; the `tar` that Git puts first on PATH does not.
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
    execFileSync(tar, ['-xf', archive, '-C', unpacked, inside], { stdio: ['ignore', 'ignore', 'inherit'] })
    fs.mkdirSync(folder, { recursive: true })
    fs.copyFileSync(path.join(unpacked, ...inside.split('/')), file)
    fs.chmodSync(file, 0o755)
    fs.writeFileSync(stamp, wanted)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
  return file
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [platform, arch] = process.argv.slice(2)
  console.log(await fetchUv(platform, arch))
}
