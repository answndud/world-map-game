// 화면(5190)과 서버(5192)를 함께 켠다.
import { execFileSync, spawn } from 'node:child_process';

execFileSync('go', ['build', '-o', 'bin/dev', './server'], { stdio: 'inherit' });
const children = [
  spawn('bin/dev', ['-dev', '-addr', '127.0.0.1:5192'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--mode', 'test'], { stdio: 'inherit' }),
];
const stop = () => { for (const c of children) c.kill(); };
for (const c of children) c.on('exit', () => { stop(); process.exitCode = 1; });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop);
