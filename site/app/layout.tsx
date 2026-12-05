import type { Metadata, Viewport } from "next"
import { Inter, JetBrains_Mono } from "next/font/google"

import { Passage } from "@/components/passage/Passage"
import { PointerLight } from "@/components/PointerLight"
import { SET_MODE } from "@/components/site/mode"
import { site } from "@/lib/site"

import "./globals.css"

// The same two faces the desktop app bundles, so the site and the product set type identically.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" })
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains",
  display: "swap",
})

export const metadata: Metadata = {
  metadataBase: new URL(`https://${site.domain}`),
  title: { default: `${site.name}: ${site.headline}`, template: `%s · ${site.name}` },
  description: site.description,
  openGraph: {
    type: "website",
    siteName: site.name,
    title: `${site.name}: ${site.headline}`,
    description: site.description,
  },
  twitter: { card: "summary_large_image", title: site.name, description: site.description },
  // Drawn by scripts/render-icons.mjs. The one-colour mark follows the browser's colour scheme;
  // app/favicon.ico, added by file name, is the fallback for browsers that do not read SVG.
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-icon.png", sizes: "180x180" }],
    other: [{ rel: "mask-icon", url: "/mask-icon.svg", color: "#3b7cf0" }],
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0e11" },
  ],
  colorScheme: "light dark",
}

/**
 * Names the reader's system on the root before the first paint, so every download on the page is the
 * build for it from the first frame (components/Buttons.tsx, globals.css). Android's and ChromeOS's
 * agents say Linux too, and an iPhone's say Mac; none of them gets a Linux build, so they are left
 * unnamed and see the Mac's.
 */
const NAME_OS = `try{var n=navigator,p=((n.userAgentData&&n.userAgentData.platform)||n.platform||"")+" "+n.userAgent,os=/Android|CrOS|iPhone|iPad/.test(p)?"":/Win/.test(p)?"windows":/Linux|X11/.test(p)?"linux":"";if(os)document.documentElement.dataset.os=os}catch(e){}`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The scripts set attributes React did not render (the system, and light or dark); that difference is the point.
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: NAME_OS }} />
        <script dangerouslySetInnerHTML={{ __html: SET_MODE }} />
      </head>
      <body className="font-sans antialiased">
        {children}
        <Passage />
        <PointerLight />
      </body>
    </html>
  )
}
