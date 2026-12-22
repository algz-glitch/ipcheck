// Strict literal parsing only. Never interpret a URL, hostname or integer as an IP.
(() => {
  'use strict';

  function ipv4(text) {
    const octets = text.split('.');
    if (octets.length !== 4 || octets.some(s => !/^(?:0|[1-9][0-9]{0,2})$/.test(s) || +s > 255)) {
      return null;
    }
    return octets.map(Number);
  }

  function ipv6(text) {
    if (text.includes('.')) {
      // Only the final two words can be written in dotted decimal.
      const tail = text.lastIndexOf(':') + 1;
      const v4 = ipv4(text.slice(tail));
      if (!v4) return null;
      const [a, b, c, d] = v4;
      text = text.slice(0, tail) + (a * 256 + b).toString(16) + ':' + (c * 256 + d).toString(16);
    }
    const halves = text.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves[1] ? halves[1].split(':') : [];
    const missing = 8 - left.length - right.length;
    if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
    const words = [...left, ...Array(missing).fill('0'), ...right];
    if (words.some(w => !/^[0-9a-fA-F]{1,4}$/.test(w))) return null;
    return words.map(w => parseInt(w, 16));
  }

  function compress(words) {
    // RFC 5952: break ties in favor of the first longest run, never a single zero.
    let start = -1, length = 1;
    for (let i = 0; i < words.length;) {
      if (words[i] !== 0) { i++; continue; }
      const first = i;
      while (words[i] === 0) i++;
      if (i - first > length) { start = first; length = i - first; }
    }
    const hex = words.map(w => w.toString(16));
    if (start === -1) return hex.join(':');
    return hex.slice(0, start).join(':') + '::' + hex.slice(start + length).join(':');
  }

  // "public" means suitable for submitting to a public geolocation service.
  // Exclude special-purpose ranges locally. This is not a reachability test.
  function special4([a, b, c, d]) {
    if (a === 0) return b || c || d ? '本网络保留地址' : '未指定地址';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return '私有地址';
    if (a === 100 && b >= 64 && b <= 127) return '共享地址（CGNAT）';
    if (a === 127) return '回环地址';
    if (a === 169 && b === 254) return '链路本地地址';
    if (a === 192 && b === 0 && c === 0 && d !== 9 && d !== 10) return '协议保留地址';
    if (a === 192 && b === 88 && c === 99) return '6to4 中继保留地址';
    if (a === 198 && (b === 18 || b === 19)) return '性能测试地址';
    if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) ||
        (a === 203 && b === 0 && c === 113)) return '文档示例地址';
    if (a === 255 && b === 255 && c === 255 && d === 255) return '广播地址';
    if (a >= 240) return '保留地址';
    if (a >= 224) return '组播地址';
    return '';
  }

  function special6(words, ip) {
    if (ip === '::') return '未指定地址';
    if (ip === '::1') return '回环地址';
    const [a, b, c] = words;
    if ((a & 0xfe00) === 0xfc00) return '唯一本地地址（ULA）';
    if ((a & 0xffc0) === 0xfe80) return '链路本地地址';
    if ((a & 0xffc0) === 0xfec0) return '站点本地地址';
    if ((a & 0xff00) === 0xff00) return '组播地址';
    if (a === 0x64 && b === 0xff9b && (c === 0 || c === 1)) return 'NAT64 转换地址';
    if ((a === 0x2001 && b === 0xdb8) || (a === 0x3fff && b < 0x1000)) return '文档示例地址';
    if (a === 0x2002) return '6to4 过渡地址';
    if (a === 0x2001 && b < 0x200) {
      if (b === 0) return 'Teredo 过渡地址';
      if (b === 2 && c === 0) return '性能测试地址';
      if (['2001:1::1', '2001:1::2', '2001:1::3'].includes(ip) || b === 3 || (b === 4 && c === 0x112)) return '';
      return '协议专用地址';
    }
    return (a & 0xe000) === 0x2000 ? '' : '保留或特殊用途地址';
  }

  function result4(octets) {
    const reason = special4(octets);
    return { ip: octets.join('.'), version: 4, public: !reason, reason };
  }

  function parse(raw) {
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    if (text.length < 2 || text.length > 45 || /[^0-9a-fA-F:.]/.test(text)) return null;
    if (!text.includes(':')) {
      const octets = ipv4(text);
      return octets && result4(octets);
    }
    const words = ipv6(text);
    if (!words) return null;
    // Mapped addresses share IPv4 classification and one canonical deduplication key.
    if (words.slice(0, 5).every(w => w === 0) && words[5] === 0xffff) {
      return result4([words[6] >> 8, words[6] & 255, words[7] >> 8, words[7] & 255]);
    }
    const ip = compress(words);
    const reason = special6(words, ip);
    return { ip, version: 6, public: !reason, reason };
  }

  function parseList(input) {
    const items = [], invalid = [], seen = new Set();
    let duplicates = 0;
    for (const word of typeof input === 'string' ? input.split(/[\s,;，；、]+/u) : []) {
      if (!word) continue;
      const item = parse(word);
      if (!item) invalid.push(word);
      else if (seen.has(item.ip)) duplicates++;
      else {
        seen.add(item.ip);
        items.push(item);
      }
    }
    return { items, invalid, duplicates };
  }

  globalThis.IPAddress = Object.freeze({ parse, parseList });
})();
