"use client";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { AuthField, authButtonClass } from "@/components/auth-field";
import { Eye, EyeOff, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function LoginForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const handleLogin = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const supabase = createClient();
    setIsLoading(true);
    setError(null);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      // Logged-in sellers land in the chat app.
      router.push("/app");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Something went wrong.";
      if (message.toLowerCase().includes("invalid login credentials")) {
        setError("The email or password is incorrect.");
      } else if (message.toLowerCase().includes("email not confirmed")) {
        setError("Confirm your email first. We sent you a link when you signed up.");
      } else {
        setError(message);
      }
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
    <div
      className={cn(
        "rounded-[1.75rem] border border-teal-400/30 bg-[#0b0b0d] p-7",
        className,
      )}
      {...props}
    >
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold text-white">Welcome Back</h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          Login to your account to continue
        </p>
      </div>

      <form onSubmit={handleLogin} className="flex flex-col gap-4">
        <AuthField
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

        <AuthField
          id="password"
          label="Password"
          icon={Lock}
          type={showPassword ? "text" : "password"}
          placeholder="Enter your password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          right={passwordToggle}
        />

        <div className="-mt-2 flex justify-end">
          <Link
            href="/auth/forgot-password"
            className="rounded-md text-sm font-medium text-zinc-200 underline-offset-4 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
          >
            Forgot password?
          </Link>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={isLoading}
          className={authButtonClass}
        >
          {isLoading ? "Logging in…" : "Login"}
        </button>
      </form>

      <p className="mt-5 text-center text-sm text-zinc-400">
        Don’t have an account?{" "}
        <Link
          href="/auth/sign-up"
          className="text-teal-300 underline underline-offset-4 hover:text-teal-200"
        >
          Sign up
        </Link>
      </p>
    </div>
  );
}
