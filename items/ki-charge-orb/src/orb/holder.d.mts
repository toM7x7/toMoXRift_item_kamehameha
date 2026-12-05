export declare const HOLD_REFRESH_S: number
export declare const GUESS_RANGE_M: number
export interface HolderBook {
  event(userId: string, on: boolean): void
  charge(userId: string): void
  update(held: boolean, nearest: () => string | null): string | null
  readonly current: { userId: string; source: 'event' | 'charge' | 'guess' } | null
}
export declare function createHolderBook(): HolderBook
export declare function nearestPlayer(players: Iterable<{ id: string; x: number; z: number }>, x: number, z: number, range?: number): string | null
