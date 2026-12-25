"use client";

/** 6: the question mark listens: it looks at the question you point at and hops when you ask. */
import Link from "next/link";
import { useEffect, useRef } from "react";
import { ASK } from "./drawings";
import { questions, type HomeData, type Question } from "./home-words";
import { Icon, Inline, Title } from "./parts";
import { useSeen, useWide } from "./use-home";

export function Questions({ managed, trialMinutes }: Pick<HomeData, "managed" | "trialMinutes">) {
  const section = useRef<HTMLElement>(null);
  const seen = useSeen(section);
  const wide = useWide();
  const { first, more } = questions({ managed, minutes: trialMinutes });

  const look = (at: Element | null) => {
    const dot = section.current?.querySelector(".hm-dot");
    const pupils = section.current?.querySelector<SVGElement>(".hm-pu");
    if (!at || !dot || !pupils) return;
    const eye = dot.getBoundingClientRect();
    const to = at.getBoundingClientRect();
    const x = to.left - eye.left - eye.width / 2 + (wide ? 120 : 0);
    const y = to.top + 20 - eye.top - eye.height / 2;
    const far = Math.hypot(x, y) || 1;
    pupils.style.transform = `translate(${(x / far * 9 - 2).toFixed(1)}px,${(y / far * 12 - 2).toFixed(1)}px)`;
  };
  useEffect(() => {
    if (seen) look(section.current?.querySelector("details[open]") ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it comes into sight
  }, [seen]);
  const asked = (question: HTMLDetailsElement) => {
    if (!question.open) return;
    look(question);
    const dot = section.current?.querySelector(".hm-dot");
    dot?.classList.remove("hm-hop");
    dot?.getBoundingClientRect();
    dot?.classList.add("hm-hop");
  };
  const ask = ({ q, a, steps, link }: Question, open: boolean, name: string) => (
    <details key={q} name={name} open={open} onPointerEnter={(event) => look(event.currentTarget)} onToggle={(event) => { event.stopPropagation(); asked(event.currentTarget); }}>
      <summary>{q}<Icon name="plus" /></summary>
      <div className="hm-a">
        <p>{a}</p>
        {steps && <ol>{steps.map((step) => <li key={step}>{step}</li>)}</ol>}
        {link && <Link className="pk-lk" href={link.href} prefetch={false}>{link.label}</Link>}
      </div>
    </details>
  );
  return (
    <section ref={section} id="faq" className="hm-ss hm-s6">
      <div className="hm-bg" />
      <div className="hm-bx">
        <Title className="red" text="ถามได้เลย" rows={["ถามได้เลย"]} />
        <Inline className="hm-ask" box="-24 -44 590 936" svg={ASK} />
        <div className="hm-qs">
          {first.map((each, i) => ask(each, i === 0, "home-question"))}
          <details className="hm-others">
            <summary>คำถามอื่นและการสั่งจากแชท<Icon name="plus" /></summary>
            <div>{more.map((each) => ask(each, false, "home-more-question"))}</div>
          </details>
        </div>
      </div>
    </section>
  );
}
