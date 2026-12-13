import { FRAME_BYTES, FRAME_HEIGHT, FRAME_WIDTH, frameStyle, type ReadFrames } from "./motion-frames";

// Off-screen decoder: never seek or pause the creator's actual player.
export function browserFrameReader(signal: AbortSignal): ReadFrames {
  return async (src, times, contain) => {
    if (signal.aborted) return null;
    const url = new URL(src, location.href);
    if (
      url.origin !== location.origin ||
      !/^\/(?:api\/)?(?:stocks|renders)\/[\w.-]+\.(?:mp4|webm|mov|png|jpe?g|webp)$/i.test(url.pathname)
    )
      return null;
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_WIDTH;
    canvas.height = FRAME_HEIGHT;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const isImage = /\.(png|jpe?g|webp)$/i.test(url.pathname);
    const media = isImage ? new Image() : document.createElement("video");
    const video = media instanceof HTMLVideoElement ? media : null;
    if (video) {
      video.muted = true;
      video.playsInline = true;
    }
    ctx.imageSmoothingQuality = "high";
    const bytes = new Uint8Array(FRAME_BYTES * (isImage ? 1 : times.length));
    return new Promise<ReturnType<typeof frameStyle>>((resolve) => {
      let index = 0;
      const timer = window.setTimeout(cancel, 2000);
      function finish(result: ReturnType<typeof frameStyle>) {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        media.onerror = media.onload = null;
        if (video) video.onseeked = video.onloadedmetadata = null;
        media.removeAttribute("src");
        video?.load();
        resolve(result);
      }
      function cancel() {
        finish(null);
      }
      function capture() {
        try {
          const width = video?.videoWidth ?? media.width,
            height = video?.videoHeight ?? media.height;
          const w = contain ? width : Math.min(width, (height * 9) / 16);
          const h = contain ? height : Math.min(height, (width * 16) / 9);
          ctx!.drawImage(media, (width - w) / 2, (height - h) / 2, w, h, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);
          const pixels = ctx!.getImageData(0, 0, FRAME_WIDTH, FRAME_HEIGHT).data;
          for (let i = 0, j = index * FRAME_BYTES; i < pixels.length; i += 4) {
            bytes[j++] = pixels[i];
            bytes[j++] = pixels[i + 1];
            bytes[j++] = pixels[i + 2];
          }
          index++;
          if (video && index < times.length) video.currentTime = times[index];
          else finish(frameStyle(bytes));
        } catch {
          cancel();
        }
      }
      signal.addEventListener("abort", cancel, { once: true });
      media.onerror = cancel;
      if (video) {
        video.onloadedmetadata = () => {
          video.currentTime = times[0];
        };
        video.onseeked = capture;
      } else media.onload = capture;
      media.src = url.href;
    });
  };
}
