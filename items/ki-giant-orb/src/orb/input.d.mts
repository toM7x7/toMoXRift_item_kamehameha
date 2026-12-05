export declare const ECHO_S: number
export type UseSource = 'grab' | 'mouse' | 'xr' | 'drop' | 'auto' | 'dev'
export interface UseGate {
  press(source: UseSource, now: number): 'start' | null
  release(source: UseSource, now: number): 'end' | null
  drop(now: number): 'end' | null
  readonly pressed: boolean
  readonly source: UseSource | null
  reset(): void
}
export declare function createUseGate(options?: { canStart?: (now: number) => boolean }): UseGate

export interface XRSourceLike { handedness: string; gamepad?: { buttons?: ArrayLike<{ pressed: boolean }> } | null }
export interface TriggerWatcher {
  arm(sources: Iterable<XRSourceLike> | null | undefined): void
  disarm(): void
  readonly armed: boolean
  poll(sources: Iterable<XRSourceLike> | null | undefined, hand?: string | null): { edge: 'press' | 'release' | null; hand: string | null }
}
export declare function createTriggerWatcher(): TriggerWatcher
