import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { app, net } from 'electron'

/**
 * Installing an update on a Mac whose copy of the app is not signed.
 *
 * macOS has an updater built in, but it only accepts an app signed with an
 * Apple Developer ID. Until the builds are signed, this does the same job by
 * hand, in three steps:
 *
 * 1. `prepare` downloads the new version from the release, checks it against
 *    the checksum the release publishes, unpacks it beside the running app
 *    and checks that what came out is a whole copy of this app.
 * 2. Nothing else happens until the person says so.
 * 3. `install` hands over to a small script that waits for the app to close,
 *    puts the new copy where the old one was, and (if asked) starts it.
 *
 * The check in step 1 proves the download is the file the release describes.
 * It cannot prove who made the release: only signing does that. The trust is
 * the same as downloading the file from the releases page by hand.
 */

const run = promisify(execFile)
const BUNDLE_ID = 'com.benbousquet.songstar'
const DOWNLOADS = 'https://github.com/benbousquet/open-karaoke/releases/download'

/** One file of a release, as the release's own description lists it. */
export interface UpdateFile {
  url: string
  sha512: string
  size?: number
}

/** The app this copy is running from (`…/Open Karaoke.app`), or null if it is not running from one. */
export function runningBundle(exe: string = app.getPath('exe')): string | null {
  const bundle = path.resolve(exe, '..', '..', '..')
  return bundle.endsWith('.app') ? bundle : null
}

/** Whether the app can be swapped for another where it stands. */
export function canReplace(bundle: string | null): boolean {
  if (!bundle) return false
  // Opened straight from the Downloads folder, macOS runs a hidden read-only
  // copy; opened from the disk image, the image is read-only. Neither can be replaced.
  if (bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) return false
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK)
    fs.accessSync(bundle, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Delete a folder and everything in it.
 *
 * Not with `fs.rm`: inside Electron, `fs` shows an `app.asar` file as a folder
 * of the files packed in it, so deleting a copy of the app fails half-way, on
 * the archive, and leaves the wreck behind. One leftover staged update then
 * blocked every later update, which fell back to the download page.
 */
async function clear(folder: string): Promise<void> {
  await run('/bin/rm', ['-rf', folder])
}

/** The file to install on this Mac: the zip built for its kind of processor. */
export function pickZip(files: UpdateFile[], arch: string = process.arch): UpdateFile | undefined {
  // A plain file name and nothing else: this becomes part of a path and of an address.
  return files.find((file) => /^[\w.-]+$/.test(file.url) && file.url.endsWith(`-mac-${arch}.zip`))
}

/** Download `url` to `target`, and refuse it unless it is exactly the file the release describes. */
export async function download(url: string, target: string, expected: UpdateFile, onProgress: (share: number) => void): Promise<void> {
  const response = await net.fetch(url)
  if (!response.ok || !response.body) throw new Error(`The download could not be started (${response.status}).`)
  const hash = createHash('sha512')
  let received = 0
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk)
      received += chunk.length
      if (expected.size) onProgress(Math.min(received / expected.size, 1))
      done(null, chunk)
    },
  })
  await pipeline(Readable.fromWeb(response.body as never), meter, fs.createWriteStream(target))
  if (hash.digest('base64') !== expected.sha512) {
    await fs.promises.rm(target, { force: true })
    throw new Error('The download does not match what the release says it should be.')
  }
}

const read = async (plist: string, key: string): Promise<string> => (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim()

export interface PreparedUpdate {
  /** The app in place now. */
  bundle: string
  /** The new copy, unpacked beside it and checked. */
  staged: string
  /** The name of the program inside the new copy, to start it by. */
  program: string
}

/**
 * Download `version` and get it ready beside the running app.
 * Throws, having cleaned up, if anything about it is not as expected.
 */
export async function prepare(version: string, files: UpdateFile[], onProgress: (share: number) => void = () => undefined): Promise<PreparedUpdate> {
  const bundle = runningBundle()
  if (!bundle || !canReplace(bundle)) throw new Error('This copy cannot be replaced where it is.')
  const file = pickZip(files)
  if (!file) throw new Error('The release has no download for this kind of Mac.')
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) throw new Error(`"${version}" is not a version.`)

  const work = path.join(app.getPath('temp'), 'song-star-update')
  // Beside the app, so the swap is a rename and never a copy between disks.
  const stage = path.join(path.dirname(bundle), `.${path.basename(bundle, '.app')} update`)
  await clear(work)
  await clear(stage)
  try {
    await fs.promises.mkdir(work, { recursive: true })
    const zip = path.join(work, file.url)
    await download(`${DOWNLOADS}/v${version}/${file.url}`, zip, file, onProgress)

    await fs.promises.mkdir(stage)
    await run('/usr/bin/ditto', ['-x', '-k', zip, stage])
    const name = (await fs.promises.readdir(stage)).find((entry) => entry.endsWith('.app'))
    if (!name) throw new Error('The download holds no app.')
    const staged = path.join(stage, name)

    // A whole copy (its seal is intact), of this app, at the version that was asked for.
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged])
    const plist = path.join(staged, 'Contents', 'Info.plist')
    if ((await read(plist, 'CFBundleIdentifier')) !== BUNDLE_ID) throw new Error('The download is a different app.')
    if ((await read(plist, 'CFBundleShortVersionString')) !== version) throw new Error('The download is a different version.')
    // The new copy says what its own program is called: after a rename it is not what this one is called.
    const program = await read(plist, 'CFBundleExecutable')
    if (!program || program.includes('/') || !fs.existsSync(path.join(staged, 'Contents', 'MacOS', program))) throw new Error('The download has no program to start.')
    return { bundle, staged, program }
  } catch (error) {
    await clear(stage)
    throw error
  } finally {
    await clear(work)
  }
}

/**
 * Waits for the app to close, then puts the new copy where the old one was.
 * If the new copy cannot be moved into place, the old one is put back.
 * Everything it works on arrives as an argument; nothing is written into the script.
 */
const SWAP = `
pid=$1; old=$2; new=$3; reopen=$4; program=$5; shift 5
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
previous="$(dirname "$old")/.$(basename "$old" .app) previous"
rm -rf "$previous"
mv "$old" "$previous" || exit 1
if mv "$new" "$old"; then
  rm -rf "$previous" "$(dirname "$new")"
else
  mv "$previous" "$old"
  exit 1
fi
if [ "$reopen" = 1 ]; then exec "$old/Contents/MacOS/$program" "$@"; fi
`

/**
 * Replace the app with the prepared copy as soon as this one has closed.
 * With `reopen`, the new copy then starts the way this one was started.
 * The caller quits the app; this only arranges what happens after.
 */
export function install(update: PreparedUpdate, reopen: boolean): void {
  const args = [String(process.pid), update.bundle, update.staged, reopen ? '1' : '0', update.program, ...process.argv.slice(1)]
  spawn('/bin/sh', ['-c', SWAP, 'song-star-update', ...args], { detached: true, stdio: 'ignore' }).unref()
}
