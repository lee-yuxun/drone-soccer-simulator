import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';

const base = {
  PATH: process.env.PATH, SIM_ADMIN_TOKEN: 'test-only-admin-for-local-browser-qa-mode', SIM_DEVICE_LICENSES: '1',
  SIM_PORT: '0', SIM_HOST: '127.0.0.1',
};
test('browser-only licensing cannot start outside explicitly selected local QA', async t => {
  for (const variant of [{}, {SIM_BROWSER_LICENSE_QA:'1',NODE_ENV:'production'},
    {SIM_BROWSER_LICENSE_QA:'1',SIM_HOST:'0.0.0.0'}, {SIM_BROWSER_LICENSE_QA:'1',SIM_PUBLIC_ORIGIN:'https://example.test'}]) {
    const result = spawnSync(process.execPath, ['scripts/server.mjs'], { env: {...base,...variant}, encoding:'utf8', timeout:3000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /瀏覽器綁定只限本機 QA/);
  }
  const child = spawn(process.execPath, ['scripts/server.mjs'], { env:{...base,SIM_BROWSER_LICENSE_QA:'1'} });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child,'exit'); child.kill(); await closed;
  });
  const url = await new Promise((resolve,reject) => {
    child.on('error',reject);
    child.on('exit',code=>reject(Error('QA server exited: '+code)));
    child.stdout.on('data',buf=>{const match=String(buf).match(/http:\/\/127\.0\.0\.1:\d+/);if(match)resolve(match[0]);});
  });
  const page = await fetch(url+'/product.html');
  assert.equal(page.status,200);
  assert.match(await page.text(),/目前是本機授權測試，不能購買/);
});
