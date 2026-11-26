// components/pay/qr.tsx
// A QR code on a white tile (white behind it keeps it easy to scan on a dark page).
"use client";

import { QRCodeSVG } from "qrcode.react";

export function Qr({ value, size = 140 }: { value: string; size?: number }) {
  return (
    <div className="inline-block rounded-xl bg-white p-2.5">
      <QRCodeSVG value={value} size={size} />
    </div>
  );
}
