import type { Metadata } from "next";
import { SiteChrome } from "@/components/site/SiteChrome";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://www.kingmotorsistanbul.com"),
  title: "KING MOTORS | İstanbul İstoç Araç Alım Satım",
  description: "KING MOTORS, İstanbul İstoç'ta araç alım, satış ve online değerleme hizmeti sunar.",
  openGraph: {
    title: "KING MOTORS | İstanbul İstoç Araç Alım Satım",
    description: "KING MOTORS, İstanbul İstoç'ta araç alım, satış ve online değerleme hizmeti sunar.",
    url: "https://www.kingmotorsistanbul.com",
    siteName: "KING MOTORS",
    locale: "tr_TR",
    type: "website"
  },
  twitter: {
    card: "summary",
    title: "KING MOTORS | İstanbul İstoç Araç Alım Satım",
    description: "KING MOTORS, İstanbul İstoç'ta araç alım, satış ve online değerleme hizmeti sunar."
  },
  icons: {
    icon: [
      { url: "/images/king-motors-emblem-black.png", media: "(prefers-color-scheme: light)" },
      { url: "/images/king-motors-emblem-white.png", media: "(prefers-color-scheme: dark)" }
    ],
    apple: "/images/king-motors-emblem-black.png"
  }
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="tr" data-scroll-behavior="smooth">
      <body>
        <SiteChrome>{children}</SiteChrome>
      </body>
    </html>
  );
}
