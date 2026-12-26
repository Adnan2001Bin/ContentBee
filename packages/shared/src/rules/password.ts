/* Password rules (specs/backend/security.md §2): 10+ characters, not a common password, not the email or name.
   The sign-up form shows the same message the API sends, so the two never disagree. */
import { BRAND } from "../brand";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

/* The most common passwords from public breach lists that are 10+ characters long (shorter ones fail the length rule anyway).
   Kept short on purpose: this catches the obvious ones; the length rule does the rest. */
const COMMON = new Set([
  "1234567890", "12345678910", "123456789a", "1q2w3e4r5t", "1qaz2wsx3edc", "abcdefghij", "asdfghjkl;", "iloveyou12",
  "password12", "password123", "password1!", "password!1", "passw0rd12", "qwertyuiop", "qwerty1234", "qwerty12345",
  "q1w2e3r4t5", "q1w2e3r4t5y6", "zaq12wsxcde", "0987654321", "1111111111", "0000000000", "9876543210", "1122334455",
  "a1b2c3d4e5", "aaaaaaaaaa", "abc1234567", "abcd123456", "administrator", "letmein123", "welcome123", "changeme123",
  "football12", "baseball12", "superman12", "princess12", "sunshine12", "trustno1234", "iloveyou123", "monkey1234",
  "dragon1234", "master1234", "starwars12", "computer12", "whatever12", "qazwsxedcrfv", "1q2w3e4r5t6y", "passwordpassword",
  BRAND.slug, `${BRAND.slug}1`, `${BRAND.slug}123`,
]);

/** Why a password can't be used, or null when it is fine. */
export function passwordProblem(password: string, about: { email?: string; name?: string } = {}): string | null {
  if (password.length < PASSWORD_MIN) return `Use ${PASSWORD_MIN} or more characters.`;
  if (password.length > PASSWORD_MAX) return `Use ${PASSWORD_MAX} characters or fewer.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return "That password is too easy to guess. Try a short sentence.";
  const local = about.email?.split("@")[0]?.toLowerCase();
  if ((about.email && lower === about.email.toLowerCase()) || (local && local.length >= 4 && lower === local)) return "Don't use your email as the password.";
  if (about.name && about.name.trim().length >= 4 && lower.replace(/\s+/g, "") === about.name.toLowerCase().replace(/\s+/g, "")) return "Don't use your name as the password.";
  return null;
}
