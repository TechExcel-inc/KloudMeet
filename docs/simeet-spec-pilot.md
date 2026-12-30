# SiMeet coding spec pilot

Select a SiMeet Coding and Testing Spec and choose **Generate Writing**. In the review dialog, choose an assistant under **Continue with** and select **Continue**. The review uses the current SiMeet environment. Meeting summaries run independently. **Review in Product** on a saved spec preserves the original and lets you edit the revision prompt.

## Run the local bridge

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
