#!/usr/bin/env node
// Prints "true" when a delivered release is about to go public, so the hourly GitHub run only does real work around releases.
// Window: from 12 hours before the release date begins (midnight Pacific) until the end of that day. A release that goes live
// at 9pm the night before is inside the window (it starts at noon the day before). Reads data/pending-upcs.txt ("UPC YYYY-MM-DD").
import fs from 'node:fs';
const HOURS_BEFORE = 12;
function laMidnight(ymd) {   // the instant the date begins in Los Angeles (handles daylight saving)
  const probe = new Date(`${ymd}T12:00:00Z`);
  const off = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'shortOffset' }).formatToParts(probe).find((p) => p.type === 'timeZoneName').value; // e.g. GMT-8
  const h = Number((off.match(/-?\d+/) || ['-8'])[0]);
  return Date.parse(`${ymd}T00:00:00Z`) - h * 3600e3;
}
let text = '';
try { text = fs.readFileSync(new URL('../data/pending-upcs.txt', import.meta.url), 'utf8'); } catch {}
const now = Date.now();
const due = text.split('\n').filter((l) => !l.startsWith('#')).some((l) => {
  const d = (l.match(/\d{4}-\d{2}-\d{2}/) || [])[0];
  if (!d) return false;
  const start = laMidnight(d);
  return now >= start - HOURS_BEFORE * 3600e3 && now <= start + 24 * 3600e3;
});
console.log(due ? 'true' : 'false');
