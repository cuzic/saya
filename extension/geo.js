// ページの中（MAIN world）で動く。navigator.geolocation の答えを Android の位置にする。
// 許可は content.js が Chrome 本来の geolocation で確かめる（サイトの許可プロンプト・設定・permission policy はそのまま）。
// Chrome 159 の Linux 版で Android の位置を渡す道（xdg portal の Location）は Chrome が落ちるので使えない
{
  const E = { PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
  const error = (code, message) => ({ code, message, ...E });
  let next = 0;
  const watches = new Map();
  // 1 回分を取る。done(position) か fail(error) のどちらかを 1 回だけ呼ぶ
  const once = (opts, done, fail) => {
    const id = `saya-geo-${++next}`;
    let over = false;
    const finish = f => { if (!over) { over = true; clearTimeout(timer); document.removeEventListener(id, on); f(); } };
    const on = e => {
      const r = JSON.parse(e.detail);
      if (!r.ok) return finish(() => fail(error(r.denied ? 1 : 2, r.error)));
      const p = r.result;
      const coords = { latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, altitude: p.altitude ?? null,
        altitudeAccuracy: null, heading: p.heading ?? null, speed: p.speed ?? null };
      coords.toJSON = () => ({ ...coords, toJSON: undefined });
      const pos = { coords, timestamp: p.time, toJSON: () => ({ coords: coords.toJSON(), timestamp: p.time }) };
      finish(() => done(pos));
    };
    const t = opts?.timeout;
    const timer = t >= 0 && t !== Infinity ? setTimeout(() => finish(() => fail(error(3, 'timeout'))), t) : undefined;
    document.addEventListener(id, on);
    document.dispatchEvent(new CustomEvent('saya-geo', { detail: JSON.stringify({ id, exact: !!opts?.enableHighAccuracy, maxAge: opts?.maximumAge ?? 0 }) }));
  };
  const call = f => (...a) => { try { f?.(...a); } catch (e) { setTimeout(() => { throw e; }); } };
  Object.defineProperties(Geolocation.prototype, {
    getCurrentPosition: { configurable: true, writable: true, value(ok, fail, opts) {
      if (typeof ok !== 'function') throw new TypeError('getCurrentPosition: a callback is needed');
      once(opts, call(ok), call(fail));
    } },
    watchPosition: { configurable: true, writable: true, value(ok, fail, opts) {
      if (typeof ok !== 'function') throw new TypeError('watchPosition: a callback is needed');
      const w = ++next;
      // shortcut: asks again every 5 s instead of following Android's updates; a stream from the app when a map needs it
      const tick = () => watches.has(w) && once(opts, p => { if (watches.has(w)) call(ok)(p); watches.set(w, setTimeout(tick, 5000)); },
        e => { if (watches.has(w)) call(fail)(e); if (e.code !== 1) watches.set(w, setTimeout(tick, 5000)); });
      watches.set(w, 0);
      tick();
      return w;
    } },
    clearWatch: { configurable: true, writable: true, value(w) { clearTimeout(watches.get(w)); watches.delete(w); } },
  });
}
