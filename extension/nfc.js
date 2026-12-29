// ページの中（MAIN world）で動く。Web NFC（NDEFReader）を足す。Linux 版 Chrome は Blink に実装があっても
// ブラウザ側の NFC が無い（--enable-blink-features=WebNFC でも権限が denied）。タグは Android の NfcAdapter（reader mode）で読み書きする。
// NDEF の型の変換はここ。アプリとは生のレコード {tnf, type, id, payload}（base64）でやりとりする。
// 許可は content.js（サイトごとに 1 回たずねる）。トップのフレームの secure context だけ（Chrome と同じ）
if (window === top && isSecureContext && !('NDEFReader' in window)) {
  const utf8 = new TextEncoder(), latin = s => Uint8Array.from(s, c => c.charCodeAt(0));
  const str = b => new TextDecoder().decode(b);
  const b64 = b => btoa(Array.from(b, c => String.fromCharCode(c)).join(''));
  const unb64 = s => latin(atob(s ?? ''));
  const bytes = d => d instanceof ArrayBuffer ? new Uint8Array(d.slice(0))
    : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) : null;
  const URI_PREFIX = ['', 'http://www.', 'https://www.', 'http://', 'https://']; // 書くときは 0（短縮なし）
  const ALL_PREFIX = [...URI_PREFIX, 'tel:', 'mailto:', 'ftp://anonymous:anonymous@', 'ftp://ftp.', 'ftps://', 'sftp://', 'smb://',
    'nfs://', 'ftp://', 'dav://', 'news:', 'telnet://', 'imap:', 'rtsp://', 'urn:', 'pop:', 'sip:', 'sips:', 'tftp:', 'btspp://',
    'btl2cap://', 'btgoep://', 'tcpobex://', 'irdaobex://', 'file://', 'urn:epc:id:', 'urn:epc:tag:', 'urn:epc:pat:', 'urn:epc:raw:',
    'urn:epc:', 'urn:nfc:'];
  const fail = (name, message) => new DOMException(message, name);

  // NDEF メッセージのバイト列（入れ子のレコード用。smart-poster と外部型の中身）
  const pack = raws => {
    const parts = raws.map((r, i) => {
      const [type, id, payload] = [unb64(r.type), unb64(r.id), unb64(r.payload)];
      const short = payload.length < 256;
      const head = [(i === 0 ? 0x80 : 0) | (i === raws.length - 1 ? 0x40 : 0) | (short ? 0x10 : 0) | (id.length ? 0x08 : 0) | r.tnf, type.length,
        ...(short ? [payload.length] : [payload.length >>> 24, (payload.length >>> 16) & 255, (payload.length >>> 8) & 255, payload.length & 255]),
        ...(id.length ? [id.length] : [])];
      return [Uint8Array.from(head), type, id, payload];
    }).flat();
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
    return out;
  };
  const unpack = b => {
    const raws = [];
    for (let at = 0; at < b.length;) {
      const f = b[at++], tl = b[at++];
      const pl = f & 0x10 ? b[at++] : ((b[at++] << 24) | (b[at++] << 16) | (b[at++] << 8) | b[at++]) >>> 0;
      const il = f & 0x08 ? b[at++] : 0;
      const take = n => { if (at + n > b.length) throw fail('SyntaxError', 'broken NDEF message'); return b.slice(at, at += n); };
      const [type, id, payload] = [take(tl), take(il), take(pl)];
      raws.push({ tnf: f & 7, type: b64(type), id: b64(id), payload: b64(payload) });
      if (f & 0x40) break;
    }
    return raws;
  };

  // 生のレコード → NDEFRecord の中身（Chrome の Android 版 NdefMessageUtils と同じ対応）
  const fromRaw = (r, nested) => {
    const type = str(unb64(r.type)), p = unb64(r.payload);
    const rec = { recordType: 'unknown', mediaType: null, id: str(unb64(r.id)) || null, data: p, encoding: null, lang: null };
    if (r.tnf === 0) return { ...rec, recordType: 'empty', data: null };
    if (r.tnf === 1 && type === 'T' && p.length) {
      const n = p[0] & 0x3f;
      return { ...rec, recordType: 'text', encoding: p[0] & 0x80 ? 'utf-16' : 'utf-8', lang: str(p.slice(1, 1 + n)), data: p.slice(1 + n) };
    }
    if (r.tnf === 1 && type === 'U' && p.length) return { ...rec, recordType: 'url', data: utf8.encode((ALL_PREFIX[p[0]] ?? '') + str(p.slice(1))) };
    if (r.tnf === 1 && type === 'Sp') return { ...rec, recordType: 'smart-poster' };
    if (r.tnf === 1) return { ...rec, recordType: nested ? ':' + type : type }; // ほかの well-known（act・s・t は smart-poster の中の local type）
    if (r.tnf === 2) return { ...rec, recordType: 'mime', mediaType: type };
    if (r.tnf === 3) return { ...rec, recordType: 'absolute-url', data: utf8.encode(type) };
    if (r.tnf === 4) return { ...rec, recordType: type };
    return rec;
  };

  // NDEFRecordInit → 生のレコード（書くとき）
  const external = t => /^[\w.-]+:[\w!$&'()*+,;=-]+$/.test(t) && !t.startsWith(':');
  const local = t => /^:[a-z0-9][\w!$&'()*+,;=-]*$/.test(t);
  const toRaw = (init, nested) => {
    const t = init?.recordType;
    if (typeof t !== 'string') throw new TypeError('recordType is required');
    const raw = (tnf, type, payload) => ({ tnf, type: b64(latin(type)), id: b64(utf8.encode(init.id ?? '')), payload: b64(payload ?? new Uint8Array()) });
    const d = init.data;
    const buf = () => { const b = bytes(d); if (!b) throw new TypeError(`${t} record data must be a BufferSource`); return b; };
    const records = () => {
      if (!Array.isArray(d?.records)) throw new TypeError(`${t} record data must be an NDEFMessageInit`);
      return pack(d.records.map(r => toRaw(r, true)));
    };
    if (t !== 'mime' && init.mediaType !== undefined) throw new TypeError('mediaType is only for mime records');
    switch (t) {
      case 'empty':
        if (d !== undefined && d !== null) throw new TypeError('empty records have no data');
        return raw(0, '');
      case 'text': {
        const lang = init.lang ?? (document.documentElement.lang || 'en');
        const enc = init.encoding ?? 'utf-8';
        if (lang.length > 63) throw new SyntaxError('lang is too long');
        if (typeof d === 'string' && enc !== 'utf-8') throw new TypeError('a string is written as utf-8');
        if (!['utf-8', 'utf-16', 'utf-16be', 'utf-16le'].includes(enc)) throw new TypeError(`unknown encoding ${enc}`);
        const text = typeof d === 'string' ? utf8.encode(d) : buf();
        return raw(1, 'T', Uint8Array.from([(enc === 'utf-8' ? 0 : 0x80) | lang.length, ...latin(lang), ...text]));
      }
      case 'url': case 'absolute-url': {
        if (typeof d !== 'string') throw new TypeError(`${t} record data must be a string`);
        try { new URL(d); } catch { throw new SyntaxError(`not a URL: ${d}`); }
        return t === 'url' ? raw(1, 'U', Uint8Array.from([0, ...utf8.encode(d)])) : raw(3, d);
      }
      case 'mime': return raw(2, init.mediaType || 'application/octet-stream', buf());
      case 'unknown': return raw(5, '', buf());
      case 'smart-poster': return raw(1, 'Sp', records());
    }
    if (external(t)) return raw(4, t, bytes(d) ?? records());
    if (nested && local(t)) return raw(1, t.slice(1), bytes(d) ?? records());
    throw new TypeError(`unknown recordType ${t}`);
  };

  const message = m => ({ records: (typeof m === 'string' ? [{ recordType: 'text', data: m }]
    : bytes(m) ? [{ recordType: 'mime', data: m }] : m?.records ?? (() => { throw new TypeError('not an NDEF message'); })()).map(r => toRaw(r)) });

  const made = Symbol();
  class NDEFRecord {
    #r;
    constructor(init, from) {
      // 自分で作るときも書くときと同じ検査をし、data は書くときに戻せる形で持つ
      this.#r = from === made ? init : fromRaw(toRaw(init, true), true);
    }
    get recordType() { return this.#r.recordType; }
    get mediaType() { return this.#r.mediaType; }
    get id() { return this.#r.id; }
    get data() { const d = this.#r.data; return d ? new DataView(d.slice().buffer) : null; }
    get encoding() { return this.#r.encoding; }
    get lang() { return this.#r.lang; }
    toRecords() {
      const t = this.#r.recordType;
      if (t !== 'smart-poster' && !external(t) && !local(t)) throw fail('NotSupportedError', `${t} records have no records inside`);
      try { return unpack(this.#r.data).map(r => new NDEFRecord(fromRaw(r, true), made)); } catch { return null; }
    }
  }
  class NDEFMessage {
    #records;
    constructor(init, from) {
      this.#records = from === made ? init : message(init).records.map(r => new NDEFRecord(fromRaw(r, true), made));
    }
    get records() { return Object.freeze([...this.#records]); }
  }
  class NDEFReadingEvent extends Event {
    #serial; #message;
    constructor(type, init) {
      super(type, init);
      this.#serial = init?.serialNumber ?? '';
      this.#message = init?.message instanceof NDEFMessage ? init.message : new NDEFMessage(init?.message ?? { records: [] });
    }
    get serialNumber() { return this.#serial; }
    get message() { return this.#message; }
  }

  // content.js とのやりとり。{op: 'scan' | 'push' | 'abort', ...} を送り、答えは id の事件で
  let next = 0;
  const ask = (op, args = {}) => new Promise((resolve, reject) => {
    const id = `saya-nfc-${++next}`;
    document.addEventListener(id, e => {
      const r = JSON.parse(e.detail);
      r.ok ? resolve(r.result) : reject(fail(r.name ?? 'NotReadableError', r.error));
    }, { once: true });
    document.dispatchEvent(new CustomEvent('saya-nfc', { detail: JSON.stringify({ id, op, ...args }) }));
  });
  const scanners = new Set();
  const setScan = () => ask('scan', { on: scanners.size > 0 }).catch(() => {});
  document.addEventListener('saya-nfc-reading', e => {
    const r = JSON.parse(e.detail);
    for (const reader of scanners) {
      if (r.error) { reader.dispatchEvent(new Event('readingerror')); continue; }
      const msg = new NDEFMessage(r.records.map(x => new NDEFRecord(fromRaw(x, false), made)), made);
      reader.dispatchEvent(new NDEFReadingEvent('reading', { serialNumber: r.serialNumber, message: msg }));
    }
  });
  // 書き込みは 1 つずつ（アプリは次にかざしたタグに書く）。読み取りの間でも、かざしたタグは書く方に使う
  const push = async (args, signal) => {
    if (signal?.aborted) throw signal.reason ?? fail('AbortError', 'aborted');
    const abort = () => ask('abort');
    signal?.addEventListener('abort', abort, { once: true });
    try { await ask('push', args); } finally { signal?.removeEventListener('abort', abort); }
  };

  class NDEFReader extends EventTarget {
    #scanning = null;
    onreading = null;
    onreadingerror = null;
    constructor() {
      super();
      this.addEventListener('reading', e => this.onreading?.call(this, e));
      this.addEventListener('readingerror', e => this.onreadingerror?.call(this, e));
    }
    async scan(opts = {}) {
      const signal = opts.signal;
      if (signal?.aborted) throw signal.reason ?? fail('AbortError', 'aborted');
      if (this.#scanning) throw fail('InvalidStateError', 'a scan is already going on');
      const stop = () => { scanners.delete(this); this.#scanning = null; setScan(); };
      this.#scanning = stop;
      try {
        await ask('scan', { on: true });
      } catch (e) { this.#scanning = null; throw e; }
      scanners.add(this);
      signal?.addEventListener('abort', () => this.#scanning === stop && stop(), { once: true });
    }
    async write(msg, opts = {}) {
      await push({ records: message(msg).records, overwrite: opts.overwrite ?? true, readOnly: false }, opts.signal);
    }
    async makeReadOnly(opts = {}) { await push({ readOnly: true }, opts.signal); }
  }
  for (const c of [NDEFReader, NDEFRecord, NDEFMessage, NDEFReadingEvent]) {
    Object.defineProperty(window, c.name, { configurable: true, writable: true, value: c });
  }
  // テスト用（node から）
  if (globalThis.__sayaNfcTest) Object.assign(globalThis.__sayaNfcTest, { toRaw, fromRaw, pack, unpack, message });
}
