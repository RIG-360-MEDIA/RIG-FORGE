/** Figures drawn by hand, three points wide and five high, white on black: the number of a picture or a line on a sheet. */
const SIGNS = [
  ['111', '101', '101', '101', '111'], ['010', '110', '010', '010', '111'], ['110', '001', '010', '100', '111'], ['110', '001', '010', '001', '110'], ['101', '101', '111', '001', '001'],
  ['111', '100', '110', '001', '110'], ['011', '100', '111', '101', '111'], ['111', '001', '010', '010', '010'], ['111', '101', '111', '101', '111'], ['111', '101', '111', '001', '110'],
]
/** `dot`: how large one point is. It is `wideOf(n, dot)` wide and seven points high. */
export const wideOf = (n, dot) => (String(n).length * 4 + 1) * dot
export function sign(paper, n, x0, y0, dot) {
  const put = (x, y, w, h, c) => { for (let j = Math.max(0, y); j < Math.min(paper.height, y + h); j++) paper.rgb.fill(c, (j * paper.width + x) * 3, (j * paper.width + Math.min(paper.width, x + w)) * 3) }
  put(x0, y0, wideOf(n, dot), dot * 7, 0)
  for (const [k, d] of [...String(n)].entries()) SIGNS[Number(d)].forEach((row, j) => [...row].forEach((on, i) => { if (on === '1') put(x0 + (1 + k * 4 + i) * dot, y0 + (1 + j) * dot, dot, dot, 255) }))
}
