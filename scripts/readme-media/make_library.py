"""Builds a small demo library of traditional (public-domain) songs as .uta files.

Every sound is synthesised here, so the library can be shown in screenshots
and recordings without anyone else's recording, lyrics or artwork in them.

    cd pipeline && uv run python ../scripts/readme-media/make_library.py <out-dir> <ffmpeg> <covers-dir>

Beside each song it leaves `_work/<id>.notes.json`, the melody, which the
capture script hands to the pretend singer.
"""
import json, subprocess, sys, zipfile
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import soundfile as sf

RATE = 44100
NAMES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}

def midi(name):
    pitch = NAMES[name[0]]
    rest = name[1:]
    if rest[0] == "#": pitch += 1; rest = rest[1:]
    if rest[0] == "b": pitch -= 1; rest = rest[1:]
    return 12 * (int(rest) + 1) + pitch

# Each song: lines of (word, "NOTE:beats NOTE:beats ..."). "_" as a word is a rest.
# A word may carry furigana as "漢字|かんじ".
SONGS = [
  dict(id="demo-twinkle", title="Twinkle, Twinkle, Little Star", artist="Traditional", language="en", bpm=96, root="C3", lines=[
    [("Twinkle","C4:1 C4:1"),("twinkle","G4:1 G4:1"),("little","A4:1 A4:1"),("star","G4:2")],
    [("How","F4:1"),("I","F4:1"),("wonder","E4:1 E4:1"),("what","D4:1"),("you","D4:1"),("are","C4:2")],
    [("Up","G4:1"),("above","G4:1 F4:1"),("the","F4:1"),("world","E4:1"),("so","E4:1"),("high","D4:2")],
    [("Like","G4:1"),("a","G4:1"),("diamond","F4:1 F4:1"),("in","E4:1"),("the","E4:1"),("sky","D4:2")],
    [("Twinkle","C4:1 C4:1"),("twinkle","G4:1 G4:1"),("little","A4:1 A4:1"),("star","G4:2")],
    [("How","F4:1"),("I","F4:1"),("wonder","E4:1 E4:1"),("what","D4:1"),("you","D4:1"),("are","C4:2")],
  ]),
  dict(id="demo-auldlang", title="Auld Lang Syne", artist="Robert Burns", language="en", bpm=92, root="F2", lines=[
    [("Should","C4:1"),("auld","F4:1.5"),("acquaintance","F4:.5 F4:1 A4:1"),("be","G4:1.5"),("forgot","F4:.5 G4:1")],
    [("And","A4:1"),("never","F4:1.5 F4:.5"),("brought","A4:1"),("to","C5:1"),("mind?","D5:3")],
    [("Should","D5:1"),("auld","C5:1.5"),("acquaintance","A4:.5 A4:1 F4:1"),("be","G4:1.5"),("forgot","F4:.5 G4:1")],
    [("And","A4:1"),("days","F4:1.5"),("of","D4:.5"),("auld","D4:1"),("lang","C4:1"),("syne","F4:3")],
  ]),
  dict(id="demo-odetojoy", title="Ode an die Freude", artist="Ludwig van Beethoven", language="de", bpm=112, root="C3", lines=[
    [("Freude,","E4:1 E4:1"),("schöner","F4:1 G4:1"),("Götterfunken,","G4:1 F4:1 E4:1 D4:1")],
    [("Tochter","C4:1 C4:1"),("aus","D4:1"),("Elysium,","E4:1 E4:1.5 D4:.5 D4:2")],
    [("Wir","E4:1"),("betreten","E4:1 F4:1 G4:1"),("feuertrunken,","G4:1 F4:1 E4:1 D4:1")],
    [("Himmlische,","C4:1 C4:1 D4:1"),("dein","E4:1"),("Heiligtum!","D4:1.5 C4:.5 C4:2")],
  ]),
  dict(id="demo-sakura", title="さくら さくら", artist="日本古謡", language="ja", bpm=80, root="A2", lines=[
    [("さくら","A4:1 A4:1 B4:2"),("さくら","A4:1 A4:1 B4:2")],
    [("弥生|やよい","A4:1 B4:1 C5:1"),("の","B4:1"),("空|そら","A4:1 B4:.5 A4:.5"),("は","F4:2")],
    [("見|み","E4:1"),("渡|わた","C4:1 E4:1"),("す","F4:1"),("限|かぎ","E4:1 E4:.5 C4:.5"),("り","B3:2")],
    [("霞|かすみ","A4:1 B4:1 C5:1"),("か","B4:1"),("雲|くも","A4:1 B4:.5 A4:.5"),("か","F4:2")],
    [("匂|にお","E4:1 C4:1"),("い","E4:1"),("ぞ","F4:1"),("出|い","E4:1"),("ず","E4:.5 C4:.5"),("る","B3:2")],
    [("いざや","A4:1 A4:1 B4:2"),("いざや","A4:1 A4:1 B4:2")],
    [("見|み","E4:1"),("に","F4:1"),("ゆかん","B4:.5 A4:.5 F4:1 E4:4")],
  ]),
  dict(id="demo-amazing", title="Amazing Grace", artist="John Newton", language="en", bpm=84, root="G2", lines=[
    [("Amazing","D4:1 G4:2 B4:.5 G4:.5"),("grace,","B4:2"),("how","A4:1"),("sweet","G4:2"),("the","E4:1"),("sound","D4:2")],
    [("That","D4:1"),("saved","G4:2"),("a","B4:.5 G4:.5"),("wretch","B4:2"),("like","A4:1"),("me","D5:5")],
    [("I","B4:1"),("once","D5:2"),("was","B4:.5 D5:.5"),("lost,","B4:2"),("but","G4:1"),("now","D4:2"),("am","E4:1"),("found","G4:2")],
    [("Was","E4:1"),("blind,","D4:2"),("but","D4:1"),("now","G4:2"),("I","B4:.5 G4:.5"),("see","B4:2 A4:1 G4:5")],
  ]),
  dict(id="demo-greensl", title="Greensleeves", artist="Traditional", language="en", bpm=100, root="A2", lines=[
    [("Alas,","A4:1 C5:2"),("my","D5:1"),("love,","E5:1.5 F5:.5"),("you","E5:1"),("do","D5:2"),("me","B4:1"),("wrong","G4:1.5 A4:.5")],
    [("To","B4:1"),("cast","C5:2"),("me","A4:1"),("off","A4:1.5 G#4:.5"),("discourteously","A4:1 B4:2 G#4:1 E4:2")],
    [("For","A4:1"),("I","C5:2"),("have","D5:1"),("loved","E5:1.5 F5:.5"),("you","E5:1"),("well","D5:2"),("and","B4:1"),("long","G4:1.5 A4:.5")],
    [("Delighting","B4:1 C5:1.5 B4:.5"),("in","A4:1"),("your","G#4:1.5 F#4:.5"),("company","G#4:1 A4:2 A4:3")],
  ]),
]

def tone(freq, seconds, kind):
    t = np.arange(int(seconds * RATE)) / RATE
    if kind == "voice":  # a soft sung "ooh": vibrato, a little second harmonic
        vib = 1 + 0.006 * np.sin(2 * np.pi * 5.4 * t) * np.clip((t - 0.25) / 0.3, 0, 1)
        phase = 2 * np.pi * np.cumsum(freq * vib) / RATE
        wave = np.sin(phase) + 0.28 * np.sin(2 * phase) + 0.08 * np.sin(3 * phase)
        env = np.clip(t / 0.05, 0, 1) * np.clip((seconds - t) / 0.08, 0, 1)
        return 0.32 * wave * env
    if kind == "box":  # a music box: bright, dies away
        wave = np.sin(2 * np.pi * freq * t) + 0.5 * np.sin(2 * np.pi * 2 * freq * t) * np.exp(-6 * t) + 0.2 * np.sin(2 * np.pi * 3.01 * freq * t) * np.exp(-9 * t)
        return 0.22 * wave * np.exp(-2.6 * t) * np.clip(t / 0.004, 0, 1)
    # pad: a held low note with a slow swell
    wave = np.sin(2 * np.pi * freq * t) + 0.4 * np.sin(2 * np.pi * 2 * freq * t) + 0.5 * np.sin(2 * np.pi * 1.5 * freq * t)
    return 0.07 * wave * (0.75 + 0.25 * np.sin(2 * np.pi * 0.2 * t)) * np.clip(t / 1.5, 0, 1) * np.clip((seconds - t) / 2.0, 0, 1)

def hz(m): return 440 * 2 ** ((m - 69) / 12)

def mix(buffer, sound, at):
    start = int(at * RATE)
    end = min(start + len(sound), len(buffer))
    buffer[start:end] += sound[: end - start]

def build(song, out_dir, ffmpeg, covers):
    beat = 60 / song["bpm"]
    lead = 3.0
    at = lead
    notes, lines = [], []
    for line in song["lines"]:
        words, ruby, chars = [], [], 0
        for text, spec in line:
            parts = [p.split(":") for p in spec.split()]
            word_start = at
            for name, beats in parts:
                length = float(beats) * beat
                if text != "_":
                    notes.append({"t": round(at, 3), "d": round(length * 0.94, 3), "p": midi(name)})
                at += length
            if text == "_": continue
            shown, _, reading = text.partition("|")
            if reading: ruby.append({"s": chars, "e": chars + len(shown), "r": reading})
            joiner = "" if song["language"] == "ja" else " "
            words.append({"t": round(word_start, 3), "d": round(at - word_start, 3), "text": shown + joiner})
            chars += len(shown + joiner)
        entry = {"start": words[0]["t"], "end": round(at, 3), "words": words}
        if ruby: entry["ruby"] = ruby
        lines.append(entry)
        at += beat  # a breath between lines
    duration = at + 2.5

    backing = np.zeros(int(duration * RATE)); vocal = np.zeros_like(backing)
    mix(backing, tone(hz(midi(song["root"])), duration - 0.5, "pad"), 0.2)
    mix(backing, tone(hz(midi(song["root"]) + 7), duration - 0.5, "pad") * 0.6, 0.2)
    for count in range(4):  # count-in
        mix(backing, tone(hz(midi(song["root"]) + 36), 0.25, "box") * 0.7, lead - (4 - count) * beat if lead >= 4 * beat else count * lead / 4)
    for note in notes:
        mix(backing, tone(hz(note["p"] + 12), max(note["d"], 0.9), "box"), note["t"])
        mix(backing, tone(hz(note["p"] - 12), note["d"], "box") * 0.5, note["t"])
        mix(vocal, tone(hz(note["p"]), note["d"], "voice"), note["t"])

    work = out_dir / "_work" / song["id"]; work.mkdir(parents=True, exist_ok=True)
    files = {}
    for role, data, rate in (("instrumental", backing, "192k"), ("vocals", vocal, "128k")):
        wav = work / f"{role}.wav"
        sf.write(wav, np.stack([data, data], axis=1), RATE, subtype="PCM_16")
        m4a = work / f"{role}.m4a"
        subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "aac", "-b:a", rate, str(m4a)], check=True)
        files[role] = m4a
    cover = Path(covers) / f"{song['id']}.jpg"
    if cover.exists(): files["cover"] = cover

    pitches = [n["p"] for n in notes]
    melody = {"notes": notes, "low": min(pitches), "high": max(pitches)}
    lyrics = {"source": "lookup-timed+aligned", "language": song["language"], "lines": lines}
    manifest = {
        "format": "utabako-song", "version": 1, "id": song["id"], "title": song["title"], "artist": song["artist"],
        "duration": round(duration, 3), "source": {"kind": "file", "name": f"{song['title']}.wav"},
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "files": {role: ("cover.jpg" if role == "cover" else path.name) for role, path in files.items()},
        "lyricsSource": lyrics["source"], "language": song["language"], "hasFurigana": any("ruby" in l for l in lines),
        "noteCount": len(notes), "lineCount": len(lines),
    }
    target = out_dir / f"{song['artist']} - {song['title']} [{song['id']}].uta"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        archive.writestr("melody.json", json.dumps(melody, ensure_ascii=False))
        archive.writestr("lyrics.json", json.dumps(lyrics, ensure_ascii=False))
        for role, path in files.items():
            archive.write(path, "cover.jpg" if role == "cover" else path.name)
    (out_dir / "_work" / f"{song['id']}.notes.json").write_text(json.dumps(notes))
    print(f"{song['id']}: {len(notes)} notes, {len(lines)} lines, {duration:.1f}s")

if __name__ == "__main__":
    out_dir, ffmpeg, covers = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
    out_dir.mkdir(parents=True, exist_ok=True)
    if len(sys.argv) > 4 and sys.argv[4] == "--list":
        print(json.dumps([{k: s[k] for k in ("id", "title", "artist")} for s in SONGS], ensure_ascii=False))
    else:
        for song in SONGS: build(song, out_dir, ffmpeg, covers)
