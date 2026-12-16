const test = require('node:test');
const assert = require('node:assert/strict');
const {prefixIndex,httpTokens} = require('../completion');

test('prefix search keeps the first eight matches, including short, mixed case and Unicode values', () => {
  const values = ['alpine','alpha','a','AL','Alice','北京','北海','0','false','abc','aa','aa2','aa3','aa4'];
  const find = prefixIndex(values);
  for (const prefix of ['','a','AL','AlP','alpi','alice','北','北京','0','f','x','abcde','aa4']) {
    assert.deepEqual(find(prefix),values.filter(v=>v.toLowerCase().startsWith(prefix.toLowerCase())).slice(0,8));
  }
});

test('HTTP coloring preserves all source characters even during incomplete edits', () => {
  const request = 'POST {{base_url}}/测试?page=1&user={{user}}\nContent-Type: application/json\n\n{"x":true,"z": "a\\\"b"}\n';
  for (let i=0;i<=request.length;i++) {
    const source = request.slice(0,i);
    const tokens = [];
    httpTokens(source,(value,kind)=>tokens.push({value,kind}));
    assert.equal(tokens.map(t=>t.value).join(''),source);
    if (i===request.length) {
      assert.ok(tokens.some(t=>t.kind==='var' && t.value==='{{user}}'));
      assert.ok(tokens.some(t=>t.kind==='name' && t.value==='Content-Type'));
    }
  }
});

test('prefix matches remain ordered across lazy blocks and large common prefixes', () => {
  const values = Array.from({length:10000},(_,i) => 'candidate-' + i);
  const find = prefixIndex(values);
  for (const prefix of ['candidate-','candidate-9','candidate-102','candidate-9999','wrong','candidate-8']) {
    assert.deepEqual(find(prefix),values.filter(v => v.startsWith(prefix)).slice(0,8));
  }
});

test('asynchronous block search respects cancellation and returns ordered matches', async () => {
  const values = Array.from({length:20000},(_,i) => 'user-' + i);
  const find = prefixIndex(values);
  const cancelled = () => assert.fail('stale result');
  find('user-1999',cancelled,()=>true);
  const result = await new Promise(resolve => find('user-1999',resolve));
  assert.deepEqual(result,values.filter(v => v.startsWith('user-1999')).slice(0,8));
});
