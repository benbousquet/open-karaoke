import type { MicDevice } from '@shared/types'

const KEY = 'micDeviceIds'
/** No more than this many of the Mac's microphones at once. */
export const MAX_MICS = 4
/** Fired on `window` whenever the choice of microphones changes, wherever it was made. */
export const MIC_CHANGED = 'utabako-mic-changed'

/** The ids of the chosen microphones. Empty means "whatever the system is using". */
export function loadMicDevices(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string').slice(0, MAX_MICS) : []
  } catch {
    return []
  }
}

export function chooseMics(deviceIds: string[]): void {
  const next = [...new Set(deviceIds)].slice(0, MAX_MICS)
  if (JSON.stringify(next) === JSON.stringify(loadMicDevices())) return
  localStorage.setItem(KEY, JSON.stringify(next))
  window.dispatchEvent(new Event(MIC_CHANGED))
}

/** Tick or untick one microphone. */
export function toggleMic(deviceId: string): void {
  const chosen = loadMicDevices()
  chooseMics(chosen.includes(deviceId) ? chosen.filter((id) => id !== deviceId) : [...chosen, deviceId])
}

/**
 * The microphones this Mac has. The browser only reveals their names once
 * microphone access has been granted, so before that they are numbered.
 */
export async function listMics(): Promise<MicDevice[]> {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
  return devices
    .filter((device) => device.kind === 'audioinput' && device.deviceId !== 'default' && device.deviceId !== 'communications')
    .map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` }))
}

// Raw sound: phone-call clean-up (echo cancelling, noise removal, auto gain) mangles sustained notes.
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }

/** Open one microphone ('' = the system's). A chosen one that has been unplugged falls back to the system's. */
export async function openMicStream(deviceId = ''): Promise<MediaStream> {
  if (!deviceId) return navigator.mediaDevices.getUserMedia({ audio: RAW })
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...RAW, deviceId: { exact: deviceId } } })
  } catch {
    return navigator.mediaDevices.getUserMedia({ audio: RAW })
  }
}
