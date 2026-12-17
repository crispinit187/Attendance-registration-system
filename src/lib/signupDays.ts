import type { SignupDay } from './types';

/** Today as YYYY-MM-DD in the viewer's own (Lusaka) time. */
export const todayLocal = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

/** A day has started when its date is today or earlier, it is open, or someone is already marked or waiting on it. */
export const dayStarted = (d: SignupDay, today = todayLocal()) => d.day <= today || d.is_open || d.present > 0 || d.pending > 0;
