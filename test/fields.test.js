const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { requestFields, expandDraft } = require('../fields');

function detect(source) {
  const lines = source.trim().split('\n');
  const start = lines.indexOf('~~~http');
  lines[start] = '\x60\x60\x60http';
  lines[start + 2] = '\x60\x60\x60';
  return requestFields(lines, {start, end:start + 2});
}

test('中文参数表保留示例和必填标志，不跨接口读取下一张表', () => {
  const fields = detect(String.raw`## 新建 · POST /sessions
|参数|类型|必填|说明|示例|
|:---|---|---|---|---:|
|username|string|是|用户名|demo|
|page|integer|否|第几页|1|
~~~http
POST {{base_url}}/sessions
~~~
**返回字段**
|字段名|数据类型|描述|
|---|---|---|
|session_id|int|会话编号|
## 查询 · GET /sessions
|参数|说明|
|---|---|
|unknown|无关|
`);
  assert.deepEqual(fields.input.map(f=>f.key), ['username','page']);
  assert.equal(fields.input[0].required,true);
  assert.equal(fields.input[1].example,'1');
  assert.equal(fields.output[0].description,'会话编号');
  assert.equal(fields.output.length,1);
});

test('English response and parameter tables can precede the HTTP block', () => {
  const fields = detect(`## Create
### Request parameters
Name | Type | Required | Description
--- | --- | --- | ---
id | int | Yes | account id
### Response
Parameter | Type | Description
--- | --- | ---
status | string | status code
~~~http
GET https://example.test
~~~`);
  assert.deepEqual(fields.input.map(f=>f.key),['id']);
  assert.deepEqual(fields.output.map(f=>f.key),['status']);
  assert.deepEqual(detect('~~~http\nGET https://example.test\n~~~'),{input:[],output:[]});
});

test('browser editor keeps unchanged references and sends manual overrides literally', () => {
  const context = {};
  vm.runInNewContext(readFileSync(require.resolve('../draft.js'),'utf8'), context);
  const field = {focus(){}};
  const editor = context.bindDraft(field,{replaceChildren(){}},()=>{});
  const source = 'GET {{base_url}}?q={{name}}&n={{name}}';
  const initial = expandDraft(source,{base_url:'https://dev.test',name:'alice'},false);
  editor.show({initial,draft:initial,fields:[]});
  assert.equal(field.value,'GET https://dev.test?q=alice&n=alice');
  field.value = field.value.replace('alice','bob');
  field.oninput();
  assert.equal(editor.template(),'GET {{base_url}}?q=bob&n={{name}}');
  editor.reset();
  assert.equal(editor.template(),source);
  assert.equal(expandDraft(source,{name:'private'},true).text,source);
});
