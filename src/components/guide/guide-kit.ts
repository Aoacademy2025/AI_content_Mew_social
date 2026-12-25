"use client";

import { createContext, useContext, type ComponentType, type ReactNode } from "react";

/** The parts a chapter is written with. The words stay in the chapter files, both looks read the same ones. */
export interface GuideKit {
  Section: ComponentType<{ title: string; icon?: ReactNode; children: ReactNode }>;
  DocScreenshot: ComponentType<{ src: string; alt: string; caption?: string; highlights?: string[] }>;
  QuickGrid: ComponentType<{ children: ReactNode }>;
  FeatureCard: ComponentType<{ badge?: string; title: string; children: ReactNode }>;
  Step: ComponentType<{ num: number | string; title: string; children: ReactNode }>;
  PipelineRow: ComponentType<{ num: number; name: string; desc: string }>;
  ApiRow: ComponentType<{ name: string; required?: boolean; desc: string; link?: string; linkLabel?: string }>;
  Callout: ComponentType<{ kind?: "warn" | "info" | "tip"; children: ReactNode }>;
  KeyLink: ComponentType<{ children: ReactNode }>;
  Tips: ComponentType<{ children: ReactNode }>;
  Tip: ComponentType<{ children: ReactNode }>;
  CopyPromptCard: ComponentType<{ badge: string; title: string; prompt: string }>;
}

const Kit = createContext<GuideKit | null>(null);
export const GuideKitProvider = Kit.Provider;

/** The new parts inside the new guide, null in the old one: then a part draws itself as it always did. */
export function useGuideKit(): GuideKit | null {
  return useContext(Kit);
}
