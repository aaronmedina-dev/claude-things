// Clawd as a picture, for the surfaces that draw an Svg (desktop, VS Code, mobile). There the band's Text is
// proportional with gaps between lines, so the block characters Clawd is made of no longer meet; here each
// one becomes the rectangles it stands for, in a cell of a terminal's 1:2 shape.

// One cell in viewBox units, and the CSS pixels it is drawn at.
const W = 8
const H = 16
export const CELL_PX = { w: 7, h: 14 } as const

export type Cell = { char: string; color: string }

type Rect = readonly [x: number, y: number, w: number, h: number]

const TL: Rect = [0, 0, 4, 8]
const TR: Rect = [4, 0, 4, 8]
const BL: Rect = [0, 8, 4, 8]
const BR: Rect = [4, 8, 4, 8]

const BLOCKS: Record<string, readonly Rect[]> = {
  '█': [[0, 0, 8, 16]],
  '▌': [[0, 0, 4, 16]],
  '▐': [[4, 0, 4, 16]],
  '▀': [[0, 0, 8, 8]],
  '▄': [[0, 8, 8, 8]],
  '▛': [TL, TR, BL],
  '▜': [TL, TR, BR],
  '▙': [TL, BL, BR],
  '▟': [TR, BL, BR],
  '▘': [TL],
  '▝': [TR],
  '▖': [BL],
  '▗': [BR],
  '▁': [[0, 14, 8, 2]],
  '▔': [[0, 0, 8, 2]],
  '▏': [[0, 0, 1, 16]],
  '▕': [[7, 0, 1, 16]],
}

// The shades a teleport dissolves Clawd through, as the solid cell at a strength.
const SHADES: Record<string, number> = { '▓': 0.75, '▒': 0.5, '░': 0.25 }

// The portals' box-drawing lines, through the cell's middle.
const LINES: Record<string, string> = {
  '─': 'M0 8H8',
  '│': 'M4 0V16',
  '═': 'M0 6H8M0 10H8',
  '╵': 'M4 0V8',
  '╷': 'M4 8V16',
  '╭': 'M8 8H6.5Q4 8 4 10.5V16',
  '╮': 'M0 8H1.5Q4 8 4 10.5V16',
  '╯': 'M0 8H1.5Q4 8 4 5.5V0',
  '╰': 'M8 8H6.5Q4 8 4 5.5V0',
}

const xml = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

const cellBody = ({ char, color }: Cell, column: number, row: number): string => {
  const x = column * W
  const y = row * H
  const blocks = BLOCKS[char]
  if (blocks) return blocks.map(([bx, by, bw, bh]) => `<rect x="${x + bx}" y="${y + by}" width="${bw}" height="${bh}" fill="${color}"/>`).join('')
  const shade = SHADES[char]
  if (shade !== undefined) return `<rect x="${x}" y="${y}" width="${W}" height="${H}" fill="${color}" fill-opacity="${shade}"/>`
  const line = LINES[char]
  if (line) return `<path transform="translate(${x} ${y})" d="${line}" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/>`
  // Sparkles, cookies and notes: the character itself, centred in its cell.
  return `<text x="${x + W / 2}" y="${y + H * 0.75}" fill="${color}" font-size="${H * 0.8}" text-anchor="middle" font-family="ui-monospace,Menlo,monospace">${xml(char)}</text>`
}

// The rows as one drawing, `width` cells wide; blank cells draw nothing.
export function cellsSvg(rows: readonly (readonly Cell[])[], width: number): string {
  const body = rows.flatMap((row, r) => row.map((cell, c) => (cell.char === ' ' ? '' : cellBody(cell, c, r)))).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width * W}" height="${rows.length * H}" viewBox="0 0 ${width * W} ${rows.length * H}" shape-rendering="crispEdges">${body}</svg>`
}

// A plain sprite in one colour, `left` cells in from the band's edge.
export const spriteCells = (sprite: readonly string[], left: number, color: string): Cell[][] =>
  sprite.map(line => [...' '.repeat(left), ...line].map(char => ({ char, color })))
