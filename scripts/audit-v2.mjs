// Reproduce privacy boundaries in the published v2 controller. No audio or network.
// Run with Node 22.18+. These are observations, not acceptance criteria for a future version.
import {Radio, HOLD_MS, LEASE_MS} from '../src/radio.ts'
import assert from 'node:assert/strict'
let time=10000
const clients=new Map()
const queued=[]
function make(slot,id){
  const levels=new Map()
  const radio=new Radio(slot, 'user00000000'+slot, id, {
    active:()=>true, now:()=>time, remote:(slot,id)=>clients.has(id)?id:null,
    voice:{getOverrides:()=>levels,setOverride:(id,v)=>levels.set(id,v),clearOverride:id=>levels.delete(id)},
    send:payload=>queued.push({senderId:id,timestamp:time,payload}), cue:()=>{},
  })
  clients.set(id,{radio,levels})
  return radio
}
function step(delta){
  time+=delta
  for (const {radio} of clients.values()) radio.tick()
  while(queued.length){
    const e=queued.shift()
    for(const [id,c] of clients) if(id!==e.senderId)c.radio.receive(e)
  }
}
const a=make(1,'A'), b=make(2,'B')
make(3,'C')
step(25)
for(let i=0;i<4;i++){a.down();step(50);a.up()}
assert.equal(a.view().caption,'B')
a.down();step(HOLD_MS)
assert.equal(b.view().source,'個別')
assert.equal(clients.get('C').levels.size,0)
console.log('Direct A to B: C does not apply an override.')
a.up();step(50)
b.down();step(HOLD_MS)
console.log('Immediate reply from B:',b.view().address,'A receives:',clients.get('A').levels.has('B'),'C receives:',clients.get('C').levels.has('B'))
assert.equal(clients.get('C').levels.has('B'),true)
assert.equal(clients.get('A').levels.has('B'),false)
b.up();queued.length=0 // lost release event
time+=LEASE_MS-1
const c=clients.get('C')
c.radio.tick()
assert.equal(c.levels.has('B'),true)
time+=1
c.radio.tick()
assert.equal(c.levels.has('B'),false)
console.log('Dropped stop: C cleared override at simulated',LEASE_MS,'ms after last talk.')
// Another item's equal-valued override is indistinguishable through the SDK.
step(10)
b.down();step(HOLD_MS)
assert.equal(c.levels.has('B'),true)
c.levels.set('B',0.78)
b.up();step(10)
console.log('Other item wrote the same value; retained after release:',c.levels.has('B'))
assert.equal(c.levels.has('B'),false)
