# Family Gatherings

Private family scheduling and event planning PWA. Target operating cost: $0/month. No paid services without owner approval. Never commit private credentials or family data.

## Current status
Local-only mobile web prototype: home, recurring schedule editor and date planner. Manifest and SVG icon added. Scheduling regression tests and GitHub Actions workflow committed; execution not yet verified. Run `node --test` with Node 22. Serve repository root with a static HTTP server to try the prototype.

## Pending
Secure database schema and authentication, shared schedules, events, households, invitations, overnight and partial-day availability, notifications, offline/install compatibility testing and deployment. Do not enter sensitive data into the prototype on shared devices.

## Database milestone
Initial profiles, groups, memberships, rotations and overrides migration applied. RLS and explicit grants configured. Group creation and invitation enrollment intentionally not yet exposed to clients. End-to-end authorization tests and frontend authentication remain pending.
