import type { Metadata, Viewport } from 'next'
import type { CSSProperties } from 'react'
import './globals.css'
import { bodoniFamily, outfitFamily } from './fonts/shell'
import OfflineBanner from '@/components/shared/OfflineBanner'
import PracticeBanner from '@/components/shared/PracticeBanner'
import ServiceWorkerRegister from '@/components/shared/ServiceWorkerRegister'
import { APP_NAME } from '@/lib/branding'

// ── Global fonts (loaded on every page) ─────────────────────────────────────
// Only what the app shell needs. The landing page brings its own three.
const FONTS = { '--font-sans': outfitFamily, '--font-display': bodoniFamily } as CSSProperties

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'Internal employee monitoring and project tracking platform',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: 'default' },
  icons: {
    icon: '/logo.svg',
    shortcut: '/logo.svg',
    apple: '/logo.svg',
  },
}

export const viewport: Viewport = {
  themeColor: '#3F7A0A',
  width: 'device-width',
  initialScale: 1,
  // Extend under the iOS home-indicator / notch so we can pad with safe-area insets.
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Set theme class before paint to avoid a flash of the wrong theme. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('theme');if(t==='dark'){document.documentElement.classList.add('dark')}}catch(e){}})();",
          }}
        />
      </head>
      <body
        className="bg-background-primary text-text-primary min-h-screen antialiased"
        style={FONTS}
      >
        <OfflineBanner />
        <ServiceWorkerRegister />
        <PracticeBanner />
        {children}
      </body>
    </html>
  )
}
