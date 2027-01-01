/**
 * Features that are in the code but not switched on for users yet.
 *
 * A feature that is off here does nothing and shows nothing: no setting, no
 * request, no mention. Turning one on is a one-word change, made when the
 * feature is ready to be released.
 */
export const features = {
  /**
   * Shared charts: looking up timings and a pitch map someone else has tuned
   * for a video. Off: it went out in 0.3.9 before it was meant to, and the
   * charts database it asks does not exist yet.
   */
  sharedCharts: false,
}
