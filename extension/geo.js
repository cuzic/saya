// ページの中（MAIN world）で動く。navigator.geolocation の答えを Android の位置にする。
// 許可は content.js が Chrome 本来の geolocation で確かめる（サイトの許可プロンプト・設定・permission policy はそのまま）。
// Chrome 159 の Linux 版で Android の位置を渡す道（xdg portal の Location）は Chrome が落ちるので使えない
{
  const E = { PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
  const error = (code, message) => ({ code, message, ...E });
  const failure = r => error(r.denied ? 1 : 2, r.error);
  const position = p => {
    const coords = { latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, altitude: p.altitude ?? null,
      altitudeAccuracy: null, heading: p.heading ?? null, speed: p.speed ?? null };
    coords.toJSON = () => ({ ...coords, toJSON: undefined });
    return { coords, timestamp: p.time, toJSON: () => ({ coords: coords.toJSON(), timestamp: p.time }) };
  };
  let next = 0;
  const watches = new Map();
  // 1 回分を取る。done(position) か fail(error) のどちらかを 1 回だけ呼ぶ
  const once = (opts, done, fail) => {
    const id = `saya-geo-${++next}`;
    let over = false;
    const finish = f => { if (!over) { over = true; clearTimeout(timer); document.removeEventListener(id, on); f(); } };
    const on = e => {
      const r = JSON.parse(e.detail);
      finish(() => r.ok ? done(position(r.result)) : fail(failure(r)));
    };
    const t = opts?.timeout;
    const timer = t >= 0 && t !== Infinity ? setTimeout(() => finish(() => fail(error(3, 'timeout'))), t) : undefined;
    document.addEventListener(id, on);
    document.dispatchEvent(new CustomEvent('saya-geo', { detail: JSON.stringify({ id, exact: !!opts?.enableHighAccuracy, maxAge: opts?.maximumAge ?? 0 }) }));
  };
  const clear = w => {
    const on = watches.get(w);
    if (!on) return;
    watches.delete(w);
    document.removeEventListener(`saya-geo-${w}`, on);
    document.dispatchEvent(new CustomEvent('saya-geo-clear', { detail: `saya-geo-${w}` }));
  };
  const call = f => (...a) => { try { f?.(...a); } catch (e) { setTimeout(() => { throw e; }); } };
  Object.defineProperties(Geolocation.prototype, {
    getCurrentPosition: { configurable: true, writable: true, value(ok, fail, opts) {
      if (typeof ok !== 'function') throw new TypeError('getCurrentPosition: a callback is needed');
      once(opts, call(ok), call(fail));
    } },
    watchPosition: { configurable: true, writable: true, value(ok, fail, opts) {
      if (typeof ok !== 'function') throw new TypeError('watchPosition: a callback is needed');
      // Android の位置の更新が届くたびに呼ぶ（content.js → background.js がアプリの geo.watch を購読する）
      const w = ++next, id = `saya-geo-${w}`;
      const on = e => {
        const r = JSON.parse(e.detail);
        if (r.ok) return call(ok)(position(r.result));
        call(fail)(failure(r));
        if (r.denied) clear(w);
      };
      watches.set(w, on);
      document.addEventListener(id, on);
      document.dispatchEvent(new CustomEvent('saya-geo-watch', { detail: JSON.stringify({ id, exact: !!opts?.enableHighAccuracy }) }));
      return w;
    } },
    clearWatch: { configurable: true, writable: true, value(w) { clear(w); } },
  });
}
