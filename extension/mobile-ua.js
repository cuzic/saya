// m.facebook.com と www.instagram.com で、ページの中から見ても Android の Chrome にする。
// 通信の頭は mobile-sites.json が変えるが、ログインした m.facebook.com はページの中の navigator を見て www へ戻すので
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36'; // mobile-sites.json と同じ
const mobileBrands = navigator.userAgentData?.brands ?? [];
const mobileData = {
  brands: mobileBrands, mobile: true, platform: 'Android',
  getHighEntropyValues: async hints => ({ brands: mobileBrands, mobile: true, platform: 'Android', platformVersion: '10.0.0', model: 'K', architecture: '', bitness: '', fullVersionList: mobileBrands }),
  toJSON() { return { brands: mobileBrands, mobile: true, platform: 'Android' }; },
};
Object.defineProperties(Navigator.prototype, {
  userAgent: { get: () => MOBILE_UA, configurable: true },
  appVersion: { get: () => MOBILE_UA.slice('Mozilla/'.length), configurable: true },
  platform: { get: () => 'Linux armv8l', configurable: true },
  userAgentData: { get: () => mobileData, configurable: true },
});
