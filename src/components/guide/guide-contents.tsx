"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useGuidePlace } from "./guide-place";

/** The headings of the chapter that is open, read from the page itself: the chapters keep no list of their own. */
function useHeadings(path: string) {
  const [headings, setHeadings] = useState<{ id: string; text: string }[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the headings are there only once the chapter is drawn
    setHeadings([...document.querySelectorAll<HTMLElement>(".gd-body h2[id]")].map((node) => ({ id: node.id, text: node.textContent ?? "" })));
  }, [path]);
  return headings;
}

/** Every chapter of the guide, and under the open one its headings. `onGo`: something was chosen. */
export function GuideContents({ onGo }: { onGo?: () => void }) {
  const { base, contents } = useGuidePlace();
  const path = usePathname();
  const headings = useHeadings(path);
  return (
    <nav className="gd-toc" aria-label="สารบัญคู่มือ">
      {contents.map((part) => (
        <div key={part.name}>
          <p>{part.name}</p>
          <ul>
            {part.items.map((chapter) => {
              const href = `${base}/${chapter.slug}`;
              const here = path === href;
              return (
                <li key={chapter.slug}>
                  <Link href={href} aria-current={here ? "page" : undefined} onClick={onGo}><span>{chapter.title}</span></Link>
                  {here && headings.length > 1 && (
                    <ul>{headings.map((heading) => <li key={heading.id}><a href={`#${heading.id}`} onClick={onGo}>{heading.text}</a></li>)}</ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
