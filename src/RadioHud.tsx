import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Matrix4, Quaternion, Vector3, type Mesh, type MeshBasicMaterial, type PerspectiveCamera } from 'three'
import type { Slot, View } from './radio.ts'
import { canvas, drawHud, HUD_H, HUD_W } from './Display.tsx'

const ratio = HUD_H / HUD_W
const down = Math.PI / 9,
  right = Math.PI / 18
const offset = new Vector3(
  0.6 * Math.cos(down) * Math.sin(right),
  -0.6 * Math.sin(down),
  -0.6 * Math.cos(down) * Math.cos(right),
)
const vrLocal = new Matrix4()
  .lookAt(new Vector3(), offset, new Vector3(0, 1, 0))
  .scale(new Vector3(0.215, 0.215 * ratio, 1))
  .setPosition(offset)

// Holder only, outside the Grabbable so that neither its hit test nor its placement moves.
// Match hito-radar: at draw time use the current main camera or one shared stereo head pose.
export function RadioHud({ slot, view }: { slot: Slot; view: View }) {
  const { tex, pen } = useMemo(() => canvas(HUD_W, HUD_H), [])
  const main = useThree((s) => s.camera)
  const screen = useThree((s) => s.size)
  const mesh = useRef<Mesh>(null)
  const mat = useRef<MeshBasicMaterial>(null)
  const last = useRef(-1)
  const pose = useMemo(
    () => ({
      local: new Matrix4(),
      pos: new Vector3(),
      head: new Quaternion(),
      lag: new Quaternion(),
      scale: new Vector3(),
      initialized: false,
    }),
    [],
  )
  const touch = useMemo(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, [])
  useEffect(() => () => tex.dispose(), [tex])
  useLayoutEffect(() => {
    drawHud(pen, slot, view, 0)
    tex.needsUpdate = true
  }, [tex, pen, slot, view])

  useFrame(({ gl, clock }, dt) => {
    if (gl.xr.isPresenting) {
      gl.xr.getCamera().matrixWorld.decompose(pose.pos, pose.head, pose.scale)
      if (pose.initialized) pose.lag.slerp(pose.head, 1 - Math.exp(-dt / 0.12))
      else pose.lag.copy(pose.head)
      pose.initialized = true
    } else pose.initialized = false
    if (view.state !== 'tx' && view.state !== 'rx') return
    const frame = Math.floor(clock.elapsedTime * 10)
    if (last.current === frame) return
    last.current = frame
    drawHud(pen, slot, view, frame)
    tex.needsUpdate = true
  })

  return (
    <mesh
      ref={mesh}
      name="relay-hud"
      frustumCulled={false}
      renderOrder={10000}
      matrixAutoUpdate={false}
      matrixWorldAutoUpdate={false}
      raycast={() => {}}
      onBeforeRender={(gl, _scene, camera) => {
        const g = mesh.current,
          material = mat.current
        if (!g || !material) return
        const head = gl.xr.isPresenting ? gl.xr.getCamera() : null
        const primary = head ? camera === head || head.cameras.some((eye) => eye === camera) : camera === main
        material.opacity = primary ? 1 : 0
        if (!primary) return
        if (head) {
          head.matrixWorld.decompose(pose.pos, pose.head, pose.scale)
          g.matrixWorld.compose(pose.pos, pose.initialized ? pose.lag : pose.head, pose.scale).multiply(vrLocal)
          return
        }
        const cam = camera as PerspectiveCamera
        const w = Math.max(1, screen.width),
          h = Math.max(1, screen.height)
        const gap = touch ? 12 : 24
        const width = touch
          ? Math.min(208, w * 0.43, (h * 0.29) / ratio)
          : Math.min(280, Math.max(216, h * 0.315), w * 0.41, (h * 0.42) / ratio)
        const height = width * ratio
        const x = 1 - (width + 2 * gap) / w
        const y = touch ? 1 - (height + 2 * Math.min(76, h * 0.18)) / h : -1 + (height + 2 * gap) / h
        const d = Math.max(0.42, cam.near + 0.05)
        const m = cam.projectionMatrix.elements
        const halfW = (cam.isPerspectiveCamera ? d : 1) / m[0],
          halfH = (cam.isPerspectiveCamera ? d : 1) / m[5]
        pose.local
          .makeScale((2 * halfW * width) / w, (2 * halfH * height) / h, 1)
          .setPosition(x * halfW, y * halfH, -d)
        g.matrixWorld.multiplyMatrices(camera.matrixWorld, pose.local)
      }}
    >
      <planeGeometry />
      <meshBasicMaterial
        ref={mat}
        map={tex}
        transparent
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
        fog={false}
      />
    </mesh>
  )
}
