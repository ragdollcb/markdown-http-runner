const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { requestParameters, relevantPresets, presetLiteral } = require('../presets');
const { expandDraft, requestFields } = require('../fields');
const { environmentStore } = require('../environments');
const { parseRequest } = require('../http');

test('public, private and shared preset lists merge by key and never become request variables', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'preset-test-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const save = (name,data) => fs.writeFileSync(path.join(dir,name),JSON.stringify(data));
  save('http-client.env.json', {
    $shared:{$presets:{city:['shared'],enabled:[true,false]}},
    dev:{city:'home',$presets:{city:['public'],page:[1,2]}},
    other:{$presets:{page:[3]}}
  });
  save('http-client.private.env.json',{dev:{$presets:{city:['private'],bad:[{},null,'ok']}}});
  const store = environmentStore(s=>s);
  const envs = store.preview({fsPath:path.join(dir,'demo.md')},dir);
  assert.deepEqual({...store.presets(envs,['dev','other'])},
    {city:['home','private'],enabled:[true,false],page:[3],bad:['ok']});
  assert.deepEqual({...store.values(envs,['dev'])},{city:'home'});
});

test('scalars can be replaced independently without rewriting unrelated request text', () => {
  const text = 'POST https://example.org/?id=4&x=a+b\nX-Id: 7\n\n{"id":9007199254740993, "user":{"id":2,"name":"A\\"B"},"items":[false,2]}';
  const params = requestParameters({text});
  const get = id => params.find(p => p.id === id + '#1');
  assert.equal(get('query.x').value,'a b');
  assert.equal(presetLiteral(get('query.x'),'中&+'),'%E4%B8%AD%26%2B');
  assert.equal(presetLiteral(get('header.X-Id'),'a\nX-Test: 1'),undefined);
  assert.equal(presetLiteral(get('body.items[0]'),false),'false');
  assert.equal(presetLiteral(get('body.items[0]'),'yes'),undefined);
  assert.equal(presetLiteral(get('body.items[1]'),'02'),undefined);
  assert.equal(get('body.user.name').value,'A"B');
  assert.equal(presetLiteral(get('body.user.name'),'a"b'),JSON.stringify('a"b'));
  const id = get('body.user.id');
  const draft = text.slice(0,id.start)+presetLiteral(id,'20')+text.slice(id.end);
  assert.equal(draft,text.replace('"id":2','"id":20'));
  assert.equal(get('body.id').value,'9007199254740993');
});

test('only matching choices reach the editor including placeholder aliases and header casing', () => {
  const snapshot = expandDraft('POST {{base_url}}/x\nX-TEST: a\n\n{"user":"{{username}}"}',
    {base_url:'https://localhost',username:'abc'},false);
  const config = {base_url:['http://localhost'],username:['abc'],unused:['private'],'x-test':['b']};
  const result = relevantPresets(config,[snapshot],[]);
  assert.deepEqual({...result},{base_url:config.base_url,username:['abc'],'X-TEST':['b']});
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('both READMEs contain a working table demo and a parseable environment example', () => {
  for (const file of ['README.md','README.zh-CN.md']) {
    const md = fs.readFileSync(path.join(__dirname,'..',file),'utf8').replaceAll('\r','');
    const example = md.match(/\x60{4}markdown\n([\s\S]*?)\n\x60{4}/)[1].split('\n');
    const start = example.indexOf('\x60\x60\x60http');
    const hints = requestFields(example,{start,end:example.indexOf('```',start+1)});
    assert.deepEqual(hints.output.map(f=>[f.key,f.type,f.required]),[['city','string',true],['results','array',true]]);
    assert.deepEqual(hints.input.find(f=>f.key === 'city').choices,['Paris','Tokyo']);
    const [,json,template] = md.match(/\x60{3}json\n([^\x60]*?\$presets[^\x60]*?)\n\x60{3}\n\n\x60{3}http\n([^\x60]+)\n\x60{3}/);
    const {local} = JSON.parse(json);
    const store = environmentStore(s=>s);
    const envs = new Map([['local',local]]);
    const values = store.values(envs,['local']);
    const expanded = expandDraft(template,values,false);
    const request = parseRequest(template,values,x=>x);
    assert.equal(JSON.parse(request.body).username,'demo');
    assert.equal(request.url.pathname,'/search');
    assert.equal(Object.keys(relevantPresets(store.presets(envs,['local']),[expanded],[])).length,6);
  }
});

test('saving changes only the effective private key and rejects stale or unsaved edits', async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'preset-save-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const store = environmentStore(s=>s);
  const uri = {fsPath:path.join(dir,'demo.md')};
  const pub = path.join(dir,'http-client.env.json');
  const priv = path.join(dir,'http-client.private.env.json');
  fs.writeFileSync(pub,'{"dev":{"token":"public"}}');
  fs.writeFileSync(priv,'\uFEFF{"dev":{"token":"old","id":9007199254740993}}');
  const target = store.target(await store.read(uri),'dev','token',false);
  await store.save(target,'new',()=>true);
  assert.equal(fs.readFileSync(pub,'utf8'),'{"dev":{"token":"public"}}');
  assert.equal(fs.readFileSync(priv,'utf8'),'\uFEFF{"dev":{"token":"new","id":9007199254740993}}');
  await assert.rejects(store.save(target,'overwrite',()=>true), /Cannot save/);
  const fresh = store.target(await store.read(uri),'dev','token',false);
  await assert.rejects(store.save(fresh,'overwrite',()=>false), /Cannot save/);
  assert.equal((await store.read(uri)).get('dev').token,'new');
  assert.equal(fs.readdirSync(dir).length,2);
});

test('new presets work without existing files and survive reopening', async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(),'preset-create-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const store = environmentStore(s=>s);
  const uri = {fsPath:path.join(dir,'demo.md')};
  const target = store.target(await store.read(uri),'$shared','query.page',true);
  await store.save(target,['1','3'],()=>true);
  assert.deepEqual(fs.readdirSync(dir),['http-client.private.env.json']);
  assert.deepEqual(store.presets(store.preview(uri),[])['query.page'],['1','3']);
});

test('built-in media types merge with configured and documented choices without duplicates', () => {
  const {parameterInfo} = require('../presets');
  const p = {kind:'header', key:'content-TYPE'};
  const result = parameterInfo(p,[{key:p.key,choices:['application/json','text/csv']}],{[p.key]:['text/html','application/json']});
  assert.deepEqual(result.choices.slice(0,3),['text/html','application/json','text/csv']);
  assert.ok(result.choices.includes('text/plain'));
  assert.equal(result.choices.filter(v=>v==='application/json').length,1);
});

test('variable lists use index zero, honor overrides and keep legacy choices', () => {
  const store = environmentStore(s=>s);
  const envs = new Map([['$shared',{username:'alice',$presets:{username:['bob','alice']}}],
    ['dev',{username:['carol','tom'], count:[0,1], enabled:[false,true], empty:[]}],
    ['prod',{username:'admin'}]]);
  assert.deepEqual(store.presets(envs,[]).username,['alice','bob']);
  const vars = store.values(envs,['dev']);
  assert.deepEqual({...vars},{username:'carol',count:0,enabled:false});
  assert.deepEqual(store.presets(envs,['dev']).username,['carol','tom']);
  assert.equal(store.values(envs,['dev','prod']).username,'admin');
  const source = 'GET https://example.test/?user={{username}}&n={{count}}';
  assert.equal(parseRequest(source,vars,x=>x).url.search,'?user=carol&n=0');
  const snapshot = expandDraft(source,vars,false);
  const config = relevantPresets(store.presets(envs,['dev']),[snapshot],[]);
  assert.deepEqual(config.username,['carol','tom']);
  assert.ok(!Object.hasOwn(config,'enabled'));
});
