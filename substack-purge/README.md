# Substack Feed Purge

A Chrome extension that unsubscribes you from Substack publications by topic, in bulk.
By default it targets **AI** and **Politics** and leaves **Writing** and everything else alone.

## Install (once)
1. Download this `substack-purge` folder.
2. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked**, pick the folder.
3. Log in to substack.com in the same Chrome.

## Use
Click the extension icon to open the tool, then:
1. **Scan**: lists every publication you subscribe to and labels it AI / Politics / Writing / Mixed / Other from its name, description and recent post titles. The AI and Politics ones come pre-ticked.
2. **Review**: untick anything you want to keep. Edit the keyword lists if labels look wrong. Paid subscriptions are never pre-ticked (cancel billing yourself).
3. **Teach (once)**: press *Start teaching*, unsubscribe from one ticked publication the normal way in another tab, press *Stop teaching*. The tool copies the exact request Substack's site sent and reuses it.
4. **Dry run**, then **Unsubscribe selected**. It works through the list at about one every 2–3 seconds. *Stop* halts it. Download the CSV of what was removed if you ever want to resubscribe.

## Notes
- It uses your own logged-in session and Substack's internal web API, which is undocumented and can change. If a step fails, the error shows what Substack returned.
- Bulk actions on undocumented endpoints may be outside what Substack's terms expect; the human-pace delay keeps it close to normal use.
- Nothing leaves your browser: no servers, no API keys.
- Not yet covered: people you follow on Notes, and muted keywords (set those once in Substack's settings).
