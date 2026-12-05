export interface OrbClock {
  now(): number
  readonly scale: number
  readonly frozen: boolean
  setScale(s: number): number
  freeze(): number
  advance(dt: number): number
  run(): number
}
export declare function createOrbClock(source?: () => number): OrbClock
