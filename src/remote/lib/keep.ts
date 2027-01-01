/**
 * Keeps the answer to a slow question for a while, so asking again soon does
 * not ask the computer (and through it, YouTube) again. A failed answer is
 * not kept. `now` is the clock, passed in so this can be tested.
 */
export function keepFor<T>(ms: number, ask: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let kept: { at: number; answer: Promise<T> } | null = null
  return () => {
    if (!kept || now() - kept.at > ms) {
      const mine = { at: now(), answer: ask() }
      kept = mine
      mine.answer.catch(() => {
        if (kept === mine) kept = null
      })
    }
    return kept.answer
  }
}
