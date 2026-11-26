"use client";

import Image from "next/image";
import logo from "@/public/image/logo.png";
import { cn } from "@/lib/utils";

export function Logo({
  className,
  showName = true,
}: {
  className?: string;
  showName?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <Image
        src={logo}
        alt="Virel Logo"
        width={32}
        height={32}
        className="h-8 w-8 rounded-full"
      />
      {showName && (
        <span className="text-[17px] font-semibold tracking-tight text-white">
          Virel
        </span>
      )}
    </div>
  );
}
