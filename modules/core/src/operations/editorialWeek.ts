export function weekKey(now: Date) {
  const monday = new Date(now);
  monday.setUTCDate(now.getUTCDate() - (now.getUTCDay() + 6) % 7);
  return 'weekly/' + monday.toISOString().slice(0, 10);
}
