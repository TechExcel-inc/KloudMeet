# SiMeet coding spec pilot

The recording manager can opt in by adding `?pilotSpec=1` to the recording URL. Open AI Write, select a saved SiMeet coding spec or one suggested SiMeet coding and testing topic and choose **Review in Product**. Reviewing a saved spec creates a separate version on approval and preserves the original. Ordinary recording links and non-engineering suggestions keep the existing flow. Set `SIMEET_DISABLE_SPEC_REVIEW=1` on the meeting server to disable review requests.

## Run the local bridge

Use a signed-in Codex CLI with GPT-6.3 Astra available, Chrome, and the EAD Pilot checkout with its Codex companion, built MCP server and ead-test Playwright dependencies. From KloudMeet, run the following command with Node 22.9 or newer.

```sh
node --env-file-if-exists=../EAD_Pilot/mcp-eadpfm/.env scripts/spec-pilot/server.mjs
```

For a different checkout set `EAD_PILOT_ROOT` and adjust the env-file argument. The Pilot X route uses its Codex App Server backend. The Codex + MCP route also reads the linked product map using the plugin’s stdio API. It requires valid EADPFM_API_URL and EADPFM_API_TOKEN settings for the matching EAD account. Only map metadata and node titles are added to the prompt. Never paste API tokens into SiMeet.

## Walkthrough and approval

1. Check the transcript excerpts and environment. Get the one-time code from the local bridge using the link in the review and allow local network access if Chrome asks. The bridge only listens on 127.0.0.1:5197.
2. Sign in to the separate Chrome window. Demo the feature manually and capture the relevant screens. Use isolated local data for tests that change state. The bridge masks input fields and embedded frames. Check screenshots for other private information before sending them. Remove any sensitive capture.
3. Explore sends the last screenshot to Astra. It may open an allowlisted control. Check the next screenshot and edit the scope. When an extra capture is found during confirmation, review and confirm it before drafting. The bridge allows six screenshots and closes idle sessions after 30 minutes.
4. Read and edit the draft. Preview uses a local browser voice where available. Closing the review discards unsaved work. **Approve and File** saves a shared LiveDoc and requests ProjectOne filing. Check filing status separately. The approved player uses the normal narration service and recording permissions. No database migration is required.

## Verification

Run `npm test` and `npx tsc --noEmit`. Use a test recording to check host and viewer behavior, cancelled reviews, changed screenshots, stale suggestions, duplicate submission and timeline seeking. Confirm the ProjectOne attachment only with an authorized test project. A bridge health check is available at `http://127.0.0.1:5197/health`. To stop the pilot locally, stop the bridge and reopen the ordinary recording URL.
