# SiMeet coding spec pilot

Select a SiMeet Coding and Testing Spec and choose **Generate Writing**. In the review dialog, choose an assistant under **Continue with** and select **Continue**. The review uses the current SiMeet environment. Meeting summaries run independently. **Review in Product** on a saved spec preserves the original and lets you edit the revision prompt.

## AI Write in Pilot X Desktop

In SiMeet, open **Improve AI Write** and choose **Pilot X for Codex** or **Pilot X for Claude Code** under **Write with**. If the local service is offline, the choice opens the installed Pilot X desktop app. Allow the browser to open Pilot X and reach the local network if prompted. SiMeet checks readiness for the chosen assistant and waits for it before submitting. **Meeting content only** skips Pilot X. Cursor and Copilot require their configured read-only adapters.

When you select **Improve this write**, Pilot X brings the chosen window forward once it accepts the authorized request. **Agent view – Pilot X Run Wizard** shows the writing steps and elapsed time. **Run in background** restores the workspace. Select the run in Agent Sessions to reopen it. While a separate turn is active the writing job stays in the background. **Show Pilot X** brings it back without starting another job. Older services use the desktop launch link on submit. No background connection check, timing estimate or prompt suggestion activates a window.

The wizard temporarily allocates roughly 20% to stages, 30% to activity and 50% to previews. The usual Agent split returns when you leave the wizard. **Storyboard** shows generated excerpts, proposed layouts and workflow diagrams. Source checks match cited line numbers to supplied lines. They do not verify the claims themselves. **Live product** keeps your browser tabs available for manual testing. Choose a scene and add review notes, then copy them into **Other improvements**. Notes last for the current run.

**AI Play** becomes available during presenter rendering for production replays. Open it to check the narration and timing. The embedded view uses normal SiMeet access checks. Use the browser card when the signed-in session is in your browser. The progress bar reflects saved scenes. Multiple HD scenes can take several minutes.

**Review in Product** prefers a running desktop with native spec support. It uses the same signed-in account checks and single-use review ticket as the browser plugin. Older installations can still use the browser plugin. The desktop acknowledges a review when the authenticated workspace claims its ticket.

**End with an avatar recap** lets you edit the closing instructions. The lead presenter gives the takeaway and a second compatible presenter can cover the next step. Both use the selected narration voice. The last presenter stays on screen at the end. Without a closing video, the closing frame uses the opening theme and combines duplicate portraits.

Pilot X returns topic sections, evidence references, visual suggestions and the requested introduction and closing lines. SiMeet saves the revision, prepares narration and queues avatar video rendering. When an introduction or recap is selected, SiMeet also schedules up to four short HD presenter clips across eligible topics. Screens and diagrams take priority. The writer can suggest a floating, half-screen or full-screen layout. SiMeet checks speaker attribution and spaces clips across topics.

Keep SiMeet open until it accepts the draft. For a new Pilot draft or an in-place improvement on desktop, the browser gives Pilot X a one-hour status receipt and the meeting playback path. Pilot X checks preparation independently for up to 45 minutes. The receipt authorizes only a status check for that revision. **Ready to play** appears after narration and any expected presenter clips are available. Select **Open AI Play in SiMeet** to open the updated write in the default browser. The card belongs to the current wizard run. A later run replaces it. The AI Play presentation is interactive. Exporting a single video file is a separate action.

The app owns a single writing service on 127.0.0.1 port 5197. The launch link only selects a host. The local service checks assistant readiness independently of the desktop windows on ports 5295 and 5296. The browser must still obtain an origin-bound grant before sending meeting content. Reconnecting never replays a submitted job.

### Build the macOS developer preview

With the Pilot X desktop build prerequisites installed, run `bash scripts/spec-pilot/build-desktop.sh` from the SiMeet checkout on the target Mac. It builds the desktop app, bundles this version of the writing service and its screenshot dependencies, then signs and verifies the staged app. Set `EAD_PILOT_ROOT` to the Pilot X checkout if needed. The final line prints the app path. For a distribution build, run `node scripts/spec-pilot/package-desktop.mjs "$APP/Contents/Resources/app"` on the staged app before distribution signing. Older builds without this service need an update.

## Standalone development bridge

Use a signed-in Codex CLI with GPT-6.3 Astra available, Chrome, and the EAD Pilot checkout with its Codex companion, built MCP server and ead-test Playwright dependencies. From KloudMeet, run the following command with Node 22.9 or newer.

```sh
node --env-file-if-exists=../EAD_Pilot/mcp-eadpfm/.env scripts/spec-pilot/server.mjs
```

For a different checkout set `EAD_PILOT_ROOT` and adjust the env-file argument. The Pilot X route uses its Codex App Server backend. The Codex + MCP route also reads the linked product map using the plugin’s stdio API. It requires valid EADPFM_API_URL and EADPFM_API_TOKEN settings for the matching EAD account. Only map metadata and node titles are added to the prompt. Never paste API tokens into SiMeet.

## Walkthrough and approval

1. Pilot X matches the product. On first use, select **Allow and continue** in the dialog. Older versions of the bridge may ask you to connect in a separate tab. The review continues automatically. A declined or expired request requires an explicit retry.
2. Pilot X opens a separate Chrome window for read-only checks. **Watch Live** brings that window forward when supported by the bridge. If asked, sign in there and resume exploration.
3. The selected assistant receives meeting evidence and screenshots to inspect the controls. Review the findings, remove sensitive captures and confirm the scope before drafting.
4. Review the draft and choose **Approve and Save** to save it. Closing the review discards unsaved work.

## Verification

Run `npm test` and `npx tsc --noEmit`. Use a test recording to check host and viewer behavior, cancelled reviews, changed screenshots, stale suggestions, duplicate submission and timeline seeking. Confirm the ProjectOne attachment only with an authorized test project. A bridge health check is available at `http://127.0.0.1:5197/health`. To stop the pilot locally, stop the bridge and reopen the ordinary recording URL.
