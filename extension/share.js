// ページの中（MAIN world）で動く。Linux 版 Chrome に無い Web Share（navigator.share）を足し、
// 共有を content.js 経由でアプリへ渡す（Android の共有シート）。files は扱わない
if (!('share' in navigator)) {
  const pick = data => {
    const d = {};
    for (const k of ['title', 'text', 'url']) if (data?.[k] != null) d[k] = String(data[k]);
    if (d.url) d.url = new URL(d.url, location.href).href;
    return d;
  };
  Object.defineProperties(Navigator.prototype, {
    canShare: { configurable: true, writable: true, value(data) {
      try { return !data?.files?.length && Object.keys(pick(data)).length > 0; } catch { return false; }
    } },
    share: { configurable: true, writable: true, async value(data) {
      if (!navigator.userActivation.isActive) throw new DOMException('share needs a user gesture', 'NotAllowedError');
      if (data?.files?.length) throw new DOMException('files are not supported', 'NotAllowedError');
      const d = pick(data); // url が壊れていれば TypeError
      if (!Object.keys(d).length) throw new TypeError('nothing to share');
      // 共有シートの結果（選んだか取り消したか）はアプリから返らないので、渡せた時点で解決する
      document.dispatchEvent(new CustomEvent('saya-share', { detail: JSON.stringify(d) }));
    } },
  });
}
