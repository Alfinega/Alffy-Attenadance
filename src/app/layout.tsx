import '@fontsource/atkinson-hyperlegible/400.css'
import '@fontsource/atkinson-hyperlegible/700.css'
import './globals.css'
import type { Metadata, Viewport } from 'next'
import { isPracticeCopy } from '@/lib/env'

export const metadata: Metadata = { title: 'School attendance', manifest: '/manifest.webmanifest', icons: '/icon.svg', robots: { index: false, follow: false } }
export const viewport: Viewport = { themeColor: '#1B2A4A' }
export const dynamic = 'force-dynamic'
export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en-GB"><body>{isPracticeCopy && <p className="practice">Practice copy. Use made-up learners only.</p>}{children}</body></html>
}
