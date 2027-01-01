import error from './assets/brand/poses/error.webp'
import gear from './assets/brand/poses/gear.webp'
import listen from './assets/brand/poses/listen.webp'
import search from './assets/brand/poses/search.webp'
import success from './assets/brand/poses/success.webp'
import think from './assets/brand/poses/think.webp'
import unplugged from './assets/brand/poses/unplugged.webp'
import wave from './assets/brand/poses/wave.webp'

/**
 * The mascot in one of its poses, each for a kind of moment:
 *
 *  - `wave`      a greeting
 *  - `search`    looking for songs, or nothing here yet to look through
 *  - `think`     nothing to show yet, and a suggestion of what to do
 *  - `listen`    waiting for someone to sing
 *  - `gear`      settings, or work under way
 *  - `unplugged` something is not connected
 *  - `success`   it worked
 *  - `error`     it did not
 *
 * It is decoration: what it stands beside always says the same thing in words.
 */
const POSES = { error, gear, listen, search, success, think, unplugged, wave }
export type MascotPose = keyof typeof POSES

export function Mascot({ pose, size = 120, className }: { pose: MascotPose; size?: number; className?: string }) {
  return <img className={`mascot${className ? ` ${className}` : ''}`} src={POSES[pose]} width={size} height={size} alt="" draggable={false} />
}
