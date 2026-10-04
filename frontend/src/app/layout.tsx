import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const luckiest = localFont({ src: "./fonts/luckiest-guy.woff2", variable: "--font-luckiest", display: "swap" });
const lilita = localFont({ src: "./fonts/lilita-one.woff2", variable: "--font-lilita", display: "swap" });
const nunito = localFont({ src: "./fonts/nunito.woff2", variable: "--font-nunito", weight: "500 900", display: "swap" });
const marker = localFont({ src: "./fonts/permanent-marker.woff2", variable: "--font-marker", display: "swap" });

export const metadata: Metadata = {
  title: "After Round 1",
  description: "Same games. Bigger vibes. A Nigerian-inspired finger-count game you play with your people.",
  applicationName: "After Round 1",
  icons: { icon: "/assets/hands/hand-5.webp" },
};

export const viewport: Viewport = {
  themeColor: "#0a0e22",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${luckiest.variable} ${lilita.variable} ${nunito.variable} ${marker.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
