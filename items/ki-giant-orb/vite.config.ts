import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import federation from '@originjs/vite-plugin-federation'
import {xriftDev} from '@xrift/sdk/vite'

// Shared modules always come from the host. In item mode nothing is bundled for them
// (import:false), so a host version change can never fall back to an undelivered chunk.
const shared=['react','react-dom','react/jsx-runtime','three','@react-three/fiber','@react-three/drei','@react-three/rapier','@xrift/world-components']

// Production build: drop chunks remoteEntry.js cannot reach. With world-components 0.74 the federation entry for a
// shared package emits its DevEnvironment (XR emulator, hls, rapier) as orphan chunks that fail `xrift check item`
// (same fix as items/kaleidoscope). Nothing loads them, so removing them changes nothing at runtime.
function dropUnreachable(){
 return {
  name:'drop-unreachable-chunks',apply:'build' as const,
  generateBundle(_:unknown,bundle:Record<string,{type:string;imports?:string[];dynamicImports?:string[]}>){
   const keep=new Set<string>()
   const walk=(f:string)=>{if(keep.has(f)||!bundle[f])return;keep.add(f);const c=bundle[f];for(const x of [...(c.imports??[]),...(c.dynamicImports??[])])walk(x)}
   walk('remoteEntry.js')
   for(const f of Object.keys(bundle))if(f.endsWith('.js')&&/^__federation_expose_/.test(f))walk(f)
   for(const f of Object.keys(bundle))if(f.endsWith('.js')&&!keep.has(f))delete bundle[f]
  },
 }
}

// mode 'lab': the item build with the development hooks kept (import.meta.env.DEV), written to output/lab-remote.
// Another item's lab page loads it next to its own item (ki-link: the volley's lab, ?lab&giant).
export default defineConfig(({mode})=>{const item=mode==='item'||mode==='lab';return {
 base:'./',
 plugins:[
  react(),
  ...(item?[dropUnreachable()]:[xriftDev({configPath:'dev-world.xrift.json'})]),
  federation({name:'xrift_ki_giant_orb',filename:'remoteEntry.js',exposes:{'./Item':'./src/index.tsx'},shared:Object.fromEntries(shared.map(name=>[name,{requiredVersion:'*',...(item?{import:false,generate:false}:{})}]))}),
 ],
 resolve:{dedupe:['react','react-dom','three','@react-three/fiber','@react-three/drei','@xrift/world-components']},
 // Dev only: ?vrm= reads a local avatar from the pose lab through /@fs/ (never copied into public/).
 server:{fs:{allow:['.','../../lab/xrift-avatar-pose-control/vrm','../ki-charge-orb/output/lab-remote']}},
 build:{target:'esnext',minify:false,assetsDir:'',...(mode==='lab'?{outDir:'output/lab-remote'}:{}),...(item?{rollupOptions:{input:'./src/item-entry.ts'}}:{})},
 // Dev lab ?kame: the kamehameha's lab build (ki-charge-orb `vite build --mode lab`) read through /@fs/.
 define:{global:'globalThis',__KAME_REMOTE__:JSON.stringify('/@fs'+decodeURIComponent(new URL('../ki-charge-orb/output/lab-remote/remoteEntry.js',import.meta.url).pathname)),...(mode==='lab'?{'import.meta.env.DEV':'true'}:{})},
}})
