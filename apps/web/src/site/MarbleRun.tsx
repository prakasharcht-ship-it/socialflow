import { DRAWN, FILLED } from '../symbols.ts'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

/**
 * What a workflow does, as a marble run: a post rolls from app to app over the
 * beams, waits at the gate for your yes, and arrives as a finished post.
 */

interface Beam {
  /** Where the ball lands, and where it leaves. */
  from: readonly [number, number]
  to: readonly [number, number]
  /** The upper left corner of the words below it. */
  words: readonly [number, number]
}
interface Plan {
  size: readonly [number, number]
  beams: readonly [Beam, Beam, Beam, Beam]
  gate: number
  stop: number
  ground: number
  /** Stairs down to the right, or to and fro between two walls. */
  isStairs: boolean
}

const WIDE: Plan = {
  size: [1200, 440],
  beams: [
    { from: [30, 96], to: [290, 112], words: [66, 152] },
    { from: [326, 176], to: [586, 192], words: [362, 232] },
    { from: [622, 256], to: [882, 272], words: [658, 312] },
    { from: [918, 336], to: [1178, 336], words: [954, 376] },
  ],
  gate: 838,
  stop: 1048,
  ground: 424,
  isStairs: true,
}
const NARROW: Plan = {
  size: [360, 644],
  beams: [
    { from: [16, 56], to: [276, 70], words: [28, 105] },
    { from: [344, 168], to: [84, 182], words: [128, 218] },
    { from: [16, 338], to: [276, 352], words: [28, 387] },
    { from: [344, 562], to: [84, 562], words: [128, 599] },
  ],
  gate: 236,
  stop: 214,
  ground: 641,
  isStairs: false,
}

/** What stands below each of the four beams. */
export type Bays = readonly (readonly [symbol: string, name: string, words: string])[]

const BALL = 13
const THICK = 14
/** How long each part takes, in seconds. */
const TIME = { drop: 0.45, roll: 1.25, fall: 0.36, wait: 1.7, arrive: 1.1, show: 2.6, pause: 0.5 }

const between = (a: number, b: number, part: number) => a + (b - a) * part
const upTo = (value: number) => Math.min(1, Math.max(0, value))

interface Moment {
  ball: readonly [number, number] | null
  /** How much of the text is written, how far the gate is open, and how much of the post is there. */
  written: number
  gate: number
  post: number
}

/** Where everything is after so many seconds. The same second always gives the same picture. */
function momentAt(plan: Plan, seconds: number): Moment {
  const [first, second, third, last] = plan.beams
  const on = ({ from, to }: Beam, x: number) => between(from[1], to[1], (x - from[0]) / (to[0] - from[0])) - BALL
  const hop = (t: number) => (t < 0.34 ? -9 * Math.abs(Math.sin((t / 0.17) * Math.PI)) * (1 - t / 0.34) : 0)
  let t = seconds
  const during = (length: number) => {
    const isNow = t < length
    if (!isNow) t -= length
    return isNow
  }
  const done = { written: 1, gate: 1, post: 0 }
  const roll = (beam: Beam, a: number, b: number, part: number): readonly [number, number] => {
    const x = between(a, b, part)
    return [x, on(beam, x) + hop(t)]
  }
  const fall = (a: Beam, b: Beam): readonly [number, number] => {
    const part = t / TIME.fall
    return [between(a.to[0], b.from[0] + Math.sign(b.to[0] - b.from[0]) * 14, part), between(on(a, a.to[0]), on(b, b.from[0]), part * part)]
  }
  const start = (beam: Beam) => beam.from[0] + Math.sign(beam.to[0] - beam.from[0]) * 14

  if (during(TIME.drop)) return { ball: [start(first), between(-20, on(first, start(first)), (t / TIME.drop) ** 2)], written: 0, gate: 0, post: 0 }
  if (during(TIME.roll)) return { ball: roll(first, start(first), first.to[0], (t / TIME.roll) ** 1.6), written: 0, gate: 0, post: 0 }
  if (during(TIME.fall)) return { ball: fall(first, second), written: 0, gate: 0, post: 0 }
  if (during(TIME.roll)) return { ball: roll(second, start(second), second.to[0], (t / TIME.roll) ** 1.6), written: t / TIME.roll, gate: 0, post: 0 }
  if (during(TIME.fall)) return { ball: fall(second, third), written: 1, gate: 0, post: 0 }
  const atGate = plan.gate - BALL - 3
  if (during(TIME.roll)) return { ball: roll(third, start(third), atGate, 1 - (1 - t / TIME.roll) ** 1.5), written: 1, gate: 0, post: 0 }
  if (during(TIME.wait)) return { ball: [atGate, on(third, atGate)], written: 1, gate: upTo((t - 1) / 0.45), post: 0 }
  if (during(TIME.roll / 2)) return { ball: roll(third, atGate, third.to[0], (t / (TIME.roll / 2)) ** 2), ...done }
  if (during(TIME.fall)) return { ball: fall(third, last), ...done }
  if (during(TIME.arrive)) return { ball: roll(last, start(last), plan.stop, 1 - (1 - t / TIME.arrive) ** 2), ...done }
  return { ball: null, ...done, post: upTo(t / 0.45) }
}

const LENGTH = TIME.drop + 3 * TIME.roll + TIME.roll / 2 + 3 * TIME.fall + TIME.wait + TIME.arrive + TIME.show + TIME.pause
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const roomy = matchMedia('(min-width: 52rem)')
const watchRoom = (tell: () => void) => (roomy.addEventListener('change', tell), () => roomy.removeEventListener('change', tell))

export function MarbleRun({ bays, tells }: { bays: Bays; tells: string }) {
  const plan = useSyncExternalStore(watchRoom, () => roomy.matches) ? WIDE : NARROW
  const [isMoving, setMoving] = useState(!calm.matches)
  const { size, beams, ground, isStairs } = plan
  const [, writer, asker] = beams
  const gateFoot = between(asker.from[1], asker.to[1], (plan.gate - asker.from[0]) / (asker.to[0] - asker.from[0]))
  const picture = useRef<SVGSVGElement>(null)
  // Kept while it stands still, so that it goes on from the same place.
  const seconds = useRef(calm.matches ? LENGTH - TIME.pause : 0)

  useEffect(() => {
    const part = (name: string) => picture.current!.querySelector<SVGElement>(`[data-part=${name}]`)!
    const [ball, spot, gate, tick, post, ...lines] = ['ball', 'spot', 'gate', 'tick', 'post', 'line1', 'line2', 'line3'].map(part) as [SVGElement, SVGElement, SVGElement, SVGElement, SVGElement, ...SVGElement[]]
    const show = () => {
      const now = momentAt(plan, seconds.current)
      ball.setAttribute('visibility', now.ball ? 'visible' : 'hidden')
      if (now.ball) {
        ball.setAttribute('transform', `translate(${now.ball[0].toFixed(2)} ${now.ball[1].toFixed(2)})`)
        spot.setAttribute('transform', `rotate(${((now.ball[0] / BALL) * 57.3).toFixed(1)})`)
      }
      lines.forEach((line, i) => line.setAttribute('stroke-dashoffset', String(1 - upTo(now.written * 3 - i))))
      // It goes down into the beam.
      gate.setAttribute('transform', `translate(${plan.gate} ${gateFoot}) scale(1 ${(1 - now.gate).toFixed(3)})`)
      tick.setAttribute('stroke-dashoffset', String(1 - upTo(now.gate * 1.4)))
      post.setAttribute('transform', `translate(${plan.stop} ${plan.beams[3].from[1]}) scale(${now.post.toFixed(3)})`)
    }
    show()
    if (!isMoving) return
    let frame = 0
    let before = 0
    const draw = (time: number) => {
      // After a while in another tab, it does not jump.
      seconds.current = (seconds.current + (before === 0 ? 0 : Math.min(0.05, (time - before) / 1000))) % LENGTH
      before = time
      show()
      frame = requestAnimationFrame(draw)
    }
    const eyes = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame)
      before = 0
      if (entry!.isIntersecting) frame = requestAnimationFrame(draw)
    })
    eyes.observe(picture.current!)
    return () => (eyes.disconnect(), cancelAnimationFrame(frame))
  }, [plan, gateFoot, isMoving])

  const text = { x: writer.words[0], y: writer.words[1] + 50 }
  return (
    <figure className="run">
      <svg ref={picture} viewBox={`0 24 ${size[0]} ${size[1] - 24}`} role="img" aria-label={tells}>
        <path className="run-ground" d={`M0 ${ground}H${size[0]}`} />
        {!isStairs && <path className="run-post" d={`M9 40V${ground}M${size[0] - 9} 40V${ground}`} />}
        {beams.map(({ from, to, words }, i) => (
          <g key={i}>
            {isStairs && <path className="run-post" d={`M${from[0] + 18} ${from[1] + THICK}V${ground}M${to[0] - 18} ${to[1] + THICK}V${ground}`} />}
            <path className="run-beam" d={`M${from[0]} ${from[1]}L${to[0]} ${to[1]}V${to[1] + THICK}L${from[0]} ${from[1] + THICK}Z`} />
            <rect className="run-tile" x={words[0]} y={words[1] - 17} width={42} height={42} rx={4} />
            <path className={FILLED[bays[i]![0]] ? 'run-sign' : 'run-sign drawn'} transform={`translate(${words[0] + 9} ${words[1] - 8})`} d={FILLED[bays[i]![0]] ?? DRAWN[bays[i]![0]]} />
            <text className="run-name" x={words[0] + 52} y={words[1]}>
              {bays[i]![1]}
            </text>
            <text className="run-words" x={words[0] + 52} y={words[1] + 21}>
              {bays[i]![2]}
            </text>
          </g>
        ))}
        {[150, 172, 96].map((long, i) => (
          <path key={long} data-part={`line${i + 1}`} className="run-line" pathLength={1} strokeDasharray="1 1" d={`M${text.x} ${text.y + i * 13}h${long}`} />
        ))}
        <g data-part="gate">
          <path className="run-gate" d="M0 0v-40" />
        </g>
        <path data-part="tick" className="run-tick" pathLength={1} strokeDasharray="1 1" d={`M${asker.words[0] + 2} ${asker.words[1] + 56}l10 11l22 -24`} />
        <g data-part="post">
          <path className="run-card" d="M-42 -118h84v117h-84z" />
          <path className="run-photo" d="M-34 -110h68v56h-68z" />
          <path className="run-hole" d="M-20 -98h40v10h-40zM-13 -88h7v26h-7zM6 -88h7v26h-7z" />
          <path className="run-line" d="M-33 -40h66M-33 -28h66M-33 -16h36" />
        </g>
        <g data-part="ball">
          <circle className="run-ball" r={BALL} />
          <circle data-part="spot" className="run-hole" cx={0} cy={-6} r={3.2} />
        </g>
      </svg>
      <button type="button" className="small" onClick={() => setMoving(!isMoving)}>
        {isMoving ? 'Stop the ball' : 'Let the ball roll'}
      </button>
    </figure>
  )
}
