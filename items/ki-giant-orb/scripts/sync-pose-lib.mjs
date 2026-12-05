// Copy the authored-pose solver and the charge-wave clip from the pose lab
// (lab/xrift-avatar-pose-control, MIT) into src/pose-lib/, and record where they came from.
// The item never imports the lab directly, so a later lab experiment cannot change a shipped item.
// Usage: node scripts/sync-pose-lib.mjs [--check]
import {createHash} from 'node:crypto'
import {execSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'

// --lab <dir> copies from another checkout of the pose lab (e.g. a git worktree on a feature branch).
const labArg=process.argv.indexOf('--lab')
const here=resolve(import.meta.dirname,'..'),lab=labArg>=0?resolve(process.argv[labArg+1]):resolve(here,'../../lab/xrift-avatar-pose-control'),dest=join(here,'src','pose-lib')
const FILES=['src/vendor/render-pose.mjs','src/vendor/render-pose.d.mts','src/vendor/torso-support.mjs','src/vendor/torso-support.d.mts',
 // Avatar lookup: names first, then role inference from bone-name dialects + skeleton shape (selectActorRig).
 'src/adapters/xrift.mjs','src/adapters/xrift.d.mts','src/humanoid-inference.mjs','src/humanoid-inference.d.mts','src/role-inference.mjs','src/role-inference.d.mts','src/world.mjs','src/world.d.mts',
 ...['math','rig','arm','hand','solve','clip'].flatMap(n=>[`src/authoring/${n}.mjs`,...(n==='math'?[]:[`src/authoring/${n}.d.mts`])]),'src/authoring/types.d.mts','specs/charge-wave.v1.json']
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex').slice(0,16)
const check=process.argv.includes('--check')
const manifestPath=join(dest,'SOURCE.json')
if(check){
 const m=JSON.parse(readFileSync(manifestPath,'utf8'));let bad=0
 for(const [file,hash] of Object.entries(m.files)){const p=join(dest,file);if(!existsSync(p)||sha(p)!==hash){console.log('changed since sync:',file);bad++}}
 console.log(bad?`${bad} vendored file(s) differ from SOURCE.json`:'pose-lib matches SOURCE.json');process.exit(bad?1:0)
}
let head='unknown',dirty=null
try{head=execSync('git rev-parse HEAD',{cwd:lab}).toString().trim();dirty=execSync('git status --porcelain -- src specs',{cwd:lab}).toString().trim().split('\n').filter(Boolean).length}catch{}
const files={}
for(const f of FILES){
 const from=join(lab,f),to=join(dest,f.replace(/^src\//,''))
 mkdirSync(dirname(to),{recursive:true});copyFileSync(from,to);files[f.replace(/^src\//,'')]=sha(to)
}
writeFileSync(manifestPath,JSON.stringify({source:'lab/xrift-avatar-pose-control (MIT, Copyright (c) 2026 toM7x7)',labHead:head,labUncommittedPaths:dirty,syncedAt:new Date().toISOString(),files},null,1)+'\n')
console.log('synced',Object.keys(files).length,'files from',head.slice(0,7),dirty?`(+${dirty} uncommitted paths)`:'')
