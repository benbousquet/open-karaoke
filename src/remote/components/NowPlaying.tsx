import type { RemoteCommand } from '@shared/types'
import { isLive } from '../lib/sound'
import { useRemote } from '../remote'
import { Icon, type IconName } from './Icon'

/** The song in progress, with its transport buttons: restart, pause or resume, stop, next singer. */
export function NowPlaying() {
  const { state, t, control } = useRemote()
  const now = state.nowPlaying
  const playing = isLive(state.stage)
  // "Next singer" needs someone whose song is ready to go.
  const ready = state.queue.some((item) => item.status === 'ready')
  const toggle = state.stage.phase === 'paused' ? 'resume' : 'pause'
  const keys: { command: RemoteCommand; word: IconName & ('restart' | 'pause' | 'resume' | 'stop' | 'next'); enabled: boolean; main?: boolean }[] = [
    { command: 'restart', word: 'restart', enabled: playing },
    { command: 'toggle', word: toggle, enabled: playing, main: true },
    { command: 'stop', word: 'stop', enabled: playing },
    { command: 'next', word: 'next', enabled: ready },
  ]

  return (
    <div className="deck" id="deck" data-idle={String(!now)}>
      <div className="deck-label">{now ? t('nowSinging') : t('nothingOn')}</div>
      <div className="deck-title">{now ? t('singerWith', { singer: now.singer, title: now.title }) : t('idleTitle')}</div>
      <div className="transport">
        {keys.map(({ command, word, enabled, main }) => (
          <button className={main ? 'key main' : 'key'} data-control={command} disabled={!enabled} key={command} onClick={() => control(command)}>
            <Icon name={word} size={22} />
            <span>{t(word)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
