# Family Gatherings

An installable family calendar and work-rotation planner. The app shell is static, and accounts and family records live in the existing Supabase Free project. Target recurring cost is $0.

## What works in the app

- Sign in with optional Remember me on that device, create family groups, and join through either a single-use invite or a reusable group-chat link. Both expire after seven days. Family owners can replace or revoke a group link without removing existing members.
- Save work rotations with timed and overnight shifts, tentative overtime, date exceptions, and employer holidays. See the next event under the calendar, or tap a day for events, shared birthdays, and availability. Rank dates for specific hours in Event planner and tap a result to fill the date and time in your draft.
- Block single dates, date ranges, or selected weekends each month. Update a saved plan in place when it changes. Kids-away entries are separate from adult availability and can be included in planner searches.
- Create events with a household location or a custom location. Reply Yes or No for a linked household, add what the household is bringing, and download confirmed events to a calendar. Organizers can ping family members who still owe a reply.
- In Account → Calendar sync, connect a Google primary calendar or open the Android calendar picker from the web app. Sync shares only unavailable dates for the next 90 days with the selected family. Clear days still follow your existing schedule and availability. Confirmed events awaiting your RSVP show a badge in the selected day’s details.
- Manage household members, birthdays, and the shared event location from the household card in Family. Household owners can give another account in the same family group access to the shared household. Opt in to placing birthdays on the wider calendar. Household adults can RSVP for dependents.
- Report or clear a personal conflict on a planned or confirmed event. The family sees the flag on the event and the calendar date.
- Open Alerts for reported conflicts, planning updates, RSVP reminders, and shared birthdays coming up in the next week. Configure alert types under Account → Notifications. Opt-in browser notifications can arrive while the app is closed or open. Device alerts are sent when a new event is added or the organizer manually pings for an RSVP.
- Events that have ended and their related records are removed during the hourly cleanup. All-day events and timed events without a specified end use America/Chicago when determining the end of day. Undated plans are retained.
- Install the app shell from a supported browser. The service worker caches static application files only. The app needs a connection to read or change family records.

## Run and verify

From the repo root with Node 22 or newer and Python 3:

```sh
node --test
python3 -m http.server 8000
```

Open `http://localhost:8000/`. The static app points to the existing Supabase project. Keep production family records and all privileged keys out of this public repository. The configured Supabase publishable key identifies the project and is intended for client-side use. Database roles, row-level security, and authenticated family membership enforce record access. Reenter any rotation from the original local-only prototype under the correct account and family.

The applied SQL changes are in `database/`. Apply the schema files in this order for a clean project: initial private scheduling, private group invites, event planning, event participation, item sign-ups, households and birthdays, advanced schedule storage, family app integration, dependent RSVPs, availability blocks, calendar import, shared family invites, availability block editing, private households, event conflicts and alerts, household event details, scheduled family notices, calendar sync, the calendar sync scheduler, the phone calendar handoff, the household RSVP adults projection, event retention, device event push, device event push service permissions, and the device event push scheduler. The private-households migration retains adult birthdays previously shared and keeps existing dependent birthdays private until a household adult opts in. Run `database/test_family_access.sql` through a database owner session to verify family isolation. It creates synthetic fixtures in a transaction and rolls them back. It checks outsider and anonymous access, single-use invites, reusable invite acceptance, revocation and expiry, owner-only actions, member RSVPs, household access and revocation, birthday sharing, atomic rotation saves, ownership of availability blocks, and duplicate-safe calendar imports.

## Production rollout

1. GitHub Pages publishes from **main** and **/(root)**. Open the [live app](https://danielransleben-cmd.github.io/Family-gatherings/).
2. Supabase Auth uses the live HTTPS URL as both the Site URL and an exact allowed redirect. Keep the trailing slash when updating these settings.
3. Supabase email confirmation is enabled. Its built-in mailer sends only to the project's team addresses. Use a zero-cost SMTP configuration for verified self-service signup and password recovery, or use Authentication → Users → Add user → Create new user to provision confirmed accounts for the initial family pilot. Never add relatives as Supabase project staff just to deliver email.
4. Verify two real family accounts in separate sessions. Create a group, join through a one-time invitation, schedule and confirm an event, and RSVP from the invited account. Verify an unrelated account sees zero family data.
5. On Android Chrome, use **Install app** or the browser menu. On iPhone Safari, use **Share → Add to Home Screen**.

At this checkpoint, Supabase migrations and the rollback-only family access test passed. A mobile Chromium smoke test with mocked API responses exercised the main screens and verified the manifest, installability, and offline shell. The GitHub Pages deployment succeeded, and the live sign-in screen and PWA assets load over HTTPS. The owner verified account enrollment and invitation acceptance with a second family member. A two-account RSVP round trip remains to be verified.

## Calendar sync setup

- Google sync requires the Calendar API and a Google OAuth Web application. Allow `https://gxwyupwszbtbcgaagypf.supabase.co/functions/v1/calendar-sync/callback` as a redirect URI, request only `https://www.googleapis.com/auth/calendar.freebusy`, and set `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET` in the Supabase Edge Function secrets. The Edge Function validates Supabase sign-in, uses one-time OAuth state and PKCE, and encrypts refresh tokens. OAuth testing-mode access can expire and require reconnecting.
- Deploy `supabase/functions/calendar-sync` with gateway JWT verification disabled so Google can redirect to the callback. The function verifies the caller for connect requests and validates one-time database tokens for scheduled refreshes. Run `database/test_calendar_sync.sql` using a database owner session to verify group access, date-only sharing, and disconnect behavior.
- On Android Chrome, open Account → Calendar sync → Sync phone calendar → Open calendar picker. Install the calendar helper once if prompted, then retry from Account. The picker uses an expiring, one-use code tied to the signed-in family membership. It uploads unavailable dates, schedules background sync, and returns to the original app without another login.
- Build the Android helper with Android SDK 35, JDK 21, and Gradle 8.11.1 using `gradle -p android assembleRelease`. Sign the release APK with the same private release key for upgrades and publish it at `downloads/Family-Gatherings-Calendar-Helper.apk`. The `assembleDebug` build retains the web wrapper for device testing. Run `database/test_phone_calendar_handoff.sql` to verify issuance, activation, and revocation with synthetic fixtures.

## Device notification setup

- Deploy `supabase/functions/event-push` with gateway JWT verification disabled. It serves the push public key and uses one-use database tokens to authorize background deliveries. Apply the device event push scheduler after verifying the function can serve the public key.
- Run `database/test_event_delivery_and_retention.sql` to verify notification eligibility and ended-event removal with rollback-only fixtures.

## Remaining work

- Verify password recovery and finish Google Calendar OAuth enrollment.
- Add a schedule screenshot import preview.
- Continue member access management, database policy regressions, small-device and iOS checks, and performance improvements. Bump the service worker cache version whenever the cached asset list or offline shell changes.

## Bundled calendar parser

The app bundles the unmodified `ical.js` 2.2.1 minified ESM build for on-device parsing. The [corresponding source](https://github.com/kewisch/ical.js/tree/277d52c8db379f133a88957793e03997a65307f4) is available under the license in `src/vendor/ical-LICENSE.txt`.
