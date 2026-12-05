// The volley sampler bound to the item's copy of pose-lib.
import {lerpFrame,resolvedKeys} from '../pose-lib/authoring/clip.mjs'
import {createVolleySampler} from './pose.mjs'
export const sampleVolley=createVolleySampler({lerpFrame,resolvedKeys})
