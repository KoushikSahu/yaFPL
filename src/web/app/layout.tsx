import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { Telemetry } from "@/components/Telemetry";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["400", "500", "600"] });
const grotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], weight: ["500", "600", "700"] });

export const metadata: Metadata = {
  title: { default: "yaFPL", template: "%s · yaFPL" },
  description: "Fantasy Premier League expected-points tools",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const appInsightsConnectionString = process.env.APPINSIGHTS_CONNECTION_STRING?.trim() || undefined;
  return (
    <html lang="en" className={`${inter.variable} ${grotesk.variable}`}>
      <body>
        <Telemetry connectionString={appInsightsConnectionString} />
        {children}
      </body>
    </html>
  );
}
