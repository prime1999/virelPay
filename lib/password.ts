// Save as: lib/password.ts
//
// Five checks drive both the meter (one segment per passing check) and the
// validation. A password is accepted when it has at least 8 characters, passes
// at least 4 of the 5 checks, and isn't on the short list of very common ones.

export type PasswordLabel = "Too weak" | "Weak" | "Fair" | "Good" | "Strong";

export type PasswordCheck = {
  /** How many segments to fill, 0 to 5 */
  score: number;
  /** Safe to submit */
  valid: boolean;
  label: PasswordLabel;
  /** Color used for the filled segments and the label */
  color: string;
  /** What to fix (or improve), empty when the password is Strong */
  hint: string;
};

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "qwertyuiop",
  "iloveyou",
  "11111111",
  "abc12345",
]);

const LEVELS: { label: PasswordLabel; color: string }[] = [
  { label: "Too weak", color: "#ef4444" }, // 0
  { label: "Too weak", color: "#ef4444" }, // 1
  { label: "Weak", color: "#ef4444" }, // 2
  { label: "Fair", color: "#f59e0b" }, // 3
  { label: "Good", color: "#facc15" }, // 4
  { label: "Strong", color: "#a3e635" }, // 5
];

export function checkPassword(password: string): PasswordCheck {
  const checks = [
    { ok: password.length >= 8, tip: "Use at least 8 characters" },
    { ok: /[a-z]/.test(password), tip: "Add a lowercase letter" },
    { ok: /[A-Z]/.test(password), tip: "Add an uppercase letter" },
    { ok: /\d/.test(password), tip: "Add a number" },
    { ok: /[^A-Za-z0-9]/.test(password), tip: "Add a symbol like ! or ?" },
  ];

  const passed = checks.filter((c) => c.ok).length;
  const common = COMMON_PASSWORDS.has(password.toLowerCase());

  // A very common password never rates above "Too weak".
  const score = common ? Math.min(passed, 1) : passed;
  const valid = checks[0].ok && passed >= 4 && !common;

  const firstMissing = checks.find((c) => !c.ok);
  let hint = "";
  if (common) {
    hint = "That password is too common";
  } else if (firstMissing) {
    hint = valid
      ? `${firstMissing.tip} to make it stronger`
      : firstMissing.tip;
  }

  return { score, valid, hint, ...LEVELS[score] };
}
