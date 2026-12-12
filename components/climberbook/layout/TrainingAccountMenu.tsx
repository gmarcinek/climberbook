"use client";

import { LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import { EmotButton } from "@/components/climberbook/common/Button";

export function TrainingAccountMenu() {
  return (
    <EmotButton
      variant="secondary"
      aria-label="Wyloguj"
      title="Wyloguj"
      onClick={() => void signOut({ callbackUrl: "/login" })}
    >
      <LogOut size={18} aria-hidden />
    </EmotButton>
  );
}
