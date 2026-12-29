# ADR 0076. Preserve the chosen voice level in both finished files

Proposed 2026-12-29. Extends ADRs 0064, 0066 and 0073.

A voice-only clip normalized to a fixed loudness sounds much the same at
half and twice the gain. Applying gain after encoding can also clip a loud
recording. An editor needs the same choice to survive export with music and
export for adding a sound in TikTok.

Store an optional linear gain from 0 to 2 beside the music choice. Only the
server chooses the voice source. Only an explicit choice sets
`audioMix.voiceEdited`. Leave this marker out of old mixes, even though
they already contain a voice gain from the preview.

For that choice, both picture engines use the burn compositor's floating
point audio mix. Scale the mix together if its peak exceeds 0.85 before
writing PCM. The music-free companion keeps its own source selection and
uses a 0.85 limiter without make-up gain. Skip final loudness normalization
for these two outputs. A protected peak can reduce the effective gain.

This costs a stream copy on Remotion exports with an edited voice. Old
exports retain their audio path, loudness pass and cache inputs.
