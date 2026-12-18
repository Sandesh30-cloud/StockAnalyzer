import { ImageResponse } from 'next/og'

export const size = { width: 32, height: 32 }
export const contentType = 'image/png'

export default function Icon() {
  return new ImageResponse(
    <div style={{ display: 'flex', width: 32, height: 32, background: '#11141c', borderRadius: 6, alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 5 }}>
      {['#5265ff', '#7181ff', '#97a3ff'].map((color, index) => (
        <div key={color} style={{ width: 5, margin: 1, height: 10 + index * 6, background: color, borderRadius: 1, transform: 'skewX(-14deg)' }} />
      ))}
    </div>,
    size,
  )
}
