'use client'

import { useState } from 'react'

/**
 * 服务端组件中使用的场地图片。
 * 服务端渲染时不能给 <img> 传 onError 等事件处理器（React 会报
 * "Event handlers cannot be passed to Client Component props" 并导致整页 500），
 * 因此这里用一个客户端小组件承载图片加载失败后的兜底逻辑。
 */
export default function VenueImage({
  src,
  fallback,
  alt,
  className,
  loading = 'lazy',
  decoding,
  fetchPriority,
  eager,
}: {
  src?: string | null
  fallback: string
  alt: string
  className?: string
  loading?: 'eager' | 'lazy'
  decoding?: 'async' | 'sync' | 'auto'
  fetchPriority?: 'high' | 'low' | 'auto'
  eager?: boolean
}) {
  const [current, setCurrent] = useState<string>(src && src.length > 0 ? src : fallback)

  return (
    <img
      src={current}
      alt={alt}
      className={className}
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      onError={() => {
        if (current !== fallback) setCurrent(fallback)
      }}
    />
  )
}
