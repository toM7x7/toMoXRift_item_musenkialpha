import { useEffect, useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import type { Slot, View } from './radio.ts'
import { PAINT } from './hardware.ts'

type Pen = CanvasRenderingContext2D
const dark = '#071b26',
  white = '#f4f9ff',
  dim = '#abbdce'
const color = (slot: Slot, v?: View) =>
  v?.state === 'tx'
    ? '#ff624d'
    : v?.state === 'rx'
      ? '#58ffba'
      : v?.state === 'reply'
        ? '#ffcf68'
        : PAINT[slot - 1]

export function canvas(w: number, h: number) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  const pen = el.getContext('2d')!
  const tex = new CanvasTexture(el)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  return { pen, tex }
}

function label(
  c: Pen,
  text: string,
  x: number,
  y: number,
  size: number,
  paint: string,
  max: number,
  align: CanvasTextAlign = 'left',
) {
  c.fillStyle = paint
  c.font = 'bold ' + size + 'px "Segoe UI", "Yu Gothic UI", sans-serif'
  c.textAlign = align
  c.textBaseline = 'middle'
  c.fillText(text, x, y, max)
}

function panel() {
  const { pen: c, tex } = canvas(2048, 256)
  c.fillStyle = dark
  c.fillRect(0, 0, 2048, 256)
  c.fillStyle = PAINT[0]
  c.fillRect(0, 26, 12, 204)
  for (let i = 0; i < 5; i++) {
    const h = [45, 96, 151, 96, 45][i]
    c.fillStyle = PAINT[0]
    c.fillRect(51 + i * 26, 128 - h / 2, 15, h)
  }
  label(c, 'RELAY', 218, 98, 112, white, 338)
  label(c, '04', 574, 98, 111, PAINT[0], 132)
  label(c, 'F I E L D    R A D I O', 226, 195, 43, dim, 460)
  c.fillStyle = '#3c5865'
  c.fillRect(759, 25, 4, 206)
  label(c, 'Grab で参加  /  手放すと退出', 816, 76, 76, white, 1165)
  label(c, '短押し  宛先切替', 816, 178, 61, PAINT[1], 548)
  label(c, '長押し  送信', 1472, 178, 61, PAINT[0], 504)
  return tex
}

export function Faceplate() {
  const tex = useMemo(panel, [])
  useEffect(() => () => tex.dispose(), [tex])
  return (
    <mesh position={[0, 0.923, 0.1626]}>
      <planeGeometry args={[0.732, 0.0915]} />
      <meshBasicMaterial map={tex} toneMapped={false} />
    </mesh>
  )
}

export function LCD({ slot }: { slot: Slot }) {
  const tex = useMemo(() => {
    const { pen: c, tex } = canvas(384, 384)
    const tint = PAINT[slot - 1]
    c.fillStyle = dark
    c.fillRect(0, 0, 384, 384)
    c.fillStyle = tint
    c.fillRect(0, 0, 384, 76)
    label(c, 'R / 0' + slot, 17, 37, 46, dark, 146)
    label(c, 'RELAY', 367, 37, 44, dark, 174, 'right')
    label(c, '0' + slot, 192, 190, 198, tint, 332, 'center')
    label(c, 'GRAB', 192, 329, 59, white, 333, 'center')
    return tex
  }, [slot])
  useEffect(() => () => tex.dispose(), [tex])
  return (
    <>
      <mesh position={[0, 0.041, 0.0583]}>
        <planeGeometry args={[0.101, 0.099]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.105, 0.054]}>
        <boxGeometry args={[0.039, 0.006, 0.005]} />
        <meshBasicMaterial color="#53606a" toneMapped={false} />
      </mesh>
    </>
  )
}

export const HUD_W = 600,
  HUD_H = 380
export function drawHud(c: Pen, slot: Slot, v: View, frame: number) {
  const tint = color(slot, v)
  const active = v.state === 'tx' || v.state === 'rx'
  function rect(x: number, y: number, w: number, h: number, r: number, fill: string) {
    c.fillStyle = fill
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fill()
  }
  c.clearRect(0, 0, HUD_W, HUD_H)
  rect(0, 0, 600, 380, 44, '#09101c')
  rect(6, 6, 588, 368, 39, PAINT[slot - 1])
  rect(14, 14, 572, 352, 32, '#172939')
  rect(26, 26, 548, 258, 22, '#061621')
  rect(39, 39, 127, 55, 12, PAINT[slot - 1])
  label(c, 'R / 0' + slot, 102, 65, 36, dark, 112, 'center')
  const badge =
    v.state === 'rx'
      ? 'RX  ' + v.source
      : v.state === 'tx'
        ? 'TX  送信'
        : v.state === 'reply'
          ? '返信確認'
          : v.state === 'offline'
            ? '休止'
            : 'ほか ' + v.peers + ' 台'
  label(c, badge, 552, 65, 38, tint, 205, 'right')
  // Decorative meter only. No microphone input.
  for (let i = 0; i < 14; i++) {
    const h = active
      ? 9 + 44 * Math.abs(Math.sin(i * 0.48 + frame * 0.48) * Math.cos(i * 0.093 - frame * 0.6))
      : 9
    rect(194 + i * 11, 65 - h / 2, 6, h, 3, active ? tint : '#345064')
  }
  const direct = v.state === 'rx' && v.source === '個別'
  label(c, direct ? '着信元' : v.state === 'reply' ? '返信先' : '送信先', 50, 152, 41, dim, 132)
  label(c, v.address, 553, 151, 96, white, 353, 'right')
  const who = Array.from(v.caption).slice(0, 12).join('')
  label(c, (v.state === 'rx' ? '受信中　' : '') + who, 300, 237, 49, tint, 505, 'center')
  const help = direct
    ? '個別着信中'
    : v.state === 'reply'
      ? '短押しで返信先を確定'
      : v.state === 'lost'
        ? '短押しで宛先を選択'
        : '短押し  切替　｜　長押し  送信'
  label(c, help, 300, 305, 32, v.state === 'reply' ? tint : white, 526, 'center')
  label(c, '近くにも声が届きます', 300, 342, 31, '#cfe2ed', 522, 'center')
}
