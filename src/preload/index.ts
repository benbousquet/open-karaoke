import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AccountState, RemoteInfo, AppState, PhoneMicReading, RemoteCommand, UpdateStatus } from '@shared/types'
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
  getAccount: () => ipcRenderer.invoke('account:get'),
  onAccount: (listener) => {
    const handler = (_event: IpcRendererEvent, account: AccountState) => listener(account)
    ipcRenderer.on('account', handler)
    return () => ipcRenderer.off('account', handler)
  },
  signIn: (provider, landing) => ipcRenderer.invoke('account:signIn', provider, landing),
  cancelSignIn: () => ipcRenderer.invoke('account:cancel'),
  signOut: () => ipcRenderer.invoke('account:signOut'),
  renameAccount: (nickname) => ipcRenderer.invoke('account:rename', nickname),
  deleteAccount: () => ipcRenderer.invoke('account:delete'),
  openPolicy: (page) => ipcRenderer.invoke('account:policy', page),
  shareInfo: (songId) => ipcRenderer.invoke('charts:shareInfo', songId),
  shareChart: (songId) => ipcRenderer.invoke('charts:share', songId),
  rateChart: (songId, good) => ipcRenderer.invoke('charts:rate', songId, good),
  usePublicScores: (on) => ipcRenderer.invoke('scores:use', on),
  startTurn: (songId) => ipcRenderer.invoke('turn:start', songId),
  finishTurn: (run) => ipcRenderer.invoke('turn:finish', run),
  publishTurn: (turnId, singer) => ipcRenderer.invoke('turn:publish', turnId, singer),
  publicBoard: (songId) => ipcRenderer.invoke('scores:board', songId),
  publicReplay: (scoreId) => ipcRenderer.invoke('scores:replay', scoreId),
  useSharedCharts: (on) => ipcRenderer.invoke('charts:use', on),
  bootPhone: (id) => ipcRenderer.invoke('phones:boot', id),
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
  coverAudio: (id) => ipcRenderer.invoke('performance:audio', id),
  coverMusic: (id) => ipcRenderer.invoke('performance:music', id),
  deleteCover: (id) => ipcRenderer.invoke('performance:deleteCover', id),
  removePerformance: (id) => ipcRenderer.invoke('performance:remove', id),
  revealCover: (id) => ipcRenderer.invoke('performance:reveal', id),
  exportCover: (wav, name, title) => ipcRenderer.invoke('performance:export', wav, name, title),
  setScoring: (mode) => ipcRenderer.invoke('settings:scoring', mode),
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
