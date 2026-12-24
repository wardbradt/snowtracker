import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Only the scheduler may start a refresh, because each one makes hundreds of upstream requests. The
 * secret has its own header, since Cloud Scheduler fills in `Authorization` for Cloud Run itself.
 */
export function checkCronSecret(
  given: string | undefined,
  secret = process.env.CRON_SECRET?.trim()
): 'ok' | 'denied' | 'not-configured' {
  if (!secret) return 'not-configured';
  return given && timingSafeEqual(digest(given), digest(secret)) ? 'ok' : 'denied';
}
