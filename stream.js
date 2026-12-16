// SSE 边界可能跨任意网络分块，包括 CRLF 的两个字符。
function eventStream() {
  let buffer = '', event = '', data = [], id = '', count = 0, first, firstText;
  let preview = '', merged = '', limited = false, pendingCR = false;
  let previewFull = false, mergedFull = false, dataLength = 0, stopped = false;
  const cap = 512 * 1024;
  function line(text,elapsed) {
    if (!text) {
      if (data.length) {
        const raw = data.join('\n');
        first ??= elapsed;
        count++;
        const item = '#' + count + '  ' + (event || 'message') + (id ? '  ·  '+id : '') + '\n' + raw + '\n\n';
        if (!previewFull && preview.length + item.length <= cap) preview += item;
        else previewFull = limited = true;
        if (!mergedFull && event !== 'error' && raw && raw !== '[DONE]') {
          let value;
          try {
            const json = JSON.parse(raw);
            value = json?.choices?.[0]?.delta?.content ?? json?.choices?.[0]?.text ??
              json?.delta?.text ?? json?.message?.content ?? json?.content ?? json?.answer ??
              json?.text ?? json?.delta ?? (typeof json === 'string' ? json : undefined);
          } catch { value = raw; }
          if (typeof value === 'string' && value) {
            firstText ??= elapsed;
            if (merged.length + value.length <= cap) merged += value;
            else mergedFull = limited = true;
          }
        }
      }
      data = []; dataLength = 0; event = '';
      return;
    }
    const i = text.indexOf(':');
    const key = i < 0 ? text : text.slice(0,i);
    const value = i < 0 ? '' : text.slice(i+1).replace(/^ /,'');
    if (key === 'data') {
      dataLength += value.length + 1;
      if (dataLength <= cap && data.length < 16384) data.push(value);
      else stopped = limited = true;
    }
    if (key === 'event') event = value;
    if (key === 'id' && !value.includes('\0')) id = value;
  }
  return (chunk,elapsed) => {
    if (pendingCR && chunk.startsWith('\n')) chunk = chunk.slice(1);
    pendingCR = chunk.endsWith('\r');
    let start = 0;
    if (!stopped) {
      for (const match of chunk.matchAll(/\r\n|\n|\r/g)) {
        const end = match.index;
        if (buffer.length + end - start > cap) {
          stopped = limited = true;
          break;
        }
        line(buffer + chunk.slice(start,end),elapsed);
        buffer = '';
        if (stopped) break;
        start = end + match[0].length;
      }
      if (buffer.length + chunk.length - start > cap) stopped = limited = true;
      if (!stopped) buffer += chunk.slice(start);
      else { buffer = ''; data = []; }
    }
    return {preview,merged,count,first,firstText,limited};
  };
}
if (typeof module !== 'undefined') module.exports = {eventStream};
