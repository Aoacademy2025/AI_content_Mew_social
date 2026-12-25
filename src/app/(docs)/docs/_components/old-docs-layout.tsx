"use client";

import { useState } from "react";
import { DocsProvider } from "./docs-context";
import { DocsTopbar } from "./docs-topbar";
import { DocsSidebar } from "./docs-sidebar";

export function OldDocsLayout({ children }: { children: React.ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  return (
    <DocsProvider>
      <div className="flex h-screen flex-col" style={{ background: "var(--ui-card-bg-3)" }}>
        <DocsTopbar onMenuClick={() => setDrawerOpen((v) => !v)} />
        <div className="flex flex-1 overflow-hidden">
          <DocsSidebar open={drawerOpen} onClose={() => setDrawerOpen(false)} />
          <main className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-5 py-8 md:px-8">{children}</div>
          </main>
        </div>
      </div>
    </DocsProvider>
  );
}
