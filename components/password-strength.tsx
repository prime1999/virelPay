// Save as: components/password-strength.tsx
import { checkPassword } from "@/lib/password";

/**
 * "Password Strength" row with the level on the right and five segments below,
 * as in the reference. Renders nothing until the person starts typing, which
 * keeps the form short.
 */
export function PasswordStrength({
  password,
  id,
}: {
  password: string;
  id?: string;
}) {
  if (!password) return null;

  const { score, label, color, hint } = checkPassword(password);

  return (
    <div id={id} className="grid gap-2">
      <div className="flex items-center justify-between text-sm">
        <span className="text-white">Password Strength</span>
        <span
          aria-live="polite"
          className="font-medium transition-colors duration-300"
          style={{ color }}
        >
          {label}
        </span>
      </div>

      <div className="flex gap-2" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className="h-[3px] flex-1 rounded-full bg-zinc-700 transition-colors duration-300"
            style={i < score ? { backgroundColor: color } : undefined}
          />
        ))}
      </div>

      {hint && <p className="text-xs text-zinc-400">{hint}</p>}
    </div>
  );
}
