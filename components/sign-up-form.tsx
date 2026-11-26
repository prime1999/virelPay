"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { ChevronLeft, Eye, EyeOff, Lock, Mail, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AuthField as Field,
  authButtonClass as PRIMARY_BUTTON,
} from "@/components/auth-field";
import { PasswordStrength } from "@/components/password-strength";
import { checkPassword } from "@/lib/password";

// Both steps are separate cards stacked in the same grid cell. The active
// one sits in place; the other waits off to the side and slides across.
const CARD =
  "col-start-1 row-start-1 w-full self-center rounded-[1.75rem] border border-teal-400/30 bg-[#0b0b0d] p-7 transition-[transform,opacity] duration-500 ease-out motion-reduce:transition-none";

export function SignUpForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [step, setStep] = useState<1 | 2>(1);
  const [businessName, setBusinessName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  // Move the cursor into the first field of whichever step just appeared.
  useEffect(() => {
    const id = step === 1 ? "business-name" : "email";
    document.getElementById(id)?.focus({ preventScroll: true });
  }, [step]);

  const handleContinue = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (businessName.trim().length < 2) {
      setError("Enter your business name (at least 2 characters).");
      return;
    }
    setError(null);
    setStep(2);
  };

  const goBack = () => {
    setError(null);
    setStep(1);
  };

  const handleSignUp = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const strength = checkPassword(password);
    if (!strength.valid) {
      setError(`Choose a stronger password. ${strength.hint}.`);
      return;
    }

    setIsLoading(true);
    const supabase = createClient();

    try {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/app`,
          // becomes raw_user_meta_data, which handle_new_user() reads
          data: { business_name: businessName.trim() },
        },
      });
      if (error) throw error;
      router.push("/auth/sign-up-success");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Something went wrong.";
      setError(
        message.includes("Database error saving new user")
          ? "We couldn’t create your account. Go back and check your business name."
          : message,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const passwordToggle = (
    <button
      type="button"
      onClick={() => setShowPassword((v) => !v)}
      aria-label={showPassword ? "Hide password" : "Show password"}
      className="rounded-md p-1 text-zinc-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
    >
      {showPassword ? (
        <Eye className="h-5 w-5" />
      ) : (
        <EyeOff className="h-5 w-5" />
      )}
    </button>
  );

  return (
    <div className={cn("grid overflow-x-clip", className)} {...props}>
      {/* Step 1: business name */}
      <div
        inert={step !== 1}
        className={cn(
          CARD,
          step === 1
            ? "translate-x-0 opacity-100"
            : "pointer-events-none -translate-x-full opacity-0",
        )}
      >
        <div className="mb-6 text-center">
          <h1 className="text-xl font-semibold text-white">
            What’s your business called?
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            We’ll set up your payment page under this name
          </p>
        </div>

        <form onSubmit={handleContinue} className="flex flex-col gap-4">
          <Field
            id="business-name"
            label="Business name"
            icon={Store}
            type="text"
            placeholder="Enter your business name"
            autoComplete="organization"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
          />

          {step === 1 && error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}

          <button type="submit" className={PRIMARY_BUTTON}>
            Continue
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-zinc-400">
          Already have an account?{" "}
          <Link
            href="/auth/login"
            className="text-teal-300 underline underline-offset-4 hover:text-teal-200"
          >
            Login
          </Link>
        </p>
      </div>

      {/* Step 2: email and password */}
      <div
        inert={step !== 2}
        className={cn(
          CARD,
          step === 2
            ? "translate-x-0 opacity-100"
            : "pointer-events-none translate-x-full opacity-0",
        )}
      >
        <button
          type="button"
          onClick={goBack}
          className="mb-3 inline-flex items-center gap-1 rounded-md text-sm text-zinc-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
        >
          <ChevronLeft className="h-4 w-4" />
          Back
        </button>

        <div className="mb-6 text-center">
          <h1 className="text-xl font-semibold text-white">
            Create your account
          </h1>
          <p className="mt-1.5 truncate text-sm text-zinc-400">
            Setting up {businessName.trim()}
          </p>
        </div>

        <form onSubmit={handleSignUp} className="flex flex-col gap-4">
          <Field
            id="email"
            label="Email"
            icon={Mail}
            type="email"
            placeholder="Enter your email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <Field
            id="password"
            label="Password"
            icon={Lock}
            type={showPassword ? "text" : "password"}
            placeholder="Create a password"
            aria-describedby="password-strength"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            right={passwordToggle}
          />

          <PasswordStrength password={password} id="password-strength" />

          {step === 2 && error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className={PRIMARY_BUTTON}
          >
            {isLoading ? "Creating account…" : "Create account"}
          </button>
        </form>
      </div>
    </div>
  );
}
