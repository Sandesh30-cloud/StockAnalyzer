// All coordinates are CSS pixels relative to the chart's plotting area.
export type TileBox = { symbol: string; left: number; right: number; top: number; bottom: number }
type Point = { x: number; y: number }
type Route = { symbol: string; target: Point; via: Point[] }

// Work back from the far column. Pass through the gaps in each intervening
// column in vertical order so no route cuts across another stock's content.
export function tileRoutes(columns: TileBox[][], top: number, bottom: number) {
  let routes: Route[] = []
  for (let c = columns.length - 1; c >= 0; c--) {
    const tiles = columns[c]
    if (!tiles.length) continue
    const gaps = tiles.length + 1
    for (let i = 0; i < gaps; i++) {
      const start = Math.round(i * routes.length / gaps)
      const end = Math.round((i + 1) * routes.length / gaps)
      const above = i ? tiles[i - 1].bottom : top
      const below = i < tiles.length ? tiles[i].top : bottom
      for (let j = start; j < end; j++) {
        const y = above + (below - above) * (j - start + 1) / (end - start + 1)
        routes[j].via.unshift({ x: tiles[0].left, y }, { x: tiles[0].right, y })
      }
    }
    for (const tile of tiles) {
      const target = { x: tile.left, y: (tile.top + tile.bottom) / 2 }
      routes.push({ symbol: tile.symbol, target, via: [target] })
    }
    routes.sort((a, b) => a.via[0].y - b.via[0].y)
  }
  return routes
}

export function connectorPath(start: Point, via: Point[]) {
  let d = `M${start.x} ${start.y}`
  let previous = start
  for (const point of via) {
    const mid = (previous.x + point.x) / 2
    d += previous.y === point.y ? `H${point.x}` :
      `C${mid} ${previous.y} ${mid} ${point.y} ${point.x} ${point.y}`
    previous = point
  }
  return d
}
