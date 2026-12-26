/**
 * Which speakers the app plays through.
 *
 * Left alone, sound goes to whatever the system is set to. Choosing a device
 * here sends the music (and the beeps of the microphone check, and the
 * fanfare on the results) to that device instead, without touching the
 * system's own setting.
 */

const OUTPUT_KEY = 'outputDeviceId'
/** Fired on `window` when the choice changes, so a song that is playing can move over at once. */
export const OUTPUT_CHANGED = 'utabako:output-changed'

export interface OutputDevice {
  id: string
  label: string
}

/** The chosen device's id; '' means "whatever the system is using". */
export function loadOutputDevice(): string {
  return localStorage.getItem(OUTPUT_KEY) ?? ''
}

export function saveOutputDevice(id: string): void {
  if (id) localStorage.setItem(OUTPUT_KEY, id)
  else localStorage.removeItem(OUTPUT_KEY)
  window.dispatchEvent(new Event(OUTPUT_CHANGED))
}

/** The speakers, headphones and displays the system can play through right now. */
export async function listOutputs(): Promise<OutputDevice[]> {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
  return (
    devices
      // The browser lists the system's own choice twice more under these two names; they are not devices.
      .filter((device) => device.kind === 'audiooutput' && device.deviceId !== 'default' && device.deviceId !== 'communications')
      .map((device, index) => ({ id: device.deviceId, label: device.label || `Speaker ${index + 1}` }))
  )
}

type Routable = AudioContext & { setSinkId?: (id: string) => Promise<void> }

/**
 * Send everything this audio context plays to the chosen device.
 * If that device has gone (unplugged, switched off), fall back to the system's.
 */
export async function applyOutput(context: AudioContext): Promise<void> {
  const route = (context as Routable).setSinkId?.bind(context)
  if (!route || context.state === 'closed') return
  try {
    await route(loadOutputDevice())
  } catch {
    await route('').catch(() => undefined)
  }
}

/**
 * Keep an audio context on the chosen device for as long as it lives: now,
 * and again whenever the choice changes. Returns the function that stops following.
 */
export function followOutput(context: AudioContext): () => void {
  const apply = () => void applyOutput(context)
  apply()
  window.addEventListener(OUTPUT_CHANGED, apply)
  return () => window.removeEventListener(OUTPUT_CHANGED, apply)
}

/**
 * Play two soft rising notes through the chosen speakers, so the choice can be
 * heard before a song is started.
 */
export async function playTestSound(): Promise<void> {
  const context = new AudioContext()
  await applyOutput(context)
  await context.resume().catch(() => undefined)
  const start = context.currentTime + 0.05
  ;[659.25, 987.77].forEach((hz, index) => {
    const from = start + index * 0.2
    const tone = context.createOscillator()
    const level = context.createGain()
    tone.type = 'sine'
    tone.frequency.value = hz
    // Fade in and out so the notes do not click.
    level.gain.setValueAtTime(0, from)
    level.gain.linearRampToValueAtTime(0.22, from + 0.02)
    level.gain.exponentialRampToValueAtTime(0.001, from + 0.42)
    tone.connect(level).connect(context.destination)
    tone.start(from)
    tone.stop(from + 0.45)
  })
  setTimeout(() => void context.close(), 1200)
}
