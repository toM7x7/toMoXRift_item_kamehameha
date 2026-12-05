export declare const grabIdFor: (placementId: string) => string
export declare const interactIdFor: (placementId: string, part: string) => string
export declare const channelFor: (placementId: string) => string
export declare const MAX_COORD: number
export type ChargePayload = { v: 1; t: 'charge'; c?: number }
export type CancelPayload = { v: 1; t: 'cancel' }
export type FirePayload = { v: 1; t: 'fire'; charge: number; origin: [number, number, number]; dir: [number, number, number]; c?: number }
export declare const makeCharge: (c?: number | null) => ChargePayload
export declare const makeCancel: () => CancelPayload
export type HoldPayload = { v: 1; t: 'hold'; on: boolean; c?: number }
export declare const makeHold: (on: boolean, c?: number | null) => HoldPayload
export type AimPayload = { v: 1; t: 'aim'; dir: [number, number, number] }
export declare function makeAim(dir: ArrayLike<number> | number[]): AimPayload | null
export declare function makeFire(charge: number, origin: ArrayLike<number> | number[], dir: ArrayLike<number> | number[], c?: number | null): FirePayload | null
export type ClashState = 'on' | 'win' | 'lose' | 'draw'
export type PushPayload = { v: 1; t: 'push'; n: number }
export type ClashPayload = { v: 1; t: 'clash'; foe: string; p: number; r: ClashState }
export declare const makePush: (n: number) => PushPayload
export declare function makeClash(foe: string, p: number, r: ClashState): ClashPayload | null
export type OrbEvent =
  | { senderId: string; t: 'push'; n: number }
  | { senderId: string; t: 'clash'; foe: string; p: number; r: ClashState }
  | { senderId: string; t: 'charge'; c: number | null }
  | { senderId: string; t: 'cancel' }
  | { senderId: string; t: 'hold'; on: boolean; c: number | null }
  | { senderId: string; t: 'aim'; dir: [number, number, number] }
  | { senderId: string; t: 'fire'; charge: number; origin: [number, number, number]; dir: [number, number, number]; c: number | null }
export declare function readEvent(event: unknown): OrbEvent | null
export declare function createRateGate(minGapMs?: number): { allow(senderId: string, nowMs: number): boolean }
