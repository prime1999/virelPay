// Save as: components/auth-field.tsx
//
// Shared by the sign-up and login forms so they always look the same.
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Green gradient primary button used on every auth form. */
export const authButtonClass =
  "h-11 w-full rounded-xl bg-gradient-to-r from-[#4ade80] to-[#16a34a] text-base font-semibold text-[#052e16] transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300/60 disabled:cursor-not-allowed disabled:opacity-60";

type AuthFieldProps = React.ComponentProps<"input"> & {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  right?: React.ReactNode;
};

/** Label + dark input with a left icon and an optional right-side control. */
export function AuthField({
  id,
  label,
  icon: Icon,
  right,
  className,
  ...inputProps
}: AuthFieldProps) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className="text-sm font-normal text-zinc-400">
        {label}
      </Label>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-300" />
        <Input
          id={id}
          className={cn(
            "h-11 rounded-xl border-0 bg-[#1b1b1e] pl-14 pr-12 text-base text-white shadow-none placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-teal-500/60 focus-visible:ring-offset-0 dark:bg-[#1b1b1e]",
            className,
          )}
          {...inputProps}
        />
        {right && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            {right}
          </div>
        )}
      </div>
    </div>
  );
}
