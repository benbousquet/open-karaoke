import { t } from '@shared/i18n'
import { forwardRef } from 'react'
import type { LyricLine } from '@shared/types'
import { LyricsLines, type LyricsHandle } from './LyricsLines'

export { currentLine, type LyricsHandle } from './LyricsLines'

/** The lyrics of the singing screen, in the app's own words (see LyricsLines, which draws them). */
export const LyricsView = forwardRef<LyricsHandle, { lines: LyricLine[] }>(function LyricsView({ lines }, ref) {
  return <LyricsLines ref={ref} lines={lines} labels={{ none: t('stage.noLyrics'), interlude: t('stage.interlude') }} />
})
