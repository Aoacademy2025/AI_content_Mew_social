"use client";

/** For signed-in people: the page of the look they chose. The old look downloads nothing of the new one. */
import { lazy, Suspense, type ComponentProps } from "react";
import { useStudioLook } from "@/lib/use-studio-look";
import { StyleCommunityDetailClient } from "./StyleCommunityDetailClient";
import { StyleCommunityHubClient } from "./StyleCommunityHubClient";
import { StyleShowcase } from "./StyleShowcase";

const StylesPage = lazy(() => import("./paper/styles-page"));
const StylePage = lazy(() => import("./paper/style-page"));
const ShowcasePage = lazy(() => import("./paper/showcase-page"));

const blank = <div className="ve-no-padding pk pk-blank" />;

export function StylesSwitch(props: ComponentProps<typeof StyleCommunityHubClient>) {
  if (useStudioLook() !== "poster") return <StyleCommunityHubClient {...props} />;
  return <Suspense fallback={blank}><StylesPage {...props} /></Suspense>;
}

export function StyleSwitch(props: ComponentProps<typeof StyleCommunityDetailClient>) {
  if (useStudioLook() !== "poster") return <StyleCommunityDetailClient {...props} />;
  return <Suspense fallback={blank}><StylePage {...props} /></Suspense>;
}

export function ShowcaseSwitch(props: ComponentProps<typeof StyleShowcase>) {
  if (useStudioLook() !== "poster") return <StyleShowcase {...props} />;
  return <Suspense fallback={blank}><ShowcasePage {...props} /></Suspense>;
}
