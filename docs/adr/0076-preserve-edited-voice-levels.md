# ADR 0076. Preserve the chosen voice level in both finished files

Proposed 2026-12-29. Extends ADRs 0064, 0066 and 0073.

A fixed −14 LUFS target cancels a voice edit on speech alone. Skipping the
pass can make a small increase quieter than the unedited export.

Store an optional linear gain from 0 to 2 beside the music choice. Only
the server chooses the voice file and its starting gain. Returning to that
gain restores the original export path and cache inputs.

For a change, each file compares two floating point mixes that differ only
in voice gain. Keep the same music, ducking and effects within each pair.
Add the difference in integrated loudness (edited minus starting) to −14
LUFS, bounded to −70 through −5. Skip silence. If the starting mix alone
is silent, use −14 LUFS.

Constant gain limited by peaks can make a small increase quieter than
the original speech. Use the same two-pass loudnorm filter as the original
export at the adjusted target, including its measured offset, LRA 11 and
−1.5 dBTP ceiling. Request linear gain and allow FFmpeg to switch to
dynamic mode as needed. Encode at 48 kHz after this pass.

Muting turns off ducking in both mixes. This keeps the bed near its
previous unducked level instead of raising it to speech loudness.
The TikTok file makes its own comparison without music. Remotion copies
the video stream and uses the same audio pass as the burn compositor.
