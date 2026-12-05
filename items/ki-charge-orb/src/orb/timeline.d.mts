export declare const CHARGE_FULL_S: number
export declare const MIN_FIRE_CHARGE: number
export declare const GATHER_S: number
export declare const THRUST_S: number
export declare const FOLLOW_S: number
export declare const RECOVER_S: number
export declare const COOLDOWN_S: number
export declare const REMOTE_STALE_S: number
export declare const AUTO_CHARGE_S: number
export declare const STAGE_2_AT: number
export declare const STAGE_3_AT: number
export declare const ORB_RADIUS_IDLE: number
export declare const ORB_RADIUS_FULL: number
export declare const ORB_RADIUS_SPENT: number
export declare const BEAM_LENGTH_MIN: number
export declare const BEAM_LENGTH_MAX: number
export declare const FIZZLE_S: number
export declare const STAGE_BURST_S: number
export declare const BEAT_S: number
export declare const INFUSE_EXTRA_S: number
export declare const INFUSE_EXTRA_MAX_S: number
export declare const INFUSE_FILL: number
export declare const INFUSE_DECAY_S: number
export declare const INFUSE_MAX: number
export declare const PULSE_SPEED: number
export declare const PULSE_SLOTS: number
export declare const FLARE_DECAY_S: number
export declare const FLARE_PER_PULSE: number
export declare const STAGE_2_HELD_S: number
export declare const STAGE_3_HELD_S: number

export type Vec3Tuple = [number, number, number]

/** One charge → release sequence of one user (shared shape for local and remote). */
export interface OrbAction {
  userId: string
  /** Seconds on the viewer's clock (arrival time for remote events). */
  startedAt: number
  releasedAt: number | null
  /** Fired charge (0..1) once released; null while charging. */
  charge: number | null
  /** Beam direction (unit, world) once fired. */
  dir: Vec3Tuple | null
  /** Where the shooter aims now while steering the beam (unit, world); `dir` turns toward it. */
  aim?: Vec3Tuple | number[] | null
  /** Beam origin (world) once fired. */
  origin: Vec3Tuple | null
  /** Extra seconds the beam holds (set by a beam clash, clash.mjs). */
  extra?: number
  /** This beam already met another one (a beam clashes once). */
  clashed?: boolean
  /** Infusing presses (viewer's clock), newest last. */
  presses?: number[]
  /** Seconds the presses added (≤ INFUSE_EXTRA_MAX_S, part of `extra`). */
  infused?: number
  /** The beam was cut (lost a clash): presses no longer infuse it. */
  cut?: boolean
  /** A remote charger was last heard from (hold message). */
  seenAt?: number
  /** Forced outcome ('fizzle' for cancel); otherwise from the charge. */
  outcome?: 'fire' | 'fizzle'
  isLocal?: boolean
  /** Started from the おまかせ Interactable. */
  auto?: boolean
}

export type PosePhase = 'idle' | 'gather' | 'charge' | 'thrust' | 'beam' | 'follow' | 'recover'

export interface PoseClock {
  phase: PosePhase
  /** Seconds the charge was (or is being) held. */
  heldFor: number
  /** Seconds since the release (0 while charging). */
  releasedFor: number
  /** 0..1 */
  charge: number
  /** 0..1 progress inside the current phase. */
  phaseT: number
  /** 1, 2 or 3 */
  stage: number
  /** Released with a beam (not a fizzle). */
  fired: boolean
  /** The whole sequence is over. */
  done: boolean
  /** Seconds into the beam (negative before it, -1 when not fired). */
  beamT: number
  /** Extra hold of the beam (s, beam clash); absent before the release. */
  extra?: number
}

export interface OrbLook {
  radius: number; intensity: number; ring: number; inflow: number; burst: number; charge: number; stage: number
  /** flow / spark speed multiplier */
  swirl: number
  /** Blender filaments shown (0..9) */
  filaments: number
  /** share of orbiting sparks shown (0..1) */
  sparks: number
  /** core tint: 0 cyan … 1 white-hot */
  white: number
  /** stage-3 crackling arcs around the orb */
  arcs: number
  /** stage-3 aura ring + dust at the charger's feet */
  aura: number
  /** heartbeat pulse at full charge */
  beat: number
  /** stage-crossing burst: flash, shockwave ring (progress / alpha), spark spray (progress / alpha) */
  flash: number; shockP: number; shockA: number; sprayP: number; sprayA: number
  /** which crossing the burst belongs to (2 or 3; 0 = none) */
  burstStage: number
}
export interface BeamRing { along: number; radius: number; alpha: number }
export interface BeamLook {
  active: boolean; head: number; tail: number; radius: number; alpha: number; length: number; t: number
  /** fired stage (1..3) */
  stage: number
  /** white core strength and its radius relative to the sheath */
  core: number; coreWidth: number
  /** outer spiral sheath alpha (stage 3) */
  sheath: number
  /** head recoil sway (rad) around the beam's local X / Y */
  wobX: number; wobY: number
  muzzle: { size: number; alpha: number }
  /** terminus flare at the head (m, alpha) */
  impact: { size: number; alpha: number }
  rings: BeamRing[]
  /** internal ring objects reused by beamLook(clock, out) */
  ringPool?: BeamRing[]
}
export interface BeamPower {
  stage: number; p: number; radius: number; length: number; extend: number; hold: number; tail: number; total: number
  core: number; coreWidth: number; muzzle: number; rings: number; sheath: number; shake: number; impact: number; flutter: number
}
export interface StageBurst { active: boolean; stage: number; p: number }
type Range = readonly [number, number]
export interface OrbStage { radius: Range; intensity: Range; swirl: number; filaments: number; sparks: number; inflow: number; white: number }
export interface BeamStage { radius: Range; length: Range; extend: number; hold: Range; tail: number; core: number; coreWidth: number; muzzle: number; rings: number; sheath: number; shake: number; impact: number; flutter: number }
export declare const ORB_STAGES: readonly [null, OrbStage, OrbStage, OrbStage]
export declare const IDLE_ORB: { readonly swirl: number; readonly filaments: number; readonly sparks: number; readonly white: number }
export declare const BEAM_STAGES: readonly [null, BeamStage, BeamStage, BeamStage]
export interface FizzleLook { active: boolean; p: number; radius: number; alpha: number }

export declare const clamp01: (x: number) => number
export declare const easeOutCubic: (t: number) => number
export declare const easeInOut: (t: number) => number
export declare function chargeAt(heldFor: number): number
export declare function heldForCharge(charge: number): number
export declare function stageOf(charge: number): number
export declare function stageProgress(charge: number): number
export declare function beamPower(charge: number, out?: Partial<BeamPower>): BeamPower
export declare function stageBurst(clock: PoseClock | null | undefined, out?: StageBurst): StageBurst
export declare function fullFor(clock: PoseClock | null | undefined): number
export declare function heartbeat(full: number): number
export declare const beatCount: (full: number) => number
export declare const canFire: (charge: number | null | undefined) => boolean
export declare function beamTiming(charge: number): { extend: number; hold: number; tail: number; total: number }
export declare const beamDuration: (charge: number) => number
export declare const beamLength: (charge: number) => number
export declare const beamRadius: (charge: number) => number
export declare function orbRadiusFor(charge: number): number
export declare function firedOf(action: OrbAction | null | undefined): boolean
export declare function actionEndsAt(action: OrbAction | null | undefined): number | null
export declare function canStartAfter(prev: OrbAction | null | undefined, now: number): boolean
export declare function poseClock(action: OrbAction | null | undefined, nowSec: number): PoseClock
export declare function orbLook(clock: PoseClock | null | undefined, out?: OrbLook): OrbLook
export declare function beamLook(clock: PoseClock | null | undefined, out?: BeamLook): BeamLook
export declare function fizzleLook(clock: PoseClock | null | undefined, out?: FizzleLook): FizzleLook

export declare function extraOf(x: { extra?: number } | null | undefined): number

export interface InfuseLook {
  /** Ages (s) of the newest PULSE_SLOTS presses, oldest first; -1 = none. */
  ages: number[]
  /** Thickness added at the palms (share of the radius, 0..INFUSE_MAX). */
  fill: number
  /** How much the head has swollen (0..1). */
  flare: number
  count: number
}
export declare function canInfuse(action: OrbAction | null | undefined, clock: PoseClock | null | undefined): boolean
export declare function infuse(action: OrbAction | null | undefined, now: number, n?: number): void
export declare function infuseLook(action: OrbAction | null | undefined, now: number, headM: number, out?: InfuseLook): InfuseLook
