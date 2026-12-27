import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Escalation Desk",
  description: "Review what the agent found and decide what is written to Salesforce.",
  robots: { index: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
