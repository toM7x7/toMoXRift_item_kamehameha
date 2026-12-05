import type { ActionBook } from './actions.mjs'
import type { OrbAction } from './timeline.mjs'
import type { UseSource, XRSourceLike } from './input.mjs'

export interface LocalController {
  useStart(source: UseSource, hand?: string): boolean
  useEnd(source: UseSource): 'fire' | 'fizzle' | null
  setHeld(next: boolean, xrSources?: Iterable<XRSourceLike> | null): 'fire' | 'fizzle' | null
  mouseDown(button: number, locked: boolean): boolean
  mouseUp(button: number): 'fire' | 'fizzle' | null
  xrPoll(sources: Iterable<XRSourceLike> | null | undefined): 'start' | 'fire' | 'fizzle' | null
  auto(): boolean
  tick(): 'fire' | 'fizzle' | null
  cancel(): boolean
  readonly state: { pressed: boolean; source: UseSource | null; held: boolean; hand: string | null; platformUseSeen: boolean; lastOutcome: 'fire' | 'fizzle' | null }
}
export declare function createLocalController(deps: {
  book: ActionBook
  now: () => number
  getLocalId: () => string | null
  emit: (payload: object) => void
  computeFire: (action: OrbAction, charge: number) => { origin: number[]; dir: number[] } | null
  isEnabled?: () => boolean
  /** True when a press means something else now (a push in a beam clash): no charge starts. */
  intercept?: (source: UseSource) => boolean
  /** The local ki hue (avatar colour, degrees) sent with charge / fire; null = light blue. */
  getHue?: () => number | null
}): LocalController
