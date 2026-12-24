/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { RigidBody } from '@react-three/rapier'
import {
  GrabbableProvider,
  InstanceEventProvider,
  ItemProvider,
  PlacementStateProvider,
  ServerClockProvider,
  UsersProvider,
  VoiceVolumeOverrideProvider,
  useGrabbableContext,
  useUsers,
} from '@xrift/world-components'
import { Item } from './Item.tsx'
import {
  clock,
  events,
  grab,
  incoming,
  labGrab,
  labId,
  role,
  paired,
  unit,
  lift,
  stats,
  txAudience,
  useButton,
  user,
  voice,
} from './lab.ts'
import './lab.css'

const query = new URLSearchParams(location.search)
const shot = query.has('shot')
const preview = query.has('preview')
const room = query.has('room')
const win = window as unknown as { lab: typeof stats; ready: boolean; pulse: typeof incoming }
win.lab = stats
win.pulse = incoming

function Rig() {
  const users = useUsers()
  const host = useMemo(
    () => ({
      ...users,
      localUser: role === 'guest' ? { ...user('Guest'), isGuest: true } : user(paired ? 'Aoi' : 'You'),
      remoteUsers: stats.peers.map(user),
    }),
    [users],
  )
  const grabber = useGrabbableContext()
  useFrame(({ camera }) => {
    if (room) {
      // Aim from the SDK player's actual eye height, after settling on the test floor.
      camera.lookAt(-0.291, 1.16, 0)
      camera.updateMatrixWorld()
      stats.realHold = !!grabber.getGrabbedId()
    } else {
      if (shot) camera.lookAt(0, 1.119, 0)
      else camera.lookAt(0, 1.105, 0)
      lift()
    }
    win.ready = true
  }, -0.5)
  return (
    <ItemProvider id={labId}>
      <PlacementStateProvider mode={preview ? 'preview' : 'placed'}>
        <UsersProvider implementation={host}>
          <ServerClockProvider value={clock}>
            <InstanceEventProvider value={events}>
              <VoiceVolumeOverrideProvider value={voice}>
                <Item />
              </VoiceVolumeOverrideProvider>
            </InstanceEventProvider>
          </ServerClockProvider>
        </UsersProvider>
      </PlacementStateProvider>
    </ItemProvider>
  )
}

function Lighting() {
  return (
    <>
      <hemisphereLight args={['#e1f3ff', '#ffdbcd', 1.72]} />
      <directionalLight position={[-2, 5, 3]} intensity={2.3} />
      <directionalLight position={[3, 2, -3]} intensity={3.1} color="#c5e6ff" />
    </>
  )
}

function Viewer({ held }: { held: boolean }) {
  return (
    <Canvas
      camera={{
        fov: shot ? 32 : 34,
        position: shot ? [0.46, 1.52, 1.51] : [0.3, 1.4, 1.28],
        near: 0.01,
        far: 20,
      }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
    >
      <Lighting />
      <GrabbableProvider implementation={labGrab}>
        <Rig />
      </GrabbableProvider>
      <Zoom held={held} />
    </Canvas>
  )
}
function Zoom({ held }: { held: boolean }) {
  useFrame(({ camera, size }) => {
    if (shot) return
    const extent = Math.max(1.24, (1.63 * size.height) / size.width)
    camera.position.set(0.31, 1.435, held ? extent * 1.15 : extent)
  }, -1)
  return null
}

function Lab() {
  const [held, setHeld] = useState(false)
  const [route, setRoute] = useState<'off' | 'CH 1' | 'ALL' | '個別'>('off')
  const [message, setMessage] = useState('')
  useEffect(() => {
    const ticker = setInterval(() => {
      const tx = txAudience()
      setMessage(
        tx ? '送信先　' + tx : stats.receiving ? stats.receiving + ' から受信中' : held ? '待受中' : '未参加',
      )
    }, 60)
    return () => clearInterval(ticker)
  }, [held])
  useEffect(() => {
    if (!held || paired) return
    const advertise = () =>
      stats.peers.forEach((_, i) => {
        if (i || route === 'off') incoming(i, 'idle', 1)
      })
    const first = setTimeout(advertise, 125)
    const timer = setInterval(advertise, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [held, route])
  useEffect(() => {
    if (!held || route === 'off') return
    const talk = () => incoming(0, 'talk', route === 'ALL' ? 0 : route === '個別' ? stats.here : 1)
    talk()
    const timer = setInterval(talk, 160)
    return () => {
      clearInterval(timer)
      incoming(0, 'idle', 1)
    }
  }, [held, route])
  if (shot)
    return (
      <div className="shot">
        <Viewer held={false} />
      </div>
    )
  return (
    <main>
      <section className="product">
        <header>
          <strong>
            RELAY <i>04</i>
          </strong>
          <span>FIELD RADIO</span>
        </header>
        <div className="scene">
          <Viewer held={held} />
        </div>
        <footer>{held ? (unit === 1 ? '01　/　AMBER' : '02　/　MINT') : '4 HANDSETS　＋　1 BASE'}</footer>
      </section>
      <section className="panel">
        <div className="eyebrow">XRIFT　 /　 操作シミュレーター</div>
        <h1>トランシーバー</h1>
        <p>
          子機を持っている間だけ参加。
          <br />
          声は使わず、表示と操作音を試せます。
        </p>
        <div className="status">
          <b className={held ? 'on' : ''} /> {message}
        </div>
        <button
          className="grab"
          disabled={preview}
          onClick={() => {
            grab(!held)
            setHeld(!held)
            setRoute('off')
          }}
        >
          {held ? '子機を手放す' : '子機 0' + unit + ' をつかむ'}
        </button>
        <button
          className="ptt"
          disabled={!held}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            useButton(true)
          }}
          onLostPointerCapture={() => useButton(false)}
          onKeyDown={(e) => {
            if (e.key === ' ' && !e.repeat) useButton(true)
          }}
          onKeyUp={(e) => {
            if (e.key === ' ') useButton(false)
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          使う　 /　 PUSH TO TALK
        </button>
        <p className="help">
          短押しで CH 1 → 2 → 3 → ALL → 個人
          <br />
          長押しで最長10秒送信。個別着信後は短押しで返信先を確定。
        </p>
        <div className="test">子機 02（Aoi）からの模擬送信</div>
        <div className="row">
          {(['off', 'CH 1', 'ALL', '個別'] as const).map((to) => {
            return (
              <button key={to} disabled={!held} aria-pressed={route === to} onClick={() => setRoute(to)}>
                {to === 'off' ? '停止' : to}
              </button>
            )
          })}
        </div>
      </section>
    </main>
  )
}

const root = createRoot(document.getElementById('root')!)
if (room) {
  const { DevEnvironment } = await import('@xrift/world-components/dev')
  root.render(
    <DevEnvironment spawnPosition={[-0.291, 1.6, 1.25]}>
      <RigidBody type="fixed" colliders="cuboid">
        <mesh position={[0, -0.05, 0]}>
          <boxGeometry args={[30, 0.1, 30]} />
          <meshStandardMaterial color="#bcd1d9" />
        </mesh>
      </RigidBody>
      <color attach="background" args={['#637989']} />
      <Lighting />
      <Rig />
    </DevEnvironment>,
  )
} else root.render(<Lab />)
