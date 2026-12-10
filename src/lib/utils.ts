import type { PageType } from './types'

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function formatDate(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

export function formatDateTime(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function relativeTime(iso: string): string {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const diff = Date.now() - then
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return formatDate(iso)
}

export const TYPE_LABEL: Record<PageType, string> = {
  overview: '总览',
  concept: '概念',
  entity: '实体',
  source: '来源',
  synthesis: '综合',
  note: '笔记',
}

export const TYPE_COLOR: Record<PageType, string> = {
  overview: '#e2b45c',
  concept: '#7aa2f7',
  entity: '#8fce9a',
  source: '#f28fad',
  synthesis: '#c792ea',
  note: '#9aa0aa',
}

export const PAGE_TYPES: PageType[] = ['note', 'concept', 'entity', 'overview', 'synthesis', 'source']

export function bytes(chars: number): string {
  if (chars < 1000) return `${chars} 字`
  return `${(chars / 1000).toFixed(1)}k 字`
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function pickColor(index: number): string {
  const palette = ['#e2b45c', '#7aa2f7', '#8fce9a', '#c792ea', '#f28fad', '#7dcfff']
  return palette[index % palette.length]!
}
