// Periodic reminder to export a backup file (browser storage can be cleared by the user or the OS).
/** Remind after 1 hour of play when nothing was exported yet, or 14 days after the last export. */
export function needsBackupReminder(playSeconds: number, lastExportAt: number, snoozeUntil: number, now: number): boolean {
  if (now < snoozeUntil) return false;
  if (!lastExportAt) return playSeconds >= 3600;
  return now - lastExportAt >= 14 * 86400000;
}
