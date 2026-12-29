import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Argus — Research, with sources.",
    template: "%s · Argus",
  },
  description:
    "Argus is an AI research assistant that decides when to search the web, cites its sources, and writes structured research reports on demand.",
  applicationName: "Argus",
  keywords: [
    "AI research assistant",
    "web search",
    "citations",
    "Gemini",
    "Tavily",
    "LangChain",
  ],
};

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="h-full bg-background font-sans text-foreground">
        {children}
        <Toaster
          position="bottom-right"
          theme="dark"
          toastOptions={{ className: "font-sans" }}
        />
      </body>
    </html>
  );
}
