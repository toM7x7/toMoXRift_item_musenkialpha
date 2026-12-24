// Instance events carry intent only. No media, display name or claimed user ID.
export const SLOTS = [1, 2, 3, 4] as const
export type Slot = (typeof SLOTS)[number]
export type Address = 0 | 1 | 2 | 3 | string // 0 = ALL, string = one grab session
export const HOLD_MS = 340
export const MAX_TALK_MS = 10_000
export const LEASE_MS = 480
const PULSE_MS = 160
const BEACON_MS = 1000
const PEER_MS = BEACON_MS * 3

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
  state: 'ready' | 'tx' | 'rx' | 'blocked' | 'offline' | 'lost' | 'limit' | 'reply'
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
type Peer = Packet & { id: string; name: string; received: number; started: number }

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
  private voice: Voice
  private level: number
  private yielded: string | null = null
  private observed = false
  constructor(voice: Voice, session: string) {
    this.voice = voice
    // The SDK exposes values but no ownership token. Avoid common levels and
    // distinguish concurrent receivers as far as a float value allows.
    this.level = Math.fround(0.776 + (parseInt(session.slice(-6), 36) % 40000) / 1e7)
  }

  switchTo(next: string | null): boolean {
    if (this.yielded !== next) this.yielded = null
    try {
      if (this.owner) {
        const map = this.voice.getOverrides()
        if (map.get(this.owner) === this.level) this.observed = true
        else if (map.has(this.owner) || this.observed) {
          // External change/removal wins until this transmission ends.
          this.yielded = this.owner
          this.owner = null
        }
      }
      if (this.owner === next && (!next || this.yielded !== next)) return true
      if (this.owner) {
        // Also cancel a pending write that is not visible on the host yet.
        this.voice.clearOverride(this.owner)
        this.owner = null
      }
      if (next && next !== this.yielded) {
        if (this.voice.getOverrides().has(next)) {
          this.yielded = next
          return true
        }
        this.observed = false
        this.owner = next
        this.voice.setOverride(next, this.level)
        this.observed = this.voice.getOverrides().get(next) === this.level
      }
      return true
    } catch {
      // Keep the owner on failed clear, so a subsequent tick can retry.
      this.yielded = next
      return false
    }
  }

  dispose() {
    for (let attempt = 0; this.owner && attempt < 3; attempt++) this.switchTo(null)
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
  private retired = new Set<string>()
  private conflicts = new Map<Slot, number>()
  private route: Address = 1
  private reselect: boolean
  private reply?: string
  private restore?: Address
  private pressed: number | null = null
  private talking = false
  private limit = false
  private lastSend = -Infinity
  private previous: number
  private incoming: Peer | undefined
  private closed = false

  constructor(unit: Slot, session: string, self: string, io: Ports, reselect = false) {
    this.unit = unit
    this.session = session
    this.self = self
    this.reselect = reselect
    this.io = io
    this.receiver = new Receiver(io.voice, session)
    this.previous = io.now()
    this.tick()
  }

  private emit(kind: Packet['kind'], now: number) {
    // A stop in the same millisecond must still sort after a talk.
    this.lastSend = Math.max(now, this.lastSend + 0.001)
    try {
      this.io.send({ unit: this.unit, session: this.session, at: this.lastSend, kind, to: this.route })
    } catch {
      // A transport failure must never skip local expiry/cleanup or resume TX automatically.
      if (kind === 'talk') {
        this.talking = false
        this.limit = true
      }
    }
  }

  private target(route = this.route) {
    return [...this.peers.values()].find((p) => p.session === route)
  }

  private canTalk() {
    return !this.reselect && !this.reply && (typeof this.route === 'number' || !!this.target())
  }

  private tune() {
    if (this.reselect) {
      this.reselect = false
      if (!this.reply) {
        this.io.cue('tune')
        return
      }
    }
    if (this.reply) {
      this.restore = this.route
      this.route = this.reply
      this.reply = undefined
      this.io.cue('tune')
      return
    }
    if (this.restore !== undefined) {
      this.route = this.restore
      this.restore = undefined
      this.io.cue('tune')
      return
    }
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

  private forget(slot: Slot) {
    const peer = this.peers.get(slot)
    if (!peer) return
    this.retired.add(peer.session)
    this.peers.delete(slot)
    if (this.reply === peer.session || this.route === peer.session) this.pressed = null
    if (this.route === peer.session && this.talking) this.stop(this.io.now())
    if (this.reply === peer.session) {
      this.reply = undefined
      this.route = peer.session // keep TX locked until an explicit retune
      this.restore = undefined
    }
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
      this.forget(p.unit)
    } else {
      const name = this.io.remote(p.unit, id)
      if (name === null || this.retired.has(p.session) || this.conflicts.has(p.unit)) return
      // Bind one idle announcement to one server sender, slot and grab session.
      // A conflicting claim cannot take over a live receiver or a selected address.
      if (previous && (previous.id !== id || previous.session !== p.session)) {
        this.forget(p.unit)
        this.conflicts.set(p.unit, now + PEER_MS)
        this.tick()
        return
      }
      if (!previous && p.kind !== 'idle') return
      for (const other of this.peers.values()) {
        if (other.unit !== p.unit && (other.id === id || other.session === p.session)) return
      }
      const continuing = previous?.kind === 'talk' && p.kind === 'talk'
      if (continuing && (p.at - previous.at < 75 || p.to !== previous.to)) return
      const received = Math.min(timestamp, p.at, now)
      const started = continuing ? previous.started : received
      this.peers.set(p.unit, { ...p, name, id, received, started })
      // Reply once to discovery, including when the other party joined after us.
      if (!previous && !this.talking && now > this.lastSend) this.emit('idle', now)
    }
    this.newest.set(id, p.at)
    this.tick()
  }

  left(id: string) {
    for (const [slot, p] of this.peers) if (p.id === id) this.forget(slot)
    this.tick()
  }

  tick() {
    if (this.closed) return
    const now = this.io.now()
    if (!Number.isFinite(now) || !this.io.active()) return this.close()
    const stalled = now - this.previous >= LEASE_MS || now < this.previous
    this.previous = now
    for (const [slot, peer] of this.peers) {
      if (now - peer.received >= PEER_MS || this.io.remote(slot, peer.id) === null) this.forget(slot)
    }
    for (const [slot, until] of this.conflicts) if (now >= until) this.conflicts.delete(slot)
    for (const [id, at] of this.newest) if (now - at > PEER_MS) this.newest.delete(id)
    // Resolve direct calls before starting a pending long press, including ALL.
    const candidates = [...this.peers.values()].filter(
      (p) =>
        !this.talking &&
        p.kind === 'talk' &&
        now - p.received < LEASE_MS &&
        now - p.started < MAX_TALK_MS + LEASE_MS &&
        (p.to === 0 || p.to === this.session || (typeof p.to === 'number' && p.to === this.route)),
    )
    const current = this.receiver.owner
    this.incoming = candidates.find((p) => p.id === current) ?? candidates[0]
    if (
      this.incoming?.to === this.session &&
      this.incoming.session !== this.route &&
      this.incoming.session !== this.reply
    ) {
      this.reply = this.incoming.session
      this.pressed = null
      this.limit = false
    }
    if (this.pressed !== null) {
      const held = now - this.pressed
      if (stalled || held >= MAX_TALK_MS + HOLD_MS || !this.canTalk()) {
        this.limit = true // must release and press again, never fall back to broadcast
        if (this.talking) this.stop(now)
      } else if (!this.limit && !this.talking && held >= HOLD_MS) {
        this.talking = true
        this.emit('talk', now)
        if (this.talking) this.io.cue('tx')
      } else if (!this.limit && !this.talking && held >= PULSE_MS && this.lastSend <= this.pressed) {
        // Retry discovery once before TX in case the very first grab arrived late.
        this.emit('idle', now)
      }
    }
    if (now - this.lastSend >= (this.talking ? PULSE_MS : BEACON_MS)) {
      this.emit(this.talking ? 'talk' : 'idle', now)
    }
    if (this.talking) this.incoming = undefined
    const ok = this.receiver.switchTo(this.incoming?.id ?? null)
    if (!ok) {
      this.receiver.switchTo(null)
      return
    }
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
    if (this.talking) {
      const seconds = Math.ceil((MAX_TALK_MS + HOLD_MS - (this.previous - this.pressed!)) / 1000)
      return view(
        'tx',
        seconds <= 3 ? '残り ' + seconds + ' 秒' : (target?.name ?? (this.route === 0 ? '全子機へ' : '送信中')),
      )
    }
    if (this.incoming) {
      if (this.receiver.owner !== this.incoming.id) return view('blocked', '音量変更なし')
      const to = this.incoming.to
      return {
        ...view('rx', this.incoming.name),
        address: to === this.session ? '→ 0' + this.incoming.unit : address,
        source: to === 0 ? 'ALL' : to === this.session ? '個別' : 'CH',
      }
    }
    if (this.reply) {
      const caller = this.target(this.reply)
      if (caller) return { ...view('reply', caller.name), address: '→ 0' + caller.unit }
    }
    if (this.reselect) return view('lost', '短押しで再開')
    if (!this.canTalk()) return view('lost', '宛先を選び直す')
    if (this.limit) return view('limit', '指を離して再送')
    return view('ready', target?.name ?? (this.route === 0 ? '全子機へ' : '待受中'))
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.talking = false
    this.pressed = null
    this.receiver.dispose()
    this.peers.clear()
    if (Number.isFinite(this.lastSend)) this.emit('leave', this.io.now())
  }
}
