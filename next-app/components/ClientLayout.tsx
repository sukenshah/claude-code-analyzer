"use client";

import { useState, useCallback } from "react";
import { AppShell } from "./ui/AppShell";
import { ConfigBanner } from "./ConfigBanner";

export function ClientLayout({ children }: { children: React.ReactNode }) {
  const [configuredAt, setConfiguredAt] = useState(0);
  const handleConfigured = useCallback(() => setConfiguredAt(Date.now()), []);

  return (
    <AppShell banner={<ConfigBanner key={configuredAt} onConfigured={handleConfigured} />}>
      {children}
    </AppShell>
  );
}
