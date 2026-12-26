# Spec: Auto, a model choice Realm makes for each new session

Date: 2026-12-21. Issue: #1117. Status: **for approval, nothing built.**

The ask: turn on a mode that sends each task to the best model, given your subscriptions, your usage
limits, your preferences, and how hard the task is. The issue suggests a proxy plus Jev.

## Recommendation

- **Route in realm-server, not in a proxy.** Choose on a session's first message. Later, choose again
  between turns, but only when the move is worth its cost.
- **The person writes the preferences.** For easy, normal and hard tasks, they list the models they want,
  best first. Sub-agents can have lists of their own. Auto never adds a model that is not listed.
- **A judge decides how hard the task is.** Laya, Realm's local model, is the goal. Until it passes a
  measured bar, one call does the job, on Claude or Codex as the person prefers. Limits and preferences are
  plain code.
- **Auto is off until picked, and it always names the model it chose.**

## What exists today

| Piece | Where | What it gives Auto |
|---|---|---|
| Re-pointing an unused session | `switchAgent`, `apps/server/src/sessions/service.ts` | Before the first event, changing agent only updates the row. There is no hand-off note and no engine to stop |
| Plan limits | `apps/server/src/limits/service.ts`, `packages/contracts/src/plan-limits.ts` | Usage windows, reset times and alerts, plus `windowPace` and `currentAlert` |
| Model list | `delegableModels`, `apps/server/src/delegation/models.ts` | Every model this Mac can run, once each, with whether its agent is ready |
| Failover | `apps/server/src/sessions/failover.ts` | Moves a turn to another agent after a usage limit, along a chain the person wrote |
| One-shot model calls | `generateSessionTitle`, `packages/adapters/src/claude/` | The pattern for a call with no tools, already made on each first message |

## Where routing happens

```mermaid
flowchart LR
  A[First message on an Auto session] --> B[Judge: easy, normal or hard]
  B --> C[Choose from that list by readiness and limits]
  C --> D[Re-point the session]
  D --> E[Start the engine]
  E --> F[Later messages stay, unless a move is worth it]
```

**Why the first message.** Each model has its own prompt cache. Claude Code's docs say that after a
switch "the next request reads the entire conversation history with no cache hits"
([prompt caching](https://code.claude.com/docs/en/prompt-caching.md)). A change of agent also needs a
hand-off note. #1220 measured a message sent right after such a switch at 16 seconds. On the first
message there is no cache and no conversation to lose.

LangChain routes its coding agent the same way, once per thread. It reports a 64% lower median cost with
no measurable change in quality, over 973 threads
([write-up](https://www.langchain.com/blog/how-to-build-a-model-router-in-the-harness)). Its baseline was
always the top model on per-token prices, so the number does not carry over to subscriptions.

**Why not a proxy.**

1. It cannot make the choice we want. A proxy sits behind one CLI, and Claude Code "doesn't support
   routing Claude Code to non-Claude models through any gateway"
   ([gateways](https://code.claude.com/docs/en/llm-gateway.md)).
2. It sees single API requests, so it would switch models mid-conversation and lose the cache.
3. It may break Anthropic's terms, which do not let developers "route requests through Free, Pro, Max, or
   Ultra plan credentials on behalf of their users"
   ([legal](https://code.claude.com/docs/en/legal-and-compliance.md)). The page does not mention local
   proxies, so this is our reading. Running the unmodified CLI, as Realm does now, avoids the question.

### Between turns

Auto never moves a session during a turn. Between turns it moves for two reasons only:

1. The new message is harder than the model was chosen for. Auto moves up, never down. An easy follow-up
   stays, because rereading the conversation on a cheaper model can cost more than it saves.
2. The current plan has run out.

It prefers another model on the same agent, which needs no hand-off note. #1220 makes both kinds of move
usable, so this step builds on it. Choosing on the first message does not need #1220.

### Sub-agents

A sub-agent always starts a new conversation, so choosing its model never costs a cache. Today a sub-agent
with no named model takes its lead's (`place` in `agent-run.ts`). With Auto on, it uses the sub-agent lists. A
model named by the person or the lead still wins.

The lead has just planned the work, so it can say how hard each part is when it starts the sub-agent. That
costs no extra call. The judge steps in only when the lead does not say.

## How it chooses

```ts
type Difficulty = "easy" | "normal" | "hard";
type AutoEntry = { agentKind: AgentKind; model: string; effort: string | null };
type AutoLists = Record<Difficulty, AutoEntry[]>; // best first, written by the person
type AutoPolicy = { sessions: AutoLists; subagents: AutoLists | null }; // null: same as sessions
type AutoChoice = { entry: AutoEntry; difficulty: Difficulty; why: string };
```

`chooseAuto(difficulty, lists, probes, limits, mode, now)` is a pure function in `packages/contracts`.

1. Start with the list for that difficulty. If nothing on it can run, try the next harder list, never an
   easier one.
2. Skip an entry if its agent is not ready, cannot run the session's permission mode, or has used up its
   plan.
3. Take the first entry whose plan has no alert and is not `ahead` in `windowPace`. If every entry is
   under pressure, take the first that can run.
4. If nothing on any list can run, use the model the session would have had without Auto, and say so.

Step 3 needs care. `plan-limits.ts` leaves warnings to the provider, and Codex sends none before a limit
is hit. Auto uses `windowPace` only to order entries you already approved. It never shows a warning.

### Signals

| Signal | Source | Known gap |
|---|---|---|
| Difficulty | The judge below | A short message can hide hard work |
| Limits | `PlanLimitsService` | Claude has one row for all its accounts. Readings arrive only while Claude runs, so they can be old |
| Per-model limits | Windows such as `model:Fable` | They must count against that model only |
| Preferences | The lists | None |
| Agents with no limit data | Cursor, Gemini and every other ACP agent | Left out of the first version |

### Judging difficulty

| | Laya | Claude or Codex call | Fixed rules | Jev |
|---|---|---|---|---|
| Runs | On this Mac | The person's own login | On this Mac | TypeSafe's hosted API |
| Message goes to | Nobody | Anthropic or OpenAI | Nobody | TypeSafe, a new recipient |
| Speed | 35 to 64 ms once loaded | About 2 s on Claude, 5 to 16 s on Codex | Instant | Not documented |
| Main problem | About 2.4 GB of memory, and unproven on this question | Uses a little quota | Misses "fix the flaky test" | A separate API key |

**Laya fits best if it is accurate.** It is private, uses no quota, and is fast enough to judge every
message, which choosing between turns needs. Two things stand in the way today:

- **Accuracy.** On the screen decisions Realm tested, untrained Laya was right 40% to 61% of the time, and
  its confidence did not separate right from wrong. Nobody has tested it on task difficulty.
- **Memory.** Realm loads Laya on demand and stops it when idle, so a new session would often wait for it
  to load. That time is not measured. Under memory pressure Realm should not load it at all (#610).

So Laya earns the job the way it does elsewhere in Realm. The Claude or Codex call decides at first, and
Laya answers the same question in Shadow. Their disagreements, and any model the person changes by hand,
become its test and training data. Laya takes over once it passes the bar in "Order of work".

**Claude or Codex is the person's choice.** A "Judge with" setting starts on the agent they use now. Realm
never sends the message to an agent that is not chosen there. The judge is one function that tries these in
order:

1. Laya, once it has passed and is loaded.
2. One call on the chosen agent, if it is signed in and has room. The Codex call is new code.
3. Rules, if that call fails or takes too long. They mark a task easy only when it is plainly small, such
   as a rename or a typo. Everything else is hard.

### What we measured

**Speed.** One Claude Opus 5.5 call took 2.2 s at the median in two runs of 52 messages, from 1.6 to 6.3 s. Six
Codex calls on GPT-6.3 Astra at low effort took 5.1 to 15.6 s. Each call started a new CLI on a heavily loaded
Mac, so both numbers include that start. Realm already keeps a Codex app-server running for sessions, and a
call through it may be faster. In an earlier run on 12 invented prompts, Haiku 5.5 was no faster than Opus
5.5, so the Claude call can use `BACKGROUND_MODEL`.

**One space.** We judged 52 real messages from one Realm space with Opus 5.5, using two sets of instructions,
one call per message each time:

| Message | Count | Hard, when asked about size and difficulty | Hard, when asked what is unknown |
|---|---|---|---|
| First message from the person | 3 | 2 | 1 |
| Later message from the person | 34 | 16 | 14 |
| Brief for a sub-agent, cut at 2,000 characters | 15 | 15 | 11 |

The author has not marked these, so this is not an accuracy score. It does show three things:

- **The instructions decide the outcome.** The first set called every sub-agent brief hard because the briefs
  are long. If nearly everything is hard, Auto always picks the top model and is no use.
- **The judge should ask what is unknown.** Under the second set, several briefs that spell out their steps
  became normal.
- **A later message needs context.** A reply such as "yes" or "do the second one" means nothing alone. Between
  turns, the judge must also see the end of the last answer.

**First messages from eight spaces.** We then took 39 first messages the same person had typed, each cut at
2,000 characters, and used the second set of instructions. Opus 5.5 judged each one twice and Sonnet 5.6 once:

| Judge | Easy | Normal | Hard |
|---|---|---|---|
| Opus 5.5, first run | 3 | 5 | 31 |
| Opus 5.5, second run | 2 | 5 | 32 |
| Sonnet 5.6 | 2 | 13 | 24 |

- **Easy looks safe.** The three messages that Opus called easy needed only one to three tool calls before the
  person wrote again.
- **Opus is steady.** Its two runs agreed on 37 of 39.
- **Opus may say hard too often.** On seven messages it said hard and Sonnet said normal. If more than two of
  the seven are really normal, Opus fails the second limit in "Order of work".
- **Difficulty alone moves few sessions for this person.** They open sessions with large tasks, so about four in
  five would go to the hard list. Most of their sub-agent briefs above were judged hard too. For them, Auto
  helps mostly by choosing a plan with room.

## What you see

- **Picker.** One **Auto** row sits above the agent groups. Its line reads "Picks from your lists when you
  send the first message."
- **Chip.** It says "Auto" before the first message, then "Auto · Opus 5.5" with the agent's mark.
- **Transcript.** One line gives the reason: "Auto chose Opus 5.5. Hard task. Codex is using its weekly
  limit faster than usual."
- **Changing it.** Picking any model turns Auto off for that session.
- **Settings.** Three rows sit beside Failover and use its ordered chips: "For easy tasks", "For normal
  tasks" and "For hard tasks". Each starts with the model you use now, so turning Auto on changes nothing
  until you add another. A switch gives sub-agents their own three rows. "Judge with" sits below them.

## Decisions for Carlton

1. **Does Auto fit "never downgrade"?** `background-model.ts` states the rule, and the changelog promises
   "No cheaper models behind your back." Auto can pick a cheaper model, but only one the person listed,
   and it says so. Someone can also list one model at three effort levels.
2. **Is "Auto" the right name?** Claude Code has an `auto` permission mode, and some agents list their own
   Auto model.
3. **Is a new session column fine?** `model: null` already means the agent's default, so Auto needs its
   own flag. The reason goes in a new `routed` event.

## Not planned yet

- Splitting one turn across models.
- Using the Auto lists as the Failover chain. Failover keeps its own setting, and it picks an agent rather
  than a model.
- Agents other than Claude and Codex.
- Choosing between two accounts of one agent. Failover leaves that to the person today.
- Quick chat, whose engine starts before the first message, and sessions hosted on another computer.

## Order of work

Each step is one pull request that works without the next.

1. **Auto for new sessions on desktop.** This covers the choice function, the Claude or Codex judge, the
   rules, the picker row, the transcript line and the lists. Proof: a live check in quiet mode sends an
   easy message, a hard one, and a hard one with the first plan marked full. It saves screenshots and the
   `routed` events.
2. **Auto for sub-agents,** with their own lists.
3. **Laya as the judge.** It runs in Shadow first and takes over only if it passes.
4. **Moves between turns.** This comes after Laya, because a 2-second call on every message is too slow.

Claude limits per account and the phone's picker are separate changes that can land at any point.

**The bar for any judge.** The author of a set of real messages marks the wrong answers. The judge passes if
it calls no more than 1 in 10 hard tasks easy, and no more than 1 in 4 easy or normal tasks hard. The second
limit matters as much as the first, because a judge that always says hard would pass the first. The Claude
call takes this test before step 1. The 39 first messages above are a start, but they come from one person.
