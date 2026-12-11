import test from 'node:test';
import assert from 'node:assert/strict';
import { mountDevice, normalizeDevice } from '../src/sim/device.js';

function screen() {
  const nodes = new Map(['device-form', 'device-serial', 'device-status', 'device-button', 'device-clear']
    .map(id => [id, { addEventListener(event, handler) { this[event] = handler; } }]));
  return { nodes, getElementById: id => nodes.get(id) };
}

test('manual serial binding survives reload and is editable and removable without an account', () => {
  const data = new Map();
  const storage = () => ({
    getItem: key => data.get(key),
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  });
  let dom = screen();
  mountDevice(dom, storage);
  dom.nodes.get('device-serial').value = ' demo-board_001 ';
  dom.nodes.get('device-form').submit({ preventDefault() {} });
  assert.equal(dom.nodes.get('device-status').textContent, '已綁定：DEMO-BOARD_001');
  dom = screen();
  mountDevice(dom, storage);
  assert.equal(dom.nodes.get('device-serial').value, 'DEMO-BOARD_001');
  dom.nodes.get('device-serial').value = 'demo-002';
  dom.nodes.get('device-form').submit({ preventDefault() {} });
  assert.equal(dom.nodes.get('device-serial').value, 'DEMO-002');
  dom.nodes.get('device-clear').click();
  assert.equal(data.size, 0);
  assert.equal(dom.nodes.get('device-button').textContent, '綁定設備');
});

test('invalid serials and denied persistence do not report a successful bind', () => {
  for (const invalid of [null, '#test', 'a b', '硬體01', 'a'.repeat(65)]) assert.equal(normalizeDevice(invalid), '');
  const dom = screen();
  mountDevice(dom, () => { throw new Error('denied'); });
  dom.nodes.get('device-serial').value = 'TEST-001';
  dom.nodes.get('device-form').submit({ preventDefault() {} });
  assert.match(dom.nodes.get('device-status').textContent, /無法/);
  assert.equal(dom.nodes.get('device-button').textContent, '綁定設備');
});
