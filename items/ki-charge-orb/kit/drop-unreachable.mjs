// 正本：link-kit/src/drop-unreachable.mjs。各アイテムの kit/ に同じ写しを置く（link-kit/tools/kit.mjs sync）。
//
// 本番ビルド（vite --mode item）で、remoteEntry.js からも公開モジュールからも辿れないチャンクを捨てる vite のプラグイン。
// 共有モジュールは本体から借りる（import:false）が、federation はそれでも予備のチャンク（rapier・hls・ttf・
// world-components の開発用画面など）を出す。どこからも読まれないので、捨てても動きは変わらない。
// 捨てないと、アップロードが数 MB 増え、world-components 0.74 では開発用画面が `xrift check item` で REJECT される。
// 出どころ：items/kaleidoscope・ki-volley・ki-giant-orb の vite.config.ts（中身は同じ）。

/** @returns {import('vite').Plugin} */
export function dropUnreachable(){
 return {
  name:'drop-unreachable-chunks',apply:'build',
  generateBundle(_,bundle){
   const keep=new Set()
   const walk=f=>{if(keep.has(f)||!bundle[f])return;keep.add(f);const c=bundle[f];for(const x of [...(c.imports??[]),...(c.dynamicImports??[])])walk(x)}
   walk('remoteEntry.js')
   for(const f of Object.keys(bundle))if(f.endsWith('.js')&&/^__federation_expose_/.test(f))walk(f)
   for(const f of Object.keys(bundle))if(f.endsWith('.js')&&!keep.has(f))delete bundle[f]
  },
 }
}
