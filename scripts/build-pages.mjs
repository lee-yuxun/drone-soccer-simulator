import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');
const three = join(root, 'node_modules', 'three');
const runtimeFiles = new Map([
  ['LICENSE', 'LICENSE'],
  ['build/three.module.min.js', 'build/three.module.js'],
  ['examples/jsm/controls/OrbitControls.js', 'examples/jsm/controls/OrbitControls.js'],
  ['examples/jsm/environments/RoomEnvironment.js', 'examples/jsm/environments/RoomEnvironment.js'],
  ['examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/loaders/GLTFLoader.js'],
  ['examples/jsm/utils/BufferGeometryUtils.js', 'examples/jsm/utils/BufferGeometryUtils.js'],
]);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const folder of ['src', 'assets']) {
  await cp(join(root, folder), join(output, folder), { recursive: true });
}
for (const [from, to] of runtimeFiles) {
  const destination = join(output, 'vendor', 'three', to);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(join(three, from), destination);
}
let roomEndpoint = '';
if (process.env.SIM_PAGES_ROOM_ENDPOINT) {
  const url = new URL(process.env.SIM_PAGES_ROOM_ENDPOINT);
  if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash || url.pathname !== '/room') {
    throw Error('SIM_PAGES_ROOM_ENDPOINT 必須是 wss://網域/room。');
  }
  roomEndpoint = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}
for (const file of ['index.html', 'models.html']) {
  const source = await readFile(join(root, file), 'utf8');
  const page = source.replaceAll('./node_modules/three/', './vendor/three/')
    .replace('<body>', '<body data-static-host>')
    .replace('<meta name="sim-room-endpoint" content="">',
      '<meta name="sim-room-endpoint" content="' + roomEndpoint + '">');
  const playable = file === 'index.html'
    ? page.replace("./src/sim/app.js", "./src/sim/trial-play.js")
      .replace('</head>', '<link rel="stylesheet" href="./src/sim/public-trial.css">\n</head>')
    : page;
  await writeFile(join(output, file === 'index.html' ? 'play.html' : file), playable);
}
for (const destination of ['index.html','product.html']) {
  await copyFile(join(root,'trial.html'),join(output,destination));
}
await writeFile(join(output, '.nojekyll'), '');
