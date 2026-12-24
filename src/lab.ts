// Local-only XRift host doubles. No microphones or real player IDs.
import {
  type GrabbableContextValue,
  type GrabbableEntry,
  type InstanceEventContextValue,
  type VoiceVolumeOverrideContextValue,
  type ServerClockContextValue,
} from '@xrift/world-components'
import type { Address, Packet } from './radio.ts'

export const labId = 'demo-relay'
// Browser regression fixture. Only the two explicit test pages share the local control bus.
const query = new URLSearchParams(location.search)
export const role = query.get('role')
export const paired = role === 'guest' || role === 'sender'
export const unit = role === 'sender' ? 2 : 1
const bus = paired ? new BroadcastChannel('relay-test-' + query.get('pair')) : null
const topic = 'relay04:v3:' + labId
export const key = (n: number) => 'relay04:' + labId + ':' + n
const entries = new Map<string, GrabbableEntry>()
const holds = new Set<() => void>()
const subscriptions = new Map<string, Set<(payload: unknown) => void>>()
const overrides = new Map<string, number>()
let grabbed: string | null = null
const peers = paired ? [role === 'guest' ? 'Aoi' : 'Guest'] : ['Aoi', 'Ren', 'Mugi']
if (bus)
  bus.onmessage = ({ data }) => {
    subscriptions.get(topic)?.forEach((f) => f({ senderId: peers[0], timestamp: data.at, payload: data }))
  }
export const stats = {
  sent: [] as Packet[],
  voice: [] as string[],
  here: '',
  peers,
  receiving: '',
  realHold: false,
}

export const clock: ServerClockContextValue = {
  now: Date.now,
  synced: true,
  uncertainty: 0,
  timeJumpCount: 0,
  lastTimeJumpMs: 0,
}
export const user = (id: string) => ({ id, displayName: id, avatarUrl: null, isGuest: false })
export const labGrab: GrabbableContextValue = {
  registerGrabbable(id, entry) {
    entries.set(id, entry)
  },
  unregisterGrabbable(id) {
    entries.delete(id)
  },
  getGrabbedId: () => grabbed,
  subscribeGrabbedId(fn) {
    holds.add(fn)
    return () => holds.delete(fn)
  },
  isHeld: (id) =>
    id === grabbed || (!!grabbed && (paired ? id === key(3 - unit) : [2, 3, 4].some((n) => id === key(n)))),
  isHeldByMe: (id) => id === grabbed,
}
export const events: InstanceEventContextValue = {
  subscribe(name, fn) {
    if (!subscriptions.has(name)) subscriptions.set(name, new Set())
    const list = subscriptions.get(name)!
    list.add(fn)
    return () => list.delete(fn)
  },
  emit(name, data) {
    if (name !== topic) return
    const p = data as Packet
    bus?.postMessage(p)
    stats.sent.push(p)
    if (stats.sent.length > 60) stats.sent.shift()
    stats.here = p.kind === 'leave' ? '' : p.session
  },
}
export const voice: VoiceVolumeOverrideContextValue = {
  getOverrides: () => overrides,
  setOverride(id, level) {
    stats.voice.push('set ' + id)
    overrides.set(id, level)
    stats.receiving = id
  },
  clearOverride(id) {
    stats.voice.push('clear ' + id)
    overrides.delete(id)
    stats.receiving = ''
  },
  clearAll() {
    throw Error('unexpected clearAll')
  },
}

export function grab(on: boolean) {
  grabbed = on ? key(unit) : null
  holds.forEach((f) => f())
}

export function useButton(on: boolean) {
  if (!grabbed) return
  const e = entries.get(grabbed)
  if (e) (on ? e.onUseStart : e.onUseEnd)?.({ hand: 'right', transform: e.getTransform() })
}
export function lift() {
  if (grabbed) entries.get(grabbed)?.setHeldPose({ x: 1.7, y: 1.214, z: 0.604 }, { x: 0, y: 0, z: 0, w: 1 }, 1)
}
export function incoming(index: number, kind: Packet['kind'], to: Address) {
  const at = Date.now()
  const payload: Packet = { unit: ([2, 3, 4] as const)[index], session: 'demo0000000' + index, at, kind, to }
  subscriptions.get(topic)?.forEach((f) => f({ senderId: peers[index], timestamp: at, payload }))
}
export function txAudience() {
  const p = stats.sent.at(-1)
  if (p?.kind !== 'talk') return ''
  if (p.to === 0) return peers.join(' ・ ')
  const index = typeof p.to === 'number' ? p.to - 1 : Number(p.to.slice(-1))
  return peers[index] ?? ''
}
