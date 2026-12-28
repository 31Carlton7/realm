import type { ReactNode } from "react"

import { MarkFaces } from "@/components/landing/Mark"
import { agentMarks, toolMarks, type BrandMark } from "@/lib/agent-marks"

import s from "./ruled.module.css"

/** The mark, `r` from its middle to its corners. */
const Cube = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <g transform={`translate(${x - r} ${y - r * 1.2}) scale(${r / 20})`}>
    <MarkFaces />
  </g>
)

const Canvas = ({ children }: { children: ReactNode }) => (
  <svg className={s.drawing} viewBox="0 0 420 350" fill="none" aria-hidden>
    {children}
  </svg>
)

const plate = (y: number, r: number) => `M210 ${y - r * 0.5}L${210 + r} ${y}L210 ${y + r * 0.5}L${210 - r} ${y}Z`

/** One folder: everything Realm keeps, stacked in one place. */
export function OneFolder() {
  return (
    <Canvas>
      {[236, 204, 172].map((y) => (
        <path key={y} className={s.plate} d={plate(y, 136)} />
      ))}
      <Cube x={210} y={150} r={40} />
    </Canvas>
  )
}

const Badge = ({ x, y, mark }: { x: number; y: number; mark: BrandMark }) => (
  <g transform={`translate(${x} ${y})`}>
    <circle className={s.badge} r="27" />
    <svg x="-12" y="-12" width="24" height="24" viewBox={mark.viewBox ?? "0 0 24 24"} className={s.glyph} fillRule={mark.evenOdd ? "evenodd" : undefined}>
      {[mark.d].flat().map((d) => (
        <path key={d.slice(0, 24)} d={d} />
      ))}
    </svg>
  </g>
)

/** The gateway: agents on one side, apps on the other, and every line between them through Realm. */
export function Gateway() {
  return (
    <Canvas>
      {[105, 245].flatMap((y) => [
        <path key={`a${y}`} className={s.wire} d={`M92 ${y}C150 ${y} 140 175 210 175`} />,
        <path key={`b${y}`} className={s.wire} d={`M328 ${y}C270 ${y} 280 175 210 175`} />,
      ])}
      <Badge x={78} y={105} mark={agentMarks.claude} />
      <Badge x={78} y={245} mark={agentMarks.openai} />
      <Badge x={342} y={105} mark={toolMarks.linear} />
      <Badge x={342} y={245} mark={toolMarks.github} />
      <circle className={s.hub} cx="210" cy="175" r="60" />
      <Cube x={210} y={175} r={36} />
    </Canvas>
  )
}

const hexagon = (r: number) => `M${210 - r} 175L${210 - r / 2} ${175 - r * 0.866}H${210 + r / 2}L${210 + r} 175L${210 + r / 2} ${175 + r * 0.866}H${210 - r / 2}Z`

/** Nothing reported back: the cube inside its own closed edges. */
export function Closed() {
  return (
    <Canvas>
      <path className={s.plate} d={hexagon(134)} />
      <path className={s.plate} d={hexagon(102)} />
      <path className={s.plate} d={hexagon(70)} />
      <Cube x={210} y={175} r={38} />
    </Canvas>
  )
}
