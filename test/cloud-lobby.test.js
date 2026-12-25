import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseLease,roomProtocol} from '../src/sim/cloud-play.js';
const lease='abcdefghijklmno123456789_ABC';
test('account lease is edition-specific and treats malformed data as absent',()=>{
  const value={brand:'league',lease};
  assert.deepEqual(parseLease(JSON.stringify(value),'league'),value);
  assert.equal(parseLease(JSON.stringify(value),'creator'),null);
  assert.equal(parseLease(null),null);
  assert.equal(parseLease('not json'),null);
  assert.equal(parseLease(JSON.stringify({...value,lease:'bad token'})),null);
});
test('account room token never goes to a third-party or downgraded socket',()=>{
  assert.deepEqual(roomProtocol({lease},'wss://test.example/room','https://test.example'),['sim-play.'+lease]);
  for(const target of ['wss://other.example/room','wss://test.example/room?token=1','ws://test.example/room','wss://test.example/path','wss://x@test.example/room'])
    assert.throws(()=>roomProtocol({lease},target,'https://test.example'));
  assert.throws(()=>roomProtocol(null,'wss://test.example/room','https://test.example'));
});
