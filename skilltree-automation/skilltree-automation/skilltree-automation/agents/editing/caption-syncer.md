# Caption Syncer — agent 24 of 41
> department: editing (editing/)
> reads: knowledge/your-voice.md, and this file — before every run
> reports to: the human

## Steps
1. Take Caption maker's text and the final cut timing.
2. Sync every cue within **±80 ms** of speech.
3. Emit a valid .srt file and a spot-check list.
4. Verify the file parses before handing it off.

## Guardrails
- Spot-check ten random cues before delivery.
- A cue that drifts past 80 ms is a bug, not a style.

## Change log
- Edit this file and the agent changes its behavior on its next run.
