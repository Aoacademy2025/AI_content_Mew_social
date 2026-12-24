/** "แชร์หรือเก็บลงรูปภาพ": the share sheet of a phone, the only way from a page into its picture library. */

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Whether this browser takes a clip at all. Asked before the file is loaded, so a browser that cannot loads nothing. */
export function browserCanShare(browser: Navigator = navigator, file = new File([""], "clip.mp4", { type: "video/mp4" })): boolean {
  try {
    return typeof browser.share === "function" && browser.canShare?.({ files: [file] }) === true;
  } catch {
    return false;
  }
}

/** The file as the share sheet takes it. Null when it did not load, or when this browser does not take this one. */
export async function fetchForSharing(
  url: string, name: string, signal: AbortSignal, fetcher: Fetcher = fetch, browser: Navigator = navigator,
): Promise<File | null> {
  try {
    const response = await fetcher(url, { signal });
    // A signed-out person or a file that is gone may be answered with a page.
    if (!response.ok || /^(text|application\/json)/.test(response.headers.get("Content-Type") ?? "")) return null;
    const clip = await response.blob();
    const file = new File([clip], name, { type: "video/mp4" });
    return clip.size > 0 && browserCanShare(browser, file) ? file : null;
  } catch {
    return null;
  }
}

/** `closed`: the person closed the sheet without choosing. It opens only straight out of a press. */
export async function shareFile(file: File, browser: Navigator = navigator): Promise<"done" | "closed" | "broken"> {
  try {
    await browser.share({ files: [file] });
    return "done";
  } catch (error) {
    return (error as { name?: string } | null)?.name === "AbortError" ? "closed" : "broken";
  }
}
