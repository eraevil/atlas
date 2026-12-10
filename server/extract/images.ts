import crypto from 'node:crypto'
import path from 'node:path'
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf'
import { encodePng, imageDimensions } from '../util/png.js'
import { attr, openZip, readZipText } from './zip.js'
import { FORMAT_BY_EXTENSION } from './types.js'

export type ExtractedImage = {
  data: Buffer
  ext: string
  mime: string
  width?: number
  height?: number
  label: string
  page?: number
  slide?: number
}

export type ImageExtraction = { images: ExtractedImage[]; warnings: string[] }

const MAX_IMAGES = 24
const MAX_IMAGE_BYTES = 6 * 1024 * 1024
const MAX_TOTAL_BYTES = 40 * 1024 * 1024
const MIN_PIXELS = 48

async function withTimeout<T>(promise: Promise<T>, ms = 2500): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
}

function mediaExt(name: string): string {
  return path.extname(name).toLowerCase()
}

function isSupportedImage(name: string): boolean {
  return Boolean(MIME_BY_EXT[mediaExt(name)])
}

function pdfImageToRgba(image: {
  width: number
  height: number
  kind: number
  data: Uint8Array | Uint8ClampedArray
}): Uint8Array | null {
  const { width, height, kind } = image
  const pixels = width * height
  if (!pixels || pixels > 24_000_000) return null
  const data = image.data
  if (kind === 3) {
    if (data.length < pixels * 4) return null
    return new Uint8Array(data.buffer, data.byteOffset, pixels * 4)
  }
  if (kind === 2) {
    if (data.length < pixels * 3) return null
    const rgba = new Uint8Array(pixels * 4)
    for (let i = 0; i < pixels; i++) {
      rgba[i * 4] = data[i * 3]!
      rgba[i * 4 + 1] = data[i * 3 + 1]!
      rgba[i * 4 + 2] = data[i * 3 + 2]!
      rgba[i * 4 + 3] = 255
    }
    return rgba
  }
  if (kind === 1) {
    const rowBytes = Math.ceil(width / 8)
    if (data.length < rowBytes * height) return null
    const rgba = new Uint8Array(pixels * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = (data[y * rowBytes + (x >> 3)]! >> (7 - (x & 7))) & 1
        const value = bit ? 0 : 255
        const i = (y * width + x) * 4
        rgba[i] = value
        rgba[i + 1] = value
        rgba[i + 2] = value
        rgba[i + 3] = 255
      }
    }
    return rgba
  }
  return null
}

async function extractPdfImages(buffer: Buffer): Promise<ImageExtraction> {
  const warnings: string[] = []
  const images: ExtractedImage[] = []
  const seen = new Set<string>()
  let skipped = 0

  let pdf
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer))
  } catch {
    return { images, warnings: ['PDF 图片提取失败，已跳过'] }
  }
  const PDFJS = await getResolvedPDFJS()
  const { OPS, ImageKind } = PDFJS
  const pages = Math.min(pdf.numPages, 150)

  for (let pageNumber = 1; pageNumber <= pages && images.length < MAX_IMAGES; pageNumber++) {
    let page
    try {
      page = await pdf.getPage(pageNumber)
      const ops = await page.getOperatorList()
      for (let i = 0; i < ops.fnArray.length && images.length < MAX_IMAGES; i++) {
        const fn = ops.fnArray[i]
        let image: { width?: number; height?: number; kind?: number; data?: Uint8Array | Uint8ClampedArray } | undefined
        if (fn === OPS.paintImageXObject) {
          const id = ops.argsArray[i]?.[0] as string
          const pending = new Promise<typeof image>((resolve) => {
            page!.objs.get(id, (data: typeof image) => resolve(data))
          })
          image = await withTimeout(pending)
        } else if (fn === OPS.paintInlineImageXObject) {
          image = ops.argsArray[i]?.[0] as typeof image
        } else {
          continue
        }
        if (!image?.width || !image.height || !image.data || image.kind === undefined) continue
        if (image.width < MIN_PIXELS || image.height < MIN_PIXELS) {
          skipped += 1
          continue
        }
        if (image.kind === ImageKind.GRAYSCALE_1BPP || image.kind === ImageKind.RGB_24BPP || image.kind === ImageKind.RGBA_32BPP) {
          const rgba = pdfImageToRgba({ width: image.width, height: image.height, kind: image.kind, data: image.data })
          if (!rgba) continue
          const png = encodePng(image.width, image.height, rgba)
          if (png.length > MAX_IMAGE_BYTES) continue
          const hash = crypto.createHash('sha1').update(png).digest('hex')
          if (seen.has(hash)) continue
          seen.add(hash)
          images.push({
            data: png,
            ext: '.png',
            mime: 'image/png',
            width: image.width,
            height: image.height,
            label: `第 ${pageNumber} 页图片`,
            page: pageNumber,
          })
        }
      }
    } catch {
      skipped += 1
    } finally {
      page?.cleanup?.()
    }
  }

  if (pdf.numPages > pages) warnings.push(`PDF 共 ${pdf.numPages} 页，只在前 ${pages} 页里提取图片`)
  if (skipped > 0) warnings.push(`跳过了 ${skipped} 张无法解析或过小的图片`)
  return { images, warnings }
}

async function extractDocxImages(buffer: Buffer): Promise<ImageExtraction> {
  const zip = await openZip(buffer)
  const images: ExtractedImage[] = []
  const warnings: string[] = []
  const documentXml = (await readZipText(zip, 'word/document.xml')) ?? ''
  const altTexts = [...documentXml.matchAll(/<wp:docPr\b[^>]*>/gi)].map((match) => attr(match[0], 'descr').trim())

  const media = Object.keys(zip.files)
    .filter((name) => name.startsWith('word/media/') && isSupportedImage(name))
    .sort()
    .slice(0, MAX_IMAGES)

  for (const [index, name] of media.entries()) {
    const data = await zip.file(name)?.async('nodebuffer')
    if (!data || data.length > MAX_IMAGE_BYTES) continue
    const ext = mediaExt(name)
    const size = imageDimensions(data, ext)
    if (size && (size.width < 32 || size.height < 32)) continue
    const alt = altTexts[index]?.trim()
    images.push({
      data,
      ext,
      mime: MIME_BY_EXT[ext]!,
      width: size?.width,
      height: size?.height,
      label: alt && !/^picture\s*\d*$/i.test(alt) ? alt.slice(0, 80) : `文档图片 ${index + 1}`,
    })
  }
  return { images, warnings }
}

async function extractPptxImages(buffer: Buffer): Promise<ImageExtraction> {
  const zip = await openZip(buffer)
  const images: ExtractedImage[] = []
  const warnings: string[] = []

  const slideByMedia = new Map<string, number>()
  const relNames = Object.keys(zip.files).filter((name) => /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/.test(name))
  for (const relName of relNames) {
    const slide = Number(relName.match(/slide(\d+)\.xml\.rels$/)?.[1] ?? 0)
    const rels = (await readZipText(zip, relName)) ?? ''
    for (const tag of rels.match(/<Relationship\b[^>]*>/gi) ?? []) {
      const target = attr(tag, 'Target')
      if (target.includes('/media/')) slideByMedia.set(path.posix.basename(target), slide)
    }
  }

  const media = Object.keys(zip.files)
    .filter((name) => name.startsWith('ppt/media/') && isSupportedImage(name))
    .sort()
    .slice(0, MAX_IMAGES)

  for (const [index, name] of media.entries()) {
    const data = await zip.file(name)?.async('nodebuffer')
    if (!data || data.length > MAX_IMAGE_BYTES) continue
    const ext = mediaExt(name)
    const size = imageDimensions(data, ext)
    if (size && (size.width < 32 || size.height < 32)) continue
    const slide = slideByMedia.get(path.posix.basename(name))
    images.push({
      data,
      ext,
      mime: MIME_BY_EXT[ext]!,
      width: size?.width,
      height: size?.height,
      label: slide ? `第 ${slide} 页幻灯片图片` : `幻灯片图片 ${index + 1}`,
      slide,
    })
  }
  return { images, warnings }
}

async function extractXlsxImages(buffer: Buffer): Promise<ImageExtraction> {
  const zip = await openZip(buffer)
  const images: ExtractedImage[] = []
  const media = Object.keys(zip.files)
    .filter((name) => name.startsWith('xl/media/') && isSupportedImage(name))
    .sort()
    .slice(0, MAX_IMAGES)
  for (const [index, name] of media.entries()) {
    const data = await zip.file(name)?.async('nodebuffer')
    if (!data || data.length > MAX_IMAGE_BYTES) continue
    const ext = mediaExt(name)
    const size = imageDimensions(data, ext)
    images.push({
      data,
      ext,
      mime: MIME_BY_EXT[ext]!,
      width: size?.width,
      height: size?.height,
      label: `表格图片 ${index + 1}`,
    })
  }
  return { images, warnings: [] }
}

async function extractEpubImages(buffer: Buffer): Promise<ImageExtraction> {
  const zip = await openZip(buffer)
  const images: ExtractedImage[] = []
  const names = Object.keys(zip.files)
    .filter((name) => isSupportedImage(name) && !name.startsWith('META-INF/'))
    .sort()
    .slice(0, 16)
  for (const name of names) {
    const data = await zip.file(name)?.async('nodebuffer')
    if (!data || data.length > MAX_IMAGE_BYTES) continue
    const ext = mediaExt(name)
    const size = imageDimensions(data, ext)
    images.push({
      data,
      ext,
      mime: MIME_BY_EXT[ext]!,
      width: size?.width,
      height: size?.height,
      label: path.posix.basename(name).replace(/\.[^.]+$/, ''),
    })
  }
  return { images, warnings: [] }
}

export async function extractImages(buffer: Buffer, filename: string): Promise<ImageExtraction> {
  const ext = path.extname(filename).toLowerCase()
  const format = FORMAT_BY_EXTENSION.get(ext)?.id
  const isPdf = buffer.subarray(0, 5).toString('latin1') === '%PDF-'
  if (format === 'pdf' || isPdf) return extractPdfImages(buffer)

  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    if (format === 'docx') return extractDocxImages(buffer)
    if (format === 'pptx' || format === 'ppsx') return extractPptxImages(buffer)
    if (format === 'xlsx' || format === 'xlsm') return extractXlsxImages(buffer)
    if (format === 'epub') return extractEpubImages(buffer)
    // Extension unknown: inspect the archive.
    try {
      const zip = await openZip(buffer)
      if (zip.file('word/document.xml')) return extractDocxImages(buffer)
      if (zip.file('ppt/presentation.xml')) return extractPptxImages(buffer)
      if (zip.file('xl/workbook.xml')) return extractXlsxImages(buffer)
      if (zip.file('META-INF/container.xml')) return extractEpubImages(buffer)
    } catch {
      /* not a readable zip */
    }
  }

  return { images: [], warnings: [] }
}
