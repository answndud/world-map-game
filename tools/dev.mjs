// 화면(5190)과 서버(5192)를 함께 켠다. 서버는 ?q= 로 문제를 정할 수 있는 검사용이다.
import { execFileSync, spawn } from 'node:child_process';

const db = process.env.WM_DB ?? 'dev.sqlite';
execFileSync('go', ['build', '-o', 'bin/dev', './server'], { stdio: 'inherit' });
const children = [
  spawn('bin/dev', ['-test', '-addr', '127.0.0.1:5192', '-db', db], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--mode', 'test'], { stdio: 'inherit' }),
];
const stop = () => { for (const c of children) c.kill(); };
for (const c of children) c.on('exit', () => { stop(); process.exitCode = 1; });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop);
