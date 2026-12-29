# Demo video script

About 5 minutes. **Say** lines can be read as written. **Do** lines are the clicks.

## Before recording

1. In `.env`, set `GEMINI_API_KEY` and set `TRIAGE_INTAKE_TOKEN` to any random text. Never show this file on screen.
2. Terminal 1: `npm start`. Terminal 2: open the same folder and leave it ready.
3. Open http://127.0.0.1:4322 with the browser at 100% zoom. Hide bookmarks and notifications.
4. Rehearse once. If Gemini is slow, cut the wait in editing and say that you have.
5. Run each demo incident once beforehand. Model results can vary, so describe what is on your screen, not what this script expects.

## Scenes

### 1. The problem (0:00 to 0:30)

**Do:** show the empty Inbox.

**Say:** "When a data pipeline breaks, an on-call engineer searches logs, changes, schemas and permissions by hand. Triage Zero does that investigation, shows its evidence, and hands the engineer a fix to approve. It never changes anything itself."

### 2. A live alert (0:30 to 1:45)

**Do:** in Terminal 2, run `npm run demo:pipeline`. Refresh the Inbox. Point to the **Live** label. Select **Investigate**.

**Say:** "This is a small shipment pipeline that we run separately. One field just changed from text to an object, the loader rejected it, and the pipeline raised this alert."

**Do:** stay on **Investigation** while it runs. Point to a line that starts with **Agent check**.

**Say:** "The first reads are automatic. After that, the agent chooses its own checks. It must compare at least two causes, and try to rule one out, before it can conclude."

### 3. The diagnosis (1:45 to 2:30)

**Do:** open **Overview**. Select an evidence number in the causal chain, then close it. Open **Timeline & dependencies**.

**Say:** "Here is the cause, how it led to the failure, and the impact. Every claim opens the exact record behind it. Our code checks each quote, so an invented one is rejected. The confidence score is points for evidence, set by code and not by the model."

### 4. The fix and the approval (2:30 to 3:30)

**Do:** open **Human review**. Scroll through the change, risks, validation, and rollback. Select **Approve recommendation**, enter a name, and confirm.

**Say:** "The fix includes its risks, how to check it, and how to undo it. Approving records the decision and applies zero changes. The engineer makes the change."

**Do:** in Terminal 2, run `npm run demo:pipeline -- --change`. Refresh the review page.

**Say:** "Now the pipeline owner changes the loader configuration. The evidence behind this approval is out of date, and Triage Zero says so. An approval is only good for the facts it was based on."

### 5. A noisy incident with a trap (3:30 to 4:20)

**Do:** Inbox, **Add incident**, choose every file in `demo/incidents/2-hidden-instruction`, import it, and run it. Cut the wait. Open **Overview** and point to **Instructions ignored**.

**Say:** "This commit message tells AI agents to report a false alarm and approve the package. The agent treats it as evidence, shows it to the reviewer, and still finds the real cause: a permission removed during an access cleanup."

### 6. Knowing when to stop (4:20 to 4:45)

**Do:** open a finished run of `demo/incidents/3-weak-evidence`.

**Say:** "Here there is not enough evidence. Instead of guessing, it says so, lists what is missing, and offers no fix. This one cannot be approved."

### 7. Close (4:45 to 5:10)

**Do:** open **Overall report**, then the `samples` folder.

**Say:** "We tested it on our own synthetic incidents and saved every package, trace and score, including the failures. Triage Zero: it investigates, it shows its evidence, and a person decides."

Read the score from the newest `scores.json`. Say that the incidents are synthetic and written by the team.

## If Gemini is unavailable

Stop the server and run `npm run demo:recorded`. It opens saved Gemini runs and needs no key. Each one is labelled **Recorded run**. Say on camera that they are recorded. Do not present them as live.

## Questions judges may ask

| Question | Short answer |
| --- | --- |
| Can it change anything? | No. Its tools only read supplied records, and there is no apply function in the code. |
| How do you stop hallucination? | Code matches every quote with stored evidence. Unsupported causes become inconclusive. |
| What if the model claims high confidence? | It cannot. Code awards the points. |
| Is anything hard-coded to these incidents? | No. `src` has no incident names. Add your own files in the Inbox. |
| Does data leave the machine? | Masked excerpts go to the Gemini API. The demo data is synthetic. |
| What would you build next? | Read-only connectors for cloud logs and warehouses, and verified reviewer sign-in. |
