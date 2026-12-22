'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'

import { cn } from '@/components/ui/cn'

import css from './coworkers.module.css'

interface Box { x: number; y: number; w: number; h: number }
const MAX_SIDE = 2000
const MIN_SIDE = 12
const PICTURE_WAIT_MS = 10_000

/** Asks the browser which window or screen to show, and takes one still picture. Sharing ends straight away. Null: the person closed the chooser. */
export async function takePicture(): Promise<HTMLCanvasElement | null> {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  } catch {
    return null
  }
  try {
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = stream
    // A minimised window may never give a picture.
    const late = new Promise<never>((_, no) => setTimeout(() => no(new Error('That window gave no picture. Open it on your screen and try again.')), PICTURE_WAIT_MS))
    await Promise.race([video.play(), late])
    // The first pictures can be empty or still show the chooser.
    await new Promise((r) => setTimeout(r, 400))
    const c = document.createElement('canvas')
    c.width = video.videoWidth
    c.height = video.videoHeight
    c.getContext('2d')!.drawImage(video, 0, 0)
    video.srcObject = null
    return c
  } finally {
    stream.getTracks().forEach((t) => t.stop())
  }
}

function cut(from: HTMLCanvasElement, b: Box): Promise<Blob | null> {
  const [w, h] = [b.w * from.width, b.h * from.height]
  const k = Math.min(1, MAX_SIDE / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * k))
  c.height = Math.max(1, Math.round(h * k))
  c.getContext('2d')!.drawImage(from, b.x * from.width, b.y * from.height, w, h, 0, 0, c.width, c.height)
  return new Promise((r) => c.toBlob(r, 'image/png'))
}

/** The whole picture stays in this window. Only the part inside the box is sent. */
export default function ScreenPick({ picture, onUse, onClose }: { picture: HTMLCanvasElement; onUse: (part: File) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const place = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  useEffect(() => {
    dialog.current?.showModal()
    picture.style.cssText = 'display:block;max-width:100%;max-height:68vh;width:auto;height:auto'
    place.current?.prepend(picture)
  }, [picture])
  const at = (e: PointerEvent) => {
    const r = picture.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const use = async (b: Box) => {
    const blob = await cut(picture, b)
    if (blob) onUse(new File([blob], 'My screen.png', { type: 'image/png' }))
    onClose()
  }
  const big = box && box.w * picture.width >= MIN_SIDE && box.h * picture.height >= MIN_SIDE
  return (
    <dialog ref={dialog} className={css.pick} aria-labelledby="pick-title" onClose={onClose}>
      <h2 id="pick-title" className="text-lg font-medium">Which part should they see?</h2>
      <p className="mb-3 mt-1 text-sm text-[color:var(--soft)]">Drag a box around it. Only that part leaves this window. It is wiped when the job ends.</p>
      <div ref={place} className={css.shot} data-testid="picture"
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); start.current = at(e); setBox(null) }}
        onPointerMove={(e) => { const s = start.current; if (!s) return; const p = at(e); setBox({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }) }}
        onPointerUp={() => { start.current = null }} onPointerCancel={() => { start.current = null }}>
        {box && <span className={css.part} style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
      </div>
      <span className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={cn(css.pill, css.solid)} disabled={!big} onClick={() => { if (box) void use(box) }}>Use this part</button>
        <button type="button" className={css.pill} onClick={() => void use({ x: 0, y: 0, w: 1, h: 1 })}>Use all of it</button>
        <button type="button" className={css.pill} onClick={onClose}>Cancel</button>
      </span>
    </dialog>
  )
}
