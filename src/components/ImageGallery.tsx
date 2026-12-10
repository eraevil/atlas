import { useState } from 'react'
import { Download, ImageOff } from 'lucide-react'
import { Button, Modal } from './ui'
import type { ChatImage } from '../lib/types'
import { cn } from '../lib/utils'

export function ImageGallery({ images, className }: { images?: ChatImage[]; className?: string }) {
  const [active, setActive] = useState<ChatImage | null>(null)
  const [broken, setBroken] = useState<Set<string>>(new Set())
  if (!images || images.length === 0) return null
  const visible = images.filter((image) => !broken.has(image.url))
  if (!visible.length) return null

  return (
    <>
      <div className={cn('image-gallery', className)}>
        {visible.map((image) => (
          <button
            key={image.url}
            type="button"
            className="image-thumb"
            title={`${image.label}${image.wikiName ? ` · ${image.wikiName}` : ''}`}
            onClick={() => setActive(image)}
          >
            <img
              src={image.url}
              alt={image.label}
              loading="lazy"
              onError={() => setBroken((prev) => new Set(prev).add(image.url))}
            />
            <span className="image-thumb-label">{image.label}</span>
          </button>
        ))}
      </div>

      <Modal
        open={Boolean(active)}
        onClose={() => setActive(null)}
        title={active?.label}
        subtitle={active ? `${active.wikiName}${active.page ? ` · 第 ${active.page} 页` : ''}${active.slide ? ` · 第 ${active.slide} 页幻灯片` : ''}` : ''}
        width={900}
        footer={
          active && (
            <>
              <a className="btn btn-default btn-md" href={`${active.url}?download=1`}>
                <Download size={14} /> 下载原图
              </a>
              <Button variant="ghost" onClick={() => setActive(null)}>
                关闭
              </Button>
            </>
          )
        }
      >
        {active && (
          <div className="image-lightbox">
            {broken.has(active.url) ? (
              <div className="image-broken">
                <ImageOff size={20} />
                图片已不可用（原始资料可能已被删除）
              </div>
            ) : (
              <img src={active.url} alt={active.label} />
            )}
            <div className="image-lightbox-meta">
              {active.width && active.height ? `${active.width} × ${active.height} · ` : ''}
              {active.mime}
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}
