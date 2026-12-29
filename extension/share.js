// ページの中（MAIN world）で動く。Linux 版 Chrome に無い Web Share（navigator.share）を足し、
// 共有を content.js 経由でアプリへ渡す（Android の共有シート）。files は base64 にして渡す
if (!('share' in navigator)) {
  // アプリが 1 回に受け取れるのは 16 MiB（SayaBridge の MAX_FRAME）。base64 で 4/3 倍になる
  const MAX_FILES = 10 << 20;
  // Android の Chrome と同じく、開いても害の少ない種類だけ
  const okType = t => /^(image|audio|video|text)\//.test(t) || t === 'application/pdf';
  // type の無い File（new File([blob], 'a.txt') など）は、Android の Chrome と同じく拡張子で見る
  const EXT = { txt: 'text/plain', csv: 'text/csv', htm: 'text/html', html: 'text/html', css: 'text/css', pdf: 'application/pdf',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mpeg: 'video/mpeg' };
  const typeOf = f => f.type || EXT[f.name.split('.').pop().toLowerCase()] || '';
  const filesOk = files => {
    const list = [...(files ?? [])];
    return list.every(f => f instanceof File && okType(typeOf(f))) && list.reduce((n, f) => n + f.size, 0) <= MAX_FILES;
  };
  const pick = data => {
    const d = {};
    for (const k of ['title', 'text', 'url']) if (data?.[k] != null) d[k] = String(data[k]);
    if (d.url) d.url = new URL(d.url, location.href).href;
    return d;
  };
  let busy = false, next = 0;
  Object.defineProperties(Navigator.prototype, {
    canShare: { configurable: true, writable: true, value(data) {
      try { return filesOk(data?.files) && (Object.keys(pick(data)).length > 0 || data.files?.length > 0); } catch { return false; }
    } },
    share: { configurable: true, writable: true, async value(data) {
      if (busy) throw new DOMException('a share is already in progress', 'InvalidStateError');
      if (!navigator.userActivation.isActive) throw new DOMException('share needs a user gesture', 'NotAllowedError');
      if (!filesOk(data?.files)) throw new DOMException('these files cannot be shared', 'NotAllowedError');
      const d = pick(data); // url が壊れていれば TypeError
      const files = [...(data?.files ?? [])];
      if (!Object.keys(d).length && !files.length) throw new TypeError('nothing to share');
      busy = true;
      try {
        if (files.length) {
          d.files = await Promise.all(files.map(async f =>
            ({ name: f.name, type: typeOf(f), data: new Uint8Array(await f.arrayBuffer()).toBase64() })));
        }
        // content.js が答える: アプリで選ばれたら解決、閉じたら AbortError、許されなければ NotAllowedError
        const r = await new Promise(res => {
          const id = `saya-share-${++next}`;
          document.addEventListener(id, e => res(JSON.parse(e.detail)), { once: true });
          document.dispatchEvent(new CustomEvent('saya-share', { detail: JSON.stringify({ id, data: d }) }));
        });
        if (!r.ok) throw new DOMException(r.error, r.name);
      } finally { busy = false; }
    } },
  });
}
