/**
 * Open Karaoke cloud: the one switch over everything that talks to Open
 * Karaoke's own servers (hosted on Cloudflare).
 *
 * With it off, the app makes no request to those servers at all. Anything
 * that would must ask `cloudAllowed()` first:
 *
 *  - the internet link for phones (src/main/relay.ts)
 *  - a watch party, whose viewers are introduced over that same link
 *  - shared charts
 *  - public scores, and signing in
 *
 * It does not cover what is not Open Karaoke's: fetching a video from
 * YouTube, lyrics from the public lyrics database, a song's genre, or
 * checking GitHub for a new version. Those are how the app works at all.
 */
let allowed = true

/** Whether the app may talk to Open Karaoke's servers. */
export const cloudAllowed = (): boolean => allowed

/** Set from the saved setting at start, and whenever the user changes it. */
export function setCloudAllowed(on: boolean): void {
  allowed = on
}

/** What a saved setting means: on unless it was switched off. */
export const readCloudSetting = (saved: unknown): boolean => saved !== false
