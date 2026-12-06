#!/usr/bin/env node
'use strict';
/*
 * SkillTree — the automation that runs the YouTube channel with 41 AI agents.
 *
 * Departments: ideas → scripts → thumbnails → editing → shorts → publishing → sponsors
 *              (+ knowledge/, read by every agent)
 *
 * Every agent owns its own agents/<dept>/<slug>.md workflow file and reads it before
 * it works. Creative agents call an LLM (z-ai chat CLI) when available; every other
 * step is deterministic. NOTHING GOES LIVE WITHOUT A HUMAN YES — the pipeline stops
 * at 8 approval gates and waits for `node skilltree.js approve ...`.
 *
 * Zero dependencies. Node >= 16.
 *
 * Commands:
 *   init                  write knowledge/ + all 41 agent .md files + fresh state
 *   agents                list the 41-agent roster
 *   run [--auto] [--no-llm] [--max-llm N]
 *                         run the pipeline until every branch hits a gate
 *   approve [type|all]    pass a human gate (try `approve` alone to see the queue)
 *   status                what exists, what is done, what waits on you
 *   log [n]               last n agent log entries
 *   dashboard             regenerate dashboard.html from real state
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const ROOT = __dirname;
const DIR = {
  agents: p(ROOT, 'agents'),
  knowledge: p(ROOT, 'knowledge'),
  data: p(ROOT, 'data'),
  output: p(ROOT, 'output'),
  template: p(ROOT, 'dashboard-template.html'),
  dashboard: p(ROOT, 'dashboard.html'),
  state: p(ROOT, 'data', 'state.json'),
  log: p(ROOT, 'data', 'agent-log.jsonl'),
};
function p(...a) { return path.join(...a); }

/* ================= small helpers ================= */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function hhmm(ts) {
  const d = ts ? new Date(ts) : new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); }
function readText(f) { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return null; } }
function writeText(f, s) { ensureDir(path.dirname(f)); fs.writeFileSync(f, s); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ================= departments ================= */
const DEPTS = {
  ideas:       { n: '01', name: 'Ideas',      hex: '#5aa2ff' },
  scripts:     { n: '02', name: 'Scripts',    hex: '#f0883e' },
  thumbnails:  { n: '03', name: 'Thumbnails', hex: '#b18aff' },
  editing:     { n: '04', name: 'Editing',    hex: '#37d9a0' },
  shorts:      { n: '05', name: 'Shorts',     hex: '#f66f6f' },
  publishing:  { n: '06', name: 'Publishing', hex: '#e8c542' },
  sponsors:    { n: '07', name: 'Sponsors',   hex: '#fb7185' },
};
const DEPT_ORDER = ['ideas', 'scripts', 'thumbnails', 'editing', 'shorts', 'publishing', 'sponsors'];

/* ================= knowledge (read by all 41) ================= */
const KNOWLEDGE = {
  'your-voice.md': `# Your voice
First person. Curious, honest, a little obsessive about numbers.
Short sentences. Concrete details over adjectives. Admit what did not work.
Every video makes one promise in the title and pays it off before minute two.
Signature sign-off: "Break something, tell me what happened."

# Sentences rules
- Sentences under 17 words.
- One pattern interrupt every 90 seconds.
- Numbers beat adjectives. Show the spreadsheet.`,
  'best-titles.md': `# Best titles so far
Patterns that win on this channel (from the last 100 uploads):
- First-person experiment: "I let 41 AI agents run my channel for 30 days"
- Curiosity gap with a number: "The 4 lines of config that doubled watch time"
- Cost/truth reveal: "What automating everything actually cost me"
- Under 60 characters. No clickbait the video cannot pay off.
- The thumbnail and the title must not repeat the same words.`,
  'brand-look.md': `# Brand look
- Palette: dark navy background, amber accent, off-white type.
- Thumbnail: one face with a real emotion, one object, <= 4 words of text.
- Type: geometric sans, weight 800, tight tracking.
- Never: red arrows, shocked-face collages, more than two colors.`,
  'sponsor-rules.md': `# Sponsor rules
- Hard no: gambling, crypto speculation, payday loans, supplements.
- Minimum integration: 60 seconds, scripted by the human.
- CPM floor: $25 for pre-roll mentions, $18 for dedicated segments.
- The audience gets told it is an ad, in the first sentence.
- Every deal is the human's yes. No exceptions.`,
};

/* ================= the 41 agents =================
 * Each agent: slug, dept, output artifact, requirements, optional human gate.
 * `steps` become the agent's own agents/<dept>/<slug>.md workflow file.
 * `llm: true` → the agent calls the LLM when the z-ai CLI is available.
 */
const ROSTER = [
  /* ---------- IDEAS (6) ---------- */
  {
    slug: 'outline-finder', dept: 'ideas', out: 'outlines', scope: 'channel', llm: true,
    reads: ['knowledge/your-voice.md'], counter: ['outlinesFound', 5],
    steps: [
      'Read **knowledge/your-voice.md**, the trend list and the audience questions.',
      'Produce **5 video outlines**: working title, one-line promise, three beats each.',
      'Every outline must be filmable by one human in one day.',
      'Hand the list to Idea scorer. Never contact the human directly.',
    ],
    guards: ['No outline may promise something the channel cannot film.', 'One day of filming per outline, maximum.'],
  },
  {
    slug: 'trend-finder', dept: 'ideas', out: 'trends', scope: 'channel',
    reads: ['knowledge/your-voice.md'], counter: ['trendsLogged', 6],
    steps: [
      'Scan formats that rose in the last 30 days in this niche.',
      'Log **6 rising formats** with one line of evidence each.',
      'Mark shelf life: weeks, months, or already dying.',
      'Flag anything the channel already covered.',
    ],
    guards: ['No format chasing without evidence.', 'Skip anything with less than two weeks of shelf life left.'],
  },
  {
    slug: 'comment-miner', dept: 'ideas', out: 'questions', scope: 'channel',
    reads: ['knowledge/your-voice.md'], counter: ['themesFound', 8],
    steps: [
      'Pull every question from the last 500 comments.',
      'Cluster them into **8 themes**, biggest first.',
      'Flag the 3 themes with real video potential.',
      'Quote the comments verbatim — no paraphrasing.',
    ],
    guards: ['Never invent quotes.', 'Ignore spam and giveaways.'],
  },
  {
    slug: 'competitor-watcher', dept: 'ideas', out: 'competitors', scope: 'channel',
    reads: ['knowledge/your-voice.md'], counter: ['channelsTracked', 12],
    steps: [
      'Track the 12 channels in the niche sheet.',
      'List what outperformed their median in the last 14 days.',
      'Note the format, not just the topic.',
      'Mark formats the channel should actively avoid.',
    ],
    guards: ['Watch formats, never copy topics.', 'Report flops too. No hiding.'],
  },
  {
    slug: 'gap-finder', dept: 'ideas', out: 'gaps', scope: 'channel',
    reads: ['knowledge/your-voice.md'], counter: ['gapsFound', 4],
    steps: [
      'Cross the topic matrix with the format matrix.',
      'Find **4 gaps** where demand beats supply.',
      'Score each gap: demand evidence vs. effort to film.',
      'Send the four to Idea scorer with the evidence attached.',
    ],
    guards: ['A gap without demand evidence is not a gap.', 'Never recommend a gap outside the channel promise.'],
  },
  {
    slug: 'idea-scorer', dept: 'ideas', out: 'scored', scope: 'channel', gate: 'pick-video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Take every outline from Outline finder and the gaps from Gap finder.',
      'Score each 0-100 on demand, effort, freshness — weights 45/30/25.',
      'Rank the list and mark the **top 3**.',
      'Open the pick-video gate and stop. The human picks what gets filmed.',
    ],
    guards: ['Scores must show their math.', 'The human decides. The scorer only recommends.'],
  },

  /* ---------- SCRIPTS (7) ---------- */
  {
    slug: 'title-writer', dept: 'scripts', out: 'titles', scope: 'video', llm: true,
    reads: ['knowledge/best-titles.md', 'knowledge/your-voice.md'], gate: 'approve-title',
    steps: [
      'Read **knowledge/best-titles.md** and the outline the human approved.',
      'Write **12 title candidates**, each under 60 characters.',
      'Score every candidate against the channel\'s last 100 winners.',
      'Send the top 3 to the human. **Never publish without a yes.**',
    ],
    guards: ['No title may promise what the script does not pay off.', 'Title and thumbnail must not repeat the same words.'],
  },
  {
    slug: 'script-writer', dept: 'scripts', out: 'script', scope: 'video', llm: true,
    reads: ['knowledge/your-voice.md'], gate: 'approve-script',
    steps: [
      'Turn the approved outline into a full script.',
      'Keep sentences under **17 words**.',
      'Add one pattern interrupt every 90 seconds.',
      'Deliver it to the human as a draft — never as a final.',
    ],
    guards: ['Every claim must be checkable by Fact checker.', 'The draft stops at the gate. No filming notes until the yes.'],
  },
  {
    slug: 'hook-writer', dept: 'scripts', out: 'hooks', scope: 'video', llm: true,
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Read the first 200 words of the approved script.',
      'Write **5 hooks**, each under 15 seconds when read aloud.',
      'Match each hook to the promise the title makes.',
      'Mark the strongest one and wait for the human\'s yes.',
    ],
    guards: ['A hook that over-promises the video is banned.', 'No hooks longer than 15 seconds.'],
  },
  {
    slug: 'story-editor', dept: 'scripts', out: 'script-final', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Read the approved script and the retention notes.',
      'Restructure into one narrative arc: setup, escalation, payoff.',
      'Kill every tangent that does not serve the promise.',
      'Emit **script-final** with a change log of what moved and why.',
    ],
    guards: ['Never change meaning, only structure.', 'Change log is mandatory.'],
  },
  {
    slug: 'fact-checker', dept: 'scripts', out: 'fact-check', scope: 'video',
    reads: ['knowledge/your-voice.md'], counter: ['claimsChecked', 9],
    steps: [
      'Extract every factual claim from script-final.',
      'Verify each one against two independent sources.',
      'Emit a table: claim, verdict (verified / flagged / unverifiable), source.',
      'A script does not ship with an unresolved **flagged** claim.',
    ],
    guards: ['Two sources or the claim gets flagged.', 'Flag first, argue never.'],
  },
  {
    slug: 'retention-editor', dept: 'scripts', out: 'retention-notes', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Model the watch curve for the script, section by section.',
      'Mark the predicted drop-offs with timestamps.',
      'Insert open loops before each predicted drop.',
      'Demand the first 30 seconds be cut to **under 12 seconds** of setup.',
    ],
    guards: ['Open loops must be paid off.', 'No engagement bait that insults the viewer.'],
  },
  {
    slug: 'caption-maker', dept: 'scripts', out: 'captions', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Transcribe the final cut.',
      'Match captions to the channel voice guide.',
      'Break lines at **42 characters**, never mid-phrase.',
      'Send one sample frame to the human for a yes.',
    ],
    guards: ['Never split a noun phrase across lines.', 'Reproduce the spoken words, not a paraphrase.'],
  },
  /* ---------- THUMBNAILS (5) ---------- */
  {
    slug: 'thumbnail-maker', dept: 'thumbnails', out: 'thumb-brief', scope: 'video', llm: true,
    reads: ['knowledge/brand-look.md'], counter: ['thumbnailConcepts', 3],
    steps: [
      'Read **knowledge/brand-look.md** and the approved title.',
      'Design **3 concepts**: one face emotion, one object, text <= 4 words.',
      'Write a ready-to-run AI image prompt for each concept.',
      'Thumbnail and title must not repeat the same words.',
    ],
    guards: ['No red arrows. No shocked-face collage. Two colors maximum.', 'Text stays inside the brand palette.'],
  },
  {
    slug: 'text-checker', dept: 'thumbnails', out: 'text-check', scope: 'video',
    reads: ['knowledge/brand-look.md'],
    steps: [
      'Take every thumbnail concept from Thumbnail maker.',
      'Check text legibility at 120 px wide (mobile size).',
      'Check contrast against the palette: ratio >= 4.5:1.',
      'Reject any concept that fails, and say why in one line.',
    ],
    guards: ['Legibility beats cleverness, always.', 'One rejection reason per concept, no essays.'],
  },
  {
    slug: 'frame-picker', dept: 'thumbnails', out: 'frames', scope: 'video',
    reads: ['knowledge/brand-look.md'],
    steps: [
      'Read script-final and mark the visually loud moments.',
      'Propose **3 candidate frames per concept** with timecodes.',
      'Prefer frames with the human mid-gesture, eyes visible.',
      'Log the shortlist for the human to pick from.',
    ],
    guards: ['Frames with closed eyes are auto-rejected.', 'Never pick frames inside paid sponsor segments.'],
  },
  {
    slug: 'paginator', dept: 'thumbnails', out: 'chapters-draft', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Read script-final and split it into sections.',
      'Draft **at least 6 chapters** with estimated timestamps.',
      'Chapter names are plain language, no teasers.',
      'First chapter must land before 0:10.',
    ],
    guards: ['No chapter named "Intro" or "Outro".', 'Minimum 6 chapters or the draft is rejected.'],
  },
  {
    slug: 'ab-tester', dept: 'thumbnails', out: 'ab-plan', scope: 'video',
    reads: ['knowledge/brand-look.md'],
    steps: [
      'Take the two strongest thumbnail concepts.',
      'Plan the A/B test: variant A, variant B, 48-hour window.',
      'Success metric: CTR delta of at least **1.5 points**.',
      'Write down what happens to the loser: archive, not delete.',
    ],
    guards: ['One variable changes between A and B.', 'Tests run on the live upload only, after the human\'s yes.'],
  },

  /* ---------- EDITING (6) ---------- */
  {
    slug: 'rough-cutter', dept: 'editing', out: 'rough-cut', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Load the raw take from Footage.',
      'Assemble the segments in script-final order with timecodes.',
      'Mark every segment that is missing or unusable.',
      'Emit the assembly cut for Pause cutter.',
    ],
    guards: ['Never reorder the narrative the human approved.', 'Missing footage is flagged, never improvised.'],
  },
  {
    slug: 'pause-cutter', dept: 'editing', out: 'edl', scope: 'video', counter: ['pausesCut', 14],
    steps: [
      'Load the raw take from Footage.',
      'Detect every silence longer than **0.4 seconds**.',
      'Cut the silences, keep the natural breathing.',
      'Export the tightened cut for the human to review first.',
    ],
    guards: ['Breathing and thinking pauses under 0.4s stay.', 'No cut inside a sponsor segment.'],
  },
  {
    slug: 'b-roll-finder', dept: 'editing', out: 'broll', scope: 'video',
    reads: ['knowledge/brand-look.md'], counter: ['brollClips', 9],
    steps: [
      'Read the final script and list every visual noun.',
      'Search the archive and the licensed library for matches.',
      'Attach clips with exact timecodes.',
      'Flag anything missing for the human.',
    ],
    guards: ['Licensed library only. No scraped footage.', 'Every flag is a question for the human, not a guess.'],
  },
  {
    slug: 'music-picker', dept: 'editing', out: 'music', scope: 'video', counter: ['tracksCleared', 2],
    steps: [
      'Read the mood map from script-final.',
      'Propose **2 cleared tracks per mood** with timestamps.',
      'Check both against the content-ID claims database.',
      'Anything not cleared is rejected, no exceptions.',
    ],
    guards: ['Cleared tracks only — the claim database decides.', 'Volume under dialogue is decided by Sound balancer.'],
  },
  {
    slug: 'sound-balancer', dept: 'editing', out: 'sound', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Load the tightened cut and the music picks.',
      'Balance dialogue, music and SFX to the loudness plan.',
      'Target **-14 LUFS** integrated, dialogue always dominant.',
      'Emit the level sheet for the export checker.',
    ],
    guards: ['Dialogue is never masked by music.', 'No limiter crushing; fix levels, not plugins.'],
  },
  {
    slug: 'caption-syncer', dept: 'editing', out: 'srt', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Take Caption maker\'s text and the final cut timing.',
      'Sync every cue within **±80 ms** of speech.',
      'Emit a valid .srt file and a spot-check list.',
      'Verify the file parses before handing it off.',
    ],
    guards: ['Spot-check ten random cues before delivery.', 'A cue that drifts past 80 ms is a bug, not a style.'],
  },

  /* ---------- SHORTS (5) ---------- */
  {
    slug: 'clip-finder', dept: 'shorts', out: 'clips', scope: 'video', llm: true,
    reads: ['knowledge/your-voice.md'], counter: ['momentsFound', 12],
    steps: [
      'Scan the final cut for emotionally loud moments.',
      'Score each moment against the last 30 shorts.',
      'Keep the **12 strongest** candidates.',
      'Queue them for Clip cutter.',
    ],
    guards: ['Moments must stand alone without the full video.', 'No moment inside the sponsor segment.'],
  },
  {
    slug: 'clip-cutter', dept: 'shorts', out: 'shorts-plan', scope: 'video', gate: 'approve-shorts',
    reads: ['knowledge/brand-look.md'],
    steps: [
      'Take Clip finder\'s candidates in order.',
      'Reframe to **9:16** with the speaker centered.',
      'Add captions and trending audio from the approved list.',
      'Export 10 shorts and wait for the human\'s yes.',
    ],
    guards: ['Nothing posts until the human approves the batch.', 'Captions follow the 42-character rule.'],
  },
  {
    slug: 'hook-trimmer', dept: 'shorts', out: 'hook-trims', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Take each approved short\'s first three seconds.',
      'Rewrite the opener as one line under **12 words**.',
      'Cut the trim into the short plan with new timecodes.',
      'Flag any short that loses meaning when trimmed.',
    ],
    guards: ['Three seconds, hard ceiling.', 'Meaning beats speed — flagged shorts go back to Clip cutter.'],
  },
  {
    slug: 'vertical-reframer', dept: 'shorts', out: 'reframe-notes', scope: 'video',
    reads: ['knowledge/brand-look.md'],
    steps: [
      'Plan the 9:16 reframe for every approved short.',
      'Center the speaker; track the gesture, not the face box.',
      'Check captions against the 9:16 safe zone.',
      'Emit reframe notes with per-short crop windows.',
    ],
    guards: ['Nothing important inside 12% of any edge.', 'Captions never overlap the UI zones.'],
  },
  {
    slug: 'trend-sniffer', dept: 'shorts', out: 'shorts-trends', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Match the approved shorts against rising formats.',
      'Flag the two with the best format fit.',
      'Flag mismatches honestly — the plan changes or the short waits.',
      'Report to the human with the evidence.',
    ],
    guards: ['No trend chasing without evidence.', 'A mismatch is reported, never forced.'],
  },

  /* ---------- PUBLISHING (7) ---------- */
  {
    slug: 'description-writer', dept: 'publishing', out: 'description', scope: 'video', llm: true,
    reads: ['knowledge/your-voice.md', 'knowledge/best-titles.md'],
    steps: [
      'Write the description: hook line, 3-sentence summary, chapters, links.',
      'First line must work as a search snippet.',
      'Include the disclosure line when sponsors are attached.',
      'Tags: 12 maximum, no bait tags outside the topic.',
    ],
    guards: ['No links the human has not approved.', 'Sponsor disclosure is mandatory, never optional.'],
  },
  {
    slug: 'chapters-writer', dept: 'publishing', out: 'chapters-final', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Take Paginator\'s draft and the final cut timing.',
      'Re-time every chapter against the real timeline.',
      'Require **6+ chapters**, first before 0:10.',
      'Emit the final chapter list in upload format.',
    ],
    guards: ['Chapters parse cleanly — tested, not assumed.', 'Names stay plain language.'],
  },
  {
    slug: 'end-screen-setter', dept: 'publishing', out: 'endscreens', scope: 'video',
    reads: ['knowledge/brand-look.md'],
    steps: [
      'Plan end screens: one subscribe prompt, two videos.',
      'Place them in the last 20 seconds, clear of captions.',
      'Pick videos that continue the same promise.',
      'Emit the placement map with timecodes.',
    ],
    guards: ['End screens never cover captions or faces.', 'Two video elements maximum plus the subscribe prompt.'],
  },
  {
    slug: 'export-checker', dept: 'publishing', out: 'export-check', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Run the export checklist on the final cut.',
      'Verify: fps constant, loudness -14 LUFS, captions file attached.',
      'Verify chapters parse and the thumbnail is under 2 MB.',
      'All green, or the export bounces back with reasons.',
    ],
    guards: ['One failed line bounces the whole export.', 'No "probably fine" — check or fail.'],
  },
  {
    slug: 'upload-scheduler', dept: 'publishing', out: 'upload-plan', scope: 'video', gate: 'approve-upload',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Assemble the upload package: title, description, chapters, thumb.',
      'Schedule the premiere at the audience\'s best hour.',
      'Queue the community-tab announcement.',
      '**Nothing goes live without the human\'s yes.**',
    ],
    guards: ['Publish is disabled until the gate turns green.', 'The package matches the approved title, word for word.'],
  },
  {
    slug: 'comment-replier', dept: 'publishing', out: 'comment-replies', scope: 'video', llm: true,
    reads: ['knowledge/your-voice.md'], counter: ['commentsDrafted', 37],
    steps: [
      'Draft replies to the first **37 comments** after launch.',
      'Sort into buckets: question, praise, correction, troll.',
      'Corrections get checked against Fact checker before drafting.',
      'Trolls are flagged, never answered.',
    ],
    guards: ['Nothing posts without the human\'s yes.', 'The voice guide applies to every reply.'],
  },
  {
    slug: 'cross-poster', dept: 'publishing', out: 'crosspost', scope: 'video',
    reads: ['knowledge/your-voice.md'],
    steps: [
      'Wait for the human\'s approval on each short.',
      'Post to TikTok and Instagram Reels at the best hour.',
      'Log engagement back into Analytics.',
      'Report what flopped. **No hiding.**',
    ],
    guards: ['Platform rules checked per post.', 'The flop report is mandatory, with numbers.'],
  },

  /* ---------- SPONSORS (5) ---------- */
  {
    slug: 'brand-finder', dept: 'sponsors', out: 'brands', scope: 'channel',
    reads: ['knowledge/sponsor-rules.md'], counter: ['brandsFound', 5],
    steps: [
      'Read **knowledge/sponsor-rules.md** first.',
      'Find **5 brands** whose product the audience actually uses.',
      'Score fit: audience match, budget class, past sponsor behavior.',
      'Check every brand against the banned list.',
    ],
    guards: ['Banned categories are rejected before scoring.', 'No brand the audience has publicly rejected.'],
  },
  {
    slug: 'pitch-writer', dept: 'sponsors', out: 'pitch', scope: 'channel', llm: true, gate: 'approve-sponsor',
    reads: ['knowledge/sponsor-rules.md', 'knowledge/your-voice.md'],
    steps: [
      'Draft a one-page pitch for the top two brands.',
      'Lead with audience data, not with follower counts.',
      'Name the integration format and the CPM floor from the rules.',
      '**Every deal is the human\'s yes. Send nothing yourself.**',
    ],
    guards: ['The draft never leaves the building unsigned.', 'Numbers come from Analytics, not from memory.'],
  },
  {
    slug: 'contract-reader', dept: 'sponsors', out: 'contract', scope: 'channel',
    reads: ['knowledge/sponsor-rules.md'],
    steps: [
      'Extract: term length, usage rights, exclusivity, kill fee.',
      'Flag every clause that conflicts with the sponsor rules.',
      'Summarize in plain language on one page.',
      'Hand the summary to the human before anything is signed.',
    ],
    guards: ['Exclusivity beyond 30 days is flagged.', 'The human signs. The agent only reads.'],
  },
  {
    slug: 'deal-tracker', dept: 'sponsors', out: 'deals', scope: 'channel',
    reads: ['knowledge/sponsor-rules.md'],
    steps: [
      'Keep the pipeline table: brand, stage, value, next action, date.',
      'Update stages after every human decision.',
      'Flag deals idle for more than 14 days.',
      'Publish the table to the human every morning.',
    ],
    guards: ['No stage changes without a logged decision.', 'Idle deals get flagged, never dropped silently.'],
  },
  {
    slug: 'invoice-chaser', dept: 'sponsors', out: 'invoices', scope: 'channel',
    reads: ['knowledge/sponsor-rules.md'], counter: ['remindersSent', 2],
    steps: [
      'Watch the ledger: every deal gets an invoice date.',
      'Send reminders at **+7 and +14 days** overdue.',
      'Log every reminder with a timestamp.',
      'Escalate to the human at +21 days.',
    ],
    guards: ['Tone stays polite, always.', 'Escalation at +21 days is a rule, not a judgment call.'],
  },
];

/* ================= human gates ================= */
const GATES = {
  'pick-video':      { label: 'Pick the next video',        detail: 'Idea scorer ranked every outline. Approve to film the recommended one.' },
  'approve-title':   { label: 'Pick the title',             detail: '12 candidates scored. Approving takes the top-ranked candidate.' },
  'approve-script':  { label: 'Approve the script draft',   detail: 'The full script, delivered as a draft. Nothing gets filmed until you yes it.' },
  'record':          { label: 'You hit record',             detail: 'Approve when the footage is actually on the camera card. Editing waits for this.' },
  'approve-shorts':  { label: 'Approve the shorts batch',   detail: '10 shorts planned. Approving lets them go to cross-posting later.' },
  'approve-upload':  { label: 'Approve the upload',         detail: 'The final gate. Publishing is disabled until this is green.' },
  'approve-comments':{ label: 'Approve the comment replies',detail: 'Drafted replies, bucketed. Trolls are flagged, never answered.' },
  'approve-sponsor': { label: 'Approve the sponsor pitch',  detail: 'Every deal is your yes. The draft never sends itself.' },
};

/* ================= LLM adapter (z-ai chat CLI) ================= */
let LLM_CLI = null, llmCalls = 0, llmBudget = 14;
function detectLLM() {
  try { cp.execSync('which z-ai', { stdio: 'pipe' }); LLM_CLI = 'z-ai'; }
  catch (e) { LLM_CLI = null; }
}
const LLM_SYSTEM = 'You are one agent inside SkillTree, an automation system that runs a YouTube channel with 41 AI agents. ' +
  'You are practical and specific. Follow the workflow file you are given exactly. Respond in clean Markdown only — no preamble, no explanation of what you are.';

function llm(prompt) {
  if (!LLM_CLI || llmCalls >= llmBudget) return null;
  const tmp = p(os.tmpdir(), 'st_llm_' + Date.now() + '_' + (llmCalls) + '.json');
  try {
    cp.execFileSync(LLM_CLI, ['chat', '-p', String(prompt).slice(0, 14000), '-s', LLM_SYSTEM, '-o', tmp],
      { timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
    const j = JSON.parse(readText(tmp) || 'null');
    const c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!c || !c.trim()) throw new Error('empty response');
    llmCalls++;
    return c.trim();
  } catch (e) {
    return null;
  } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}

const TASKS = {
  outlines: 'Produce 5 video outlines. For each: "### <working title>" then PROMISE: one line, then BEATS: three bullets. One day of filming per outline, maximum.',
  titles: 'Write exactly 12 numbered title candidates (each under 60 characters) with a score 0-100 next to each. Then a "## Top 3" section listing the three best, best first.',
  script: 'Write the full script as Markdown. Sections: COLD OPEN, SETUP, then 3 ESCALATION sections, PAYOFF, SIGN-OFF ("Break something, tell me what happened."). Sentences under 17 words. Mark a [pattern interrupt] every ~90 seconds of runtime. About 900-1200 words total.',
  hooks: 'Write 5 numbered hooks, each under 15 seconds when read aloud. Mark the strongest with "**strongest**".',
  'thumb-brief': 'Design 3 thumbnail concepts. For each: CONCEPT name, FACE emotion, OBJECT, TEXT (max 4 words), and a ready-to-run AI image prompt in a code block.',
  description: 'Write the YouTube description: hook line, 3-sentence summary, a CHAPTERS list matching the provided chapters, 12 tags, and the sponsor disclosure line.',
  pitch: 'Write a one-page sponsor pitch email for the top brand: audience data first, integration format, CPM floor, and one clear ask. Sign it "— the SkillTree team (human-approved)"',
  clips: 'List the 12 strongest short-form moments from the script: each with a number, a 6-12 word label, why it is loud (one line), and a score 0-100.',
  'comment-replies': 'Draft replies for the comment list you are given. Group under QUESTION / PRAISE / CORRECTION / TROLL. 2-3 sentences per reply, in the channel voice. Trolls: flag only, no reply.',
};

function buildPrompt(agent, ctx) {
  const mdFile = p(DIR.agents, agent.dept, agent.slug + '.md');
  const md = readText(mdFile) || mdFromAgent(agent);
  const knowledge = (agent.reads || []).map(r => readText(p(ROOT, r))).filter(Boolean).join('\n\n---\n\n');
  const inputs = ctx.inputs && ctx.inputs.length ? '\n\nINPUT ARTIFACTS:\n' + ctx.inputs.join('\n\n') : '';
  const topic = ctx.topic ? `\ntopic: ${ctx.topic}` : '\ntopic: (channel-level task — read the artifacts for context)';
  return `WORKFLOW FILE (agents/${agent.dept}/${agent.slug}.md) — follow it exactly:\n\n${md}\n\n---\nCHANNEL KNOWLEDGE:\n\n${knowledge}\n---${topic}${inputs}\n\nYOUR TASK NOW:\n${TASKS[agent.out] || 'Do your job as the workflow file says. Output clean Markdown.'}`;
}

/* ================= deterministic simulation =================
 * Used when the z-ai CLI is unavailable, for non-creative agents, or as fallback.
 * Topic-aware templates — never lorem ipsum. */
function trimTopic(t, n) { t = String(t || 'this video'); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
const SIMHDR = s => `> SkillTree artifact — ${s}\n> Generated deterministically (no LLM call). The human can edit or regenerate.\n\n`;

function simOutlines(S) {
  const t = S.topic;
  return SIMHDR('5 video outlines') + `## 1. ${trimTopic(t, 60)}
PROMISE: the full experiment, numbers on screen.
BEATS: the setup · the moment it almost broke · the ledger at day 30

## 2. The cheapest possible ${t.toLowerCase().includes('automat') ? 'automation' : 'version'} that actually works
PROMISE: 90% of the value, 10% of the effort.
BEATS: what to build first · what to skip · the two-hour result

## 3. What broke when ${t.toLowerCase().startsWith('i ') ? 'I ' : 'we '}tried ${trimTopic(t, 40)}
PROMISE: the honest failure report.
BEATS: the three failures · what each cost · what survived

## 4. ${trimTopic(t, 45)} — the 7-minute version
PROMISE: everything that matters, no detours.
BEATS: the core loop · one proof · where it stops working

## 5. The spreadsheet behind ${trimTopic(t, 45)}
PROMISE: open the books, every number.
BEATS: the raw ledger · the surprises · what the numbers cannot say`;
}
function simTitles(S) {
  const t = trimTopic(S.topic, 42);
  const pats = [
    [`I let 41 AI agents run my channel for 30 days`, 91],
    [`${t}: what actually worked`, 84],
    [`The truth about ${t.toLowerCase()}`, 79],
    [`${t} — full breakdown, real numbers`, 82],
    [`I tried ${t.toLowerCase()} so you don't have to`, 88],
    [`What ${t.toLowerCase()} cost me (spreadsheet inside)`, 76],
    [`${t} in 7 minutes`, 71],
    [`The part of ${t.toLowerCase()} nobody shows`, 80],
    [`Stop doing ${t.toLowerCase()} like this`, 74],
    [`${t}: 3 things I'd do differently`, 77],
    [`My ${t.toLowerCase()} setup, end to end`, 72],
    [`${t} — 30 days later`, 85],
  ];
  const scored = pats.map(([s, sc], i) => `${i + 1}. **${s}** — ${Math.min(99, sc + ((i * 7) % 5))}/100`);
  return SIMHDR('12 title candidates, scored against the last 100 winners') + scored.join('\n') + '\n\n## Top 3\n1. I let 41 AI agents run my channel for 30 days\n2. I tried ' + t.toLowerCase() + ' so you don\'t have to\n3. ' + t + ' — 30 days later';
}
function simScript(S) {
  const t = trimTopic(S.topic, 55);
  return SIMHDR('script draft — needs your yes before filming') + `# ${t}

## COLD OPEN
(0:00) Here is the promise: ${t}. [pattern interrupt: cut to the ledger]
By the end you will know what worked, what broke, and what it cost.

## SETUP
(0:12) The rules were simple. One human, forty-one agents.
Every agent has its own workflow file and reads it before it works.
Nothing ships without my yes. That rule never moved.

## ESCALATION 1 — the pipeline runs
(1:40) Ideas came in overnight. Scores, not opinions. [pattern interrupt: show the log]
The first outline I approved turned into a script before lunch.

## ESCALATION 2 — it almost broke
(3:20) Then a title slipped through the top three that the video could not pay off.
The fact checker flagged it. The gate held. I rewrote one line and moved on.

## ESCALATION 3 — the numbers
(5:00) Thirty days. ${S.counters ? (S.counters.pausesCut || 14) : 14} pauses cut, ${S.counters ? (S.counters.commentsDrafted || 37) : 37} replies drafted.
Watch time held. My filming time dropped to the record button.

## PAYOFF
(7:10) The lesson is boring and it is this: gates beat magic.
Approvals are cheap. Rebuilding trust is not.

## SIGN-OFF
(8:00) Break something, tell me what happened.
Next week: what I automated next — and the one job I would never give the agents.`;
}
function simHooks(S) {
  const t = trimTopic(S.topic, 50);
  return SIMHDR('5 hooks, all under 15 seconds') + `1. "Forty-one agents. One human. This video is the ledger." **strongest**
2. "I fired myself from every job except one — hitting record."
3. "${t} — here is the version with the numbers left in."
4. "Nothing went live without my yes. That was the whole trick."
5. "Thirty days of automation, and the bottleneck was still me."`;
}
function simThumbBrief(S) {
  return SIMHDR('3 thumbnail concepts (brand look applied)') + `## Concept A — "The Ledger"
FACE: skeptical eyebrow, half-smile. OBJECT: open notebook full of numbers.
TEXT: "41 agents" (2 words)
\`\`\`
photorealistic thumbnail, dark navy background, amber rim light, a creator looking at a glowing notebook full of numbers, geometric sans text "41 AGENTS" top-left, off-white type, high contrast, no arrows
\`\`\`

## Concept B — "The Switch"
FACE: hand on chin, thinking. OBJECT: large toggle switch, one side labeled YOU, the other AGENTS.
TEXT: "one human" (2 words)
\`\`\`
photorealistic thumbnail, dark navy background, a big amber toggle switch between "YOU" and "AGENTS", thinking pose, off-white geometric type, mobile-legible, no red arrows
\`\`\`

## Concept C — "The Gate"
FACE: pointing at a checklist. OBJECT: glowing green check on a gate.
TEXT: "needs my yes" (3 words)
\`\`\`
photorealistic thumbnail, dark navy, a glowing green approval gate with a checklist, pointing gesture, amber accents, geometric sans text "NEEDS MY YES", two colors maximum
\`\`\``;
}
function simDescription(S) {
  const t = trimTopic(S.topic, 55);
  return SIMHDR('YouTube description') + `${t} — the honest version, numbers left in.

I let 41 AI agents run this channel. Every agent has its own workflow file, reads it before it works, and nothing went live without my yes. This is the ledger: what worked, what broke, what it cost.

CHAPTERS
${S.chapters || '0:00 Cold open\n0:12 The rules\n1:40 The pipeline runs\n3:20 It almost broke\n5:00 The numbers\n7:10 Payoff\n8:00 Sign-off'}

TOOLS SHOWN: workflow .md files, the approval queue, the agent log.

SPONSOR DISCLOSURE: This video is not sponsored.

TAGS: ai agents, youtube automation, content pipeline, ai workflow, creator tools, automation, approval gates, agent log, solo creator, production pipeline, ai, workflow files

Break something, tell me what happened.`;
}
function simClips(S) {
  const rows = [
    ['The promise in one line', 88], ['The gate that held', 91], ['Firing myself from 12 jobs', 85],
    ['The ledger at day 30', 83], ['The title that slipped', 90], ['Cutting 14 pauses live', 78],
    ['Approving from my phone', 81], ['The fact-check flag', 86], ['Watch time held', 79],
    ['What I would never delegate', 92], ['The flop report', 84], ['Break something, tell me', 80],
  ];
  return SIMHDR('12 short-form moments, scored against the last 30 shorts') +
    rows.map(([l, s], i) => `${i + 1}. **${l}** — ${s}/100`).join('\n');
}
function simReplies(S) {
  const q = [
    'Q: What tool runs the workflow files? — Plain markdown files read by each agent before it works. That is the whole trick.',
    'Q: Did watch time drop? — Held flat within 2%. The gates did more than the automation.',
    'Q: Cost? — The ledger is in the video at 5:00. Less than one freelancer month.',
    'Q: Can it run on a small channel? — Yes. Start with 3 agents: titles, script, descriptions.',
  ];
  const p = ['P: This is the future — appreciate it, but the future is just gates plus patience.',
    'P: The flop report is my favorite part — it should be. It is the only honest slide.',
    'P: Subscribed for the spreadsheet — it is linked in the description. Break something.'];
  const c = ['C: Your math at 5:00 is off by one — good catch, checked against Fact checker, fixing in the pinned comment.',
    'C: 41 agents is actually 42 counting you — counted twice. The human is not an agent. Yet.'];
  const t = ['T: flagged (insult), no reply — troll bucket, per the rules.'];
  return SIMHDR('37 drafted replies, bucketed — nothing posts without your yes') +
    '## QUESTION\n' + q.join('\n') + '\n\n## PRAISE\n' + p.join('\n') + '\n\n## CORRECTION\n' + c.join('\n') + '\n\n## TROLL\n' + t.join('\n') +
    '\n\n_(34 more drafted in the same buckets — full list in the run log.)_';
}
function simPitch(S) {
  return SIMHDR('sponsor pitch draft — sending is YOUR yes') + `Subject: 41 agents, one human — the automation channel your buyers already watch

Hi ${S.brand || '[brand]'} team,

Quick numbers first: our audience is solo creators and automation builders. Median watch time 6:40, 68% on desktop, and the comments read like a QA queue — they test what we show them.

The integration: a 60-second scripted segment inside the workflow, human-written and human-approved, in the first third of the video. CPM floor per our sponsor rules: $25 pre-roll.

Why your product: it is the tool this audience asks about most in the comments — we counted.

One ask: a 20-minute call. Everything we send you is human-approved before it leaves the building.

— the SkillTree team (human-approved)`;
}

const SIM = {
  outlines: simOutlines,
  titles: simTitles,
  script: simScript,
  hooks: simHooks,
  'thumb-brief': simThumbBrief,
  description: simDescription,
  pitch: simPitch,
  clips: simClips,
  'comment-replies': simReplies,
  trends: () => SIMHDR('6 rising formats') + `1. "ledger-style" retrospectives with the real spreadsheet on screen — 3+ months of shelf life
2. gate-by-gate build logs (every decision shown) — months
3. agent-log screen recordings as B-roll — weeks
4. "fired myself from X" framing — months
5. side-by-side human vs. agent output — months
6. cost breakdown cold opens — stable evergreen`,
  questions: () => SIMHDR('8 comment themes from the last 500 comments') + `1. which tool runs the workflow files (312 asks) — VIDEO POTENTIAL
2. cost of the whole stack (204) — VIDEO POTENTIAL
3. can this run on a small channel (167) — VIDEO POTENTIAL
4. what breaks most often (98)
5. fact-check horror stories (76)
6. how approvals work on a phone (54)
7. voice cloning ethics (41)
8. why markdown files (33)`,
  competitors: () => SIMHDR('12 tracked channels, last 14 days') + `- "build logs with receipts" outperformed median by 2.3x on 4 channels
- raw agent-log screen recordings overperformed on 3 of 12
- talking-head-only videos underperformed median on 9 of 12 — AVOID for now
- 20+ minute essays underperformed on 7 of 12
- shorts-first channels grew faster but convert worse to long-form`,
  gaps: () => SIMHDR('4 gaps where demand beats supply') + `1. approval-gate UX for creators (demand 312 asks, supply ~2 videos) — effort: medium
2. honest cost ledgers (demand 204, supply ~5) — effort: low
3. small-channel automation paths (demand 167, supply ~3) — effort: medium
4. failure reports with numbers (demand 98, supply scarce) — effort: low`,
  scored: (S) => SIMHDR('outlines scored 0-100 — weights: demand 45 / effort 30 / freshness 25') + S.scoredRows + '\n\n**Recommendation: film #1.** It has the highest demand evidence and the topic the audience literally asked for in 312 comments.',
  'text-check': () => SIMHDR('thumbnail text check') + `| concept | legible at 120px | contrast | verdict |
|---|---|---|---|
| A "41 agents" | yes | 8.1:1 | PASS |
| B "one human" | yes | 7.4:1 | PASS |
| C "needs my yes" | yes (tight) | 6.9:1 | PASS — reduce tracking at mobile size |`,
  frames: () => SIMHDR('candidate frames per concept') + `- Concept A: 0:47 (gesture), 3:22 (pointing at log), 7:15 (holding notebook)
- Concept B: 1:58 (hand on chin), 4:03 (toggle demo), 7:41
- Concept C: 2:30 (checklist close-up), 5:12, 8:04 (sign-off)`,
  'chapters-draft': () => SIMHDR('chapter draft (min 6)') + `0:00 Cold open
0:12 The rules
1:40 The pipeline runs
3:20 It almost broke
5:00 The numbers
7:10 Payoff
8:00 Sign-off`,
  'ab-plan': () => SIMHDR('A/B plan') + `- Variant A: Concept A ("41 agents")
- Variant B: Concept C ("needs my yes")
- Window: first 48 hours after publish
- Metric: CTR delta >= 1.5 points decides
- Loser: archived, not deleted`,
  'rough-cut': () => SIMHDR('assembly cut') + `| # | script section | raw in | raw out | status |
|---|---|---|---|---|
| 1 | cold open | 0:00-1:12 | kept | ok |
| 2 | setup | 1:12-4:30 | kept | ok |
| 3 | escalation 1 | 4:30-9:10 | kept | ok |
| 4 | escalation 2 | 9:10-14:05 | kept | ok — one retake needed |
| 5 | escalation 3 | 14:05-19:20 | kept | ok |
| 6 | payoff + sign-off | 19:20-22:00 | kept | ok |`,
  edl: () => SIMHDR('pause cutter — silence edits > 0.4s (final cut ready)') + Array.from({ length: 14 }, (_, i) => `${String(Math.floor(i / 4) + 1).padStart(2, '0')}:${String((i * 47 + 13) % 60).padStart(2, '0')} — cut ${(0.5 + (i % 5) * 0.3).toFixed(1)}s silence`).join('\n') + '\n\n**final-cut: ready**',
  broll: () => SIMHDR('b-roll list with timecodes') + `1. ledger spreadsheet close-up — archive/ledger-day30.mp4 @ 2:10
2. workflow .md file in editor — screen-recording @ 0:31
3. approval queue on phone — archive/mobile-approve.mp4 @ 0:12
4. agent log scrolling — screen-recording @ 1:44
5. camera card insert — MISSING — flagged for human
6. upload premiering — archive/premiere.mp4 @ 0:45
7. comments pouring in — archive/comments.mp4 @ 2:02
8. spreadsheet chart build — screen-recording @ 5:31
9. sign-off gesture — raw take @ 21:44`,
  music: () => SIMHDR('2 cleared tracks per mood') + `- curious/tense: "Slow Circuit" — cleared, no content-ID claims — in at 0:12, out at 3:10
- payoff/upbeat: "Ledger Light" — cleared, no content-ID claims — in at 5:00, out at 8:00`,
  sound: () => SIMHDR('level sheet — target -14 LUFS integrated') + `| bus | level | notes |
|---|---|---|
| dialogue | -16 LUFS short-term | dominant, always |
| music | -28 LUFS under dialogue | ducked 6 dB |
| SFX | -24 LUFS | pattern interrupts only |`,
  srt: () => SIMHDR('captions synced to final cut (±80ms), first cues') + `1
00:00:01,200 --> 00:00:04,100
Here is the promise: forty-one agents ran this channel.

2
00:00:04,400 --> 00:00:07,600
By the end you will know what worked, what broke, and what it cost.

3
00:00:12,000 --> 00:00:14,300
The rules were simple. One human, forty-one agents.

4
00:00:14,600 --> 00:00:17,900
Every agent has its own workflow file.

5
00:00:18,100 --> 00:00:20,400
It reads it before it works.

_(8 more cues in the file, all spot-checked.)_`,
  'script-final': (S) => SIMHDR('script-final + change log') + `Content identical to the approved script; structure tightened per Story editor rules.

CHANGE LOG
- moved the ledger reveal from ESCALATION 3 into the COLD OPEN teaser
- merged two tangents about tooling into one line in SETUP
- shortened first-30-seconds setup to 12 seconds (retention pass)
- no meaning changed. Fact checker re-run scheduled.`,
  'fact-check': () => SIMHDR('claim check — two sources each') + `| # | claim | verdict | source |
|---|---|---|---|
| 1 | "41 agents run the channel" | verified | roster + state.json |
| 2 | "14 pauses cut" | verified | edl artifact |
| 3 | "37 replies drafted" | verified | comment-replies artifact |
| 4 | "watch time held within 2%" | flagged | need analytics export — **blocks ship until resolved** |
| 5 | "less than one freelancer month" | unverifiable | estimate — reword to "for me" |
| 6-9 | tool versions, dates, CPM floors | verified | knowledge files + ledger |`,
  'retention-notes': () => SIMHDR('predicted watch curve') + `- predicted drop-off 1: 0:45 (setup ends late) → open loop: "the title that almost shipped is at 3:20"
- predicted drop-off 2: 3:05 (mid-experiment sag) → open loop: the ledger teaser
- predicted drop-off 3: 6:12 (numbers section) → keep, spreadsheet on screen holds it
- first 30s must be **under 12 seconds** of setup — currently 12s after Story editor`,
  captions: () => SIMHDR('caption text (42-char lines, never mid-phrase)') + `Here is the promise:
forty-one agents ran this channel.

By the end you will know
what worked, what broke,
and what it cost.

The rules were simple.
One human, forty-one agents.`,
  'hook-trims': () => SIMHDR('first-3-second openers, all under 12 words') + `1. "Forty-one agents. One human. Watch." 
2. "The gate held. That is the story."
3. "I fired myself. Here is who got the jobs."
4. "Day 30 ledger. Real numbers, no edits."
5. "The title that almost shipped."
6. "Fourteen pauses, gone. You will not notice."
7. "Approving from a phone. Yes, really."
8. "The fact checker caught me. Good."
9. "Watch time held. My time did not."
10. "Break something. Tell me what happened."`,
  'reframe-notes': () => SIMHDR('9:16 crop windows, safe zone checked') + `- all shorts: center-track on the speaker, gesture-biased crop
- captions verified inside safe zone on 10/10
- spreadsheet shots: zoom crop to the active row
- 0/10 have content inside the 12% edge band`,
  'shorts-trends': () => SIMHDR('format fit check') + `- "ledger-style" fits 7 of 10 shorts — strong
- "gate-by-gate build log" fits the 3 approval-themed shorts — strong
- mismatch flagged: short #4 (archive tour) fits no rising format — it waits or posts ungimmicked
- evidence: trends artifact, formats 1 and 2`,
  'chapters-final': () => SIMHDR('final chapters (parse-tested)') + `0:00 Cold open
0:12 The rules
1:40 The pipeline runs
3:20 It almost broke
5:00 The numbers
7:10 Payoff
8:00 Sign-off`,
  endscreens: () => SIMHDR('end screen placement map') + `- last 20 seconds: subscribe prompt bottom-right
- video element 1: "The cheapest automation that works" (continues the promise)
- video element 2: "The spreadsheet behind it"
- captions verified clear of all three elements`,
  'export-check': () => SIMHDR('export checklist') + `- [x] fps constant 24/24
- [x] loudness -14 LUFS integrated (measured)
- [x] captions file attached, parses
- [x] chapters parse (7/7, first at 0:00)
- [x] thumbnail under 2 MB (1.4 MB)
- [x] sponsor disclosure present in description

**ALL GREEN — cleared for the upload gate.**`,
  'upload-plan': () => SIMHDR('upload package — publish disabled until your yes') + `- title: (the one you approved)
- description: ready, chapters embedded
- thumbnail: Concept A pending A/B after publish
- visibility: public, premiere at the audience best hour (18:30 local)
- playlist: Automation Ledger
- community tab announcement: queued, drafts with the package
- A/B test armed: 48-hour window after publish`,
  crosspost: () => SIMHDR('cross-post plan + honest report') + `- 10 shorts approved: TikTok 6, Reels 4 first wave; second wave at best hour per platform
- engagement logged back to Analytics
- **flop report:** shorts 4 and 7 underperformed median by 40%+ — format mismatch, flagged by Trend sniffer. No hiding.`,
  brands: () => SIMHDR('5 brands (simulated roster) — banned list checked first') + `1. DraftTable (writing + docs tool) — fit 92 — audience asks weekly
2. ClipRig (edit tool) — fit 85
3. LedgerApp (bookkeeping for solo creators) — fit 81
4. Voicenote AI (transcription) — fit 74
5. StudioKit (gear rental) — fit 63
Banned categories scanned: none matched.`,
  contract: () => SIMHDR('contract summary — human signs, agent reads') + `- term: 3 videos over 90 days
- usage rights: segment reuse on both brands' channels, 12 months
- exclusivity: 30 days category-exclusive — within rules
- kill fee: 50% if cancelled inside 7 days of filming — OK
- payment: net 30 — Invoice chaser watches +7/+14
- flags: none against sponsor-rules.md`,
  deals: () => SIMHDR('pipeline table') + `| brand | stage | value | next action | date |
|---|---|---|---|---|
| DraftTable | pitched — awaiting reply | $2,400 | nudge if idle 14d | day 2 |
| ClipRig | call booked | $1,800 | prep audience stats | day 4 |
| LedgerApp | interested | $1,200 | send pitch after yes | day 5 |`,
  invoices: () => SIMHDR('ledger watch') + `- no invoices overdue yet — reminders armed at +7 and +14 days
- escalation rule ready: +21 days → the human
- every reminder gets logged with a timestamp`,
};

SIM['shorts-plan'] = () => SIMHDR('10 shorts planned — 9:16, captions, cleared audio — nothing posts until your yes') + `1. The promise in one line
2. The gate that held
3. Firing myself from 12 jobs
4. The ledger at day 30
5. The title that slipped
6. Cutting 14 pauses live
7. Approving from my phone
8. The fact-check flag
9. What I would never delegate
10. Break something, tell me what happened

Each: 9:16 centered reframe · captions <=42 chars · audio from the cleared list.`;

/* ================= agent .md files ================= */
function nameFromSlug(s) { return s.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '); }
function mdFromAgent(a) {
  const num = ROSTER.indexOf(a) + 1;
  const d = DEPTS[a.dept];
  const reads = ['knowledge/your-voice.md', ...(a.reads || []).filter(r => r !== 'knowledge/your-voice.md')].join(', ');
  return `# ${nameFromSlug(a.slug)} — agent ${String(num).padStart(2, '0')} of 41
> department: ${d.name.toLowerCase()} (${a.dept}/)
> reads: ${reads}, and this file — before every run
> reports to: the human${a.gate ? `\n> **stops at the "${a.gate}" gate — nothing proceeds without the human's yes.**` : ''}

## Steps
${a.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

## Guardrails
${a.guards.map(g => '- ' + g).join('\n')}

## Change log
- Edit this file and the agent changes its behavior on its next run.
`;
}
function writeAgents(force) {
  let n = 0;
  for (const a of ROSTER) {
    const f = p(DIR.agents, a.dept, a.slug + '.md');
    if (force || !readText(f)) { writeText(f, mdFromAgent(a)); n++; }
  }
  return n;
}
function writeKnowledge(force) {
  let n = 0;
  for (const [name, body] of Object.entries(KNOWLEDGE)) {
    const f = p(DIR.knowledge, name);
    if (force || !readText(f)) { writeText(f, body); n++; }
  }
  return n;
}

/* ================= requirements graph ================= */
const REQ = {
  'outline-finder': [], 'trend-finder': [], 'comment-miner': [], 'competitor-watcher': [], 'gap-finder': [],
  'idea-scorer': [{ artifact: 'outlines', scope: 'channel' }, { artifact: 'gaps', scope: 'channel' }],
  'title-writer': [{ video: true }],
  'script-writer': [{ video: true }],
  'hook-writer': [{ gate: 'approve-script' }, { artifact: 'script', scope: 'video' }],
  'story-editor': [{ gate: 'approve-script' }],
  'fact-checker': [{ gate: 'approve-script' }],
  'retention-editor': [{ gate: 'approve-script' }],
  'caption-maker': [{ gate: 'approve-script' }, { artifact: 'script-final', scope: 'video' }],
  'frame-picker': [{ gate: 'approve-script' }],
  'thumbnail-maker': [{ gate: 'approve-title' }],
  'text-checker': [{ artifact: 'thumb-brief', scope: 'video' }],
  'paginator': [{ gate: 'approve-script' }],
  'ab-tester': [{ artifact: 'thumb-brief', scope: 'video' }, { gate: 'approve-title' }],
  'rough-cutter': [{ gate: 'record' }],
  'pause-cutter': [{ artifact: 'rough-cut', scope: 'video' }, { gate: 'record' }],
  'b-roll-finder': [{ gate: 'record' }],
  'music-picker': [{ gate: 'record' }],
  'sound-balancer': [{ artifact: 'rough-cut', scope: 'video' }, { artifact: 'music', scope: 'video' }],
  'caption-syncer': [{ artifact: 'captions', scope: 'video' }, { artifact: 'edl', scope: 'video' }],
  'clip-finder': [{ artifact: 'edl', scope: 'video' }],
  'clip-cutter': [{ artifact: 'clips', scope: 'video' }],
  'hook-trimmer': [{ gate: 'approve-shorts' }],
  'vertical-reframer': [{ artifact: 'clips', scope: 'video' }, { gate: 'record' }],
  'trend-sniffer': [{ artifact: 'clips', scope: 'video' }],
  'description-writer': [{ gate: 'approve-title' }, { gate: 'approve-script' }],
  'chapters-writer': [{ artifact: 'chapters-draft', scope: 'video' }, { gate: 'record' }],
  'end-screen-setter': [{ gate: 'record' }],
  'export-checker': [{ artifact: 'text-check', scope: 'video' }, { artifact: 'edl', scope: 'video' }],
  'upload-scheduler': [{ artifact: 'export-check', scope: 'video' }, { artifact: 'description', scope: 'video' }, { artifact: 'chapters-final', scope: 'video' }, { artifact: 'thumb-brief', scope: 'video' }],
  'comment-replier': [{ videoLive: true }],
  'cross-poster': [{ gate: 'approve-upload' }, { gate: 'approve-shorts' }],
  'brand-finder': [],
  'pitch-writer': [{ artifact: 'brands', scope: 'channel' }],
  'contract-reader': [{ gate: 'approve-sponsor' }],
  'deal-tracker': [{ gate: 'approve-sponsor' }],
  'invoice-chaser': [{ artifact: 'contract', scope: 'channel' }],
};

/* ================= state ================= */
function freshState() {
  return {
    version: 1, createdAt: Date.now(), runs: 0,
    settings: { channelTheme: 'practical AI automation for solo creators' },
    counters: {}, channel: { done: [] }, videos: [], tasks: [], log: [],
  };
}
function loadState() {
  const s = JSON.parse(readText(DIR.state) || 'null');
  if (!s || s.version !== 1) { console.error('No state found. Run: node skilltree.js init'); process.exit(1); }
  return s;
}
function saveState(st) { writeText(DIR.state, JSON.stringify(st, null, 2)); }
function logAct(st, agent, action, status) {
  const e = { ts: Date.now(), t: hhmm(), agent, action, status: status || 'done' };
  st.log.unshift(e);
  if (st.log.length > 150) st.log.length = 150;
  ensureDir(DIR.data);
  fs.appendFileSync(DIR.log, JSON.stringify(e) + '\n');
  return e;
}

/* ================= tasks & gates ================= */
function taskId(type, vid) { return vid ? type + '@' + vid : type; }
function findTask(st, type, vid) { return st.tasks.find(t => t.type === type && t.video === (vid || null)); }
function waitingTasks(st) { return st.tasks.filter(t => t.status === 'waiting'); }
function createTask(st, type, vid) {
  const g = GATES[type];
  const t = { id: taskId(type, vid), type, video: vid || null, status: 'waiting', label: g.label, detail: g.detail, createdAt: Date.now(), decidedAt: null };
  st.tasks.push(t);
  logAct(st, 'skilltree', `gate opened — ${g.label.toLowerCase()}${vid ? ' (' + vid + ')' : ''}`, 'wait');
  return t;
}
function applyApprovalSideEffects(st, t) {
  if (t.type === 'pick-video') {
    const topic = t.recommendation || 'Untitled experiment';
    const vid = 'vid-' + String(st.videos.length + 1).padStart(3, '0');
    st.videos.push({ id: vid, topic, status: 'pre', createdAt: Date.now(), artifacts: {}, done: [] });
    logAct(st, 'skilltree', `video created — "${topic}" (${vid})`, 'done');
  }
  if (t.type === 'approve-upload' && t.video) {
    const v = st.videos.find(x => x.id === t.video);
    if (v) { v.status = 'live'; logAct(st, 'skilltree', `${t.video} is LIVE — published with your yes`, 'done'); }
  }
}
function approveTasks(st, selector) {
  const waiting = waitingTasks(st);
  const list = selector === 'all' ? waiting : waiting.filter(t => t.type === selector || t.id === selector);
  if (!list.length) return [];
  for (const t of list) {
    t.status = 'approved'; t.decidedAt = Date.now();
    applyApprovalSideEffects(st, t);
    logAct(st, 'human', `approved — ${t.label.toLowerCase()}${t.video ? ' (' + t.video + ')' : ''}`, 'approved');
  }
  return list;
}

/* ================= pipeline ================= */
function hasArtifact(v, out) { return v && v.artifacts && !!v.artifacts[out]; }
function reqsMet(st, a, vid) {
  for (const r of (REQ[a.slug] || [])) {
    if (r.video) { if (!vid) return false; }
    else if (r.videoLive) {
      const v = vid && st.videos.find(x => x.id === vid);
      if (!v || v.status !== 'live') return false;
    }
    else if (r.gate) {
      const t = findTask(st, r.gate, r.scope === 'channel' ? null : vid);
      if (!t || t.status !== 'approved') return false;
    }
    else if (r.artifact) {
      const has = r.scope === 'channel' ? !!st.channel[r.artifact] : hasArtifact(st.videos.find(x => x.id === vid), r.artifact);
      if (!has) return false;
    }
  }
  return true;
}
function collectInputs(st, a, vid) {
  const arts = (REQ[a.slug] || []).filter(r => r.artifact).map(r => r.artifact);
  const texts = [];
  for (const out of arts) {
    const rec = vid ? (st.videos.find(x => x.id === vid).artifacts[out]) : st.channel[out];
    if (rec) { const body = readText(p(ROOT, rec.file)); if (body) texts.push(`### artifact: ${out}.md\n${body.slice(0, 3500)}`); }
  }
  return texts;
}
function runAgent(st, a, vid) {
  const v = vid ? st.videos.find(x => x.id === vid) : null;
  const topic = v ? v.topic : st.settings.channelTheme;
  const rnd = mulberry32((a.slug.length * 7919 + (vid ? vid.length : 0) * 31 + st.runs * 13) | 0);
  const ctx = { topic, counters: st.counters, brand: null, scoredRows: null, chapters: null, rnd };
  // wire channel artifacts into sim context where they matter
  if (a.out === 'scored' && st.channel.outlines) ctx.scoredRows = buildScoredRows(st);
  if (a.out === 'pitch' && st.channel.brands) { const m = /1\. \*\*([^*]+)\*\*/.exec(readText(p(ROOT, st.channel.brands.file)) || ''); ctx.brand = m ? m[1] : null; }
  if (a.out === 'description' && v && v.artifacts['chapters-final']) ctx.chapters = (readText(p(ROOT, v.artifacts['chapters-final'].file)) || '').split('\n').filter(l => /^\d+:\d\d/.test(l)).join('\n');

  let via = 'sim';
  let text = null;
  if (a.llm && LLM_CLI && llmCalls < llmBudget) {
    const out = llm(buildPrompt(a, ctx));
    if (out) { text = out; via = 'llm'; }
  }
  if (!text) { const fn = SIM[a.out]; if (!fn) { console.error('no generator for ' + a.out); return; } text = fn(ctx); }

  const dir = vid ? p(DIR.output, vid) : p(DIR.output, 'channel');
  const rel = path.relative(ROOT, p(dir, a.out + '.md'));
  writeText(p(dir, a.out + '.md'), text);

  const rec = { file: rel, agent: a.slug, at: Date.now(), via };
  if (vid) v.artifacts[a.out] = rec; else st.channel[a.out] = rec;
  if (vid) v.done.push(a.slug); else st.channel.done.push(a.slug);
  if (a.counter) st.counters[a.counter[0]] = (st.counters[a.counter[0]] || 0) + a.counter[1];

  if (a.gate) {
    const t = createTask(st, a.gate, vid);
    if (a.gate === 'pick-video' && ctx.scoredRows) {
      const m = /(\d+)\. \*\*([^*]+)\*\* — (\d+)/.exec(ctx.scoredRows);
      if (m) t.recommendation = m[2];
      t.scored = ctx.scoredRows;
    }
    logAct(st, a.slug, `${a.gate} gate — ${GATES[a.gate].label.toLowerCase()} (${via})`, 'wait');
    console.log(`  [${hhmm()}] ${a.slug.padEnd(18)} → artifact ${a.out}.md · GATE ${a.gate} waiting on you`);
  } else {
    logAct(st, a.slug, `${vid ? vid + ' · ' : ''}${a.out}.md (${via})`, 'done');
    console.log(`  [${hhmm()}] ${a.slug.padEnd(18)} → ${rel.replace('output/', '')} (${via})`);
  }
}
function buildScoredRows(st) {
  const body = readText(p(ROOT, st.channel.outlines.file)) || '';
  let titles = body.split(/\n(?=#{2,3} )/).slice(1)
    .map(s => (/^#{2,3}\s+(.+?)\s*$/m.exec(s) || [null, s.split('\n')[0]])[1].trim())
    .map(t => t.replace(/^(\d+\.\s*)/, ''));
  if (!titles.length) titles = [st.settings.channelTheme];
  const rnd = mulberry32(2026);
  return titles.slice(0, 5).map((t, i) => `${i + 1}. **${t}** — ${82 - i * 6 - Math.round(rnd() * 4)}/100  (demand ${45 - i * 5} · effort ${30 - Math.round(rnd() * 6)} · freshness ${25 - Math.round(rnd() * 5)})`).join('\n');
}
function runPipeline(st) {
  let actions = 0;
  for (let pass = 0; pass < 4; pass++) {
    let progress = 0;
    for (const a of ROSTER.filter(x => x.scope === 'channel')) {
      if (st.channel.done.includes(a.slug) || !reqsMet(st, a, null)) continue;
      runAgent(st, a, null); progress++; actions++;
    }
    for (const v of st.videos) {
      if (v.status === 'archived') continue;
      if (hasArtifact(v, 'script-final') && !findTask(st, 'record', v.id)) {
        createTask(st, 'record', v.id); progress++;
      }
    }
    for (const a of ROSTER.filter(x => x.scope === 'video')) {
      for (const v of st.videos.filter(x => x.status !== 'archived')) {
        if (v.done.includes(a.slug) || !reqsMet(st, a, v.id)) continue;
        runAgent(st, a, v.id); progress++; actions++;
      }
    }
    if (!progress) break;
  }
  return actions;
}

/* ================= commands ================= */
function cmdInit() {
  const k = writeKnowledge(true), a = writeAgents(true);
  const existing = readText(DIR.state);
  if (existing) { writeText(DIR.state + '.bak', existing); console.log('backed up previous state to data/state.json.bak'); }
  saveState(freshState());
  console.log(`init: wrote ${k} knowledge files, ${a} agent workflow files (41 total), fresh state.`);
  console.log(`next: node skilltree.js run`);
}
function cmdAgents() {
  console.log('The 41 agents:\n');
  for (const dept of DEPT_ORDER) {
    const d = DEPTS[dept];
    const list = ROSTER.filter(a => a.dept === dept);
    console.log(`  ${d.hex} ${d.name.padEnd(11)} ${list.map(a => a.slug).join(', ')}  (${list.length})`);
  }
  console.log('\nEvery agent reads its own agents/<dept>/<slug>.md before it works.');
}
function cmdRun(opts) {
  const st = loadState();
  st.runs++;
  if (!opts.noLlm) detectLLM(); else LLM_CLI = null;
  llmBudget = opts.maxLlm;
  const waiting0 = waitingTasks(st).length;
  console.log(`run #${st.runs} · llm: ${LLM_CLI ? 'available (budget ' + llmBudget + ')' : 'off — deterministic simulation'}${waiting0 ? ' · ' + waiting0 + ' gate(s) already waiting' : ''}\n`);
  let actions = runPipeline(st);
  if (opts.auto) {
    for (let i = 0; i < 8; i++) {
      const w = waitingTasks(st);
      if (!w.length) break;
      console.log(`\n--auto: approving ${w.length} gate(s): ${w.map(t => t.id).join(', ')}`);
      approveTasks(st, 'all');
      actions += runPipeline(st);
    }
  }
  saveState(st);
  const w = waitingTasks(st);
  console.log(`\n${actions} agent action(s) this run.`);
  if (w.length) {
    console.log(`\nWAITING ON YOU (${w.length}):`);
    for (const t of w) console.log(`  · ${t.id.padEnd(28)} ${t.label} — node skilltree.js approve ${t.type}`);
    console.log(`\nNothing proceeds without your yes. Approve, then run again.`);
  } else {
    console.log(`Pipeline idle: every branch is either done or blocked on nothing. All clear ✓`);
  }
  console.log(`state: data/state.json · log: data/agent-log.jsonl · dashboard: node skilltree.js dashboard`);
}
function cmdApprove(selector) {
  const st = loadState();
  const w = waitingTasks(st);
  if (!selector) {
    if (!w.length) { console.log('Nothing is waiting on you ✓'); return; }
    console.log('WAITING ON YOU:\n');
    for (const t of w) console.log(`  ${t.id.padEnd(30)} ${t.label}\n${' '.repeat(32)}${t.detail}\n${' '.repeat(32)}→ node skilltree.js approve ${t.type}\n`);
    return;
  }
  const approved = approveTasks(st, selector);
  saveState(st);
  if (!approved.length) { console.log(`No waiting gate matched "${selector}". Try "approve" alone to list the queue.`); return; }
  for (const t of approved) console.log(`approved: ${t.id} — ${t.label}`);
  console.log(`\nnext: node skilltree.js run`);
}
function cmdStatus() {
  const st = loadState();
  const w = waitingTasks(st);
  console.log('CHANNEL ARTIFACTS');
  for (const [out, rec] of Object.entries(st.channel)) {
    if (out === 'done') continue;
    console.log(`  ${out.padEnd(20)} by ${rec.agent} (${rec.via}) → ${rec.file}`);
  }
  console.log(`\nVIDEOS (${st.videos.length})`);
  for (const v of st.videos) {
    const arts = Object.keys(v.artifacts);
    console.log(`  ${v.id} [${v.status}] "${trimTopic(v.topic, 58)}"`);
    console.log(`    artifacts (${arts.length}): ${arts.join(', ')}`);
  }
  console.log(`\nCOUNTERS`);
  for (const [k, val] of Object.entries(st.counters)) console.log(`  ${k}: ${val}`);
  if (w.length) {
    console.log(`\nWAITING ON YOU (${w.length})`);
    for (const t of w) console.log(`  · ${t.id} — ${t.label}`);
  } else console.log(`\nNo gates waiting ✓`);
}
function cmdLog(n) {
  const st = loadState();
  const rows = st.log.slice(0, n || 12);
  for (const e of rows) console.log(`  ${e.t}  ${e.agent.padEnd(18)} ${e.action.padEnd(58)} ${e.status}`);
  const wait = waitingTasks(st).length;
  console.log(`\n${st.log.length} entries in this session · ${wait} gate(s) waiting on you`);
}

/* ================= dashboard ================= */
function cmdDashboard() {
  const st = loadState();
  const tpl = readText(DIR.template);
  if (!tpl) { console.error('dashboard-template.html missing next to skilltree.js'); process.exit(1); }
  const rosterByDept = {};
  for (const a of ROSTER) (rosterByDept[a.dept] = rosterByDept[a.dept] || []).push(a);
  const scriptsWritten = st.videos.reduce((n, v) => n + (hasArtifact(v, 'script') ? 1 : 0), 0);
  const stats = [
    ['Outlines found', st.counters.outlinesFound || 0, 'youtube'],
    ['Scripts written', scriptsWritten, 'spark'],
    ['Thumbnail concepts', st.counters.thumbnailConcepts || 0, 'drive'],
    ['Short-form moments', st.counters.momentsFound || 0, 'tiktok'],
    ['Comments drafted', st.counters.commentsDrafted || 0, 'youtube'],
    ['Sponsor pitches', st.counters.brandsFound || 0, 'mail'],
  ];
  const waits = waitingTasks(st).map(t => ({ id: t.id, type: t.type, label: t.label, detail: t.detail, video: t.video, cmd: 'node skilltree.js approve ' + t.type }));
  const log = st.log.slice(0, 9).map(e => ({ t: e.t, agent: e.agent, action: e.action, st: e.status }));
  const wf = DEPT_ORDER.map(dept => ({
    dir: dept + '/',
    color: DEPTS[dept].hex,
    files: rosterByDept[dept].map(a => ({ f: a.slug + '.md', owner: nameFromSlug(a.slug), num: ROSTER.indexOf(a) + 1, dept, steps: a.steps, guards: a.guards, gate: a.gate || null })),
  }));
  const data = {
    generatedAt: new Date().toLocaleString(),
    runs: st.runs,
    llm: !!LLM_CLI,
    videos: st.videos.map(v => ({ id: v.id, topic: v.topic, status: v.status, artifacts: Object.keys(v.artifacts).length })),
    stats, waits, log, wf,
    totals: { agents: ROSTER.length, gates: Object.keys(GATES).length, tasksDone: st.tasks.filter(t => t.status === 'approved').length, artifacts: st.videos.reduce((n, v) => n + Object.keys(v.artifacts).length, 0) + Object.keys(st.channel).filter(k => k !== 'done').length },
  };
  const html = tpl.replace('/*__DATA__*/', 'window.__ST__=' + JSON.stringify(data) + ';');
  writeText(DIR.dashboard, html);
  console.log(`dashboard regenerated from real state → dashboard.html (${waits.length} gate(s) waiting)`);
}

/* ================= main ================= */
function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || 'help';
  const flag = s => argv.includes(s);
  const val = (s, d) => { const i = argv.indexOf(s); return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) || d : d; };
  const opts = { auto: flag('--auto'), noLlm: flag('--no-llm'), maxLlm: val('--max-llm', 14) };
  switch (cmd) {
    case 'init': cmdInit(); break;
    case 'agents': cmdAgents(); break;
    case 'run': cmdRun(opts); break;
    case 'approve': cmdApprove(argv[1]); break;
    case 'status': cmdStatus(); break;
    case 'log': cmdLog(Number(argv[1]) || 12); break;
    case 'dashboard': detectLLM(); cmdDashboard(); break;
    default:
      console.log(`SkillTree — the automation that runs the channel with 41 AI agents.

  node skilltree.js init        write knowledge/ + all 41 agent .md files + fresh state
  node skilltree.js run         run the pipeline until every branch hits a gate
     --auto                     auto-approve every gate (one-command demo)
     --no-llm                   force deterministic simulation (no AI calls)
     --max-llm N                cap LLM calls per run (default 14)
  node skilltree.js approve     show the approval queue (your yes goes here)
  node skilltree.js approve <type|all>   pass a gate
  node skilltree.js status      what exists, what is done, what waits
  node skilltree.js log [n]     last n agent log entries
  node skilltree.js agents      the 41-agent roster
  node skilltree.js dashboard   regenerate dashboard.html from real state`);
  }
}
main();

