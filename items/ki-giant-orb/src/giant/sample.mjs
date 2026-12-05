// 品目の pose-lib の写しにつないだ姿勢の取り出し。
import {lerpFrame,resolvedKeys} from '../pose-lib/authoring/clip.mjs'
import {createGiantSampler} from './pose.mjs'
export const sampleGiant=createGiantSampler({lerpFrame,resolvedKeys})
