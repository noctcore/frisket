// A stand-in for a dev server in the sidecar's tests. It reads `--host` and `--port` like Vite,
// answers every request with 200, and behaves as FAKE_MODE says:
//   ok           serve until killed
//   crash        exit with code 1 at once, before answering
//   crash-later  serve, then shortly after write a last line with no newline and exit with 1
//   tree         also start a child process that idles, so a stop must end the whole tree
//   all          ignore --host and listen on every interface (0.0.0.0)
//   spam         write 3000 log lines at once, then serve
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const mode = process.env.FAKE_MODE ?? 'ok';
const host = mode === 'all' ? '0.0.0.0' : arg('--host');
const port = Number(arg('--port'));

console.log(`fake server pid ${process.pid}`);
if (mode === 'crash') {
  console.error('fake server: boom');
  process.exit(1);
}
if (mode === 'tree') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  console.log(`fake server child pid ${child.pid}`);
}
if (mode === 'spam') {
  let text = '';
  for (let line = 0; line < 3000; line++) text += `spam line ${line}\n`;
  process.stdout.write(text);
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
  if (mode === 'crash-later') {
    setTimeout(() => {
      process.stderr.write('fatal after ready', () => process.exit(1));
    }, 400);
  }
});
