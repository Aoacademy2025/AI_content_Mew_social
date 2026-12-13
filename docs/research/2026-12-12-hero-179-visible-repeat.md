# HERO-179 · Visible repetition in final exports

**Recommendation** Keep this check offline. A stable center can be intentional. Source overlap and visual repetition disagreed in both directions, and pixels did not identify who chose the shot.

## Scope and method

Run `npx tsx scripts/verify-hero-179-visible-repeat.ts` with FFmpeg, libx264 and drawtext. The harness creates synthetic MP4s in memory. It has no production connection or media input.

Match each distinct BURN to one RENDER by owner and video ID. When the BURN has no video ID, use the parent export job's input sourceJobId against the RENDER parentJobId, still requiring the same owner. Skip missing or ambiguous matches. Count each successful second export separately, even if it used the same preview. The script uses synthetic numeric keys for all joins.

Of 13 input rows, one duplicated a BURN ID. Three distinct exports had no match (foreign owner, missing source, absent keys) and one had two matches. Eight matched exports came from seven source previews and five creators. One of those exports reused an already counted preview.

## Manually labelled fixture results

I compared a frame from each of four one-second shots with the existing daily audit and the decoded MP4 check. Every row below represents one source preview. The first row includes two separate exports.

| Picture | Assignment evidence | Exports | Daily asset overlap | Stable center |
| --- | --- | ---: | --- | --- |
| Same offset, same image | Automatic | 2 | Yes | Yes |
| Moving, disjoint slices | Automatic | 1 | No | No |
| Different crops of one still | Manual | 1 | Yes | No |
| Deliberate fixed backdrop | Manual, locked | 1 | Yes | Yes |
| Fixed picture, changing lower captions | Unknown | 1 | Yes | Yes |
| Distinct shots | Unknown | 1 | No | No |
| Same picture under different names | Automatic, locked | 1 | No | Yes |

| Origin | Creators | Exports | Creators with stable center | Stable exports | Asset flags | Possible suggestions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Automatic | 2 | 4 | 2 | 3 | 2 | 2 |
| Explicit | 1 | 2 | 1 | 1 | 2 | 0 |
| Unknown | 2 | 2 | 1 | 1 | 1 | 0 |

Both checks flagged five of eight exports. Only four were flagged by both. A crop changed the visible picture despite reusing the source, while multiple names hid a fixed image from the asset check. The two potentially eligible exports belong to **one creator and one preview**.

These are controlled examples. The earlier observation of 17 single-source exports in 113, all from one account, gives no estimate of unwanted repetition. Assignment for those exports remains unknown.

## Candidate threshold and limits

For review of at least four active non-motion windows, decode two grayscale frames per second at 90 × 160. Compare rows 30–109 to the first sample. Mark the center stable when at least 90% of later samples have mean absolute difference at most 3 on a 0–255 scale. Require at least eight samples. All seven comparisons must pass on a four-second fixture. These cutoffs are proposals based on synthetic examples.

Motion near the edges, equal-luminance color changes and a small moving face can look static under this rule. Captions crossing the center, compression noise, a first-frame fade or a camera flash can hide genuine repetition. A locked channel backdrop and an accidental repeat can look identical. Do not infer provenance from filenames, provider, offset or appearance.

Only consider an optional “ลองเปลี่ยนช็อตนี้” action if assignment history confirms an automatic, unlocked pick. Suppress it for manual, locked, mixed or unknown selections. Show the existing shot alongside alternatives and preserve it until the creator chooses a replacement. No UI or replacement is enabled here. Discard this analysis if provenance cannot be verified or controls fail in further validation.
