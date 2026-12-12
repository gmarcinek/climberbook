import type { ReactNode } from "react";
import { ClimberbookProvider } from "@/components/climberbook/providers/ClimberbookProvider";
import { ThemeProvider } from "@/components/climberbook/providers/ThemeProvider";

// Training routes only: the training code stays out of the other apps' bundles and dev compiles.
export default function ClimberbookLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <ClimberbookProvider>{children}</ClimberbookProvider>
    </ThemeProvider>
  );
}
