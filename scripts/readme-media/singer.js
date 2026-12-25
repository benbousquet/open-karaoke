(() => {
  if (window.__demoSingerInstalled) return
  window.__demoSingerInstalled = true
  if (!localStorage.getItem('singer')) localStorage.setItem('singer', 'Mika')
  const devices = navigator.mediaDevices
  const fake = (deviceId, label) => ({ kind: 'audioinput', deviceId, label, groupId: deviceId, toJSON() { return { kind: this.kind, deviceId, label, groupId: deviceId } } })
  devices.enumerateDevices = async () => [fake('built-in', 'MacBook Pro Microphone'), fake('usb', 'USB Karaoke Microphone')]
  let context
  // Deterministic "human" wobble, so two runs sing the same way.
  let seed = 11
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  devices.getUserMedia = async () => {
    context ??= new AudioContext()
    await context.resume()
    const out = context.createMediaStreamDestination()
    const voice = context.createOscillator()
    const level = context.createGain()
    const wobble = context.createOscillator()
    const depth = context.createGain()
    voice.type = 'triangle'
    level.gain.value = 0
    wobble.frequency.value = 5.6
    depth.gain.value = 0
    wobble.connect(depth).connect(voice.detune)
    voice.connect(level).connect(out)
    voice.start(); wobble.start()
    const plan = window.__demoSong
    const now = context.currentTime
    if (!plan) { // not in a song (the microphone test): a steady hum
      voice.frequency.value = 220
      level.gain.setTargetAtTime(0.35, now, 0.1)
      return out.stream
    }
    const hz = (midi) => 440 * 2 ** ((midi - 69) / 12)
    // The app allows 80 ms for sound to reach it, so the pretend singer is that late.
    const zero = now + (plan.lead ?? 0.08)
    plan.notes.forEach((note, index) => {
      const start = zero + note.t + (random() - 0.4) * 0.07
      if (start < now + 0.02) return
      const end = start + note.d - 0.03
      const roll = random()
      const missed = plan.misses?.includes(index)
      // Mostly on the note, a little flat or sharp; sometimes sliding up into it; a few wrong.
      const offset = missed ? (random() > 0.5 ? 2.2 : -2.6) : (random() - 0.5) * 0.36
      const target = hz(note.p + offset)
      if (roll < 0.22 && !missed) {
        voice.frequency.setValueAtTime(hz(note.p - 1.4), start)
        voice.frequency.exponentialRampToValueAtTime(target, start + 0.13)
      } else voice.frequency.setValueAtTime(target, start)
      // Softer at the start and the end of the song, fuller in the middle, like a singer warming up.
      const place = index / Math.max(plan.notes.length - 1, 1)
      const loud = 0.12 + 0.6 * Math.sin(Math.PI * place) ** 1.5 + random() * 0.06
      level.gain.setValueAtTime(0, start)
      level.gain.linearRampToValueAtTime(loud, start + 0.03)
      level.gain.setValueAtTime(loud, end - 0.04)
      level.gain.linearRampToValueAtTime(0, end)
      depth.gain.setValueAtTime(0, start)
      if (note.d > 0.9) depth.gain.linearRampToValueAtTime(42, start + 0.45) // vibrato on held notes, in cents
      depth.gain.setValueAtTime(0, end)
    })
    return out.stream
  }
})()
