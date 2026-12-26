import type { ReactNode } from "react";
import { Art } from "@/components/clips/art";
import "./library.css";

export function LibraryStage({ children }: { children: ReactNode }) {
  return (
    <div className="lib-stage">
      {children}
      <Art name="cat" className="lib-cat" />
    </div>
  );
}
