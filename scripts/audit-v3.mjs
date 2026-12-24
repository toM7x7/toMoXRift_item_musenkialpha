// Regression checks for the v2 findings. Run with Node 22.18+. No audio or network.
import { Radio, HOLD_MS, LEASE_MS } from '../src/radio.ts'
import assert from 'node:assert/strict'
let time = 10000
const clients = new Map()
const queued = []
function make(slot, id) {
  const levels = new Map()
  const radio = new Radio(slot, 'user00000000' + slot, id, {
    active: () => true,
    now: () => time,
    remote: (slot, id) => (clients.has(id) ? id : null),
    voice: {
      getOverrides: () => levels,
      setOverride: (id, v) => levels.set(id, v),
      clearOverride: (id) => levels.delete(id),
    },
    send: (payload) => queued.push({ senderId: id, timestamp: time, payload }),
    cue: () => {},
  })
  clients.set(id, { radio, levels })
  return radio
}
function step(delta) {
  time += delta
  for (const { radio } of clients.values()) radio.tick()
  while (queued.length) {
    const e = queued.shift()
    for (const [id, c] of clients) if (id !== e.senderId) c.radio.receive(e)
  }
}
const a = make(1, 'A'),
  b = make(2, 'B')
make(3, 'C')
step(25)
for (let i = 0; i < 4; i++) {
  a.down()
  step(50)
  a.up()
}
assert.equal(a.view().caption, 'B')
a.down()
step(HOLD_MS)
assert.equal(b.view().source, '個別')
assert.equal(clients.get('C').levels.size, 0)
console.log('Direct A to B: C does not apply an override.')
a.up()
step(50)
b.down()
step(HOLD_MS)
console.log(
  'Immediate reply from B:',
  b.view().address,
  'A receives:',
  clients.get('A').levels.has('B'),
  'C receives:',
  clients.get('C').levels.has('B'),
)
assert.equal(clients.get('C').levels.has('B'), false)
assert.equal(clients.get('A').levels.has('B'), false)
assert.equal(b.view().state, 'reply')
b.up()
b.down()
step(50)
b.up()
b.down()
step(HOLD_MS)
assert.equal(clients.get('A').levels.has('B'), true)
assert.equal(clients.get('C').levels.has('B'), false)
console.log('Confirmed reply reached A alone.')
b.up()
queued.length = 0 // lost release event
time += LEASE_MS - 1
const c = clients.get('A')
c.radio.tick()
assert.equal(c.levels.has('B'), true)
time += 1
c.radio.tick()
assert.equal(c.levels.has('B'), false)
console.log('Dropped stop: A cleared override at simulated', LEASE_MS, 'ms after last talk.')
// External override at v2's original level.
step(10)
b.down()
step(HOLD_MS)
assert.equal(c.levels.has('B'), true)
c.levels.set('B', 0.78)
b.up()
step(10)
console.log('External 0.78 retained after release:', c.levels.has('B'))
assert.equal(c.levels.get('B'), 0.78)
