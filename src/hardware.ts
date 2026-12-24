import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { SLOTS, type Slot } from './radio.ts'

export const PAINT = ['#ffb336', '#39d7c4', '#fa684e', '#a6a0ff']
const ink = '#14202e',
  shell = '#324155',
  black = '#091422',
  edge = '#647489',
  steel = '#bbc8d1'
export const slotX = (slot: Slot) => (slot - 2.5) * 0.194
export const HEIGHT = 1.12

// Build one static vertex-coloured mesh per physical part, including all small details.
class Housing {
  parts: BufferGeometry[] = []
  add(raw: BufferGeometry, color: string, x: number, y: number, z: number) {
    const g = raw.index ? raw.toNonIndexed() : raw
    g.translate(x, y, z)
    g.deleteAttribute('uv')
    const n = g.getAttribute('position').count
    const tint = new Color(color)
    const colors = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) tint.toArray(colors, i * 3)
    g.setAttribute('color', new BufferAttribute(colors, 3))
    this.parts.push(g)
  }
  box(color: string, x: number, y: number, z: number, w: number, h: number, d: number, r = 0) {
    this.add(r ? new RoundedBoxGeometry(w, h, d, 1, r) : new BoxGeometry(w, h, d), color, x, y, z)
  }
  cyl(color: string, x: number, y: number, z: number, r: number, h: number, top = r) {
    this.add(new CylinderGeometry(top, r, h, 16), color, x, y, z)
  }
  screw(x: number, y: number, z: number) {
    this.add(new CylinderGeometry(0.003, 0.003, 0.002, 8).rotateX(Math.PI / 2), edge, x, y, z)
    this.box(black, x, y, z + 0.001, 0.0035, 0.0008, 0.0004)
  }
  finish() {
    const result = mergeGeometries(this.parts)!
    for (const part of this.parts) part.dispose()
    return result
  }
}

export function handset(slot: Slot) {
  const b = new Housing()
  const paint = PAINT[slot - 1]
  // Bumper, face plate, speaker, rubber thumb pad.
  b.box(black, 0, 0, 0, 0.134, 0.255, 0.085, 0.019)
  b.box(paint, 0, 0.002, 0.009, 0.139, 0.244, 0.076, 0.017)
  b.box(ink, 0, 0.005, 0.037, 0.121, 0.219, 0.035, 0.012)
  b.box(black, 0, 0.041, 0.052, 0.113, 0.111, 0.012, 0.007)
  b.box(shell, 0, -0.06, 0.051, 0.105, 0.068, 0.011, 0.008)
  for (let i = 0; i < 6; i++) {
    b.box(black, 0, -0.037 - i * 0.009, 0.057, 0.081 - Math.abs(i - 2.5) * 0.005, 0.005, 0.002)
  }
  for (const s of [-1, 1]) {
    b.screw(s * 0.047, 0.103, 0.051)
    b.screw(s * 0.048, -0.099, 0.052)
    for (let j = 0; j < 5; j++) b.box(ink, s * 0.068, -0.033 - j * 0.014, 0.001, 0.006, 0.006, 0.047, 0.002)
  }
  b.box(black, -0.071, 0.039, 0.007, 0.015, 0.095, 0.047, 0.006)
  b.box(paint, -0.079, 0.039, 0.007, 0.009, 0.075, 0.035, 0.004)
  for (let j = 0; j < 5; j++) b.box(ink, -0.084, 0.052 - j * 0.007, 0.007, 0.001, 0.002, 0.022)
  b.box(shell, 0, 0, -0.046, 0.086, 0.173, 0.014, 0.006)
  b.box(ink, 0, 0.008, -0.058, 0.051, 0.14, 0.016, 0.005)
  b.box(paint, 0, 0.061, -0.067, 0.035, 0.006, 0.002)
  // Stepped rubber antenna and a fluted knob.
  b.cyl(steel, -0.041, 0.129, 0, 0.017, 0.009)
  b.cyl(black, -0.041, 0.15, 0, 0.017, 0.035, 0.014)
  b.cyl(shell, -0.041, 0.221, 0, 0.012, 0.122, 0.007)
  b.cyl(paint, -0.041, 0.274, 0, 0.008, 0.006)
  b.cyl(ink, -0.041, 0.285, 0, 0.007, 0.007, 0.005)
  b.cyl(edge, 0.034, 0.129, 0, 0.022, 0.009)
  b.cyl(black, 0.034, 0.15, 0, 0.02, 0.035)
  for (let j = 0; j < 16; j++) {
    const a = (j * Math.PI) / 8
    b.cyl(shell, 0.034 + 0.02 * Math.cos(a), 0.15, 0.02 * Math.sin(a), 0.0017, 0.029)
  }
  b.cyl(shell, 0.034, 0.168, 0, 0.018, 0.003)
  b.box(paint, 0.034, 0.17, 0.01, 0.004, 0.002, 0.012)
  return b.finish()
}

export function base() {
  const b = new Housing()
  // Floor stand, inset front fascia and four separate charging wells.
  b.box(black, 0, 0.022, 0, 0.68, 0.044, 0.38, 0.018)
  b.box(shell, 0, 0.049, 0, 0.61, 0.029, 0.32, 0.013)
  for (const s of [-1, 1]) {
    b.box(ink, s * 0.217, 0.46, 0, 0.067, 0.82, 0.143, 0.014)
    b.box(edge, s * 0.217, 0.46, 0.072, 0.025, 0.74, 0.002)
    b.box(PAINT[0], s * 0.217, 0.731, 0.074, 0.025, 0.06, 0.004)
  }
  b.box(black, 0, 0.864, 0, 0.75, 0.058, 0.265, 0.017)
  b.box(shell, 0, 0.923, 0, 0.824, 0.123, 0.315, 0.023)
  b.box(ink, 0, 0.923, 0.154, 0.793, 0.109, 0.016, 0.007)
  b.box(black, 0, 0.986, 0, 0.795, 0.019, 0.287, 0.008)
  for (const x of [-0.381, 0.381]) for (const y of [0.888, 0.958]) b.screw(x, y, 0.163)
  for (const slot of SLOTS) {
    const x = slotX(slot),
      tint = PAINT[slot - 1]
    b.box(edge, x, 0.997, 0, 0.174, 0.018, 0.159, 0.008)
    b.box(black, x, 1.007, 0, 0.157, 0.007, 0.132, 0.003)
    b.box(ink, x, 1.022, 0.064, 0.166, 0.047, 0.026, 0.009)
    b.box(ink, x, 1.029, -0.065, 0.166, 0.075, 0.026, 0.008)
    for (const s of [-1, 1]) b.box(ink, x + s * 0.077, 1.013, 0, 0.015, 0.043, 0.122, 0.005)
    b.box(tint, x, 1.024, 0.078, 0.085, 0.007, 0.002)
    for (const s of [-1, 1]) b.cyl('#ebb658', x + s * 0.022, 1.012, 0, 0.006, 0.006)
  }
  return b.finish()
}
