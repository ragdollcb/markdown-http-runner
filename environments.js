const path = require('node:path');
const { readFile } = require('node:fs/promises');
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

  async function read(uri, root) {
    for (const paths of locations(uri, root)) {
      const envs = merge(await Promise.all(paths.map(async filename => {
        try { return parse(await readFile(filename, 'utf8')); }
        catch (error) { return missing(error, filename); }
      })));
      if (envs.size) return envs;
    }
    return new Map();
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

  function values(envs, names) {
    const result = Object.assign(Object.create(null), envs.get('$shared'));
    for (const name of names) {
      if (!envs.has(name)) throw Error(t('Environment not found: {0}', name));
      Object.assign(result, envs.get(name));
    }
    delete result.$presets;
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
    return result;
  }
  return { read, preview, values, presets, selected };
}

module.exports = { environmentStore };
