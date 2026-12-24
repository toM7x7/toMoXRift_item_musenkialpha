// Instance events carry intent only. No media, display name or claimed user ID.
export const SLOTS = [1, 2, 3, 4] as const
export type Slot = (typeof SLOTS)[number]
export type Address = 0 | 1 | 2 | 3 | string // 0 = ALL, string = one grab session
export const HOLD_MS = 340
export const MAX_TALK_MS = 20_000
export const LEASE_MS = 650
export const LEVEL = 0.78
const PULSE_MS = 220
const BEACON_MS = 1800
const PEER_MS = BEACON_MS * 2.5

export type Packet = {
  unit: Slot
  session: string
  at: number
  kind: 'idle' | 'talk' | 'leave'
  to: Address
}
export type Event = { senderId: string; timestamp: number; payload: unknown }
export type Voice = {
  getOverrides(): ReadonlyMap<string, number>
  setOverride(id: string, volume: number): void
  clearOverride(id: string): void
}
export type Cue = 'tune' | 'tx' | 'rx' | 'end'
export type View = {
  state: 'ready' | 'tx' | 'rx' | 'blocked' | 'offline' | 'lost' | 'limit'
  source?: 'ALL' | '個別' | 'CH'
  address: string
  caption: string
  peers: number
}
export interface Ports {
  now(): number
  active(): boolean
  // null unless this slot is held remotely AND the sender is still in the room
  remote(slot: Slot, senderId: string): string | null
  voice: Voice
  send(packet: Packet): void
  cue(sound: Cue): void
}
type Peer = Packet & { id: string; name: string; received: number }

function isSession(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]{12,32}$/.test(value)
}

function valid(p: unknown): p is Packet {
  if (!p || typeof p !== 'object') return false
  const v = p as Packet
  return (
    SLOTS.includes(v.unit) &&
    isSession(v.session) &&
    Number.isFinite(v.at) &&
    ['idle', 'talk', 'leave'].includes(v.kind) &&
    (v.to === 0 || v.to === 1 || v.to === 2 || v.to === 3 || isSession(v.to))
  )
}

/** Only use an empty per-user slot. Yield to a stage or silence zone, including a zero. */
class Receiver {
  owner: string | null = null
  voice: Voice
  constructor(voice: Voice) {
    this.voice = voice
  }

  switchTo(next: string | null) {
    if (!next && !this.owner) return
    const map = this.voice.getOverrides()
    // A host may publish its new map on the next render. A fast release still
    // needs to cancel the pending override. Never clear another observed level.
    if (this.owner && map.has(this.owner) && map.get(this.owner) !== LEVEL) this.owner = null
    if (this.owner === next) return
    if (this.owner) {
      this.voice.clearOverride(this.owner)
      this.owner = null
    }
    if (next && !map.has(next)) {
      this.voice.setOverride(next, LEVEL)
      this.owner = next
    }
  }
}

/** One local Grab. Visible windows keep their receive session even without input focus. */
export class Radio {
  readonly unit: Slot
  readonly session: string
  readonly self: string
  private io: Ports
  private receiver: Receiver
  private peers = new Map<Slot, Peer>()
  private newest = new Map<string, number>()
  private route: Address = 1
  private pressed: number | null = null
  private talking = false
  private limit = false
  private lastSend = -Infinity
  private previous: number
  private incoming: Peer | undefined
  private closed = false

  constructor(unit: Slot, session: string, self: string, io: Ports) {
    this.unit = unit
    this.session = session
    this.self = self
    this.io = io
    this.receiver = new Receiver(io.voice)
    this.previous = io.now()
    this.tick()
  }

  private emit(kind: Packet['kind'], now: number) {
    // A stop in the same millisecond must still sort after a talk.
    this.lastSend = Math.max(now, this.lastSend + 0.001)
    this.io.send({ unit: this.unit, session: this.session, at: this.lastSend, kind, to: this.route })
  }

  private target() {
    return [...this.peers.values()].find((p) => p.session === this.route)
  }

  private canTalk() {
    return typeof this.route === 'number' || !!this.target()
  }

  private tune() {
    const options: Address[] = [1, 2, 3, 0]
    for (const slot of SLOTS) {
      const p = this.peers.get(slot)
      if (p) options.push(p.session)
    }
    this.route = options[(options.indexOf(this.route) + 1) % options.length]
    this.io.cue('tune')
  }

  down() {
    if (this.closed || !this.io.active() || this.pressed !== null) return
    this.limit = false
    this.pressed = this.io.now()
  }

  // mouseup can be lost when another window takes focus. Never treat that as a tap.
  cancelPress() {
    if (this.closed) return
    this.pressed = null
    this.limit = false
    if (!this.io.active()) return this.close()
    if (this.talking) this.stop(this.io.now())
    this.tick()
  }

  up() {
    if (this.closed || this.pressed === null) return
    const now = this.io.now()
    const elapsed = now - this.pressed
    this.pressed = null
    if (!this.io.active()) return this.close()
    if (this.talking) this.stop(now)
    else if (elapsed >= 0 && elapsed < HOLD_MS) this.tune()
    this.limit = false
    this.tick()
  }

  private stop(now: number) {
    this.talking = false
    this.emit('idle', now)
    this.io.cue('end')
  }

  receive(event: Event) {
    if (this.closed || !this.io.active() || !event) return
    const { payload: p, senderId: id, timestamp } = event
    const now = this.io.now()
    if (
      typeof id !== 'string' ||
      !id ||
      id === this.self ||
      !valid(p) ||
      p.unit === this.unit ||
      p.session === this.session
    )
      return
    // Reject queued/reordered packets using both the XRift envelope and the sender's shared clock.
    if (
      !Number.isFinite(timestamp) ||
      timestamp > now + 300 ||
      now - timestamp >= LEASE_MS ||
      p.at > now + 300 ||
      now - p.at >= LEASE_MS ||
      p.at <= (this.newest.get(id) ?? -Infinity)
    )
      return
    const previous = this.peers.get(p.unit)
    if (p.kind === 'leave') {
      if (previous?.id !== id || previous.session !== p.session) return
      this.peers.delete(p.unit)
    } else {
      const name = this.io.remote(p.unit, id)
      if (name === null) return
      for (const [unit, other] of this.peers) {
        if (other.id === id && unit !== p.unit) this.peers.delete(unit)
      }
      this.peers.set(p.unit, { ...p, name, id, received: Math.min(timestamp, p.at, now) })
    }
    this.newest.set(id, p.at)
    this.tick()
  }

  left(id: string) {
    for (const [slot, p] of this.peers) if (p.id === id) this.peers.delete(slot)
    this.tick()
  }

  tick() {
    if (this.closed) return
    const now = this.io.now()
    if (!Number.isFinite(now) || !this.io.active()) return this.close()
    const stalled = now - this.previous >= LEASE_MS || now < this.previous
    this.previous = now
    for (const [slot, peer] of this.peers) {
      if (now - peer.received >= PEER_MS || this.io.remote(slot, peer.id) === null) this.peers.delete(slot)
    }
    for (const [id, at] of this.newest) if (now - at > PEER_MS) this.newest.delete(id)
    if (this.pressed !== null) {
      const held = now - this.pressed
      if (stalled || held >= MAX_TALK_MS + HOLD_MS || !this.canTalk()) {
        this.limit = true // must release and press again, never fall back to broadcast
        if (this.talking) this.stop(now)
      } else if (!this.limit && !this.talking && held >= HOLD_MS) {
        this.talking = true
        this.emit('talk', now)
        this.io.cue('tx')
      }
    }
    if (now - this.lastSend >= (this.talking ? PULSE_MS : BEACON_MS)) {
      this.emit(this.talking ? 'talk' : 'idle', now)
    }
    // Half-duplex. Keep one speaker until that transmission ends.
    const candidates = [...this.peers.values()].filter(
      (p) =>
        !this.talking &&
        p.kind === 'talk' &&
        now - p.received < LEASE_MS &&
        (p.to === 0 || p.to === this.session || (typeof p.to === 'number' && p.to === this.route)),
    )
    const current = this.receiver.owner
    this.incoming = candidates.find((p) => p.id === current) ?? candidates[0]
    this.receiver.switchTo(this.incoming?.id ?? null)
    if (this.receiver.owner && current !== this.receiver.owner) this.io.cue('rx')
    else if (current && !this.receiver.owner && !this.talking) this.io.cue('end')
  }

  view(): View {
    const target = this.target()
    const address =
      typeof this.route === 'number'
        ? this.route
          ? 'CH 0' + this.route
          : 'ALL'
        : target
          ? '→ 0' + target.unit
          : '——'
    const view = (state: View['state'], caption: string) => ({
      state,
      caption,
      address,
      peers: this.peers.size,
    })
    if (this.closed) return view('offline', '休止中')
    if (this.talking) return view('tx', target?.name ?? (this.route === 0 ? '全子機へ' : '送信中'))
    if (this.incoming) {
      if (!this.receiver.owner) return view('blocked', '音量変更なし')
      const to = this.incoming.to
      return {
        ...view('rx', this.incoming.name),
        source: to === 0 ? 'ALL' : to === this.session ? '個別' : 'CH',
      }
    }
    if (!this.canTalk()) return view('lost', '宛先を選び直す')
    if (this.limit) return view('limit', '指を離して再送')
    return view('ready', target?.name ?? (this.route === 0 ? '全子機へ' : '待受中'))
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.talking = false
    this.pressed = null
    this.receiver.switchTo(null)
    this.peers.clear()
    if (Number.isFinite(this.lastSend)) this.emit('leave', this.io.now())
  }
}
