import type { NextConfig } from "next"

const config: NextConfig = {
  // `site/` is deliberately outside the pnpm workspace globs (`apps/*`, `packages/*`) so a Vercel
  // build installs only the site's dependencies and never touches Electron or node-pty. Pinning the
  // tracing root keeps Next from walking up into the monorepo looking for one.
  outputFileTracingRoot: import.meta.dirname,
  typedRoutes: true,
  // The features page folded into the landing page, which shows every feature it listed with its
  // capture. Links to it from elsewhere land there rather than on a 404.
  async redirects() {
    return [
      { source: "/features", destination: "/", permanent: true },
      // The 3.2 app's "Watch the tour" button opens this page. Remove once app/tour/3-2 exists.
      { source: "/tour/3-2", destination: "/changelog", permanent: false },
    ]
  },
  // iOS reads this to let the Realm app open realm.computer/pair links (Plan 28). It has no extension,
  // so without this it would be served as application/octet-stream.
  async headers() {
    return [
      {
        source: "/.well-known/apple-app-site-association",
        headers: [{ key: "Content-Type", value: "application/json" }],
      },
    ]
  },
}

export default config
