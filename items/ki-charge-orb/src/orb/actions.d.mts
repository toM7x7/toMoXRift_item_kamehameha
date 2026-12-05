import type { OrbAction, Vec3Tuple } from './timeline.mjs'

export interface ActionBook {
  begin(userId: string, now: number, opts?: { isLocal?: boolean; auto?: boolean }): OrbAction | null
  release(userId: string, now: number, fire?: { charge?: number; origin?: Vec3Tuple | null; dir?: Vec3Tuple | null }): OrbAction | null
  seen(userId: string, now: number): OrbAction | null
  cancel(userId: string, now: number): OrbAction | null
  /** The shooter's current aim while its beam plays (the beam turns toward it). */
  aim(userId: string, dir: Vec3Tuple | number[]): OrbAction | null
  get(userId: string): OrbAction | undefined
  actions(): OrbAction[]
  trail(): OrbAction[]
  prune(now: number, isPresent?: (userId: string) => boolean): string[]
  orbOwner(now: number): OrbAction | null
  clear(): void
}
export declare function createActionBook(): ActionBook
