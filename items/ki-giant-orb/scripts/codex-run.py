# Codex（codex exec）をエンジニアとして使う道具。Codex はこの環境でファイルを読み書きできないので、
# 指示書と資料のファイルを 1 つの文章にして渡し、返ってきた「=== FILE: 道 ===」のかたまりを、こちらで書きこむ。
#   python scripts/codex-run.py <名前> --brief briefs/z/<名前>.md --ctx <資料のファイル>... [--img 図]... [--allow src/z/ scripts/z-] [--effort high]
#   答えの全文は design/review/z/<名前>.out.md、書きこんだファイルの一覧を表示する。--dry で書きこまずに確かめる。
import argparse, os, re, subprocess, sys

ap = argparse.ArgumentParser()
ap.add_argument('name')
ap.add_argument('--brief', required=True)
ap.add_argument('--ctx', nargs='*', default=[])
ap.add_argument('--img', nargs='*', default=[])
ap.add_argument('--allow', nargs='*', default=['src/vfx/'])
ap.add_argument('--effort', default='high')
ap.add_argument('--model', default='gpt-6.1-sol')
ap.add_argument('--dry', action='store_true')
ap.add_argument('--apply-only', action='store_true', help='前に返ってきた答えを、もう一度書きこむだけ')
a = ap.parse_args()
OUT = 'design/review'
os.makedirs(OUT, exist_ok=True)
out_md = f'{OUT}/{a.name}.out.md'
RULES = '''
# 答え方の決まり（かならず守る）
- あなたはこのリポジトリのエンジニアです。ツール（シェル・ファイルの読み書き）は使えません。使おうとしないでください。下に貼った資料だけを見て、**ファイルの中身を全部**書いて返してください。
- 新しく作る・書きかえるファイルは、1 つずつ次の形で返す（省略なし、「…」や「前と同じ」は不可。道はリポジトリの根からの相対）：

=== FILE: src/vfx/example.ts ===
（ファイルの中身ぜんぶ）
=== END FILE ===

- ファイルのかたまりの外には、最後に「=== NOTES ===」として、決めた事・気になる事・こちらで確かめてほしい事を 10 行以内で書く。
- コードの中の説明（コメント）は日本語で、短く。型は TypeScript の strict で通るように。import の道は拡張子つき（'./layout.ts'）。
- 貼っていないファイルの中身を想像で使わない。必要なら NOTES に「これが要る」と書く。
'''
if not a.apply_only:
    parts = [open(a.brief, encoding='utf-8').read(), RULES, '\n# 資料（リポジトリのファイル）\n']
    for f in a.ctx:
        parts.append(f'\n----- {f} -----\n' + open(f, encoding='utf-8').read())
    prompt = '\n'.join(parts)
    open(f'{OUT}/{a.name}.prompt.txt', 'w', encoding='utf-8').write(prompt)
    cmd = ['codex', '-m', a.model, '-c', f'model_reasoning_effort={a.effort}', '-c', 'approval_policy=never', 'exec', '--skip-git-repo-check', '-s', 'read-only', '-C', OUT]
    for i in a.img:
        cmd += ['-i', os.path.abspath(i)]
    cmd += ['-o', os.path.abspath(out_md), '-']
    r = subprocess.run(cmd, input=prompt.encode('utf-8'), stdout=open(f'{OUT}/{a.name}.log', 'wb'), stderr=subprocess.STDOUT, shell=(os.name == 'nt'))
    print('codex exit', r.returncode, 'prompt', len(prompt), 'chars')
text = open(out_md, encoding='utf-8').read() if os.path.exists(out_md) else ''
blocks = re.findall(r'^=== FILE: (.+?) ===\r?\n(.*?)\r?\n=== END FILE ===', text, flags=re.S | re.M)
for path, body in blocks:
    path = path.strip().replace(chr(92), '/')
    ok = any(path.startswith(p) for p in a.allow) and '..' not in path
    body = re.sub(r'^```[a-z]*\r?\n', '', body)
    body = re.sub(r'\r?\n```\s*$', '', body)
    print(('WRITE ' if ok and not a.dry else 'SKIP  '), path, len(body.splitlines()), 'lines')
    if ok and not a.dry:
        os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
        open(path, 'w', encoding='utf-8', newline='\n').write(body + '\n')
m = re.search(r'^=== NOTES ===\r?\n(.*)', text, flags=re.S | re.M)
sys.stdout.reconfigure(encoding='utf-8')
print('--- NOTES ---')
print((m.group(1) if m else text[-1500:]).strip()[:2500])
