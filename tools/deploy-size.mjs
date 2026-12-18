// What a Vercel CLI deploy would upload (tracked files minus .vercelignore), against the Hobby caps:
// 100 MB of source and 15,000 files. Exits 1 if over 90% of either.  node tools/deploy-size.mjs
import { execSync } from 'child_process';
import fs from 'fs';
const ignore = fs.readFileSync('.vercelignore', 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
const glob = p => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '(/|$)');
const rx = ignore.map(glob), any = ignore.filter(p => !p.includes('/')).map(p => new RegExp('(^|/)' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '(/|$)'));
const files = execSync('git ls-files -z', { maxBuffer: 1 << 26 }).toString().split('\0').filter(Boolean)
  .filter(f => !rx.some(r => r.test(f)) && !any.some(r => r.test(f)) && fs.existsSync(f));
const bytes = files.reduce((s, f) => s + fs.statSync(f).size, 0), MB = bytes / 1048576;
const top = {}; for (const f of files) { const k = f.split('/').slice(0, 2).join('/'); top[k] = (top[k] || 0) + fs.statSync(f).size; }
console.log(`upload: ${files.length} files, ${MB.toFixed(1)} MB (Hobby cap 15000 files, 100 MB)`);
for (const [k, v] of Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`  ${(v / 1048576).toFixed(1).padStart(6)} MB  ${k}`);
if (MB > 90 || files.length > 13500) { console.error('over 90% of a Vercel Hobby limit'); process.exit(1); }
