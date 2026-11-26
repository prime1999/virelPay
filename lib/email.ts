// lib/email.ts
//
// The one place that sends email. The rest of the app calls sendEmail() and
// never knows how the message travels, so you can change provider later by
// changing one environment variable.
//
//   EMAIL_PROVIDER=console   nothing is sent; the email is printed in the server log (development)
//   EMAIL_PROVIDER=gmail     sends through Gmail SMTP with an app password
//
// Port: GMAIL_SMTP_PORT=465 (default, secure from the start) or 587 (STARTTLS). Some
// home, office and mobile networks block one of them. If you see ETIMEDOUT, try 587.
//
// Demo switch: EMAIL_SIMULATE_FAILURE=true makes every send fail on purpose, so
// you can show Virel catching a failed delivery and alerting the seller.
//
// Rules this file follows because it runs on Vercel:
//   * It uses SMTP on port 465 (Vercel blocks only port 25).
//   * It AWAITS the send. A serverless function can be paused as soon as it
//     answers the browser, so a "fire and forget" email can silently never leave.
//   * It never throws: it returns { ok: false, error } so callers can record the
//     failure (see lib/fulfillment.ts) instead of crashing the payment page.
import "server-only";
import nodemailer from "nodemailer";

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string; // plain-text version, for email apps that don't show HTML
  /** Replies go here. We set it to the seller's email so buyers can answer them directly. */
  replyTo?: string;
  /** The name shown as the sender, for example "Photography Workshop". */
  fromName?: string;
};

export type EmailResult =
  | { ok: true; provider: string; simulated?: boolean; messageId?: string }
  | {
      ok: false;
      provider: string;
      error: string;
      /** true = worth trying again (a timeout); false = trying again won't help (bad password, bad address) */
      retryable: boolean;
    };

/** Which provider is active. Defaults to "console" so nothing is sent by accident. */
export function emailProvider(): "gmail" | "console" {
  return process.env.EMAIL_PROVIDER === "gmail" ? "gmail" : "console";
}

const EMAIL_PATTERN = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** Removes characters that could be used to inject extra email headers. */
const cleanHeader = (value: string) => value.replace(/[\r\n"<>]/g, " ").replace(/\s+/g, " ").trim();

export async function sendEmail(message: EmailMessage): Promise<EmailResult> {
  const provider = emailProvider();

  if (!EMAIL_PATTERN.test(message.to)) {
    return { ok: false, provider, error: "The email address doesn't look valid.", retryable: false };
  }

  // Demo switch (see top of file).
  if (process.env.EMAIL_SIMULATE_FAILURE === "true") {
    return { ok: false, provider, error: "Simulated delivery failure (EMAIL_SIMULATE_FAILURE is on).", retryable: false };
  }

  // ----- development mode: print it, don't send it -----
  if (provider === "console") {
    console.log(
      `\n--- EMAIL (not sent, EMAIL_PROVIDER is not "gmail") ---\nTo: ${message.to}\nSubject: ${message.subject}\n${message.text}\n---\n`,
    );
    return { ok: true, provider, simulated: true };
  }

  // ----- Gmail SMTP -----
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) {
    return {
      ok: false,
      provider,
      error: "Gmail is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD.",
      retryable: false,
    };
  }

  try {
    // 465 = encrypted from the first byte; 587 = starts plain, then upgrades (STARTTLS).
    const port = process.env.GMAIL_SMTP_PORT === "587" ? 587 : 465;

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port,
      secure: port === 465,
      requireTLS: port === 587, // refuse to send unencrypted on 587
      auth: { user, pass },
      // Don't hang until the function times out if Gmail can't be reached.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });

    const name = cleanHeader(message.fromName ?? "Virel").slice(0, 60) || "Virel";

    const info = await transporter.sendMail({
      // Gmail always sends from the logged-in account, so the sender ADDRESS is yours.
      // Only the display name changes per seller.
      from: `"${name} via Virel" <${user}>`,
      to: message.to,
      replyTo: message.replyTo && EMAIL_PATTERN.test(message.replyTo) ? message.replyTo : undefined,
      subject: cleanHeader(message.subject).slice(0, 200),
      html: message.html,
      text: message.text,
    });

    return { ok: true, provider, messageId: info.messageId };
  } catch (err: any) {
    // Turn raw SMTP errors into messages a seller can act on. Never include the password.
    console.error("sendEmail failed:", err?.code, err?.responseCode, err?.message);
    return { ok: false, provider, ...friendlyError(err, process.env.GMAIL_SMTP_PORT === "587" ? 587 : 465) };
  }
}

function friendlyError(err: any, port: number): { error: string; retryable: boolean } {
  switch (err?.code) {
    case "EAUTH":
      return {
        error: "Gmail rejected the login. Check GMAIL_USER and that GMAIL_APP_PASSWORD is a 16-character app password with no spaces.",
        retryable: false,
      };
    case "ETIMEDOUT":
    case "ECONNECTION":
    case "ESOCKET":
      return {
        error: `Could not connect to Gmail on port ${port}. Your network or antivirus may be blocking email ports. Try GMAIL_SMTP_PORT=${port === 465 ? 587 : 465}, a different network, or test on your deployed site.`,
        retryable: true,
      };
    case "EENVELOPE":
      return { error: "Gmail did not accept the recipient address.", retryable: false };
    default:
      // 5.4.5 is Gmail's "daily sending quota exceeded"
      if (String(err?.response ?? "").includes("5.4.5")) {
        return { error: "Gmail's daily sending limit has been reached. Try again tomorrow.", retryable: false };
      }
      return { error: "The email could not be sent.", retryable: true };
  }
}
