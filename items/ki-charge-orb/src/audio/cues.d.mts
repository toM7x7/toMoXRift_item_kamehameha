import type {OrbAction,PoseClock} from '../orb/timeline.mjs'

export type CueId = 'hum' | 'grab' | 'charge-start' | 'charge-loop' | 'stage-2' | 'stage-3' | 'full-loop' | 'beat' | 'fire' | 'fire-boom' | 'beam-loop' | 'beam-tail' | 'fizzle' | 'cancel'
export interface Cue { readonly file: string | null; readonly loop: boolean; readonly bus: 'orb' | 'beam'; readonly gain: number; readonly seconds: readonly [number, number] }
export interface CueEvent { id: CueId; at: number; stage: number }
export interface LoopLevel { gain: number; rate: number; cutoff: number }
export interface BeamSound { fire: number; fireRate: number; loop: number; loopRate: number; cutoff: number; tail: number }

export declare const MASTER_GAIN: number
export declare const CUES: Readonly<Record<CueId, Cue>>
export declare const CUE_IDS: readonly CueId[]
export declare const BEAM_SOUND: readonly [null, BeamSound, BeamSound, BeamSound]
export declare const RELEASE_FADE_S: number
export declare const HUM_NEAR: number
export declare const HUM_FAR: number
export declare const CUE_EXTENSIONS: readonly string[]
export declare function cueFile(id: CueId, present?: readonly string[]): string | null
export declare function cueUrl(baseUrl: string | null | undefined, id: CueId, present?: readonly string[]): string | null
export declare function releaseCueOf(action: OrbAction | null | undefined): 'fire' | 'fizzle' | 'cancel' | null
export declare function cueEvents(action: OrbAction | null | undefined, t0: number, t1: number, out?: CueEvent[]): CueEvent[]
export declare function chargeLoopLevel(clock: PoseClock | null | undefined, out?: LoopLevel): LoopLevel
export declare function fullLoopLevel(clock: PoseClock | null | undefined, out?: LoopLevel): LoopLevel
export declare function beamLoopLevel(clock: PoseClock | null | undefined, out?: LoopLevel): LoopLevel
export declare function humLevel(clock: PoseClock | null | undefined, distance: number, out?: LoopLevel): LoopLevel
export declare function oneShotLevel(id: CueId, stage: number, out?: LoopLevel): LoopLevel
