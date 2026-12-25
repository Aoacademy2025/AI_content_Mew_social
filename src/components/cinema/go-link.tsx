import Link from "next/link";
import type { ComponentProps } from "react";
import "@/components/create/kit.css";
import "./cinema.css";

/** The main button of the kit as a link. `GoButton` measures itself in the browser; this one is whole in the server's HTML. */
export function GoLink({ className, children, ...rest }: ComponentProps<typeof Link>) {
  return (
    <Link className={className ? `pk-go cn-go ${className}` : "pk-go cn-go"} {...rest}>
      <i className="un" aria-hidden="true" />
      <i className="fc" aria-hidden="true" />
      <span>{children}<i className="pk-lamp" /></span>
    </Link>
  );
}
