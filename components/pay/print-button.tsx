// components/pay/print-button.tsx
// Opens the browser's print dialog, where the buyer can print the receipt or
// "Save as PDF". The receipt is the only thing marked to print (see the print: classes).
"use client";

import { Printer } from "lucide-react";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15 print:hidden"
    >
      <Printer className="h-4 w-4" /> Print or save as PDF
    </button>
  );
}
