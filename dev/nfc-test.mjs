// extension/nfc.js の NDEF の変換を node で確かめる: node dev/nfc-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.window = globalThis.top = globalThis;
globalThis.isSecureContext = true;
globalThis.document = Object.assign(new EventTarget(), { documentElement: { lang: 'ja' } });
globalThis.__sayaNfcTest = {};
new Function(readFileSync(new URL('../extension/nfc.js', import.meta.url), 'utf8'))();
const { toRaw, fromRaw, pack, unpack, message } = __sayaNfcTest;
const dec = r => new TextDecoder().decode(r.data);

// text: 言語は文書の lang、UTF-8
const t = toRaw({ recordType: 'text', data: 'こんにちは' });
assert.equal(t.tnf, 1);
assert.deepEqual([...Buffer.from(t.payload, 'base64').subarray(0, 3)], [2, 0x6a, 0x61]);
const tr = fromRaw(t);
assert.deepEqual([tr.recordType, tr.lang, tr.encoding, dec(tr)], ['text', 'ja', 'utf-8', 'こんにちは']);
// url: 短縮の接頭辞を読む（タグにある 0x04 = https://）
const u = fromRaw({ tnf: 1, type: btoa('U'), id: '', payload: Buffer.from([4, ...Buffer.from('example.com/a')]).toString('base64') });
assert.deepEqual([u.recordType, dec(u)], ['url', 'https://example.com/a']);
assert.equal(dec(fromRaw(toRaw({ recordType: 'url', data: 'https://x.test/' }))), 'https://x.test/');
assert.throws(() => toRaw({ recordType: 'url', data: 'not a url' }), SyntaxError);
// mime・absolute-url・外部型・empty
const m = fromRaw(toRaw({ recordType: 'mime', mediaType: 'application/json', data: new TextEncoder().encode('{}') }));
assert.deepEqual([m.recordType, m.mediaType, dec(m)], ['mime', 'application/json', '{}']);
assert.equal(dec(fromRaw(toRaw({ recordType: 'absolute-url', data: 'https://a.test/' }))), 'https://a.test/');
assert.equal(fromRaw(toRaw({ recordType: 'example.com:foo', data: new Uint8Array([1]) })).recordType, 'example.com:foo');
assert.equal(fromRaw(toRaw({ recordType: 'empty' })).recordType, 'empty');
assert.throws(() => toRaw({ recordType: 'bogus' }), TypeError);
assert.throws(() => toRaw({ recordType: ':act', data: new Uint8Array() }), TypeError); // local type は入れ子だけ
// smart-poster: 入れ子のメッセージを詰めて、戻せる
const sp = toRaw({ recordType: 'smart-poster', data: { records: [{ recordType: 'url', data: 'https://b.test/' }, { recordType: ':act', data: new Uint8Array([0]) }] } });
const inner = unpack(Buffer.from(sp.payload, 'base64'));
assert.deepEqual(inner.map(r => fromRaw(r, true).recordType), ['url', ':act']);
// 長いレコード（256 バイト以上は SR なし）
const long = { tnf: 2, type: btoa('a/b'), id: btoa('x'), payload: Buffer.alloc(300, 7).toString('base64') };
assert.deepEqual(unpack(pack([long, long])), [long, long]);
// write() の短い形
assert.equal(message('hi').records[0].tnf, 1);
assert.equal(message(new Uint8Array([1])).records[0].tnf, 2);
// ページから見えるクラス
const r = new NDEFRecord({ recordType: 'text', data: 'x', lang: 'en' });
assert.deepEqual([r.recordType, r.lang, r.data.getUint8(0)], ['text', 'en', 0x78]);
assert.equal(new NDEFMessage({ records: [{ recordType: 'smart-poster', data: { records: [{ recordType: 'text', data: 'y' }] } }] })
  .records[0].toRecords()[0].recordType, 'text');
assert.ok(new NDEFReader() instanceof EventTarget);
console.log('nfc ok');
