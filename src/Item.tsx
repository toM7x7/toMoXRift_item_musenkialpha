import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useThree } from '@react-three/fiber'
import {
  Grabbable,
  useGrabbableContext,
  useInstanceEvent,
  useItem,
  usePlacementState,
  useServerClock,
  useUsers,
  useVoiceVolumeOverride,
  useWorldAudio,
} from '@xrift/world-components'
import { RadioHud } from './RadioHud.tsx'
import { Radio, SLOTS, type Cue, type Packet, type Slot, type View } from './radio.ts'
import { base, handset, HEIGHT, slotX } from './hardware.ts'
import { Faceplate, LCD } from './Display.tsx'

type XYZ = [number, number, number]
export interface ItemProps {
  position?: XYZ
  rotation?: XYZ
  scale?: number
}

const code = (id: string, slot: Slot) => 'relay04:' + id + ':' + slot
const pose = (slot: Slot) => ({
  position: { x: slotX(slot), y: HEIGHT, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
})
const offline: View = { state: 'offline', address: '––', caption: '休止中', peers: 0 }
const double: View = { ...offline, caption: '1台だけ持つ' }

function Dock() {
  const geometry = useMemo(base, [])
  return (
    <>
      <mesh geometry={geometry}>
        <meshStandardMaterial vertexColors roughness={0.68} />
      </mesh>
      <Faceplate />
    </>
  )
}

function Unit({ slot, hidden = false }: { slot: Slot; hidden?: boolean }) {
  const geometry = useMemo(() => handset(slot), [slot])
  return (
    <group visible={!hidden} name={'relay-unit-' + slot}>
      <mesh geometry={geometry}>
        <meshStandardMaterial vertexColors roughness={0.6} />
      </mesh>
      <LCD slot={slot} />
    </group>
  )
}

function soundBank(audio: ReturnType<typeof useWorldAudio>) {
  const playing = new Set<OscillatorNode>()
  function cue(type: Cue) {
    try {
      const ctx = audio.getContext()
      if (ctx.state !== 'running') return
      const osc = ctx.createOscillator(),
        gain = ctx.createGain()
      const t = ctx.currentTime
      osc.frequency.value = { tx: 1010, rx: 810, end: 570, tune: 1190 }[type]
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(0.034, t + 0.006)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.092)
      osc.connect(gain).connect(audio.getDestination())
      playing.add(osc)
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
        playing.delete(osc)
      }
      osc.start(t)
      osc.stop(t + 0.098)
    } catch {
      /* A missing sound output must not affect PTT release. */
    }
  }
  return {
    cue,
    dispose() {
      for (const osc of playing) osc.disconnect()
      playing.clear()
    },
  }
}

function randomAddress() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => n.toString(16).padStart(2, '0')).join('')
}

function Live({ id }: { id: string }) {
  const xr = useThree((s) => s.gl.xr)
  const grab = useGrabbableContext()
  const { localUser, remoteUsers } = useUsers()
  const clock = useServerClock()
  const audio = useWorldAudio()
  const voice = useVoiceVolumeOverride()
  const radio = useRef<Radio | null>(null)
  const previousGrab = useRef<Slot | undefined>(undefined)
  const [display, setDisplay] = useState<View>(offline)
  const held = () => SLOTS.filter((slot) => grab.isHeldByMe(code(id, slot)))
  // A bitmask is a stable external-store snapshot. Two hands on two sets suspend both.
  const mask = useSyncExternalStore(
    grab.subscribeGrabbedId,
    () => held().reduce((m, slot) => m | (1 << slot), 0),
    () => 0,
  )
  const mine = SLOTS.find((slot) => mask === 1 << slot)
  const self = localUser?.id

  function refresh() {
    const v = radio.current?.view() ?? offline
    setDisplay((prev) =>
      prev.state === v.state &&
      prev.source === v.source &&
      prev.address === v.address &&
      prev.caption === v.caption &&
      prev.peers === v.peers
        ? prev
        : v,
    )
  }
  const send = useInstanceEvent<Packet>('relay04:v3:' + id, (event) => {
    if (!radio.current) return
    radio.current.receive(event)
    refresh()
  })
  useInstanceEvent('user-left', ({ userId }) => {
    radio.current?.left(userId)
    if (radio.current) refresh()
  })
  // Context object identities can change as players move/join. Do not reset an active call.
  const latest = useRef({ clock, grab, voice, audio, send, remoteUsers, held })
  latest.current = { clock, grab, voice, audio, send, remoteUsers, held }
  useLayoutEffect(() => {
    if (!mine || !self || !clock.synced) {
      if (!mask) previousGrab.current = undefined
      setDisplay(!mine ? offline : { ...offline, caption: !self ? 'ユーザー情報待ち' : '時刻同期待ち' })
      return
    }
    const sounds = soundBank(latest.current.audio)
    const active = () => {
      const slots = latest.current.held()
      return slots.length === 1 && slots[0] === mine && latest.current.clock.synced && !document.hidden
    }
    const start = () => {
      if (!active() || radio.current) return
      radio.current = new Radio(
        mine,
        randomAddress(),
        self,
        {
          now: () => latest.current.clock.now(),
          active,
          send: (p) => latest.current.send(p),
          remote: (slot, user) => {
            const c = latest.current
            if (!c.grab.isHeld?.(code(id, slot)) || c.grab.isHeldByMe(code(id, slot))) return null
            const person = c.remoteUsers.find((u) => u.id === user)
            return person ? person.displayName || '子機 0' + slot : null
          },
          voice: {
            getOverrides: () => latest.current.voice.getOverrides(),
            setOverride: (user, value) => latest.current.voice.setOverride(user, value),
            clearOverride: (user) => latest.current.voice.clearOverride(user),
          },
          cue: sounds.cue,
        },
        previousGrab.current === mine,
      )
      previousGrab.current = mine
      refresh()
    }
    const stop = () => {
      const previous = radio.current
      radio.current = null
      previous?.close()
      sounds.dispose()
    }
    const suspend = () => {
      stop()
      refresh()
    }
    const blur = () => {
      if (document.hidden) return suspend()
      radio.current?.cancelPress()
      refresh()
    }
    const visibility = () => (document.hidden ? suspend() : start())
    let session: XRSession | null = null
    const xrVisibility = () => {
      if (session?.visibilityState !== 'visible') blur()
    }
    const xrChanged = () => {
      session?.removeEventListener('visibilitychange', xrVisibility)
      session?.removeEventListener('inputsourceschange', blur)
      session = xr.getSession()
      session?.addEventListener('visibilitychange', xrVisibility)
      session?.addEventListener('inputsourceschange', blur)
      blur()
    }
    xr.addEventListener('sessionstart', xrChanged)
    xr.addEventListener('sessionend', xrChanged)
    xrChanged()
    start()
    const tick = setInterval(() => {
      if (!radio.current) return
      if (!active()) suspend()
      else {
        radio.current.tick()
        refresh()
      }
    }, 40)
    const unsub = grab.subscribeGrabbedId(() => {
      if (!active()) suspend()
      else if (radio.current) {
        radio.current.tick()
        refresh()
      }
    })
    window.addEventListener('blur', blur)
    window.addEventListener('pointercancel', blur)
    window.addEventListener('pagehide', suspend)
    window.addEventListener('pageshow', start)
    window.addEventListener('focus', start)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(tick)
      unsub()
      window.removeEventListener('blur', blur)
      window.removeEventListener('pointercancel', blur)
      xr.removeEventListener('sessionstart', xrChanged)
      xr.removeEventListener('sessionend', xrChanged)
      session?.removeEventListener('visibilitychange', xrVisibility)
      session?.removeEventListener('inputsourceschange', blur)
      window.removeEventListener('pagehide', suspend)
      window.removeEventListener('pageshow', start)
      window.removeEventListener('focus', start)
      document.removeEventListener('visibilitychange', visibility)
      stop()
    }
  }, [mask, mine, self, id, clock.synced, clock.timeJumpCount, grab.subscribeGrabbedId, xr])

  return (
    <>
      {SLOTS.map((slot) => (
        <Grabbable
          key={slot}
          id={code(id, slot)}
          transform={pose(slot)}
          onUseStart={() => {
            if (radio.current?.unit === slot) radio.current.down()
          }}
          onUseEnd={() => {
            if (radio.current?.unit === slot) {
              radio.current.up()
              refresh()
            }
          }}
        >
          <Unit slot={slot} hidden={!!(mask & (1 << slot))} />
        </Grabbable>
      ))}
      {mask !== 0 && <RadioHud slot={mine ?? 1} view={mine ? display : double} />}
    </>
  )
}

export function Item({ position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 }: ItemProps) {
  const { id } = useItem()
  const preview = usePlacementState().mode === 'preview'
  return (
    <group position={position} rotation={rotation} scale={scale}>
      <Dock />
      {preview || !id ? (
        SLOTS.map((slot) => (
          <group key={slot} position={[slotX(slot), HEIGHT, 0]}>
            <Unit slot={slot} />
          </group>
        ))
      ) : (
        <Live key={id} id={id} />
      )}
    </group>
  )
}
