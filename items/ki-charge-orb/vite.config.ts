import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import federation from '@originjs/vite-plugin-federation'
import {xriftDev} from '@xrift/sdk/vite'
import {seFiles} from './scripts/se-files.mjs'
// 本番ビルドで、どこからも読まれない予備のチャンクを捨てる（正本 link-kit/src/drop-unreachable.mjs）
import {dropUnreachable} from './kit/drop-unreachable.mjs'

// Shared modules always come from the host. In item mode nothing is bundled for them
// (import:false), so a host version change can never fall back to an undelivered chunk.
const shared=['react','react-dom','react/jsx-runtime','three','@react-three/fiber','@react-three/drei','@react-three/rapier','@xrift/world-components']

// mode 'lab': the item build with the development hooks kept (import.meta.env.DEV), written to output/lab-remote.
// Another item's lab page loads it next to its own item (ki-link, the cross-item beacon).
export default defineConfig(({mode})=>{const item=mode==='item'||mode==='lab';return {
 base:'./',
 plugins:[
  react(),
  ...(mode==='item'?[dropUnreachable()]:[]),
  xriftDev({configPath:'dev-world.xrift.json'}),
  federation({name:'xrift_ki_charge_orb',filename:'remoteEntry.js',exposes:{'./Item':'./src/index.tsx'},shared:Object.fromEntries(shared.map(name=>[name,{requiredVersion:'*',...(item?{import:false,generate:false}:{})}]))}),
 ],
 resolve:{dedupe:['react','react-dom','three','@react-three/fiber','@react-three/drei','@xrift/world-components']},
 // Dev only: ?vrm= reads a local avatar from the pose lab through /@fs/ (never copied into public/).
 server:{fs:{allow:['.','../../lab/xrift-avatar-pose-control/vrm','../../worlds/viewpoint-horror-lab/public']}},
 build:{target:'esnext',minify:false,assetsDir:'',...(mode==='lab'?{outDir:'output/lab-remote'}:{}),...(item?{rollupOptions:{input:'./src/item-entry.ts'}}:{})},
 define:{global:'globalThis',__KI_SE_FILES__:JSON.stringify(seFiles()),...(mode==='lab'?{'import.meta.env.DEV':'true'}:{})},
}})
