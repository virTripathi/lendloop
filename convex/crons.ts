import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
const crons = cronJobs();
crons.interval("Recover notifications", { minutes: 1 }, internal.automation.retry);
export default crons;
