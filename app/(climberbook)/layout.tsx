import type { ReactNode } from "react";
import { ClimberbookProvider } from "@/components/climberbook/providers/ClimberbookProvider";

// Training routes only: the training code stays out of the other apps' bundles and dev compiles.
export default function ClimberbookLayout({ children }: { children: ReactNode }) {
  return <ClimberbookProvider>{children}</ClimberbookProvider>;
}
