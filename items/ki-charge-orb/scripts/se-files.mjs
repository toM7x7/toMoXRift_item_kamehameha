// Sound files present in public/ root (se-*.mp3|m4a|ogg|wav). vite.config.ts hands the list to the item as
// __KI_SE_FILES__, so only files that exist are ever requested (an empty slot plays the procedural stand-in).
import {readdirSync} from 'node:fs'
export function seFiles(){
 try{return readdirSync(new URL('../public',import.meta.url)).filter(n=>/^se-[\w-]+\.(mp3|m4a|ogg|wav)$/i.test(n)).sort()}catch{return []}
}
