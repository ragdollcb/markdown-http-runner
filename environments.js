const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writeFile, rename, unlink, lstat, readFile } = require('node:fs/promises');
const { readFileSync, statSync } = require('node:fs');

const files = ['http-client.env.json', 'http-client.private.env.json'];
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

function environmentStore(t) {
  const selected = new Map();

  function parse(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!isObject(data) || !Object.values(data).every(isObject)) throw Error();
    return data;
  }

  function missing(error, filename) {
    if (error.code !== 'ENOENT') throw Error(t('Cannot read environment file: {0}', filename));
  }

  function* locations(uri, root) {
    let dir = path.dirname(uri.fsPath);
    while (true) {
      yield files.map(name => path.join(dir, name));
      if (!root || dir === root || path.dirname(dir) === dir ||
          path.relative(root, dir).startsWith('..') || path.isAbsolute(path.relative(root, dir))) return;
      dir = path.dirname(dir);
    }
  }

  function merge(sources) {
    const envs = new Map();
    for (const source of sources) {
      for (const [name, values] of Object.entries(source ?? {})) {
          const previous = envs.get(name);
          const merged = { ...previous, ...values };
          if (previous?.$presets || values.$presets) {
            merged.$presets = { ...previous?.$presets, ...values.$presets };
          }
          envs.set(name, merged);
      }
    }
    return envs;
  }

  const sources = new WeakMap();
  async function load(filename) {
    try {
      const text = await readFile(filename, 'utf8');
      return {filename, text, data:parse(text)};
    } catch (error) {
      missing(error, filename);
      return {filename, data:{}};
    }
  }

  async function read(uri, root) {
    let first;
    for (const paths of locations(uri, root)) {
      const files = await Promise.all(paths.map(load));
      first ??= files;
      const envs = merge(files.map(file => file.data));
      if (envs.size) {
        sources.set(envs, files);
        return envs;
      }
    }
    const empty = new Map();
    sources.set(empty, first);
    return empty;
  }

  function target(envs, name, key, preset) {
    const [publicFile, privateFile] = sources.get(envs);
    const keys = preset ? [name, '$presets', key] : [name, key];
    const has = file => {
      const env = file.data[name];
      return Object.hasOwn((preset ? env?.$presets : env) ?? {}, key);
    };
    // 只更新当前环境自己的配置。新增值默认写私有文件，避免覆盖共享默认值。
    const privateOptions = !preset && Object.values(privateFile.data).some(env =>
      Object.hasOwn(env.$presets ?? {}, key));
    const file = has(privateFile) || privateOptions || !has(publicFile) ? privateFile : publicFile;
    return {file, keys, files:sources.get(envs)};
  }

  function privateTarget(envs, name) {
    const files = sources.get(envs);
    return {files,file:files[1],keys:[name]};
  }

  async function save({file, keys, files}, value, valid) {
    const {filename, text, data} = file;
    const original = text ?? '{}';
    const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = original.slice(bom.length);
    const indent = body.match(/\n([ \t]+)"/)?.[1] || '  ';
    const options = {insertSpaces:!indent.includes('\t'),tabSize:indent.length,eol:body.includes('\r\n') ? '\r\n' : '\n'};
    const tmp = filename + '.' + randomUUID() + '.tmp';
    let created = false;
    try {
      const {modify, applyEdits} = require('jsonc-parser');
      const presets = data[keys[0]]?.$presets;
      if (keys.length === 3 && presets !== undefined && !isObject(presets)) throw Error();
      // 补齐一组缺失变量时只写一次文件，避免留下半套配置。
      const changes = keys.length === 1 ? Object.entries(value).map(([k,v]) => [[...keys,k],v]) : [[keys,value]];
      let content = body;
      for (const [path,v] of changes) {
        content = applyEdits(content, modify(content, path, v, {formattingOptions:options}));
      }
      const next = bom + content;
      const parsed = parse(next);
      for (const [path,v] of changes) {
        if (JSON.stringify(path.reduce((obj,k) => obj[k],parsed)) !== JSON.stringify(v)) throw Error();
      }
      const stat = text === undefined ? undefined : await lstat(filename);
      if (stat && (!stat.isFile() || !(stat.mode & 0o222))) throw Error();
      await writeFile(tmp, next, {flag:'wx',mode:stat?.mode ?? 0o600});
      created = true;
      // 选择器打开期间文件可能已被其他窗口修改，不能覆盖更新。
      const latest = await Promise.all(files.map(f => load(f.filename)));
      if (!valid(files) || latest.some((f,i) => f.text !== files[i].text)) throw Error();
      await rename(tmp, filename);
      created = false;
    } catch {
      throw Error(t('Cannot save environment file: {0}', filename));
    } finally {
      if (created) await unlink(tmp).catch(() => {});
    }
  }

  // Markdown 渲染是同步的。仅预读小型普通文件，大文件留给异步编辑器。
  function preview(uri, root) {
    for (const paths of locations(uri, root)) {
      const envs = merge(paths.map(filename => {
        try {
          const stat = statSync(filename, {throwIfNoEntry:false});
          if (!stat) return;
          if (!stat.isFile() || stat.size > 262144) throw Error();
          return parse(readFileSync(filename, 'utf8'));
        } catch (error) { return missing(error, filename); }
      }));
      if (envs.size) return envs;
    }
    return new Map();
  }

  function mergedValues(envs, names) {
    const result = Object.assign(Object.create(null), envs.get('$shared'));
    for (const name of names) {
      if (!envs.has(name)) throw Error(t('Environment not found: {0}', name));
      Object.assign(result, envs.get(name));
    }
    delete result.$presets;
    return result;
  }

  function values(envs, names) {
    const result = mergedValues(envs,names);
    for (const [key,value] of Object.entries(result)) {
      if (!Array.isArray(value)) continue;
      if (!value.length) delete result[key];
      else result[key] = value[0];
    }
    return result;
  }

  function presets(envs, names) {
    const result = Object.create(null);
    for (const name of ['$shared', ...names]) {
      const config = envs.get(name)?.$presets;
      if (!isObject(config)) continue;
      for (const [key, options] of Object.entries(config)) {
        if (Array.isArray(options)) result[key] = options.filter(v =>
          typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v));
      }
    }
    // 数组本身就是完整列表。旧式标量和同名 $presets 合并时保留原默认值。
    for (const [key,value] of Object.entries(mergedValues(envs,names))) {
      if (Array.isArray(value)) result[key] = value;
      else if (result[key]) result[key] = [...new Set([value,...result[key]])];
    }
    return result;
  }
  return { read, target, privateTarget, save, preview, values, presets, selected };
}

module.exports = { environmentStore };
