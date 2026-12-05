// The se-* sound files present in public/ root, listed by vite.config.ts when the build (or dev server) starts.
// Only these are requested, so an empty slot never makes a 404; it plays the procedural stand-in instead.
// After adding a file to public/, restart the dev server (or rebuild) so it is picked up.
export const SE_FILES:readonly string[]=typeof __KI_SE_FILES__!=='undefined'?__KI_SE_FILES__:[]
