// Safari can identify the same iPad as an iPad or a desktop Mac, including in Split View.
export function isIPad() {
  if (typeof navigator === 'undefined') return false;
  const { userAgent, maxTouchPoints } = navigator;
  return /iPad/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}
