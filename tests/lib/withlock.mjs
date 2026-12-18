// Runs a command while holding a machine-wide named lock (one at a time across all worktrees), e.g.
//   node tests/lib/withlock.mjs build -- npx vite build
// Heavy steps (vite builds) queue here so parallel workers don't exhaust the 8 GB machine.
import fs from 'fs';
import { spawn } from 'child_process';
const i = process.argv.indexOf('--'), name = process.argv[2], cmd = process.argv.slice(i + 1);
if (!name || i < 0 || !cmd.length) { console.error('usage: withlock.mjs <name> -- <command...>'); process.exit(2); }
const DIR = `/tmp/vc-locks/${name}`;
fs.mkdirSync('/tmp/vc-locks', { recursive: true });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const take = () => {
  try { fs.mkdirSync(DIR); fs.writeFileSync(`${DIR}/pid`, String(process.pid)); return true; } catch { }
  try { const pid = +fs.readFileSync(`${DIR}/pid`, 'utf8'); if (pid && !alive(pid)) { fs.rmSync(DIR, { recursive: true, force: true }); return take(); } } catch { }
  return false;
};
const release = () => { try { if (+fs.readFileSync(`${DIR}/pid`, 'utf8') === process.pid) fs.rmSync(DIR, { recursive: true, force: true }); } catch { } };
process.on('exit', release);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { release(); process.exit(130); });
let said = false; const t0 = Date.now();
while (!take()) {
  if (!said && Date.now() - t0 > 3000) { said = true; console.error(`[${name}-lock] waiting...`); }
  await new Promise(r => setTimeout(r, 1000 + Math.random() * 1000));
}
const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' });
child.on('exit', code => { release(); process.exit(code ?? 1); });
