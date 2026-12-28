'use client'
import { useEffect, useRef, useState } from 'react'

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
/** Reads QR codes with the tablet's camera. Pictures are looked at on the device and never kept or sent. */
export function Scanner({ onCode, onClose }: { onCode: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), [problem, setProblem] = useState(''), heard = useRef(onCode)
  heard.current = onCode
  useEffect(() => {
    let live = true, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout>, last = '', lastAt = 0
    void (async () => {
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }) }
      catch { setProblem('The camera can’t be used. Allow it in the browser, or use a scanner or the search box.'); return }
      const v = video.current
      if (!live || !v) return stream.getTracks().forEach((t) => t.stop())
      v.srcObject = stream; await v.play().catch(() => null)
      const Native = (window as unknown as { BarcodeDetector?: { new (o: object): Detector; getSupportedFormats: () => Promise<string[]> } }).BarcodeDetector
      const native = Native && (await Native.getSupportedFormats().catch(() => [] as string[])).includes('qr_code') ? new Native({ formats: ['qr_code'] }) : null
      const jsQR = (await import('jsqr')).default, canvas = document.createElement('canvas'), draw = canvas.getContext('2d', { willReadFrequently: true })!
      const read = async () => {
        if (native) { try { return (await native.detect(v))[0]?.rawValue } catch { /* fall through to the other reader */ } }
        const scale = Math.min(1, 640 / v.videoWidth)
        canvas.width = v.videoWidth * scale; canvas.height = v.videoHeight * scale
        draw.drawImage(v, 0, 0, canvas.width, canvas.height)
        return jsQR(draw.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })?.data
      }
      const look = async () => {
        if (!live) return
        const text = v.videoWidth ? await read() : undefined
        // A card held still is one scan. It counts again after 4 seconds, or as soon as another card has been read.
        if (text && (text !== last || Date.now() - lastAt > 4000)) { last = text; lastAt = Date.now(); heard.current(text) } else if (text) lastAt = Date.now()
        timer = setTimeout(look, 150)
      }
      void look()
    })()
    return () => { live = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  return <div className="scanner">{problem ? <p className="alarm">{problem}</p> : <video ref={video} muted playsInline aria-label="Camera" />}<button type="button" className="quiet" onClick={onClose}>Close camera</button></div>
}
