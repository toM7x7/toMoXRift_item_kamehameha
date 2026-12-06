// 作業場所（XRift ワークスペース）から、このリポジトリへアイテムを写す。
// 正本は作業場所の items/<名前>。ここは公開用の写し（気弾・エネルギー系をまとめる場所）。
// 使い方: node tools/sync-from-workspace.mjs [ワークスペースのパス] [--only 名前,名前]
//   --only を付けると、そのアイテムだけ写す（ほかのアイテムの作業中の変更を出さないとき）
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

const repo = join(import.meta.dirname, '..')
const args = process.argv.slice(2)
const onlyAt = args.indexOf('--only')
const only = onlyAt >= 0 ? (args.splice(onlyAt, 2)[1] ?? '').split(',').filter(Boolean) : null
const ws = args[0] ?? join(repo, '..', '..')
// 写すアイテム（作業場所の items/ の名前）。増やすときはここへ足す
const ITEMS = ['ki-charge-orb', 'ki-volley', 'ki-giant-orb']
// 作業場所が git でないときに飛ばす物
const SKIP = new Set(['node_modules', 'dist', '.xrift', 'output', 'artifacts', 'local-assets', '.git', '.DS_Store', 'Thumbs.db'])
// 公開してはいけない物（見つけたら止める）
const FORBID = /\.(vrm|vrma|env)$|(^|\/)\.xrift\//i
const MAX_BYTES = 20 * 1024 * 1024

const listFiles = (from) => {
  if (existsSync(join(from, '.git'))) {
    // そのアイテムの .gitignore に従う
    return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: from, encoding: 'utf8' })
      .split('\n').filter(Boolean)
  }
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else out.push(relative(from, p).split(sep).join('/'))
    }
  }
  walk(from)
  return out
}

for (const name of only ?? ITEMS) {
  if (!ITEMS.includes(name)) throw new Error(`ITEMS にない: ${name}`)
  const from = join(ws, 'items', name), to = join(repo, 'items', name)
  if (!existsSync(from)) throw new Error(`見つからない: ${from}`)
  const files = listFiles(from).filter((f) => existsSync(join(from, f)))
  const bad = files.filter((f) => FORBID.test(f) || statSync(join(from, f)).size > MAX_BYTES)
  if (bad.length) throw new Error(`${name}: 写せない物がある（VRM・設定・大きすぎ）\n${bad.join('\n')}`)
  rmSync(to, { recursive: true, force: true })
  for (const f of files) {
    const dst = join(to, ...f.split('/'))
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(join(from, ...f.split('/')), dst)
  }
  console.log(`写した: items/${name}（${files.length} ファイル）`)
}
