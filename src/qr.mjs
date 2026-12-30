// QR codes; for a page as for Node.
import qrcode from '../vendor/qrcode.mjs';

/** The code as rows of true (dark) and false. */
export function qrMatrix(text, level = 'M') {
  const qr = qrcode(0, level);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)));
}

/** An SVG picture, black on white with the quiet border that cameras need, whatever the colours of the page. */
export function qrSvg(text, { level = 'M', border = 4 } = {}) {
  const rows = qrMatrix(text, level);
  const size = rows.length + 2 * border;
  const dark = rows.flatMap((row, y) => row.map((on, x) => (on ? `M${x + border} ${y + border}h1v1h-1z` : ''))).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${dark}"/></svg>`;
}

/** The same, as the address of an <img>. */
export const qrDataUrl = (text, options) => `data:image/svg+xml,${encodeURIComponent(qrSvg(text, options))}`;
