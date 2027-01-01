import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { RemoteInfo, AppState, PhoneMicReading, RemoteCommand, UpdateStatus } from '@shared/types'
import type { WatchInfo } from '@shared/watchParty'
import type { UtabakoApi } from './api'

const api: UtabakoApi = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: AppState) => listener(state)
    ipcRenderer.on('state', handler)
    return () => ipcRenderer.off('state', handler)
  },
  getRemote: () => ipcRenderer.invoke('remote:get'),
  setRemoteVia: (via) => ipcRenderer.invoke('remote:setVia', via),
  onRemote: (listener) => {
    const handler = (_event: IpcRendererEvent, remote: RemoteInfo) => listener(remote)
    ipcRenderer.on('remote', handler)
    return () => ipcRenderer.off('remote', handler)
  },
  useSharedCharts: (on) => ipcRenderer.invoke('charts:use', on),
  bootPhone: (id, block) => ipcRenderer.invoke('phones:boot', id, block),
  setDoor: (ask, guests) => ipcRenderer.invoke('door:set', ask, guests),
  answerDoor: (key, letIn) => ipcRenderer.invoke('door:answer', key, letIn),
  letEveryoneIn: () => ipcRenderer.invoke('door:letAll'),
  setCloud: (on) => ipcRenderer.invoke('cloud:set', on),
  remoteHelp: () => ipcRenderer.invoke('remote:help'),
  openFirewall: () => ipcRenderer.invoke('remote:openFirewall'),
  videoInfo: (url) => ipcRenderer.invoke('video:info', url),
  addVideo: (request) => ipcRenderer.invoke('video:add', request),
  importFile: () => ipcRenderer.invoke('file:import'),
  queueSong: (songId, singer, key) => ipcRenderer.invoke('queue:add', songId, singer, key),
  setQueueKey: (id, key) => ipcRenderer.invoke('queue:key', id, key),
  removeFromQueue: (id) => ipcRenderer.invoke('queue:remove', id),
  moveInQueue: (id, delta) => ipcRenderer.invoke('queue:move', id, delta),
  startNext: () => ipcRenderer.invoke('stage:next'),
  singNow: (songId, singer) => ipcRenderer.invoke('stage:sing', songId, singer),
  finishSong: () => ipcRenderer.invoke('stage:finish'),
  songInKey: (songId, semitones, tempo) => ipcRenderer.invoke('song:key', songId, semitones, tempo),
  openPractice: (songId) => ipcRenderer.invoke('practice:open', songId),
  recordScore: (songId, singer, score, key, mode) => ipcRenderer.invoke('score:record', songId, singer, score, key, mode),
  performances: () => ipcRenderer.invoke('performance:list'),
  savePerformance: (draft, wav) => ipcRenderer.invoke('performance:save', draft, wav),
  coverAudio: (id, which) => ipcRenderer.invoke('performance:audio', id, which),
  polishCover: (id, wav, settings) => ipcRenderer.invoke('performance:polish', id, wav, settings),
  unpolishCover: (id) => ipcRenderer.invoke('performance:unpolish', id),
  coverMusic: (id) => ipcRenderer.invoke('performance:music', id),
  deleteCover: (id) => ipcRenderer.invoke('performance:deleteCover', id),
  removePerformance: (id) => ipcRenderer.invoke('performance:remove', id),
  revealCover: (id) => ipcRenderer.invoke('performance:reveal', id),
  exportCover: (wav, name, title) => ipcRenderer.invoke('performance:export', wav, name, title),
  setScoring: (mode) => ipcRenderer.invoke('settings:scoring', mode),
  setEfficiency: (on, keepVideo) => ipcRenderer.invoke('settings:efficiency', on, keepVideo),
  search: (query) => ipcRenderer.invoke('search', query),
  recommendations: () => ipcRenderer.invoke('recommend'),
  songScores: (songId) => ipcRenderer.invoke('score:get', songId),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  onUpdate: (listener) => {
    const handler = (_event: IpcRendererEvent, status: UpdateStatus | null) => listener(status)
    ipcRenderer.on('update', handler)
    return () => ipcRenderer.off('update', handler)
  },
  allowMicrophone: () => ipcRenderer.invoke('mic:allow'),
  reportMics: (mics, micIds) => ipcRenderer.send('mic:devices', mics, micIds),
  onMicSelect: (listener) => {
    const handler = (_event: IpcRendererEvent, deviceIds: string[]) => listener(deviceIds)
    ipcRenderer.on('mic-select', handler)
    return () => ipcRenderer.off('mic-select', handler)
  },
  reportStage: (status) => ipcRenderer.send('stage:status', status),
  onPhoneMic: (listener) => {
    const handler = (_event: IpcRendererEvent, client: string, readings: PhoneMicReading[]) => listener(client, readings)
    ipcRenderer.on('phone-mic', handler)
    return () => ipcRenderer.off('phone-mic', handler)
  },
  onDirectOffer: (listener) => {
    const handler = (_event: IpcRendererEvent, id: string, client: string, sdp: string) => listener(id, client, sdp)
    ipcRenderer.on('direct-offer', handler)
    return () => ipcRenderer.off('direct-offer', handler)
  },
  answerDirect: (id, sdp) => ipcRenderer.send('direct:answer', id, sdp),
  directMic: (client, readings) => ipcRenderer.send('direct:mic', client, readings),
  getWatchParty: () => ipcRenderer.invoke('watch:get'),
  startWatchParty: () => ipcRenderer.invoke('watch:start'),
  stopWatchParty: () => ipcRenderer.invoke('watch:stop'),
  onWatchParty: (listener) => {
    const handler = (_event: IpcRendererEvent, info: WatchInfo) => listener(info)
    ipcRenderer.on('watch', handler)
    return () => ipcRenderer.off('watch', handler)
  },
  onWatchOffer: (listener) => {
    const handler = (_event: IpcRendererEvent, id: string, client: string, name: string, sdp: string) => listener(id, client, name, sdp)
    ipcRenderer.on('watch-offer', handler)
    return () => ipcRenderer.off('watch-offer', handler)
  },
  answerWatch: (id, reply) => ipcRenderer.send('watch:answer', id, reply),
  onWatchBye: (listener) => {
    const handler = (_event: IpcRendererEvent, client: string, removed?: 'blocked' | 'away') => listener(client, removed)
    ipcRenderer.on('watch-bye', handler)
    return () => ipcRenderer.off('watch-bye', handler)
  },
  onRemoteCommand: (listener) => {
    const handler = (_event: IpcRendererEvent, command: RemoteCommand) => listener(command)
    ipcRenderer.on('remote-command', handler)
    return () => ipcRenderer.off('remote-command', handler)
  },
  openEditor: (songId) => ipcRenderer.invoke('editor:open', songId),
  saveEdit: (songId, changes) => ipcRenderer.invoke('editor:save', songId, changes),
  revealSong: (songId) => ipcRenderer.invoke('song:reveal', songId),
  deleteSong: (songId) => ipcRenderer.invoke('song:delete', songId),
  dismissJob: (songId) => ipcRenderer.invoke('job:dismiss', songId),
}

contextBridge.exposeInMainWorld('utabako', api)
