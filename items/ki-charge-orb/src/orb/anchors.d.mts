import type { PoseClock } from './timeline.mjs'

export interface V3 { x: number; y: number; z: number }
export interface AvatarOffset { right: number; up: number; forward: number }
export type AnchorKind = 'bridge' | 'ghost' | 'vr-hands' | 'avatar'

export declare const REF_EYE: number
export declare const HIP: AvatarOffset
export declare const CHEST: AvatarOffset
export declare const VIEW_ASSIST_HIP: AvatarOffset
export declare const validVec: (v: unknown) => v is V3
export declare function eyeScale(eyeHeight: number | undefined): number
export declare function avatarPoint<T extends V3>(feet: V3, yaw: number, eyeHeight: number, local: AvatarOffset, out: T): T
export declare function rotateYaw<T extends V3>(p: V3, yaw: number, out: T): T
export declare function vrHandsMidpoint(feet: V3, yaw: number, vrTracking: { leftHand?: { position?: V3 }; rightHand?: { position?: V3 } } | undefined | null, out: V3): boolean
export declare function normalize(v: V3, out: V3): boolean
export declare function vrAimDir(head: V3, orb: V3, out: V3): boolean
export declare const lerpVec: <T extends V3>(a: V3, b: V3, t: number, out: T) => T
export declare function anchorWeight(clock: PoseClock | null | undefined): number
export declare function anchorKind(state?: { bridge?: boolean; isLocal?: boolean; holding?: boolean; isInVR?: boolean; ghostFresh?: boolean; hasVrHands?: boolean }): AnchorKind
export declare function phaseAnchor<T extends V3>(clock: PoseClock, feet: V3, yaw: number, eyeHeight: number, origin: V3 | null, out: T, options?: { viewAssist?: boolean }): T
export declare function pcBeamOrigin<T extends V3>(feet: V3, yaw: number, eyeHeight: number, out: T): T
