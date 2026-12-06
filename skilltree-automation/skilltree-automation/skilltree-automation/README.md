# SkillTree — The Automation

The working automation behind the pitch page: **a YouTube channel run by 41 AI agents**, organized in 8 departments, where **nothing goes live without the human's yes**.

Every agent owns its own `agents/<dept>/<slug>.md` workflow file and reads it before it works. Change the file, the agent changes its behavior. The pipeline runs until every branch hits an approval gate, stops, and waits for you.

```
ideas → scripts → thumbnails → editing → shorts → publishing → sponsors
                        (knowledge/ is read by all 41)
```

Zero dependencies. Node >= 16. The only optional integration is an LLM.

---

## Quick start

```bash
node skilltree.js init        # writes knowledge/ + all 41 agent .md files + fresh state
node skilltree.js run         # ideas + sponsors run, gates open, pipeline stops
node skilltree.js approve     # shows the approval queue (your yes goes here)
node skilltree.js approve pick-video
node skilltree.js run         # titles + script get written, next gates open
# ... approve → run → approve → run ...
node skilltree.js dashboard   # regenerate dashboard.html from the real state
```

One-command demo (auto-approves every gate, for testing only):

```bash
npm run demo        # = init + run --auto + dashboard
```

**This repository ships with a completed demo run already inside** (`data/`, `output/`, `dashboard.html`): video `vid-001` went through all 8 human gates and is marked LIVE, 41 artifacts exist, and the agent log has the full session. Open `dashboard.html` to see it, or reset with `node skilltree.js init && node skilltree.js run`.

## The 8 human gates

| gate | opened by | meaning |
|---|---|---|
| `pick-video` | idea-scorer | pick which outline gets filmed |
| `approve-title` | title-writer | pick the title (12 candidates, top 3 shown) |
| `approve-script` | script-writer | approve the script draft |
| `record` | the pipeline | **You hit record** — approve when footage exists |
| `approve-shorts` | clip-cutter | approve the 10-short batch |
| `approve-upload` | upload-scheduler | the final publish gate — nothing goes live without it |
| `approve-comments` | comment-replier | approve drafted replies (trolls flagged, never answered) |
| `approve-sponsor` | pitch-writer | every deal is your yes; drafts never send themselves |

Commands: `node skilltree.js approve` (list queue) · `approve <type>` (pass one gate) · `approve all` · `run --auto` (bypasses gates — testing only).

## The 41 agents

| department | agents | # |
|---|---|---|
| Ideas | outline-finder, trend-finder, comment-miner, competitor-watcher, gap-finder, idea-scorer | 6 |
| Scripts | title-writer, script-writer, hook-writer, story-editor, fact-checker, retention-editor, caption-maker | 7 |
| Thumbnails | thumbnail-maker, text-checker, frame-picker, paginator, ab-tester | 5 |
| Editing | rough-cutter, pause-cutter, b-roll-finder, music-picker, sound-balancer, caption-syncer | 6 |
| Shorts | clip-finder, clip-cutter, hook-trimmer, vertical-reframer, trend-sniffer | 5 |
| Publishing | description-writer, chapters-writer, end-screen-setter, export-checker, upload-scheduler, comment-replier, cross-poster | 7 |
| Sponsors | brand-finder, pitch-writer, contract-reader, deal-tracker, invoice-chaser | 5 |
| **Total** | | **41** |

`knowledge/` (your-voice, best-titles, brand-look, sponsor-rules) is read by every agent. Edit those files and the whole channel changes its behavior.

## AI mode

Agents marked creative (outline-finder, title-writer, script-writer, hook-writer, thumbnail-maker, description-writer, pitch-writer, clip-finder, comment-replier) call an LLM when the **`z-ai` CLI** is on your `PATH`:

- prompt = the agent's own `.md` workflow file + the knowledge files + upstream artifacts
- every call is capped (`--max-llm N`, default 14 per run)
- any failure falls back to the deterministic simulator automatically and the log says which path ran (`llm` vs `sim`)

No CLI, no API key, no problem: **everything works offline** — all 41 agents have deterministic, topic-aware generators. `--no-llm` forces that mode.

## Commands

```
node skilltree.js init       write knowledge/ + 41 agent .md files + fresh state (backs up old state)
node skilltree.js agents     print the roster
node skilltree.js run        run the pipeline until every branch hits a gate
     --auto                  auto-approve every gate (demo/testing)
     --no-llm                force simulation
     --max-llm N             cap LLM calls per run (default 14)
node skilltree.js approve    list the queue / approve <type|all>
node skilltree.js status     artifacts, videos, counters, waiting gates
node skilltree.js log [n]    last n agent log entries
node skilltree.js dashboard  regenerate dashboard.html from real state
```

## Files

```
skilltree.js             the engine: roster, pipeline graph, gates, LLM adapter, simulators
dashboard-template.html  the page shell; `dashboard` injects real state into it
dashboard.html           generated — open in any browser (also copied one level up)
agents/<dept>/<slug>.md  41 workflow files — the heart of the system, edit freely
knowledge/*.md           4 shared files read by every agent
data/state.json          the whole state: videos, artifacts, tasks, counters, log
data/agent-log.jsonl     append-only agent log
output/channel/*.md      channel-level artifacts (outlines, trends, pitch, ...)
output/<video>/*.md      per-video artifacts (titles, script, srt, upload-plan, ...)
```

`state.json` shape: `{ version, runs, settings, counters, channel:{artifacts,done}, videos:[{id,topic,status,artifacts,done}], tasks:[{id,type,status,label,detail,recommendation}], log }`.

## Dashboard

`node skilltree.js dashboard` hydrates `dashboard-template.html` with the real state: live stats (count-up), the real approval queue with copyable commands, the real agent log, and all 41 workflow files readable in the modal. The tree, spotlight and layout come from the original SkillTree page design.

## Connecting real services

The engine stops at well-defined boundaries so real integrations can be added without touching the pipeline:

- **YouTube upload** — `upload-scheduler` writes `output/<video>/upload-plan.md`; replace that agent's `runAgent` step with a YouTube Data API call (the gate stays: the API call only fires after `approve-upload`).
- **Real footage** — `record` gate assumes a camera card; point `rough-cutter` at your ingest folder and feed `pause-cutter` an FFmpeg silence-detect pass.
- **Real comments** — `comment-replier` currently drafts from the log; wire the fetch of live comments into the same agent and keep the `approve-comments` gate.
- **Payments** — `invoice-chaser` emits reminders; connect Stripe invoices behind the same output file contract.

Every artifact is a Markdown file with a stable name — integrations are file-in/file-out.

## Honest limitations

- The demo run in `data/` was produced inside a sandbox: LLM artifacts are real AI output; `sim` artifacts are deterministic templates. Both are drafts — the human gate exists precisely because drafts are drafts.
- The `z-ai chat` call needs network access; without it the pipeline runs fully offline.
- Publishing never actually touches YouTube until you wire the integration above — by design.
