import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Race Predictor | Night Ops",
  description: "Approved coaching, training plans, activities, and race prediction insights",
  icons: {
    icon: [{ url: "/racepredictor-navy-192.png", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#151c29",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" style={{ backgroundColor: "#151c29", colorScheme: "dark" }}>
      <body>{children}</body>
    </html>
  );
}
