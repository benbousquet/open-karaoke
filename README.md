<h1 align="center"><img src="docs/media/brand.webp" width="640" alt="Open Karaoke"></h1>

Home karaoke for the Mac, Linux or Windows. Find a video, and Open Karaoke turns it into a song you
can sing along to: vocals removed, lyrics that light up in time, and a scrolling
melody you are scored against. Guests add songs from their phones by scanning a
QR code.

**Everything is processed on your own computer.** Taking the vocals out, timing
the lyrics, mapping the melody, scoring your singing and recording your covers
all happen locally; your songs, your voice and your scores are never uploaded.
The internet is used only to fetch what a song needs (the video from YouTube,
its lyrics from a public lyrics database, its genre from a public catalogue),
to check for updates, and, if you switch it on, to let phones on other
networks reach the remote.

<p align="center">
  <img src="docs/media/demo.gif" width="820" alt="A song being sung in Open Karaoke: the lyrics light up word by word, the singer's pitch is drawn over the melody, and the results screen spins up the score and announces a new Song Star.">
</p>
<p align="center">
  <a href="docs/media/demo.mp4"><b>Watch a whole song (MP4, 55 seconds, silent)</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/benbousquet/open-karaoke/releases/latest"><b>Download</b></a>
  &nbsp;·&nbsp;
  <a href="#download">How to install</a>
</p>

## Download

### **[⬇ Get the latest version](https://github.com/benbousquet/open-karaoke/releases/latest)**

That page lists several files under **Assets**. Take the one for your computer:

| Your computer | File to download | To install |
| --- | --- | --- |
| Mac with Apple silicon (M1 or later) | `Open-Karaoke-…-mac-arm64.dmg` | Open it and drag Open Karaoke into Applications |
| Mac with an Intel processor | `Open-Karaoke-…-mac-x64.dmg` | Open it and drag Open Karaoke into Applications |
| Windows | `Open-Karaoke-…-win-x64.exe` | Open it; it installs and starts by itself |
| Linux | `Open-Karaoke-…-linux-x86_64.AppImage` | `chmod +x Open-Karaoke-*.AppImage`, then open it (Ubuntu also needs `libfuse2`) |
| Linux (Debian, Ubuntu) | `Open-Karaoke-…-linux-amd64.deb` | `sudo apt install ./Open-Karaoke-*.deb` |

Up to version 0.1.0 the app was called Song Star, and that release's files
are named `Song-Star-…` instead.

Not sure which Mac you have? Apple menu, **About This Mac**: "Chip: Apple M…"
is Apple silicon, "Processor: … Intel" is Intel. The other files on the page
(`.zip`, `.yml`, `.blockmap`) are for the app's own updates; ignore them.

**1. Open it.** What happens the first time depends on the system:

- **macOS** opens it like any other downloaded app. From version 0.3.13 the
  Mac build is signed and checked by Apple (notarised). Versions before that
  were not: for those macOS says Apple could not verify the app, and offers
  only Done or Move to Trash. Press Done, open **System Settings → Privacy &
  Security**, scroll to the line about Open Karaoke and choose **Open Anyway**.
- **Windows** shows "Windows protected your PC", because the Windows
  installer is not signed yet. Choose **More info**, then **Run anyway**.
  Once is enough.
- **Linux** has no warning.

**2. Give it a few minutes the first time.** There is nothing else to
install: the app brings the tools it needs with it. On first start it sets up
the song processor (about 1 GB, fetched from the internet), and the first song
downloads two models (about 550 MB). Searching waits until the set-up has
finished.

**After that it updates itself.** When a newer version is out, the app
downloads it in the background and asks once: **Restart now** installs it and
comes straight back. Your songs, scores and settings stay where they are.
[More about installing and updates](#more-about-installing).

## What it does

- **Turns any video into a karaoke song.** Search YouTube from the app, browse
  it, paste a link, or import a file of your own. The vocals are removed, the
  melody is worked out, and the lyrics are timed word by word. It all happens
  on your computer.
- **Lyrics that light up, and a melody to follow.** Words fill in as they are
  sung. Above them the melody scrolls past as bars, with your own voice drawn
  over it as a line. Japanese lyrics get furigana above the kanji.
- **A score to three decimal places.** Pitch is what counts. Vibrato, scoops,
  turns, falls and long tones are spotted as you sing, and a combo counts the
  notes you hit in a row. Scoring can be Off, Easy or Hard.
- **A results show, then a report on your voice.** The digits spin and lock,
  with a six-corner chart for pitch, stability, long tone, vibrato, dynamics
  and timing. A second page describes the voice itself: loudness through the
  song, tone, how flat or sharp you ran, and what to try next time.
- **Song Stars.** Every song keeps a board. Whoever holds the top score holds
  the song's star, until someone takes it.
- **Any key.** Move a song six semitones up or down. Each singer's key for
  each song is remembered.
- **Sing together.** Tick several microphones and they score as one. Phones
  can be microphones too.
- **A remote on every phone.** Guests scan a QR code, with nothing to
  install: they search, queue songs under their own name, choose their key,
  and pause or skip. A tablet makes a good controller for the sofa.
- **Suggestions.** New songs by the artists you have been singing.
- **Eight languages**, chosen separately on the computer and on each phone.
- **Keeps itself up to date** from this page's releases.

## What it looks like

| | |
| --- | --- |
| ![The Songs page: six songs ready to sing, each with its top score and holder, and three people waiting in the queue.](docs/media/library.jpg) **Songs and the queue.** Everything ready to sing, who holds each star, and who is up next. | ![The singing screen: the melody as bars with the singer's pitch drawn over it, technique counters along the top, and two lines of lyrics, one filling with colour.](docs/media/stage.jpg) **Singing.** The melody, your voice over it, and the words. |
| ![The results screen: the score in gold digits, a six-corner skill chart, and a banner saying New Song Star.](docs/media/results.jpg) **Results.** The score, the chart, and what the run did to the board. | ![The voice report: a loudness curve, tone sliders, a flat-to-sharp spread and three remarks for next time.](docs/media/voice-report.jpg) **Your voice.** Loudness, tone, pitch, and what to try next time. |
| ![A Japanese song on the singing screen, with furigana above the kanji.](docs/media/stage-japanese.jpg) **Japanese lyrics** with furigana, coloured in step with the line. | ![A song's board: each singer's best score, the Song Star at the top, and the latest runs.](docs/media/song-stars.jpg) **Song Stars.** Each song's board. |
| ![Settings: language, scoring mode, microphones and automatic microphone timing.](docs/media/settings.jpg) **Settings.** Language, scoring, microphones. | <img src="docs/media/remote-home.jpg" width="31%" alt="The phone remote's home screen: the song in progress with pause and skip buttons, above tiles for songs, queue, sound and more."> <img src="docs/media/remote-songs.jpg" width="31%" alt="The phone remote's song list, with a button to add each song."> <img src="docs/media/remote-stars.jpg" width="31%" alt="The phone remote's Song Stars page: the top score and holder for every song."><br>**The phone remote.** Now singing, songs, and Song Stars. |
| ![The first-time setup: a panel headed Welcome to Open Karaoke, with the eight languages to choose from and the steps listed down the side.](docs/media/welcome.jpg) **First start.** A short setup: language, name, speakers, microphone and scoring. | |

<sub>The songs in these pictures are traditional tunes, synthesised for the
purpose so that no one else's recording or artwork appears here. The "singer"
is a test tone that follows the melody, which is why it scores so well. To
take the pictures again after a change, see
[`scripts/readme-media`](scripts/readme-media).</sub>

> **Seen this called Song Star or Songverse?** Those were earlier names for the
> same app. See [Earlier names](#earlier-names).

**Settings.** The gear at the bottom of the sidebar opens Settings: the app's
language, and which of the Mac's microphones to score with. The phone and
tablet remote has its own Settings tile with the same two things; its
microphone list is the Mac's, so a tablet can switch microphones from the sofa.

**Singing together.** Tick more than one microphone and they score together:
at each moment the voice closest to the note earns the credit, so a duet
scores as well as its better half. Phones used as microphones count as voices
too, and each voice draws its line on the pitch panel in its own colour.

**Song Stars (high scores).** Every song keeps a board: each singer's best,
highest first, and the latest runs. The top scorer holds the song's star, shown
beside the song in the library (click it for the full board), on the singing
screen as the score to beat, and on the remote under Song Stars. The results
screen says what a run did: a new Song Star, a personal best, or where it
placed. A run only counts if a microphone was on and it covered at least 90%
of the song, so finishing early after a good first verse does not take a star.
Scores are kept in `scores.json` in the settings folder.


For personal use with music you have the right to use. Downloading from YouTube
is against YouTube's terms of service; song files stay on your machine.

## Running it

Needs [Bun](https://bun.sh), [uv](https://docs.astral.sh/uv/) and Node (which
runs the project's scripts). Everything else, including ffmpeg, is installed
per project. The installers need none of these: see
[what the app brings with it](#what-the-app-brings-with-it).

```bash
bun install                             # also fetches the Electron app itself
(cd pipeline && uv sync)                # once: Python libraries, about 1 GB
bun run dev
```

The first song you process also downloads two models (about 550 MB in total).

Other commands:

```bash
bun run test            # TypeScript unit tests
bun run test:pipeline   # Python unit tests
bun run typecheck
```

**The sky behind the menus.** Six constellations sit in it (Lyra, Cygnus,
Cassiopeia, the Big Dipper, Orion, and one of this app's own, The Note). The
sky traces one of them every few seconds and names it; pointing at one does the
same. Shooting stars cross every few seconds, a shower falls now and then, and
an occasional fireball sheds sparks. Shapes and places are in
`src/renderer/src/constellations.ts`.

## Using it

**The first time.** A new install opens on a short setup: language, your name,
which speakers to play through (with a test sound), which microphone to
listen to (with a bar that shows it hears you) and how singing is scored.
Each step changes the real setting as you go, so skipping part-way keeps what
was chosen, and the list down the side shows what is set at every step. Two
more steps set nothing and only show how things work: one acts out searching
for a song and queuing it, and one shows the code a phone scans, with what a
phone can do as a remote and as a microphone. The setup can be run again from
the foot of the Settings page.

1. **Songs** is the one place for songs. The ones ready to sing are listed
   first and marked Ready. Type in the search box and it looks through your
   songs and YouTube at once: matches you already have come first, new ones
   (marked New) below, each with **Save** (get it ready) and **Queue** (get it
   ready and line it up for the current singer). Pasting a YouTube link works
   too. **Browse YouTube** opens YouTube itself if you would rather look
   around; open a video there and press **Make this a karaoke song**.
2. Under your songs, **Recommended** offers new songs by the artists sung most
   recently, then by other artists you already have. What was sung is kept in
   `history.json` in the settings folder; the suggestions are a YouTube search
   for the artist with karaoke versions, clips and songs you own removed (the
   rules are in `src/shared/recommend.ts`).
3. **Galaxy** shows the same songs as a night sky. Every song is a star. An
   artist's songs are joined into a constellation, and constellations of one
   genre gather in a cloud of their own colour, joined by a dotted thread.
   Songs sung more often are bigger stars. Point at a star for its name;
   press it for **Queue** and **Sing now**; scroll to zoom and drag to move.
   Genres are not in a video, so the app asks the iTunes Search API (no
   account needed), sending the song's title and artist. It asks once per
   song, slowly, in the background, and keeps the answers in `genres.json` in
   the settings folder; until an answer arrives a song sits under "Genre not
   known". The layout is in `src/shared/galaxy.ts`.
4. **Warm up** is a few minutes of vocal exercises before singing: lip rolls,
   sirens, humming, a five-note scale and chords. The first time, it asks you
   to slide from your lowest note to your highest and keeps that range (one per
   singer name); every exercise is then fitted inside it, starting at the
   bottom and climbing a little each round. Guide notes play as short plucks,
   and the page shows your voice against the notes asked for. The exercises
   and how they are judged are in `src/shared/warmup.ts`.
5. Processing takes roughly as long as the song is, often less. You can keep
   searching and queueing meanwhile; songs are processed one at a time.
6. **Start singing** plays the next ready song in the queue. Space pauses,
   R restarts, Esc leaves.
7. Guests scan the QR code (same Wi-Fi) to search your songs and YouTube
   and add themselves to the queue. Each phone can remove only its own songs.

### The singing screen

- **Pitch panel** (top): a page holds whole lyric lines, two where they fit or
  nearly fit, and turns only between lines. Its bars are spread across the
  full width. A cursor sweeps
  across; bars fill with gold by the share of them you hold, and a triangle on
  the cursor shows the pitch you are singing, in whatever octave you sing it.
  Your voice is drawn behind the cursor as a line: bright where it was on the
  note, faint where it was not.
- **Lyrics** (bottom): two rows that take turns, so the next line is always
  readable. Each line is fitted to one row. A line that has been sung lifts
  away and the next is uncovered from its own side of the screen. Three dots
  count you in after a break, and long breaks show an interlude countdown.
- **Stars** behind the lyrics, for songs with no video: they glimmer, and the
  whole sky brightens a little while someone is singing.
- **Title card** through the intro, and an "Added" banner when someone queues
  a song from their phone.
- **Quick settings** (the gear on the control bar): scoring, speakers,
  microphones and automatic mic timing, without leaving the song. Speakers
  and microphones change at once; a new scoring starts when the song starts
  again. In a narrow window the mic delay slider lives here instead of on
  the bar.
- **Moving through the song.** The progress line is a scrubber: click it or
  drag along it. The two round buttons beside play skip ten seconds back or
  forward, as do the left and right arrow keys (thirty with Shift), and the
  remote's Sound page has the same pair. Going back wipes what was sung from
  that point so it is judged afresh; a run that was moved about in is kept off
  the score board, like a run that was cut short.
- **Controls** hide until the mouse moves. **Guide vocal** mixes the original
  singer back in; **Mic delay** shifts scoring later for Bluetooth speakers
  or a TV.
- **Furigana** above kanji in Japanese lyrics, coloured in step with the line.
  Readings come from a dictionary, so unusual sung readings can be wrong;
  correct them in the editor.
- **Home.** The app opens on the night sky with your newest songs going by
  one at a time and the top scores turning over underneath. Snow falls, piles
  up along the bottom, and now and then a gust blows it away.
- **When a phone can’t connect.** "Phone can’t connect?" under the QR code
  shows the address to type by hand and this computer's other addresses. On
  Windows it can add one firewall rule for the app, for devices on the local
  network only; Windows asks you to confirm.
- **Phones from any network.** "Phone can’t connect?" also offers **Connect
  phones through the internet**. The QR code then points at Open Karaoke's
  relay (a small Cloudflare Worker, in [`cloud/`](cloud)), which carries what
  phones and the computer say to each other: names, the queue, song titles.
  Nothing is kept there, and no music or voice is sent. It is off until you
  turn it on, and a phone can do through it only what a phone on the Wi-Fi
  can do.
- **Who is connected.** Home lists the phones that have the remote open, and
  each can be removed.
- **Editor.** The pencil on a song opens it for final adjustments by hand:
  drag lyric lines to re-time them, trim, split, join or reword them, delete
  or move notes, and set where the song starts and ends. Furigana is typed in
  brackets after the kanji, `今日(きょう)`, or over anything in braces for a
  special reading, `{運命}(さだめ)`. The original is kept beside the song as
  `.before-edit` the first time you save.
- **Techniques** are spotted as you sing: vibrato, scoop (sliding up into a
  note), turn (a quick flick away and back), fall (dropping away at the end of
  a phrase) and long tone. Each pops a badge with its icon on the bar where it
  happened and counts up in the panel's top strip. The rules are in
  `src/shared/techniques.ts`, with their thresholds at the top.
- **Report** at the end, played as a short show: a drum roll while the digits
  spin, each locking in turn, then a crash and a burst of stars. Click or
  press Space to skip. In full it shows the score to three decimals, a six-point
  skill chart, a tally per technique and how each section went.
- **Voice** is the report's second page. It comes up by itself three seconds
  after the score lands; the Score / Voice switch at the top right goes back
  and forth, and once you use it the screen stops moving on by itself. It
  describes the voice rather than the score:
  - *Volume*: loudness through the song as a curve, the range between your
    soft and loud passages in decibels, whether high notes were louder, and
    whether long notes faded.
  - *Tone*: where the voice sits between warm and bright, airy and clear,
    mellow and ringing, summed up in two words.
  - *Pitch*: how your singing was spread around the note from flat to sharp,
    the average in cents, the same for the song's high and low notes, the
    range you actually sang, and how promptly you joined notes.
  - *For next time*: up to three remarks drawn from those numbers.

  Volume and tone need a microphone on the computer; a phone sends only pitch.
  The measurements and the wording rules are in `src/shared/voice.ts`: the
  scales at the top (`SCALES`) were set from the lead vocals of four commercial
  recordings, and `voiceNotes()` decides which remarks are made.

### The phone and tablet remote

The QR code opens a remote: a home screen of big tiles (songs, queue, your own
picks, sound, Song Stars, microphone, settings) above transport buttons for the song in
progress (restart, pause, stop, next singer). On a tablet the tiles sit beside
whichever list is open. The Songs tile works like the desktop's Songs page:
your songs first, YouTube matches below as you type, recommendations when you
have typed nothing. Its Settings tile has the language (each phone's own), the
scoring mode and the computer's microphones.

The QR code sits at the bottom right of the menus and stays in that corner,
smaller, on the singing and results screens.

**Keys in the queue.** Each queue entry carries its singer's key. On the
remote, tapping + opens a sheet to choose the key (starting from the key that
person used for that song last time) before adding; swiping your own entry
offers Key to change it while it waits. On the desktop each entry has flat and
sharp buttons. Changing the key while singing saves it back to the entry.

**The queue on the remote.** Hold an entry (or grab the number at its left)
and drag it to a new place in the line. Swipe an entry left for more: Sing
next, To end, and Remove for songs you added yourself.

**The remote's Sound page.** At the top is what is playing and where it has
got to, with a line that moves and ten seconds back or forward either side.
(The computer says where the song is every few seconds and on every jump; the
phone counts on by itself in between.) Below are the music and guide vocal
levels with their percentages, and the key as a place on a scale with one tap
back to the original. The page updates in place, so a button is never swapped
out under a finger.

**Key.** The singing screen and the remote's Sound page have a Key control,
six semitones either way. The app renders the backing track and guide vocal in
the new key with ffmpeg (about a second for a five-minute song the first time,
then cached). The music keeps playing in the old key meanwhile and the two are
swapped in place; the notes to sing move with it. Pressing several times is
fine: only the last key asked for is switched to, and the keys either side of
it are made in the background ready for the next press
(`src/main/keyshift.ts`). The key is
remembered per singer per song: the next time the same person sings that song
it opens in their key, and nobody else's key is affected.

**A phone as the microphone.** The Microphone tile turns the phone into the
mic for scoring. The phone works out the pitch itself and sends only numbers,
so nothing is streamed and your voice is not played through the speakers.
Phone browsers only allow microphone access on an https page, so the app also
serves the remote over https with a certificate it makes for itself. The phone
warns about it once; choose to continue. The delay for phone microphones is
the `phoneMicDelayMs` setting (220 ms by default).

Through the internet link there is no warning, because the relay's page is a
proper https page; but the numbers then travel out to the internet and back,
which makes them about a sixth of a second late. **Experimental:** the
Microphone screen of a remote opened that way has a switch, "Send straight to
the computer over Wi-Fi". With it on, the phone and the computer make a direct
connection across the home network (a WebRTC data channel, introduced through
the relay) and the numbers go down that instead. If no connection can be made,
or it drops, they go through the internet link as before. It is off unless
switched on, it has not been tried on many phones yet, and it only helps when
the phone is on the same network as the computer. The rules it keeps are in
`src/shared/directLink.ts`.

**Asking before a phone joins.** In Settings, "Ask before letting phones join"
(off by default) turns scanning the code into a request. The phone shows
"Waiting to be let in" and is told nothing about the party; the computer shows
who is asking in a small card over whatever is on screen, with **Let in** and
**Turn away**, and **Let everyone in** when several are waiting. With "Guests
can let others in" switched on too, anyone already in can answer from their
phone. A phone that has been let in stays in for the rest of the party (until
the app is closed); the host can put one back outside, where it may ask again,
or block it. A request nobody answers lapses after three minutes, and a phone
that asks three times in ten minutes has to wait. It works the same over the
home network and through the internet link, because both end up at the
computer's own server, which keeps the list (`src/shared/waitingRoom.ts`).

### Watch party

Friends in other homes can watch. Under the code for phones, **Watch party**
gives a link to send (in a Discord chat, say). Anyone who opens it in a
desktop or phone browser sees this window and hears the music, live, above
the same remote: they can queue songs and use the controls from that one page.

- **What is sent.** This window's own picture and the sound the app plays, and
  nothing else: not the rest of the screen, not other apps' sound. Microphones
  are left out unless "Include the singers' microphones" is ticked once the
  party is on. A mark at the top of the window stays up for as long as it is
  being shared.
- **How it travels.** By WebRTC, straight from the app to each viewer. Open
  Karaoke's relay only introduces the two (it passes the connection details,
  as data) and never carries the picture or sound. So each viewer's device
  learns the computer's internet address, as in any direct call, and the
  computer sends every viewer their own copy: a party takes up to eight.
- **Sharing music is the host's responsibility.** Sending a song's music and
  video to people outside your home is sharing it with them. The app says so
  before a party starts; only share music you have the right to share.
- **The link** lasts for one party. Ending the party, switching Open Karaoke
  cloud off, or closing the app makes it open nothing. The host sees who is
  watching and how far behind each viewer is, and can remove one.
- **When it cannot connect.** Some home, work and mobile networks cannot be
  reached directly (about one in five). Those viewers are told so, and can
  still use the remote. There is no TURN server, which is what would carry the
  stream for them; `watchServers()` in `src/main/index.ts` is where one goes.
- **Singing from another home is not supported yet.** A viewer hears the music
  a fraction of a second late, and their voice would reach the host later
  still, so the Microphone screen is not offered on a watch link.

The rules it keeps are in `src/shared/watchParty.ts`.

### The results backdrop

The results play in front of a galaxy: drifting clouds of colour, a spiral
with a breathing core and stars going round it, and shooting stars. As the
score lands the galaxy spins up, a ring of light spreads from its core and a
shower of shooting stars crosses (`src/renderer/src/stage/Galaxy.tsx`). The
score digits are real 3D objects drawn with three.js, falling back to flat
digits where 3D is unavailable.

### Fixing a song's lyric timing

```bash
cd pipeline && uv run python -m utabako_pipeline retime --song ~/Music/Utabako/"<file>.uta"
```

This looks the lyrics up again and re-times them from the song's own vocal
track, keeping the previous file beside it as `.before-retime`. Lines start
exactly where the lyrics database says; Whisper only decides how the words sit
inside each line. If the video starts later than the
recording the database was timed to, that offset is measured and every line is
shifted by it.

### Speakers

Settings has a Speakers list: the system's own choice, or one device picked
there. The music, the microphone check's beeps and the results fanfare all go
to it, and a song that is playing moves over at once. **Play a test sound**
plays two notes through the chosen device. The system's own sound setting is
not touched. If the chosen device is unplugged, the app falls back
to the system's until it returns (`src/renderer/src/audio/output.ts`).

### Microphone timing

The microphone button beside your name opens a check: a level meter, the note
you are singing, and the delay setting. **Measure with beeps** plays six beeps
and times how long the microphone takes to hear each, which is the simplest
way to set the delay for Bluetooth speakers or a TV. With headphones the
microphone cannot hear the beeps, so move the slider by hand.

**Automatic timing** (Settings, on by default) keeps the delay right without
the beeps. After each song the app tries every delay from 0 to 500 ms and
finds the one at which the most of your singing lands on its notes, then
moves the setting part of the way there (at most 80 ms per song, and not at
all on a song with too little singing to judge). The results screen says when
it has moved. Phones used as microphones are followed the same way, with a
delay of their own (`phoneMicDelayMs`, looked for up to 800 ms). The rules are
at the top of `src/shared/autoDelay.ts`.

Use headphones or keep the speakers away from the microphone: the pitch
detector hears whatever the microphone hears.

### Efficiency mode

For a computer that struggles, **Settings → Efficiency mode** (off unless you
choose it). With it on:

- **Songs are not prepared while someone is singing.** A song being made
  pauses when singing starts and carries on from where it was afterwards;
  songs added meanwhile wait in line. The Songs page, the queue and the phone
  remote say "waiting for the singing to finish".
- **Most of the decoration is switched off.** The sky keeps a third of its
  stars and a quarter of its snow and is drawn ten times a second; nothing
  blurs what is behind it; the pitch map loses its glows and sparks; the score
  at the end is flat digits over a still sky. A song's cover stands in for its
  video, unless you choose to keep the video.

Everything still works, and it is still the same winter night. If a song
stutters badly the app offers the mode afterwards, once; it never switches it
on by itself. What the mode changes is written down in one place,
`src/shared/efficiency.ts`.

### Covers and history

Every song sung through to its results is listed on the **History** page,
newest first: the song, who sang, when, the score, the key and the scoring
mode.

While a song is sung into the computer's own microphone, the singer's voice is
also recorded, by itself and without the music: a *cover*. Covers are kept on
this computer only, in a `covers` folder in the app's data folder (Settings,
Record covers, Show in folder); they are never uploaded, never sent to phones,
and never put inside a `.uta` song file. Recording can be switched off in
Settings, and any cover can be deleted from History. A song sung into a phone
has no cover, because a phone sends pitch readings and no sound.

From History a cover can be played back or saved to a file: the voice alone,
or the voice over the song's backing music in the key it was sung in. The two
volumes start where the cover sounds most like the original recording. That is
measured from the song itself: the loudness of the original singer's separated
vocal against the backing, and the loudness of the cover
(`src/shared/loudness.ts`). The voice is moved earlier by the microphone delay
that was in use, so it sits on the beat (`src/shared/coverMix.ts`). Files are
saved as M4A (AAC), or as WAV.

## How it works

Open Karaoke is three programs on your computer and, optionally, one small
service on the internet. Everything that touches a song or a voice runs on
your own machine.

### The parts

```mermaid
flowchart LR
  subgraph computer["Your computer"]
    direction LR
    window["The app window<br/>(React)<br/>songs, queue, singing screen"]
    main["The app's own process<br/>(Electron main)<br/>library, queue, jobs, local server"]
    processor["The song processor<br/>(Python, run by uv)"]
    library[("Song library<br/>~/Music/Utabako/*.uta")]
    window <-- "IPC" --> main
    main -- "media over local HTTP" --> window
    main -- "starts, reads progress" --> processor
    processor -- "writes" --> library
    main -- "reads" --> library
  end
  phone["A phone's browser<br/>the remote"]
  relay["The relay<br/>(Cloudflare Worker)<br/>optional"]
  phone <-- "same network: HTTP" --> main
  phone <-. "another network: HTTPS" .-> relay
  relay <-. "one WebSocket" .-> main
```

The dotted path is the optional internet link: the relay only carries what a
phone and the app say to each other (names, the queue, song titles) and keeps
nothing. Turn **Open Karaoke cloud** off in Settings and the app never
contacts it.

### Turning a video into a song

```mermaid
flowchart TD
  video["A YouTube video you chose"] --> download["1. Download<br/>yt-dlp, ffmpeg<br/>sound, picture, thumbnail"]
  download --> split["2. Take the vocals out<br/>Demucs"]
  split --> backing["Backing track"]
  split --> vocal["The singer alone"]
  vocal --> melody["3. Map the melody<br/>pYIN pitch tracking<br/>notes you are scored against"]
  vocal --> timing["4. Time the lyrics<br/>Whisper, word by word"]
  words["Lyrics from LRCLIB<br/>(a public database)"] --> timing
  timing -. "none found" .-> transcribe["Whisper writes down<br/>what it hears"]
  transcribe -.-> timing
  timing --> readings["Japanese: furigana<br/>from a dictionary"]
  backing --> pack
  melody --> pack
  readings --> pack["5. Save the song<br/>one .uta file"]
  pack --> library[("Your library")]
```

Nothing in this picture leaves your computer except the two requests at the
edges: fetching the video, and asking the lyrics database for the words.

### Singing and scoring

```mermaid
flowchart LR
  song[(".uta file")] --> player["Player<br/>backing track,<br/>guide vocal, key"]
  song --> lane["Pitch map and lyrics<br/>on the singing screen"]
  mic["Your microphone"] --> pitch["Pitch detection<br/>(YIN), many times a second"]
  phoneMic["A phone used<br/>as the microphone"] -. "pitch readings only" .-> pitch
  pitch --> delay["Microphone delay<br/>allowed for"]
  delay --> score["Scoring<br/>your pitch against the notes"]
  song --> score
  score --> lane
  score --> report["Results<br/>score, techniques,<br/>voice analysis, Song Star board"]
  mic -. "if Record covers is on" .-> cover["Your voice, recorded<br/>and kept on this computer"]
  player --> speakers["Speakers"]
```

The scoring code is plain TypeScript in `src/shared`, shared by everything
that needs it, so a score means the same wherever it is worked out.

### A phone joining

```mermaid
sequenceDiagram
  participant P as Phone
  participant R as Relay (optional)
  participant A as The app
  Note over P,A: On the same network
  P->>A: Scan the QR code, open the remote
  A-->>P: The remote's page
  P->>A: Queue a song, pause, change key
  A-->>P: Live updates: the queue, what is playing
  Note over P,A: From another network (internet link switched on)
  A->>R: Open one line, with this party's secret
  P->>R: Open the link
  R-->>P: The remote's page (the relay's own copy)
  P->>R: Queue a song
  R->>A: Passes the request on
  A-->>R: The answer
  R-->>P: Passes it back
```

### Where the code is

| Where | What |
| --- | --- |
| `pipeline/utabako_pipeline/` | The song processor. `__main__.py` is the entry point and reads top to bottom as the five stages. |
| `src/main/` | App start-up, the library of song files, the job runner, the queue, the local server. |
| `src/renderer/src/` | The window. `stage/` is the singing screen, `audio/` is playback and microphone pitch detection. |
| `src/shared/` | Types and logic used on both sides, including scoring. |
| `src/remote/` | The phone page, in React: `screens/` and `components/` are what is shown, `lib/` is its plain logic. The build writes it into one self-contained file, `resources/remote/index.html`, which the app serves. It shows the same sky as the window (`src/renderer/src/Sky.tsx`). |

### Lyrics timing

Lyrics come from [LRCLIB](https://lrclib.net), a free open database, and
failing that from the captions someone uploaded with the video. Four levels,
best first:

1. The database's lyrics with a time per line, and Whisper placing each word
   within its line.
2. The video's captions, used the same way: each caption is a line with its
   time. Only captions a person uploaded, never the ones YouTube writes down
   by itself.
3. The database's plain lyrics, with Whisper placing everything.
4. Nothing found: Whisper transcribes the isolated vocal. Expect mistakes.

Captions are not always the lyrics: they may be a translation, or the artist
talking. So a caption track is used only if it is in the language being sung,
is on screen while someone is singing, and between its lines accounts for at
least half of the singing; where the database has plain lyrics, the captions
must also share most of their words. Notes about the sound (`[Music]`, ♪) are
taken out. Like the database's lyrics, they are fetched for your own copy of
the song and stay on your computer (`captions_are_lyrics` in
`pipeline/utabako_pipeline/lyrics.py`).

Line times from the database are trusted only if its recording is within 2.5
seconds of the video's length; music videos often have intros the album cut
lacks.

A line's start is then corrected to the moment the voice is heard to come in
after a silence, when Whisper or the database agrees with that moment to
within a third of a second. That is the only one of the three measured from
the sound itself, and it is believed only with a second opinion because the
voice coming in may be a backing singer. Lines that carry straight on from
the one before keep the database's time. A song made before this rule can be
redone with the `retime` command under "Fixing a song's lyric timing".

A music video often opens with something that is not the song. Nothing is cut
from the file: the song's span is written into the manifest and the player
starts and stops there (the quick settings on the singing screen can play the
whole recording after all). Where the lyrics database has timing, the span is
where its recording sits in the video, once the offset between the two is
known. That offset comes from Whisper, and is doubted when it is more than the
two recordings' lengths can explain: it is then kept only if it puts fewer
lines over silence, or before the music starts, than the best offset the
lengths do allow. Without database timing, the song starts where the backing
track does, which is the weaker evidence: a quiet intro can look like a song
that has not begun, so the start is never later than three seconds before the
first lyric. Openings shorter than five seconds are left alone
(`pipeline/utabako_pipeline/span.py`).

A lyric line too long for one row of the screen is sung as several: it is cut
where a breath or a space falls nearest its middle, when the song is opened
(`src/shared/lineBreaks.ts`). The pitch panel turns its page only between two
lyric lines. A page takes as many whole lines as fit in eight seconds, and one
that would hold a single line is squeezed to as much as twelve to bring in the
next, so pages turn about a third less often (`src/shared/pages.ts`).

### The `.uta` song file

A ZIP archive (rename one to `.zip` to look inside), stored uncompressed:

| File | Contents |
| --- | --- |
| `manifest.json` | Title, artist, duration, source, and which files are present. Always first in the archive. `span`, when present, is the part of the recording that is the song: `{start, end}` in seconds. |
| `melody.json` | `notes`: `[{t, d, p}]` = start (s), duration (s), MIDI pitch. Plus the `low`/`high` range. |
| `lyrics.json` | `lines`, each with `words`: `[{t, d, text}]`. Japanese lines also have `ruby`: `[{s, e, r}]` = start and end character, reading. |
| `instrumental.m4a` | The backing track. |
| `vocals.m4a` | The original singer, for the guide-vocal slider. |
| `video.mp4` | The picture, no sound. Optional. |
| `cover.jpg` | Thumbnail. Optional. |

Songs live in `~/Music/Utabako`. Set `UTABAKO_LIBRARY` to use another folder.

## Off, easy and hard

Settings has a Scoring switch (also on the remote's Settings tile): Off, Easy
or Hard. It applies to everyone and takes effect from the next song or
restart. A fresh install starts on Easy.

**Off** is for just singing. There is no pitch map, no counters and no score,
and nothing goes on the boards. A light at the top still says whether you are
flat, on pitch (within half a semitone) or sharp, and the song still ends
with the voice analysis.

| | Hard | Easy |
| --- | --- | --- |
| How close counts | within one semitone | within two in full, fading to nothing at three |
| A late start | costs the part you missed | forgiven for the first 0.3 s, once you are on the note |
| Your line on the pitch panel | exactly what you sang | pulled most of the way onto the bar |

Scores sung on Easy go on the same boards and are marked Easy there.

## Tuning the scoring

Scoring is in `src/shared/scoring.ts`. Sixty times a second, while a note bar
is under the cursor, `judgeFrame(sungMidi, targetMidi, mode)` returns the
credit for that instant, from 0 to 1. A note's credit is the average over its
length, and the final score is the length-weighted average over all notes.

The windows for both modes are the `WINDOW` table at the top of the file, with
`EASY_LATE_GRACE` and `MAGNET_STRENGTH` beside it. Hard is still a plain
pass/fail (within one semitone, any octave). It is the one function that
decides how the game feels:

- **Tolerance.** One semitone is forgiving. Half a semitone is demanding. Real
  machines sit in between.
- **Hard edge or slope.** Pass/fail feels arbitrary at the boundary. Full
  credit close in, fading to zero further out, rewards getting closer.
- **Octaves.** `semitonesOff` ignores them, so singing an octave down counts.
  Use `sungMidi - targetMidi` if you want the exact octave.
- **Silence.** `sungMidi` is `null` when no pitch was heard. Zero credit is
  the obvious answer; a little partial credit is kinder to quiet singers.

`NOTE_HIT_SHARE` (same file) sets how much of a note must be earned for it to
count as "hit" in the note count and combo.

The score itself is pitch only. Four of the other corners of the report chart
are measured in `src/shared/analysis.ts`, each by one stated rule with its constant
at the top of the file:

| Corner | Rule |
| --- | --- |
| Stability | Share of your credited singing within half a semitone of where you settled on that note. |
| Long tone | Average share earned on notes of one second or more. |
| Vibrato | Seconds of vibrato (a 4-9 Hz wobble lasting at least a quarter second), full marks at a quarter of your long-tone time. |
| Timing | How soon after each note began you first earned credit; 0.4 s late on average scores zero. |
| Dynamics | The gap between your soft and loud passages (10th and 90th percentile of loudness): 3 dB scores zero, 14 dB full marks. From `src/shared/voice.ts`. |

## Languages

The app and the phone remote speak English, Japanese, Spanish, French,
Tagalog, Simplified Chinese, Traditional Chinese (Taiwan usage) and Cantonese
(written as it is spoken, in Traditional characters).
The desktop's language is chosen in Settings; each phone chooses its own, and
starts in the phone's own language when the app speaks it.

All of the wording is in `src/shared/locales/`, one file per language, holding
three tables: `text` (the desktop app), `remote` (the phone remote) and
`progress` (what the song processor reports). The computer writes the remote's
words into the phone page as it serves it, so there is one place for both.

### Adding a language

1. Copy `src/shared/locales/en.ts` to a new file named for the language, for
   example `de.ts`. Use `ja.ts` as the model for its shape: it exports one
   object with `code`, `name` (the language's name in itself), `tag` (what
   browsers call it, used for dates and fonts), `matches` (the start of the
   device languages it answers to, such as `['de']`) and the three tables.
2. Translate the values, not the keys. Keep anything in braces, such as
   `{name}`, exactly as it is.
   A key ending in `@mac` or `@windows` is the wording for that system only,
   for text that names the Finder, the Recycle Bin and the like; the key
   without an ending is what Linux shows.
3. Add it to the `LOCALES` list in `src/shared/locales/index.ts`.

That is all: its button appears in Settings and on the remote. Run
`bunx vitest run src/shared/locales` to be told about any key that is missing,
misspelled, or has lost a `{value}`. A language may leave keys out while it is
being written; whatever is missing is shown in English.

The six languages after Japanese were machine-translated and have not been
read by native speakers.

## Earlier names

**Song Star** and **Songverse** were temporary names for this app, used while
it was being built and before its name was settled. They are the same app as
Open Karaoke, not separate projects or forks. So was **Utabako**, the working
name it started under.

| Name | Used for | What it was |
|---|---|---|
| Utabako | Before the first release | The working name while the app was first written |
| Song Star | Release 0.1.0 | A temporary name |
| Songverse | Releases 0.2.0 to 0.3.4 | A temporary name |
| Open Karaoke | Release 0.3.5 onward | The app's name |

If you installed a copy called Song Star or Songverse, it updates itself to
Open Karaoke and keeps your songs, scores and settings. On a Mac the app's
file keeps the name it was installed with; a fresh install is called Open
Karaoke.

A few things still carry an older name on purpose, so that nothing you already
have moves:

- The song library is `~/Music/Utabako`, song files end in `.uta`, and the
  settings folder and this project's own folder are named `utabako`.
- The earlier releases on the [releases page](https://github.com/benbousquet/open-karaoke/releases)
  keep the names they were published under.
- This repository was once at `benbousquet/song-star` and then
  `benbousquet/songverse`. GitHub sends those addresses on to this one, which
  is how copies installed under an older name still find their updates.
- Inside the app, whoever holds a song's top score is still its **Song Star**.
  That is a feature's name, not the app's.

## License

MIT. See [LICENSE](LICENSE).

## How the project is laid out

| Folder | Part | Runs |
|---|---|---|
| `src/renderer` | The app's screens (React) | In the app window |
| `src/main` | The app's own process: the song library, the queue, updates, and the small server phones talk to | On the computer |
| `src/preload` | The narrow bridge between those two | On the computer |
| `src/remote` | The phone remote's page (built into `resources/remote`) | In a phone's browser |
| `cloud` | The internet relay for the remote (a Cloudflare Worker) | On Cloudflare |
| `src/shared` | Code used by more than one of the above: scoring, lyrics, languages, what the relay carries | Everywhere |
| `pipeline` | The song processor (Python): vocals out, lyrics timed, pitch mapped | On the computer |
| `scripts`, `build` | Release checks, the logo, installer settings | When building |

## Not built yet

- Hearing your own voice through the speakers with echo.
- Romanisation for Japanese lyrics.
- A signed Windows installer: the Mac build is signed and notarised, the Windows one is not yet (see [Download](#download)).

## To do

- [ ] macOS signing
- [ ] Information page
- [ ] Improved lyrics syncing
- [ ] Improved pitch map page fill out (filling pitch map pages with lines of lyrics more intelligently)
- [ ] Improve the pitch map so that higher notes always appear higher, rather than overflowing to the bottom
- [ ] Move all components to a unified UI library
- [ ] Improve test coverage (it also needs measuring)
- [ ] Improve the results screen UI
- [ ] Create a feature map
- [ ] Add `AGENTS.md`
- [ ] Create a contribution guide
- [ ] Improve the background (remove excess effects)
- [ ] Stop song processing from slowing down the singing screen
- [ ] Add AI grading (using the original as a reference: measuring similarity in addition to pitch)
- [ ] Create AI skills for polishing `.uta` files
- [ ] Add a theatre mode (an interface built to be controlled from the mobile client)
- [ ] Improve the stability of the app
- [ ] Improve the connection stability of the mobile client
- [ ] Add a page transition for lyrics, in place of each line being replaced by the next (today it does not behave quite like a standard karaoke system)
- [ ] Add AMD graphics card support for taking the vocals out (PyTorch's ROCm build on Linux; ONNX Runtime with DirectML, or AMD's ROCm for Windows, on Windows)

## More about installing

The short version is under [Download](#download). This is the rest.

**Only the Mac build on Apple silicon has been used for real.** The Windows
and Linux builds are made by the same process and each is started and checked
automatically before a release, but nobody has made a song on them yet. Known
differences:

- The look was designed around fonts that ship with macOS, so it will differ.
- Phones as microphones need `openssl` to be installed, which Windows does not
  have by default. Everything else about the remote works without it.
- Removing vocals uses the Mac's graphics chip or an NVIDIA card. On Windows
  it runs on the processor alone, which is several times slower.
- On Linux with an NVIDIA card the first-start set-up is several gigabytes,
  because the graphics-card build of the libraries is fetched.

### What the app brings with it

Up to version 0.3.1 two tools had to be installed beside the app: `uv` and
Node. Now nothing does.

- **[uv](https://docs.astral.sh/uv/)** runs the song processor, and fetches
  Python and the libraries the first time. Each installer carries the copy
  made for its system and processor (about 15 MB of the download). If that
  copy is ever missing, a `uv` installed on the computer is used instead.
- **A JavaScript engine** is what the downloader needs to read YouTube's
  pages. The app is built on Electron, which contains Node, so the app lends
  the downloader itself: nothing is added to the download. A Deno, Node or Bun
  that happens to be installed is not used, so downloading works the same on
  every computer.
- **ffmpeg** has always come with the libraries.

The first start still needs the internet, for Python, the libraries and the
models: together they are far too large to put in an installer.

**Updates.** An installed copy looks at the releases page when it starts and
every six hours after. A newer version is downloaded in the background, with a
line in the side rail saying which version and how far along it is; when it is
ready the app asks once. **Restart now** installs it and reopens the app; **Later**
installs it the next time you quit. It never asks while someone is singing or
a song is being made.

How the installing is done depends on the system. On Windows and with the
Linux AppImage it is the system's usual updater. A Mac app may only use
macOS's own updater if it is signed with an Apple Developer ID. The Mac build
is signed from version 0.3.13, and a signed copy updates that way. A copy from
before then is not signed, so it does the same thing itself: it downloads
the new version from the release, checks it against the checksum the release
publishes, and swaps itself for it (`src/main/macUpdate.ts`). That check proves
the download is the file the release describes; only signing can prove who
made the release. Version 0.1.0 on the Mac predates this and opens the
download page instead; update it by hand once.

**Coming from Song Star.** Version 0.1.0 was called Song Star. On a Mac,
install Open Karaoke and then drag the old Song Star out of Applications. Your
songs, scores and settings are kept outside the app, so the new one opens
with all of them.

Two cases still open the download page for you to install by hand: the Linux
`.deb`, and a Mac copy that is run from the disk image or from the Downloads
folder instead of from Applications.

## Releasing

```bash
bun run dist        # installers for this computer's system, in dist/
bun run dist:dir    # the same app as a plain folder, without installers (quicker)
```

To publish a release, change the version and push to `main`:

```bash
# in package.json:  "version": "0.2.0"
git commit -am "chore(release): 0.2.0"
git push
```

That is all. [CI](.github/workflows/ci.yml) sees a version that has no release
yet, runs the tests, builds the installers on macOS, Windows and Linux, starts
each packaged app to check it (see [Tests](#tests)), and when all of that has
passed on all three systems it publishes those same installers as the GitHub
release "Open Karaoke 0.2.0", with notes written from the commits since the last
one. If anything fails, nothing is published; fix it and push again.

A push that leaves the version alone publishes nothing. The version has to be
a full three-part number. One with a suffix, like `0.3.0-beta.1`, is published
as a pre-release, which installed copies do not update to. A version counts as
released once the tag named after it exists (`v0.2.0`), so deleting a release
and its tag on GitHub and pushing again publishes it afresh.

Each release also carries `latest.yml`, `latest-mac.yml`, `latest-linux.yml`
and some `.blockmap` files. Those are what installed copies read to find and
download updates; leave them in place.

**Signing.** The Mac build is signed and notarised, using these repository
secrets. Without them (in a fork, say) the build still works, unsigned:

| Secret | What it is |
| --- | --- |
| `MAC_CERTIFICATE` | A "Developer ID Application" certificate exported as `.p12`, base64-encoded |
| `MAC_CERTIFICATE_PASSWORD` | The password chosen when exporting it |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | For notarising: the Apple account, an app-specific password for it, and the team's id |

Signing for Windows is not set up.

Where things are: [`electron-builder.js`](electron-builder.js) says what goes
into the installers (the song processor and the phone remote's page are
shipped as plain files beside the app, because Python cannot read inside the
app's archive), [`build/`](build) holds the icon and the Mac permissions, and
[`src/main/updater.ts`](src/main/updater.ts) is the update check.

**The `uv` in the installers.** Before each app is packed,
[`scripts/fetch-uv.mjs`](scripts/fetch-uv.mjs) downloads `uv` for that system
and processor into `vendor/` (not in git), and the build stops if it is not in
the packed app. The version and a checksum for each download are written in
that script, and a file that does not match is refused. To move to a newer
`uv`, change the version there, copy the four checksums from
[uv's releases](https://github.com/astral-sh/uv/releases), and run
`bun run dist:dir && bun run smoke`.

## Tests

```bash
bun run typecheck
bun run test                  # the app's logic, and the main process (about 240 tests, a second)
bun run test:pipeline         # the song processor's logic, with its full set of libraries
bun run test:pipeline:light   # the same tests with three small libraries: no `uv sync` needed
bun run dist:dir && bun run smoke   # package the app, start it, and check it works
```

What the tests are there to catch:

- **Scoring and the rest of the shared logic** (`src/shared/*.test.ts`): pitch,
  techniques, the boards, recommendations, key memory, the wording tables.
- **The song library** (`src/main/library.test.ts`): reading song files,
  unpacking them to sing, and refusing files that try to write outside the
  library's own folders.
- **Making songs** (`src/main/pipeline.test.ts`): one at a time and in order,
  progress, failures that say why, the app's own `uv` used before any other,
  and a missing `uv` reported as a failed song instead of one that waits for
  ever.
- **Changing key** (`src/main/keyshift.test.ts`): each key rendered once,
  no half-made files, neighbouring keys prepared quietly.
- **Updates** (`src/main/updater.test.ts`): which copies download and which
  point to the download page, and never asking during a song.
- **Packaging** (`src/main/packaging.test.ts`): the settings that have a
  reason behind them, such as the one that keeps the settings folder where it
  is, and that every installer has a `uv` written down for it. Each test says
  what breaks without it.
- **The song processor** (`pipeline/tests/`): lyric and melody logic, the song
  file format, where ffmpeg is kept on each system, and which JavaScript
  engine the downloader is given.
- **The packaged app itself** (`scripts/smoke-packaged.mjs`): started the way
  a new computer would run it, with empty folders and neither `uv` nor Node
  installed. It checks that the window opens, the phone remote is served, the
  song processor shipped as real files, the app's own `uv` runs, and the app
  can act as the downloader's JavaScript engine. It does not make a song (that
  downloads over a gigabyte): `uv` is kept offline, and the check is that the
  first search ran the app's own `uv` and said why it stopped.

[CI](.github/workflows/ci.yml) runs all of this on every push to `main` and on
every pull request: the tests, then the installers for macOS, Windows and
Linux are built and each packaged app is started and checked on its own
system. The installers from a run can be downloaded from it for five days,
which is a way to try a change before releasing it.

## Commit messages

Commits follow [Conventional Commits](https://www.conventionalcommits.org): the
first line says what kind of change it is, optionally which part of the app,
then what changed.

```
fix(remote): keep the queue in order after a reconnect
feat: sing in any key
ci: build the installers on every push
```

The kinds are `feat` (something new for people using the app), `fix`, `docs`,
`style`, `refactor`, `perf`, `test`, `build` (packaging and dependencies),
`ci`, `chore` and `revert`. Add `!` before the colon for a change that breaks
something people rely on. Keep the first line to 100 characters.

CI checks every commit a push or pull request adds, and a pull request's
title, with [`scripts/check-commit-message.mjs`](scripts/check-commit-message.mjs).
To check before pushing:

```bash
node scripts/check-commit-message.mjs --range origin/main..HEAD
```
