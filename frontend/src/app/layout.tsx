import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { BootSplash } from "@/components/Splash";
import { AppBridge } from "@/components/AppBridge";
import { AdsGate } from "@/components/AdsGate";
import { CookieConsent } from "@/components/CookieConsent";
import { ServiceWorkerRegistration } from "@/components/InstallPrompt";

const luckiest = localFont({ src: "./fonts/luckiest-guy.woff2", variable: "--font-luckiest", display: "swap" });
const lilita = localFont({ src: "./fonts/lilita-one.woff2", variable: "--font-lilita", display: "swap" });
const nunito = localFont({ src: "./fonts/nunito.woff2", variable: "--font-nunito", weight: "500 900", display: "swap" });
const marker = localFont({ src: "./fonts/permanent-marker.woff2", variable: "--font-marker", display: "swap" });

export const metadata: Metadata = {
  title: "After Round 1",
  description: "Same games. Bigger vibes. A Nigerian-inspired finger-count game you play with your people.",
  applicationName: "After Round 1",
  // favicon.ico, icon.png and apple-icon.png in this folder are picked up automatically (built by tools/brand/icons.py).
  appleWebApp: { capable: true, title: "After Round 1", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#0a0e22",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const SPLASH_PICK = `try{document.documentElement.dataset.splash=Math.random()<0.4?"brand":"hands"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${luckiest.variable} ${lilita.variable} ${nunito.variable} ${marker.variable} h-full antialiased`}>
      <head>
        {/* Google AdSense account (site verification). The ad script itself loads only on content pages: components/AdsGate.tsx. */}
        <meta name="google-adsense-account" content="ca-pub-4167159170101513" />
        {/* Picks the loading screen before first paint: sometimes the AR1 brand lockup, otherwise the hands (components/Splash.tsx). */}
        <script dangerouslySetInnerHTML={{ __html: SPLASH_PICK }} />
      </head>
      <body className="min-h-full flex flex-col">
        <BootSplash />
        {children}
        <CookieConsent />
        <AdsGate />
        <AppBridge />
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
