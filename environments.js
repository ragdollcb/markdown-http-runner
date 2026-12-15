const path = require('node:path');
const { readFile, stat } = require('node:fs/promises');

const files = ['http-client.env.json', 'http-client.private.env.json'];
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

function environmentStore(t) {
  const cache = new Map();
  const selected = new Map();

  async function load(filename) {
    try {
      const { mtimeMs, size } = await stat(filename);
      const cached = cache.get(filename);
      if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.data;
      const data = JSON.parse((await readFile(filename, 'utf8')).replace(/^\uFEFF/, ''));
      if (!isObject(data) || !Object.values(data).every(isObject)) throw Error();
      cache.set(filename, { mtimeMs, size, data });
      return data;
    } catch (error) {
      cache.delete(filename);
      if (error.code === 'ENOENT') return;
      throw Error(t('Cannot read environment file: {0}', filename));
    }
  }

  async function read(uri, root) {
    // 仅在当前工作区内查找，使用距离文档最近的一组环境文件。
    let dir = path.dirname(uri.fsPath);
    while (true) {
      const sources = await Promise.all(files.map(name => load(path.join(dir, name))));
      const envs = new Map();
      for (const source of sources) {
        for (const [name, values] of Object.entries(source ?? {})) {
          envs.set(name, { ...envs.get(name), ...values });
        }
      }
      if (envs.size || !root || dir === root || path.dirname(dir) === dir ||
          path.relative(root, dir).startsWith('..') || path.isAbsolute(path.relative(root, dir))) return envs;
      dir = path.dirname(dir);
    }
  }

  function values(envs, names) {
    const result = Object.assign(Object.create(null), envs.get('$shared'));
    for (const name of names) {
      if (!envs.has(name)) throw Error(t('Environment not found: {0}', name));
      Object.assign(result, envs.get(name));
    }
    return result;
  }
  return { read, values, selected };
}

module.exports = { environmentStore };
