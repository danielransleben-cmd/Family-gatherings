# Family Gatherings

Private family scheduling and event planning PWA. Target operating cost: $0/month. No paid services without owner approval. Never commit private credentials or family data.

## Current status
Local-only mobile web prototype: home, recurring schedule editor and date planner. Manifest and SVG icon added. Scheduling regression tests and GitHub Actions workflow committed; execution not yet verified. Run `node --test` with Node 22. Serve repository root with a static HTTP server to try the prototype.

## Pending
Secure database schema and authentication, shared schedules, events, households, invitations, overnight and partial-day availability, notifications, offline/install compatibility testing and deployment. Do not enter sensitive data into the prototype on shared devices.

## Database milestone
Initial profiles, groups, memberships, rotations and overrides migration applied. RLS and explicit grants configured. Group creation and invitation enrollment intentionally not yet exposed to clients. End-to-end authorization tests and frontend authentication remain pending.

## Enrollment milestone
Authenticated group creation and owner-issued single-use invitations implemented in `database/private_group_invites.sql` and applied. Invitations expire after seven days and only hashes are stored. Client UI and multi-account behavioral testing remain pending.

## Event planning milestone
Group-scoped events, candidate time slots and individual RSVPs added with RLS and explicit grants. Event creator manages event details; members manage their own RSVP. Proposal voting, attendee selection, UI integration and multi-user testing remain pending.

## Participation milestone
Required/optional attendee assignments, per-proposal yes/no/maybe votes and event comments implemented with group-scoped RLS. Organizers manage attendee assignments; members manage their own votes and comments. UI and multi-account tests pending.

## Event supplies milestone
Organizers can define food, drink and supply needs; members can pledge quantities and notes. RLS and grants configured. Extra pledges are allowed; UI should display surplus and remaining quantities. Client integration and behavioral tests pending.

## Household milestone
Household managers can maintain dependent names and optional month/day birthdays. Members can share their own month/day birthdays within a group. Birth years are deliberately not stored. Multiple adult household membership, dependent RSVPs, UI and behavioral tests remain pending.

## Timed scheduling milestone
Added local wall-clock shift conflict evaluation, overnight carryover and holiday/override precedence with regression tests. Shift persistence, time zone conversion, UI and test execution verification pending.

## Advanced schedule persistence
Shift times, schedule timezone and employer holiday dates now persist in Supabase with group-scoped RLS. GitHub Actions passed on the timed scheduling test commit. Timezone validation, cycle consistency, frontend integration and behavioral database tests remain pending.
