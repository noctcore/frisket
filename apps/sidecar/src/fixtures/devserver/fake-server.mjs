// A stand-in for a dev server in the sidecar's tests. It reads `--host` and `--port` like Vite,
// answers every request with 200, and behaves as FAKE_MODE says:
//   ok        serve until killed
//   crash     exit with code 1 at once, before answering
//   tree      also start a child process that idles, so a stop must end the whole tree
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const host = arg('--host');
const port = Number(arg('--port'));
const mode = process.env.FAKE_MODE ?? 'ok';

console.log(`fake server pid ${process.pid}`);
if (mode === 'crash') {
  console.error('fake server: boom');
  process.exit(1);
}
if (mode === 'tree') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  console.log(`fake server child pid ${child.pid}`);
}
const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/plain' });
  response.end('ok');
});
server.once('error', (error) => {
  console.error(`fake server: ${error.code}`);
  process.exit(1);
});
server.listen({ host, port, exclusive: true }, () => {
  const address = server.address();
  console.log(`fake server listening on ${address.address}:${address.port}`);
});
