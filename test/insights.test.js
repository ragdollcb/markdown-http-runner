const test = require('node:test');
const assert = require('node:assert/strict');
const {indexJSON,differences,validate,pathText} = require('../insights');
const {eventStream} = require('../stream');
const {expandDraft} = require('../fields');
const {parseRequest} = require('../http');
const {requestDetails} = require('../privacy');

test('explicit filters preserve raw defaults and match request details', () => {
  const text = 'POST https://a.test/?q={{q|url}}&raw={{raw}}\nAuthorization: {{token}}\nContent-Type: application/json\n\n{"v":"{{v|json}}"}';
  const values = {q:'a&b+ #',raw:'%20',v:'a"b\\\nc',token:'private'};
  const req = parseRequest(text,values,k=>k);
  assert.equal(req.url.search,'?q=a%26b%2B%20%23&raw=%20');
  assert.equal(JSON.parse(req.body).v,values.v);
  assert.equal(requestDetails(text,values,false).resolved,expandDraft(text,values,false).text);
  assert.ok(!requestDetails(text,values,true).resolved.includes('private'));
  const raw = text.replace('|url','').replace('|json','');
  assert.deepEqual(expandDraft(raw,values,false).slots.filter(s=>s.fix).map(s=>s.fix.source),['{{q|url}}','{{v|json}}']);
  assert.equal(expandDraft(raw,values,true).slots.length,0);
});

test('JSON offsets and differences preserve large IDs and distinguish dotted keys', () => {
  const text = '{"list":[{"a.b":9007199254740993}],"gone":true}';
  const base = indexJSON(text);
  const node = base.offsets.get(text.indexOf('9007'));
  assert.equal(node.raw,'9007199254740993');
  assert.equal(pathText(node.path),'$.list[0]["a.b"]');
  const diff = differences(base,indexJSON('{"list":[{"a.b":9007199254740992}],"new":null}'));
  assert.equal(diff.length,3);
  assert.match(diff[0],/9007199254740993/);
  assert.deepEqual(differences(base,indexJSON('{"gone":true,"list":[{"a.b":9007199254740993}]}')),[]);
  for (const invalid of ['{','{"x":1,"x":2}',JSON.stringify(Array(4100).fill(0)),' '.repeat(65536)+'{}']) {
    assert.equal(indexJSON(invalid),undefined);
  }
});

test('check required fields, wildcard arrays, falsy values and skipped types', () => {
  const result = validate([{id:0,active:false},{active:null}],[
    {key:'[].id',type:'int',required:true},{key:'[].active',type:'boolean'},
    {key:'[0].id',type:'uuid'},{key:'[0].optional',type:'string'}
  ]);
  assert.equal(result.checked,4);
  assert.equal(result.skipped,2);
  assert.deepEqual(result.issues,['$[1].id · [].id ∅','$[1].active · boolean ≠ null']);
});

test('SSE handles split CRLF, multi-line data, error events and done markers', () => {
  const push = eventStream();
  assert.equal(push(': ping\r\nid: x\r\nevent: update\r\ndata: {"answer":\r',2).count,0);
  assert.equal(push('\ndata: "hi"}\r\n\r',4).firstText,4);
  const state = push('\ndata: !\n\nevent: error\ndata: failed\n\ndata: [DONE]\n\n',6);
  assert.equal(state.count,4);
  assert.match(state.preview,/update  ·  x/);
  assert.equal(state.merged,'hi!');
  assert.equal(push('data: '+'x'.repeat(524289)+'\n\n',9).limited,true);
});
