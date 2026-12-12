import type { ReactNode } from "react";
import { PlatformLanguageProvider } from "@/components/platform/PlatformLanguageProvider";

// Platform (lobby, settings) routes; /alternating-care sets up the same provider in its own layout.
export default function CareLayout({ children }: { children: ReactNode }) {
  return <PlatformLanguageProvider>{children}</PlatformLanguageProvider>;
}
