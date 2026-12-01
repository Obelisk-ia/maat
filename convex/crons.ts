import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// Each business chooses its own hour; five past avoids the busiest moment.
crons.hourly("send due reminders", { minuteUTC: 5 }, internal.reminders.tick, {});
// Purge stale shared coordinates older than 24h so they don't accumulate.
crons.daily("prune stale customer locations", { hourUTC: 10, minuteUTC: 15 }, internal.customerLocations.pruneStale, {});

export default crons;
