import type {CueId} from './cues.mjs'
export declare const SYNTH_PEAK: number
export declare const SYNTH_IDS: readonly CueId[]
export declare function synthSamples(id: CueId, sampleRate: number): Float32Array | null
