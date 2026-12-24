import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Radio, HOLD_MS, LEASE_MS, LEVEL, MAX_TALK_MS, type Packet, type Slot, type Cue } from '../src/radio.ts'

function room() {
  let time = 10000
  const held = new Map<Slot, string>()
  const radios = new Map<string, Radio>()
  const packets: { senderId: string; timestamp: number; payload: Packet }[] = []
  let n = 0
  function pick(unit: Slot, id: string) {
    held.set(unit, id)
    const overrides = new Map<string, number>()
    const writes: string[] = []
    const cues: Cue[] = []
    const radio = new Radio(unit, String(++n).padStart(16, '0'), id, {
      now: () => time,
      active: () => held.get(unit) === id,
      remote: (slot, sender) => (held.has(slot) && [...held.values()].includes(sender) ? sender : null),
      voice: {
        getOverrides: () => overrides,
        setOverride(user, v) {
          writes.push('set ' + user)
          overrides.set(user, v)
        },
        clearOverride(user) {
          writes.push('clear ' + user)
          overrides.delete(user)
        },
      },
      send(payload) {
        packets.push({ senderId: id, timestamp: time, payload })
      },
      cue: (c) => cues.push(c),
    })
    radios.set(id, radio)
    return {
      radio,
      overrides,
      writes,
      cues,
      tap(times = 1) {
        for (let i = 0; i < times; i++) {
          radio.down()
          step(60)
          radio.up()
          deliver()
        }
      },
      talk() {
        radio.down()
        step(HOLD_MS)
      },
      release() {
        held.delete(unit)
        radio.tick()
        deliver()
        radios.delete(id)
      },
    }
  }
  function deliver() {
    while (packets.length) {
      const event = packets.shift()!
      for (const r of radios.values()) r.receive(event)
    }
  }
  function step(ms: number) {
    while (ms > 0) {
      const dt = Math.min(40, ms)
      ms -= dt
      time += dt
      for (const r of radios.values()) r.tick()
      deliver()
    }
  }
  return {
    pick,
    step,
    deliver,
    held,
    packets,
    skip(ms: number) {
      time += ms
    },
    now: () => time,
  }
}

test('blur cancels TX and partial taps without changing channel or losing reception', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'Guest')
  a.tap()
  b.tap()
  a.talk()
  b.radio.cancelPress()
  r.step(900)
  assert.deepEqual(b.writes, ['set A'])
  a.radio.cancelPress()
  r.deliver()
  assert.deepEqual(b.writes, ['set A', 'clear A'])
  r.step(1000)
  assert.equal(a.radio.view().state, 'ready')
  a.radio.up()
  a.radio.down()
  r.step(45)
  a.radio.cancelPress()
  a.radio.up()
  assert.equal(a.radio.view().address, 'CH 02')
  b.talk()
  assert.equal(a.overrides.get('Guest'), LEVEL)
})

test('CH, ALL and idle: only the addressed holder changes a voice, no feedback', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'B'),
    c = r.pick(3, 'C')
  c.tap()
  assert.equal(c.radio.view().address, 'CH 02')
  a.radio.down()
  r.step(HOLD_MS - 1)
  assert.deepEqual(b.writes, [])
  r.step(1)
  assert.equal(b.overrides.get('A'), LEVEL)
  assert.equal(b.radio.view().source, 'CH')
  r.step(2000)
  assert.deepEqual(b.writes, ['set A'])
  assert.deepEqual(c.writes, [])
  assert.deepEqual(a.writes, [])
  assert.deepEqual(b.cues, ['rx'])
  a.radio.up()
  r.deliver()
  assert.equal(b.overrides.size, 0)
  a.tap(3)
  assert.equal(a.radio.view().address, 'ALL')
  a.talk()
  assert.equal(c.overrides.get('A'), LEVEL)
  assert.equal(c.radio.view().source, 'ALL')
  assert.equal(b.overrides.get('A'), LEVEL)
  b.release()
  r.step(1000)
  assert.equal(b.overrides.size, 0)
  assert.equal(c.overrides.get('A'), LEVEL)
  a.release()
  assert.equal(c.overrides.size, 0)
})

test('direct call is bound to a single grab, never the next holder or everyone', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'B'),
    c = r.pick(3, 'C')
  b.tap()
  a.tap(4)
  assert.equal(a.radio.view().caption, 'B')
  a.talk()
  assert.equal(b.overrides.get('A'), LEVEL)
  assert.equal(b.radio.view().source, '個別')
  assert.equal(b.radio.view().address, 'CH 02')
  assert.deepEqual(c.writes, [])
  b.release()
  const d = r.pick(2, 'D')
  r.step(400)
  assert.equal(a.radio.view().state, 'lost')
  a.radio.up()
  a.talk()
  assert.deepEqual(c.writes, [])
  assert.deepEqual(d.writes, [])
})

test('loss of stop packet or remote hold, departure, disposal', () => {
  for (const failure of ['timeout', 'drop', 'left', 'close', 'local drop']) {
    const r = room(),
      a = r.pick(1, 'A'),
      b = r.pick(2, 'B')
    a.talk()
    if (failure === 'timeout') r.skip(LEASE_MS)
    if (failure === 'drop') r.held.delete(1)
    if (failure === 'left') b.radio.left('A')
    if (failure === 'close') b.radio.close()
    if (failure === 'local drop') r.held.delete(2)
    b.radio.tick()
    assert.deepEqual(b.writes, ['set A', 'clear A'], failure)
  }
})

test('reject stale, reflected, reordered, malformed and unheld packets; no claimed speaker', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'B')
  r.deliver()
  a.radio.down()
  r.skip(HOLD_MS)
  a.radio.tick()
  const tx = r.packets.shift()!
  for (const e of [
    { ...tx, payload: null },
    { ...tx, senderId: 'B' },
    { ...tx, senderId: 'unknown' },
    { ...tx, payload: { ...tx.payload, unit: 3 } },
    { ...tx, payload: { ...tx.payload, to: 4 } },
    { ...tx, timestamp: 0 },
    { ...tx, payload: { ...tx.payload, at: 0 } },
  ])
    b.radio.receive(e)
  assert.deepEqual(b.writes, [])
  b.radio.receive({ ...tx, payload: { ...tx.payload, senderId: 'unrelated' } })
  a.radio.up()
  r.deliver()
  b.radio.receive(tx)
  assert.deepEqual(b.writes, ['set A', 'clear A'])
})

test('respect existing mutes and other overrides, relinquish on external change', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'B')
  b.overrides.set('A', 0)
  b.overrides.set('unrelated', 1)
  a.talk()
  assert.deepEqual(b.writes, [])
  assert.equal(b.radio.view().state, 'blocked')
  b.overrides.delete('A')
  r.step(40)
  assert.equal(b.overrides.get('A'), LEVEL)
  b.overrides.set('A', 0)
  b.release()
  assert.deepEqual(b.writes, ['set A'])
  assert.deepEqual(
    [...b.overrides],
    [
      ['unrelated', 1],
      ['A', 0],
    ],
  )
})

test('cut stuck PTT and a stalled sender; pressing again requires release', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'B')
  a.talk()
  r.step(MAX_TALK_MS + 500)
  assert.equal(a.radio.view().state, 'limit')
  assert.equal(b.overrides.size, 0)
  a.radio.up()
  a.talk()
  assert.equal(b.overrides.size, 1)
  r.skip(1000)
  r.step(500)
  assert.equal(b.overrides.size, 0)
})

test('an inactive client emits nothing and never even reads voice state', () => {
  const fail = () => assert.fail('unexpected side effect')
  const offline = new Radio(1, 'receiver0001', 'B', {
    now: () => 1000,
    active: () => false,
    remote: fail,
    send: fail,
    cue: fail,
    voice: { getOverrides: fail, setOverride: fail, clearOverride: fail },
  })
  offline.receive({
    senderId: 'A',
    timestamp: 1000,
    payload: { unit: 2, session: 'sender000001', kind: 'talk', to: 0, at: 1000 },
  })
  offline.down()
  offline.up()
  offline.tick()
  offline.close()
  assert.equal(offline.view().state, 'offline')
})

test('fast release cancels an in-flight host update even before its map catches up', () => {
  const calls: string[] = []
  const radio = new Radio(1, 'receiver0001', 'B', {
    now: () => 1000,
    active: () => true,
    remote: () => 'A',
    send: () => {},
    cue: () => {},
    voice: {
      getOverrides: () => new Map(),
      setOverride: (id) => calls.push('set ' + id),
      clearOverride: (id) => calls.push('clear ' + id),
    },
  })
  radio.receive({
    senderId: 'A',
    timestamp: 1000,
    payload: { unit: 2, session: 'sender000001', kind: 'talk', to: 0, at: 1000 },
  })
  radio.tick()
  radio.close()
  assert.deepEqual(calls, ['set A', 'clear A'])
})

test('one speaker at a time and receiver switches away immediately on tune', () => {
  const r = room(),
    a = r.pick(1, 'A'),
    b = r.pick(2, 'B'),
    c = r.pick(3, 'C')
  a.talk()
  c.talk()
  assert.deepEqual([...b.overrides.keys()], ['A'])
  assert.equal(c.overrides.size, 0)
  a.radio.up()
  r.deliver()
  assert.deepEqual([...b.overrides.keys()], ['C'])
  b.tap()
  assert.equal(b.overrides.size, 0)
})
