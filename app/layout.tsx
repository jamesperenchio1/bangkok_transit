import type { Metadata, Viewport } from "next";
import "./globals.css";
import { JsonLd } from "@/components/JsonLd";
import { ServiceWorkerUpdate } from "@/components/ServiceWorkerUpdate";
import { ThemeColorSync } from "@/components/ThemeColorSync";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL, siteLd } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // Pages that set a plain `title` get the brand appended; the home page's
  // `default` is the keyword-rich headline.
  title: { default: SITE_TAGLINE, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "Bangkok BTS map", "BTS Skytrain", "MRT Bangkok", "Bangkok metro map", "Bangkok train route planner",
    "BTS live arrivals", "Airport Rail Link", "SRT Red Line", "Bangkok to Suvarnabhumi by train",
    "แผนที่รถไฟฟ้า", "รถไฟฟ้าบีทีเอส", "รถไฟฟ้ามหานคร",
  ],
  category: "travel",
  alternates: { canonical: `${SITE_URL}/`, types: { "text/markdown": `${SITE_URL}/md/index.md` } },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    url: SITE_URL,
    title: SITE_TAGLINE,
    description: SITE_DESCRIPTION,
    locale: "en_US",
    alternateLocale: ["th_TH"],
    images: [{ url: "/og/og-default.png", width: 1200, height: 630, alt: "Bangkok Transit: BTS, MRT and rail map with live arrivals" }],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TAGLINE,
    description: SITE_DESCRIPTION,
    images: ["/og/og-default.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  manifest: "/manifest.json",
  icons: {
    icon: [{ url: "/icons/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico" }],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "BKK Transit", statusBarStyle: "default" },
};

// Page zoom stays enabled (WCAG 1.4.4): people with low vision rely on it.
// The map canvas sets `touch-action: none`, so pinching on the map zooms the
// map while pinching anywhere else zooms the page.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets env(safe-area-inset-*) report the notch / home indicator so the header and bottom controls can clear them.
  viewportFit: "cover",
  // Android's on-screen keyboard shrinks the layout instead of covering it,
  // so the search field's results stay visible above the keyboard.
  interactiveWidget: "resizes-content",
  // Light brand colour for the first paint; components/ThemeColorSync.tsx
  // switches it to the dark background once the app knows its theme.
  themeColor: "#76b729",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  // The map preloads live on app/classic/layout.tsx: the V2 root Home is
  // journey-first and does not load MapLibre or the basemap style until the
  // rider opens Explore. Keeping them route-scoped avoids fetching the style
  // and tile connection on every content page and on the default Home.
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        {/* Applies the saved theme and text size before first paint, so a
            rider who chose dark on a light phone doesn't see a light flash.
            Tiny, synchronous, and wrapped in try/catch: storage can be blocked. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{var s=JSON.parse(localStorage.getItem("bts:settings:v1")||"{}"),r=document.documentElement;if(s.theme==="light"||s.theme==="dark")r.setAttribute("data-theme",s.theme);if(typeof s.textSize==="number"&&s.textSize>=90&&s.textSize<=150&&s.textSize!==100)r.style.fontSize=s.textSize+"%"}catch(e){}',
          }}
        />
      </head>
      <body className="h-full flex flex-col overflow-hidden overflow-clip overscroll-none">
        {children}
        {/* Both return null / no markup until they have something to say, and
            neither fetches anything at mount, so first paint is unaffected. */}
        <ServiceWorkerUpdate />
        <ThemeColorSync />
        <JsonLd data={siteLd()} />
      </body>
    </html>
  );
}
