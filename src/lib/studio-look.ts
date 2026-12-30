/**
 * Which frame (menu, colours, logo) a signed-in person sees while the redesign
 * is being built. See docs/ops/studio-new-look.md.
 *
 * The server decides who MAY see the new look; the browser remembers that answer
 * so the next page load does not start with the old frame, and remembers when a
 * person chose to go back. The look never decides access to anything.
 */
export type StudioLook = "classic" | "poster";

export const LOOK_AVAILABLE_KEY = "studio-look-available";
export const LOOK_PREFERENCE_KEY = "studio-look-preference";
/** STUDIO_NEW_EDITOR, as an account last answered in this browser: "1" or "0". Missing: none has been asked yet. */
export const NEW_EDITOR_KEY = "studio-new-editor-available";

/** Existing team access stays available when admitting a signup cohort. Unknown modes stay off. */
export function isNewLookAvailable(switchValue: string | undefined, isPicked: boolean, inCohort = false): boolean {
  switch (switchValue?.trim()) {
    case "team": return isPicked;
    case "signups": return isPicked || inCohort;
    case "customers": return true;
    default: return false;
  }
}

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readStudioLook(storage: ReadableStorage | null): StudioLook {
  if (!storage || storage.getItem(LOOK_AVAILABLE_KEY) !== "1") return "classic";
  return storage.getItem(LOOK_PREFERENCE_KEY) === "classic" ? "classic" : "poster";
}

/** The choice to stay on the old look survives the switch being off for a while. */
export function rememberLookAvailable(storage: WritableStorage | null, available: boolean) {
  if (!storage) return;
  if (available) storage.setItem(LOOK_AVAILABLE_KEY, "1");
  else storage.removeItem(LOOK_AVAILABLE_KEY);
}

export function rememberLookPreference(storage: WritableStorage | null, look: StudioLook) {
  if (!storage) return;
  if (look === "classic") storage.setItem(LOOK_PREFERENCE_KEY, "classic");
  else storage.removeItem(LOOK_PREFERENCE_KEY);
}

/** Admin pages are not part of the redesign and keep the old frame. */
export function lookForPath(look: StudioLook, pathname: string): StudioLook {
  return pathname === "/admin" || pathname.startsWith("/admin/") ? "classic" : look;
}

/** One source for the functions below and for the script before the first paint. */
const CREAM_PAGES = "(videos|styles|templates|my-templates|brands|settings|updates|hero-script|pricing)(/|$)|mcp/confirm/|clip/[^/]+/edit$";
const REDRAWN_PATTERN = `^/(dashboard$|making/|clip/|mcp$|${CREAM_PAGES})`;
const CREAM_PATTERN = `^/(${CREAM_PAGES})`;

/** Pages that are redrawn as a whole. In the new look their bar has no row under it, no strips and no upgrade ask,
 *  and it stands on the page's own ground. Not redrawn: the editor, the admin pages and the team's AI Studio. */
export function isRedrawnPage(pathname: string): boolean {
  return new RegExp(REDRAWN_PATTERN).test(pathname);
}

/** The redrawn pages whose ground is cream, not red: the ones where people read and work. */
export function isCreamPage(pathname: string): boolean {
  return new RegExp(CREAM_PATTERN).test(pathname);
}

/** Runs before the first paint: the page HTML is the same for everyone and carries
 *  the old frame, so hide that frame for a person who is about to get the new one.
 *  "redrawn": the page in it is the old one as well (see `isRedrawnPage`); "cream": see `isCreamPage`.
 *  "editor held": this editor's address may lead to the clip's own page, so nothing of the editor is shown
 *  until `EditorGate` has asked. The same addresses as `gatedProject` there. With `detail=1` the clip may open in the
 *  new detailed editor, so `EditorEntry` holds it as well: not for who is known here not to have that editor. */
export const LOOK_BEFORE_PAINT_SCRIPT = `try{var s=localStorage;if(s.getItem("${LOOK_AVAILABLE_KEY}")==="1"&&s.getItem("${LOOK_PREFERENCE_KEY}")!=="classic"&&!/^\\/admin(\\/|$)/.test(location.pathname)){var p=location.pathname,d=document.documentElement;d.setAttribute("data-look-pending","poster"+(new RegExp(${JSON.stringify(REDRAWN_PATTERN)}).test(p)?" redrawn":"")+(new RegExp(${JSON.stringify(CREAM_PATTERN)}).test(p)?" cream":""));if(p==="/video-editor"){var q=new URLSearchParams(location.search);if(q.get("projectId")&&(q.get("detail")!=="1"||s.getItem("${NEW_EDITOR_KEY}")!=="0"))d.setAttribute("data-editor-held","")}}}catch(e){}`;
