# Glossia Bites

Student Home shows at most one reading per local day below **Create a Story**. Tap a word to look it up, hear it or save it to the Word Bank. **Translate** shows or hides the English text. The card header has the source link, a report flag and settings. Bites do not count toward stories, goals or streaks.

**Done** collapses the card into a checked **Today’s Bite** row and stops that day’s reminder. **View again** reopens the same reading, even after a refresh. Reopening never draws a second item or restarts the reminder. The next local day gets a new selection if one is available.

The sliders button opens preferences for facts, news, both or off. Pick Short (one sentence), Medium (two) or Long (three or four). Switching length keeps the same fact and resets Translate. The settings button remains available when the card is collapsed or hidden.

Set **Daily notification time** in local time and choose **Save time** or **Done**. The default is 14:00. Notifications start off and require a separate opt-in.

## Run the full app locally on Windows

1. Double-click `Open-Glossia-Dev.cmd` in the project folder. Leave the command window open while testing.
2. Enter a development OpenAI API key and a dedicated Supabase secret key for the project shown. Keep them out of chat and Git. The launcher uses the keys for this session only. The Supabase key has full database access. The current project shares data with the public site, so use test accounts.
3. Choose **Start local app**. Wait for Netlify Dev to be ready, then open [local Glossia](http://127.0.0.1:8889/) and sign in as a student. Ports 5173 and 5174 serve the frontend alone.
4. Check **Home** for a Bite. Change the length, try **Translate** and tap a word. Select **Done**, refresh and choose **View again** to check that the same reading returns. Opening Home can save the daily choice and use OpenAI credits. Press Ctrl+C in the command window to stop.

### Test a notification on this computer

With an active Bite, open **Glossia Bites settings** and choose **Send test notification**. Allow the local site to send notifications. Tap the alert to open the same Bite. Closing a test notification leaves the Bite on Home. The test uses the local push keys in the ignored `.env.bites.local` file, sends one Web Push message to this browser, and leaves the shared subscription table and daily scheduler alone. The browser may retain the site permission and local push subscription. Scheduled delivery remains off in the local launcher.

The launcher runs Netlify Dev locally with no linked site or deployment. It checks access to the facts and lists available OpenAI models before startup. It prefers the app's default model, then uses GPT-4.1 mini or GPT-5 mini if available. A successful startup does not check the actual generation request. Try tapping a word in a story to confirm it.

The Windows launcher uses Node 22.13+ and Netlify CLI 27.33.0 installed separately at `%LOCALAPPDATA%\Glossia\dev-tools`. To reinstall the pinned CLI with npm in PowerShell, run `npm install --prefix "$env:LOCALAPPDATA\Glossia\dev-tools" --save-exact netlify-cli@27.33.0`. Check the loopback bindings and Edge settings before changing CLI versions.

## Try the sample

From the project root, run `node dev/bites-preview.mjs` or `npm run demo:bites` and open [the sample student Home](http://127.0.0.1:53176/student/dashboard). The preview uses one Greek reading, stores reading preferences and saved words until the server stops, and does not send notifications. Restarting the server resets the sample.

The demo can send real translation reports. Configure `VITE_DEMO_REPORT_URL` and `VITE_DEMO_REPORT_KEY` in the ignored `.env.bites-demo.local` file using the Supabase project URL and a publishable key. Restart the demo. The banner shows **Live reports** when configured. Without those settings the report button stays disabled.

Choose the flag on the Home card. Sign in with an existing Glossia account. Review the excerpt, choose a reason and select **Send report**. Staff can check **Table Editor → public.content_reports** for a translation with an excerpt beginning `[Bites demo · #1]`. The demo uses a separate tab-scoped Supabase session for reporting. Sign out with the banner when finished. No report goes through the local sample storage.

Check the `source` column to see which flag was used. The Home card keeps the existing `bite_explore` identifier for full reading reports. The flag after tapping an individual word sends `bite_word_popup`. Older reports default to `unknown`.

During the Bites-only rollout, the live insert policy accepts only authenticated translation reports. Automated report deletion is disabled. Review these changes separately before a wider rollout.

## Enable Bites

1. On the intended Supabase project with Glossia’s existing profiles installed, run [bites.sql](../supabase/migrations/bites.sql) followed by [bites_seed.sql](../supabase/migrations/bites_seed.sql) as the migration owner. The seed contains 20 facts and no current news. To upgrade a previous Bites install, rerun only `bites.sql` before deploying the updated functions. It adds `notification_time` and `schedule_changed_at` to `public.bite_state` and updates the scheduling functions without resetting progress or subscriptions.
2. Make `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the existing `OPENAI_API_KEY` available to Netlify Functions. Use the same project as the frontend. `VITE_SUPABASE_URL` can supply the URL if available at runtime. Keep the service role and OpenAI keys server-side. The existing `OPENAI_TRANSLATION_MODEL` override also applies here.
3. To enable push, install the locked dependencies with `npm ci` and run `node netlify/create-bites-keys.mjs` **once** for this environment. It creates a private, Git-ignored `.env.bites.local` and refuses to overwrite one. Check the contact address. Copy `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` into the Netlify Functions environment and keep a secure backup. Reuse the same pair on redeploys. Never share the file or prefix any secret with `VITE_`.
4. Deploy the frontend and functions together on HTTPS. Check for the **Scheduled** badge on `bites-push`. Only a published deploy runs its schedule automatically. [Netlify Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/)
5. Sign in as a student. Open **Glossia Bites settings → Turn on notifications** on the receiving device and grant browser permission. On iPhone or iPad, first add the site to the Home Screen and launch it there. [Apple Web Push](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)

The card works without VAPID credentials. Without the database configuration or migration it stays hidden. Plain Vite does not serve Netlify functions. Use Netlify Dev with a separate test project to exercise the API locally. Do not give preview deployments access to production subscriptions.

## Delivery rules

- On the first Home visit or push of the day, PostgreSQL locks the student's state and reserves a matching item. A refresh or another device gets the same assignment. Only **Done** or a supported notification dismissal closes the reading. **Done** marks today’s delivery slot as used in `push_date` and cancels retries. Opening the card, tapping a word or translating leaves the reminder active. Turning Bites off pauses alerts. Turning notifications off removes the subscription.
- News requires a matching interest, a publication time and a future expiry. The newest eligible news wins. Otherwise a random unseen fact is selected if the user allows facts. With no interests selected, all facts are eligible. When the pool is empty, no card or alert is sent. A category change that excludes the current reading can leave the slot empty until tomorrow.
- The first successful rendering of a language, level and length combination is cached by source revision after the existing lesson safety checks. Each sentence must come with its English translation. An incomplete pair or the wrong number of pairs leaves the assignment available to retry. No profile ID or nickname is sent for adaptation.
- Confirmation sets one bit per permanent catalog ID before responding or sending. A bit records a prepared reading, including a push attempt, even if the device never displays it. Avoid creating separate IDs for translations, corrections or repeated coverage of the same event. A news item sets its own bit and leaves all fact bits alone.
- One subscription per student. The scheduler checks every minute against the selected time in the last time zone reported by Home, including daylight saving changes. Choosing a time that has already passed or opting in late starts delivery tomorrow. Changing the time after a send never produces a second alert that day.
- Catch-up and retries are eligible for up to one hour from the scheduled time, ending at local midnight. Transient failures get up to three attempts total. Gone subscriptions are removed. Delivery can be later due to translation, permissions or device connectivity. The browser can queue a message for up to four hours, capped by news expiry. A common notification tag replaces the previous alert. A supported system dismissal sends a one-use receipt to hide the card. Some browsers do not report swipes, especially offline. The in-app dismissal always uses the signed-in account.
- There is no private dashboard integration or automatic publisher. News-only learners receive nothing until eligible news is added.

## Add a fact or news item

Review the source, use original wording and choose tags from [INTERESTS](../src/lib/constants.ts). Insert from a trusted SQL session as the migration owner. The following parameterized example is for a database client. Supply the next unused small integer, the tags, the verified summary, publisher, HTTPS link, publication time and expiry. For a fact, change the kind to `fact` and pass a null expiry.

```sql
insert into public.bites
  (id, kind, interests, content, source_name, source_url, published_at, expires_at)
values
  ($1, 'news', $2::text[], $3, $4, $5, $6::timestamptz, $7::timestamptz);
```

Keep IDs close together because they are bit positions. Start at 21 after the seed. Retire an item by setting `active = false`. Correct wording on the same row and increase `revision` to generate fresh variants. Never reuse an ID for an unrelated item.

## Verify

Run `npm test`, `npm run lint` and `npm run build`. The Node tests use simulated services. Run [the SQL tests](../supabase/tests/bites.sql) on a disposable database with the profile trigger installed. They roll back all changes. Check a real push on a test deployment with a consenting test account before a broader release. Confirm the notification opens the matching reading, tapping a word lets you save it, dismissal survives refresh, and a second run in the same window sends nothing.
