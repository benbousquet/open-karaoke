import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js'
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js'
import typeface from '../assets/digits.typeface.json'

interface Props {
  /** The characters to show, e.g. "87.342". Changes many times a second while rolling. */
  text: string
  /** How many digits (not counting the point) have locked, left to right. */
  locked: number
  revealed: boolean
  /** A top score: warmer light and a livelier idle. */
  grand: boolean
  /** Which metal the locked digits are made of. */
  tone: Tone
  /** Called if this machine cannot draw 3D, so the flat digits can be used instead. */
  onUnavailable(): void
}

export type Tone = 'gold' | 'chrome' | 'neon' | 'ruby'

/** The look of locked digits and the colours of the two moving lights, per tone. */
const TONES: Record<Tone, { color: string; glow: string; roughness: number; rest: number; lights: [string, string] }> = {
  gold: { color: '#ffbf2e', glow: '#ff8a00', roughness: 0.2, rest: 0, lights: ['#ff2d6f', '#3aa0ff'] },
  chrome: { color: '#f2f4f8', glow: '#ffffff', roughness: 0.08, rest: 0, lights: ['#ffd9a0', '#a0c8ff'] },
  neon: { color: '#ff3df0', glow: '#ff3df0', roughness: 0.35, rest: 0.55, lights: ['#19e6ff', '#ff3df0'] },
  ruby: { color: '#ff3b4e', glow: '#ff5a2a', roughness: 0.16, rest: 0.08, lights: ['#ffcf3a', '#ff5a8a'] },
}

/** Digits after the point are drawn at this size. */
const SMALL = 0.5
const GAP = 0.09

interface Piece {
  mesh: THREE.Mesh
  /** Rotation about the horizontal axis, and how fast it is turning. */
  angle: number
  speed: number
  locked: boolean
  pop: number
  flash: number
  home: THREE.Vector3
  shown: string
  /** 1 for whole digits, smaller for those after the point. */
  size: number
}

/**
 * The score as real 3D objects: thick, bevelled metal digits lit by moving
 * lights and reflecting a simple room.
 *
 * While rolling, each digit tumbles end over end and changes at random. When
 * it locks it is caught by a spring, which lets it rock past upright and
 * settle, turns it from steel to gold, and makes it flash. After the reveal
 * the row floats, sways and now and then does a wave of somersaults.
 */
export function Score3D({ text, locked, revealed, grand, tone, onUnavailable }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef({ text, locked, revealed, grand, tone })
  live.current = { text, locked, revealed, grand, tone }

  useEffect(() => {
    const container = host.current!
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      onUnavailable()
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    container.append(renderer.domElement)

    const scene = new THREE.Scene()
    // Metal only looks like metal if it has something to reflect.
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 100)

    const key = new THREE.DirectionalLight('#ffffff', 2.2)
    key.position.set(-2, 4, 6)
    const pink = new THREE.PointLight('#ff2d6f', 60, 30)
    const blue = new THREE.PointLight('#3aa0ff', 60, 30)
    const sweep = new THREE.PointLight('#fff4d6', 0, 14)
    scene.add(key, pink, blue, sweep)

    const steel = new THREE.MeshStandardMaterial({ color: '#c9ced9', metalness: 1, roughness: 0.3 })
    const lockedMaterial = () => new THREE.MeshStandardMaterial({ metalness: 1 })

    // One solid shape per character, made once and shared.
    const font = new FontLoader().parse(typeface as never)
    const shapes = new Map<string, { geometry: TextGeometry; width: number }>()
    for (const char of '0123456789.') {
      const geometry = new TextGeometry(char, { font, size: 1, depth: 0.3, curveSegments: 10, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 5 })
      geometry.computeBoundingBox()
      const box = geometry.boundingBox!
      // Move each shape so it turns about its own middle, and all share a baseline.
      geometry.translate(-(box.min.x + box.max.x) / 2, -0.5, -0.15)
      shapes.set(char, { geometry, width: box.max.x - box.min.x })
    }

    const row = new THREE.Group()
    scene.add(row)
    const pieces: Piece[] = []
    let rowWidth = 1

    const build = (characters: string) => {
      for (const piece of pieces.splice(0)) row.remove(piece.mesh)
      const point = characters.indexOf('.')
      let x = 0
      Array.from(characters).forEach((char, index) => {
        const scale = point >= 0 && index >= point ? SMALL : 1
        const shape = shapes.get(char) ?? shapes.get('0')!
        const width = (char === '.' ? shapes.get('.')!.width : shapes.get('0')!.width) * scale // fixed width: no jitter while rolling
        const mesh = new THREE.Mesh(shape.geometry, steel)
        mesh.scale.setScalar(scale)
        const home = new THREE.Vector3(x + width / 2, -(1 - scale) * 0.5, 0)
        mesh.position.copy(home)
        row.add(mesh)
        pieces.push({ mesh, angle: Math.random() * 6, speed: 13 + Math.random() * 5, locked: false, pop: 0, flash: 0, home, shown: char, size: scale })
        x += width + GAP * scale
      })
      rowWidth = x
      for (const piece of pieces) {
        piece.home.x -= rowWidth / 2
        piece.mesh.position.x = piece.home.x
      }
    }
    build(live.current.text)

    const resize = () => {
      const width = container.clientWidth
      const height = container.clientHeight
      renderer.setSize(width, height, false)
      camera.aspect = width / Math.max(height, 1)
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(container)

    let frame = 0
    let last = performance.now()
    let revealedAt = -1
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const seconds = now / 1000
      const state = live.current
      if (Array.from(state.text).length !== pieces.length) build(state.text)
      if (state.revealed && revealedAt < 0) revealedAt = seconds
      const since = revealedAt < 0 ? -1 : seconds - revealedAt

      let digitsSeen = 0
      Array.from(state.text).forEach((char, index) => {
        const piece = pieces[index]
        const isLocked = char === '.' ? digitsSeen <= state.locked : digitsSeen++ < state.locked
        if (piece.shown !== char) {
          piece.shown = char
          piece.mesh.geometry = (shapes.get(char) ?? shapes.get('0')!).geometry
        }
        if (isLocked && !piece.locked) {
          piece.locked = true
          piece.mesh.material = lockedMaterial()
          piece.pop = 1
          piece.flash = 1
          // Keep only the part of the tumble that is left, so the spring has something to catch.
          piece.angle = ((piece.angle + Math.PI) % (Math.PI * 2)) - Math.PI
        }

        if (!piece.locked) {
          piece.angle += piece.speed * dt
        } else {
          // A spring pulling the digit upright: it overshoots, rocks, and settles.
          piece.speed += (-190 * piece.angle - 11 * piece.speed) * dt
          piece.angle += piece.speed * dt
          piece.pop *= Math.exp(-dt * 7)
          piece.flash *= Math.exp(-dt * 3.2)
          // The material follows the chosen style, so switching style recolours the digits at once.
          const look = TONES[state.tone]
          const material = piece.mesh.material as THREE.MeshStandardMaterial
          material.color.set(look.color)
          material.emissive.set(look.glow)
          material.roughness = look.roughness
          material.emissiveIntensity = look.rest + piece.flash * 2.4
        }

        // After the reveal: a gentle bob, and every few seconds a wave of somersaults down the row.
        let flip = 0
        let bob = 0
        if (since > 0.8 && !still) {
          bob = Math.sin(seconds * 1.7 + index * 0.7) * 0.045
          const wave = ((since - 1.6) % 6.5) - index * 0.09
          if (since > 1.6 && wave > 0 && wave < 0.7) flip = (1 - Math.cos((wave / 0.7) * Math.PI)) * Math.PI
        }
        piece.mesh.rotation.x = still ? 0 : piece.angle + flip
        piece.mesh.scale.setScalar(piece.size * (1 + piece.pop * 0.45))
        piece.mesh.position.set(piece.home.x, piece.home.y + bob, piece.home.z + piece.pop * 0.6)
      })

      // The whole row leans, sways and drifts toward the camera when the score lands.
      const sway = still ? 0 : Math.sin(seconds * 0.55)
      row.rotation.y = -0.32 + (since > 0 ? sway * 0.3 + 0.18 : 0)
      row.rotation.x = 0.1 + (since > 0 && !still ? Math.sin(seconds * 0.4) * 0.06 : 0)
      const fit = rowWidth / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) / 0.8
      const dolly = since < 0 ? 1.12 : 1 + 0.12 * Math.exp(-since * 3)
      const shake = since >= 0 && since < 0.45 && !still ? (0.45 - since) * 0.35 : 0
      camera.position.set((Math.random() - 0.5) * shake, 0.25 + (Math.random() - 0.5) * shake, fit * dolly)
      camera.lookAt(0, 0, 0)

      pink.position.set(Math.cos(seconds * 0.8) * 5, 2.2, 3.5 + Math.sin(seconds * 0.8) * 2)
      blue.position.set(Math.cos(seconds * 0.6 + 3) * 5, -1.6, 3.5 + Math.sin(seconds * 0.6 + 3) * 2)
      pink.color.set(TONES[state.tone].lights[0])
      blue.color.set(TONES[state.tone].lights[1])
      pink.intensity = state.grand ? 90 : 60
      // A bright light sweeping across the row every few seconds.
      const pass = since > 0 ? (since % 4.2) / 1.1 : 2
      sweep.intensity = pass < 1 ? 120 * Math.sin(pass * Math.PI) : 0
      sweep.position.set(-rowWidth * 0.7 + pass * rowWidth * 1.4, 0.6, 2.2)

      renderer.render(scene, camera)
    }
    frame = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      for (const { geometry } of shapes.values()) geometry.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [onUnavailable])

  return <div className="score-webgl" ref={host} aria-hidden="true" />
}
