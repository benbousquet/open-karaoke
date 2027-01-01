/**
 * The privacy policy and the terms, as the relay serves them.
 *
 * Plain words, kept short, and kept true: when what the relay stores changes,
 * this changes in the same commit.
 */
import { escapeHtml, page } from './http'

export interface PagesEnv {
  /** Where to write about privacy, copyright or anything else. Defaults to the project's issue tracker. */
  CONTACT_URL?: string
}

const contact = (env: PagesEnv): string => {
  try {
    const address = new URL(env.CONTACT_URL ?? '')
    if (address.protocol === 'https:' || address.protocol === 'mailto:') return address.href
  } catch {
    // not set, or not an address: fall through
  }
  return 'https://github.com/benbousquet/open-karaoke/issues'
}

const foot = (env: PagesEnv) => {
  const to = escapeHtml(contact(env))
  return `<h2>Contact</h2><p>Questions, or a request about your data: <a href="${to}" rel="noreferrer">${to}</a>.</p><p class="small"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>`
}

export function privacy(env: PagesEnv): Response {
  return page(
    200,
    'Privacy',
    `<p>Open Karaoke runs on your own computer. Songs, lyrics, recordings of your voice and your scores stay there. This page is about the small online service the app can use, and what it keeps.</p>
<h2>Without an account</h2>
<p>Singing, the phone remote and everything else in the app work without an account, and the service keeps nothing about you. When phones join a party over the internet, their requests pass through the service to your computer and back; they are not read or kept.</p>
<h2>With an account</h2>
<p>An account is only needed to publish something. You sign in with GitHub, Google or Apple, and the service keeps exactly this:</p>
<ul><li>which of those you signed in with, and the id number that service has for you;</li><li>a nickname, which you choose and can change;</li><li>the day the account was made.</li></ul>
<p>It does not ask for, receive or keep your email address, your name or your picture. Staying signed in uses a random token: on the computer it is kept in the operating system's secure store, on a phone in a cookie that only this site reads. The service keeps only a scrambled form of it.</p>
<h2>Limiting abuse</h2>
<p>To stop floods of requests, the service counts recent requests per account and per network. For a network it keeps a scrambled fingerprint of the address, not the address, and removes it within a day.</p>
<h2>What is never sent</h2>
<p>No audio of any kind: not the songs, not your voice. No video, no cover pictures, no lyrics.</p>
<h2>Deleting your account</h2>
<p>Choose <b>Delete account</b> in the app's Settings, or on the phone remote's Settings screen. The account and everything kept under it (your scores and their traces included) are removed straight away. Signing out only ends the session on that device.</p>
<p>One thing stays: charts you chose to share. They were given to everyone (see the <a href="/terms">terms</a>), so they remain available, with your nickname taken off them. You can withdraw a chart you shared before deleting your account.</p>
<h2>What you publish</h2>
<p>A chart you share is public: the timings and pitch map you tuned for a song, shown with your nickname. It holds no lyrics, no audio and nothing else about you.</p>
<p>A score you publish is public too: the name you chose for it, the score, the key and mode, and a pitch trace of the singing, which is the line the voice drew through the song (a number fifty times a second), not a recording. No sound can be got back out of it. Anyone can watch it as a replay. You can take a score off the board again, and all your scores go when you delete your account.</p>
<p>If you switch <b>Public scores</b> on in the app, then each time a song that uses a shared chart begins, the app asks the service for a start ticket. That names the chart; it does not name you, and the ticket is kept only until it is used or runs out.</p>
<h2>Who else is involved</h2>
<p>The service runs on Cloudflare, which handles the traffic. Signing in passes through the provider you choose (GitHub, Google or Apple), under that provider's own policy. Nothing is sold or shared, and there is no advertising or tracking.</p>
${foot(env)}`,
  )
}

export function terms(env: PagesEnv): Response {
  return page(
    200,
    'Terms',
    `<p>The online service for Open Karaoke is offered free, as it is, with no promise that it will always be there or always work. Using it means agreeing to the following.</p>
<h2>Your account</h2>
<p>One person, one account. Choose a nickname you would be happy for strangers to read. Accounts used to flood, cheat or harass may be removed.</p>
<h2>What you contribute</h2>
<p>Anything you choose to publish through the service (for example a chart: the timings and pitch map you tuned for a song) you give to everyone, freely, under <a href="https://creativecommons.org/publicdomain/zero/1.0/" rel="noreferrer">CC0 1.0</a>: anyone may use it for anything, without asking or crediting. Publish only what you made or tuned yourself.</p>
<p>Never upload songs, recordings, videos, pictures or lyrics. The service is built not to accept them.</p>
<h2>Copyright</h2>
<p>If you believe something on the service infringes your rights, write to the contact below with what it is and where, and it will be taken down.</p>
<h2>Changes</h2>
<p>These terms may change as the service grows. The current version is always on this page.</p>
${foot(env)}`,
  )
}
