/** A frame is overdue once this long has passed without one: the stand-in takes over from here. */
export const FRAME_OVERDUE_MS = 100
/** How often the stand-in steps while no frames are coming. */
export const STAND_IN_EVERY_MS = 33

/** The browser's clocks, named so that a test can supply its own. */
export interface Clocks {
  requestFrame(callback: (now: number) => void): number
  cancelFrame(id: number): void
  every(ms: number, callback: () => void): () => void
  now(): number
}

const browser: Clocks = {
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  every: (ms, callback) => {
    const id = setInterval(callback, ms)
    return () => clearInterval(id)
  },
  now: () => performance.now(),
}

/**
 * Calls `step` once for every frame the window draws. If the window stops
 * drawing while the song plays on (it is hidden, or the system has stopped
 * giving it frames), a timer steps in its place until frames come back, so
 * that the singing is still heard and scored. Returns the way to stop it.
 */
export function startHeartbeat(step: (now: number) => void, clocks: Clocks = browser): () => void {
  let lastFrame = clocks.now()
  let frame = clocks.requestFrame(function onFrame(now) {
    frame = clocks.requestFrame(onFrame)
    lastFrame = now
    step(now)
  })
  const stopStandIn = clocks.every(STAND_IN_EVERY_MS, () => {
    const now = clocks.now()
    if (now - lastFrame >= FRAME_OVERDUE_MS) step(now)
  })
  return () => {
    clocks.cancelFrame(frame)
    stopStandIn()
  }
}
