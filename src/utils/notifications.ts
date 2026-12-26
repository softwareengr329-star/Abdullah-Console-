export interface ReminderPreferences {
  sessionAlerts: boolean;
  bookingAlerts: boolean;
  pendingAlerts: boolean;
  gallaAlerts: boolean;
  backupAlerts: boolean;
}

export const DEFAULT_REMINDER_PREFS: ReminderPreferences = {
  sessionAlerts: true,
  bookingAlerts: true,
  pendingAlerts: true,
  gallaAlerts: true,
  backupAlerts: true,
};

const PREFS_STORAGE_KEY = 'ac_reminder_prefs_v1';

export function loadReminderPrefs(): ReminderPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REMINDER_PREFS };
    const parsed = JSON.parse(raw) as Partial<ReminderPreferences>;
    return {
      sessionAlerts: parsed.sessionAlerts ?? true,
      bookingAlerts: parsed.bookingAlerts ?? true,
      pendingAlerts: parsed.pendingAlerts ?? true,
      gallaAlerts: parsed.gallaAlerts ?? true,
      backupAlerts: parsed.backupAlerts ?? true,
    };
  } catch {
    return { ...DEFAULT_REMINDER_PREFS };
  }
}

export function saveReminderPrefs(next: ReminderPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('ac-reminder-prefs-changed', { detail: next }));
  } catch {
    // Ignore storage errors
  }
}

export function isNotificationSupported(): boolean {
  try {
    return typeof window !== 'undefined' && 'Notification' in window;
  } catch {
    return false;
  }
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function sendLocalNotification(title: string, body: string, tag?: string): void {
  if (!isNotificationSupported()) return;
  try {
    if (Notification.permission === 'granted') {
      new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag,
      });
    }
  } catch {
    // Silently ignore on iOS Safari contexts that restrict Notification constructor
  }
}

export function playReminderChime(tone: 'warning' | 'booking' = 'warning'): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = tone === 'booking' ? [660, 880] : [880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.05;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const start = now + idx * 0.14;
      osc.start(start);
      osc.stop(start + 0.14);
    });
  } catch {
    // Audio blocked or unsupported before user gesture
  }
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function formatIcsLocalDateTime(dateKey: string, totalMinutes: number): string {
  const [y, m, d] = dateKey.split('-');
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${y}${m}${d}T${pad(hrs)}${pad(mins)}00`;
}

export function getBookingStartMillis(dateKey: string, startMinutes: number): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const hrs = Math.floor(startMinutes / 60);
  const mins = startMinutes % 60;
  return new Date(y, (m || 1) - 1, d || 1, hrs, mins, 0, 0).getTime();
}

export function downloadBookingCalendarIcs(input: {
  bookingId: string;
  clubName: string;
  stationName: string;
  customerName: string;
  dateKey: string;
  startMinutes: number;
  endMinutes: number;
  estimatedPriceText: string;
  playerType: string;
  reminderMinutesBefore?: number;
}): void {
  const reminderMins = input.reminderMinutesBefore ?? 15;
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const dtStart = formatIcsLocalDateTime(input.dateKey, input.startMinutes);
  const dtEnd = formatIcsLocalDateTime(input.dateKey, input.endMinutes);
  const summary = escapeIcsText(`${input.clubName} — ${input.stationName} Booking`);
  const description = escapeIcsText(
    `Booking ID: ${input.bookingId.slice(0, 10).toUpperCase()}\n` +
      `Name: ${input.customerName}\n` +
      `Console: ${input.stationName} (${input.playerType})\n` +
      `Estimated Bill: ${input.estimatedPriceText}\n` +
      `Time se 5 minute pehle tashreef le aayein.`
  );
  const alarmDesc = escapeIcsText(
    `${input.stationName} booking ${reminderMins} min mein shuru hone wali hai (${input.clubName})`
  );

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Abdullah Console//PS5 Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.bookingId}@abdullah-console`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `LOCATION:${escapeIcsText(input.clubName)}`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    `TRIGGER:-PT${reminderMins}M`,
    'ACTION:DISPLAY',
    `DESCRIPTION:${alarmDesc}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `abdullah-console-${input.dateKey}-${input.stationName.replace(/\s+/g, '-').toLowerCase()}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
