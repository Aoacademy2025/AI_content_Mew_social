import { useEffect } from "react";

/** What the title of the tab says as long as `words` is there. Moving between pages writes its own title: ours goes back over it. */
export function useTabTitle(words: string | null) {
  useEffect(() => {
    if (!words) return;
    const wanted = `${words} | HERO AI Creator Studio`;
    let before = document.title;
    const put = () => {
      if (document.title === wanted) return;
      before = document.title;
      document.title = wanted;
    };
    put();
    const head = new MutationObserver(put);
    head.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      head.disconnect();
      if (document.title === wanted) document.title = before;
    };
  }, [words]);
}
