"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LINKS } from "./links";

const LINK = "rounded-[10px] px-3.5 py-3 text-[15px] font-semibold tracking-[0.02em] text-[rgba(17,17,17,0.65)] no-underline hover:text-fg aria-[current=page]:bg-fg aria-[current=page]:text-bg";

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const path = usePathname();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative min-[860px]:hidden">
      <button
        ref={btn}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls="mobile-nav"
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-11 cursor-pointer flex-col items-center justify-center gap-[5px] bg-transparent"
      >
        <span className="block h-[2px] w-[22px] rounded-[1px] bg-fg" />
        <span className="block h-[2px] w-[22px] rounded-[1px] bg-fg" />
        <span className="block h-[2px] w-[22px] rounded-[1px] bg-fg" />
      </button>
      <nav
        id="mobile-nav"
        aria-label="Mobile"
        inert={!open}
        className={`absolute top-full right-0 z-[100] mt-1 flex w-56 origin-top-right flex-col gap-1 rounded-2xl border border-border bg-[rgba(245,243,239,0.98)] p-2 shadow-[0_12px_32px_rgba(17,17,17,0.14)] backdrop-blur-[12px] transition-[transform,opacity] duration-200 ${
          open ? "scale-100 opacity-100" : "scale-95 opacity-0"
        }`}
      >
        {LINKS.map(({ href, label }) => (
          <Link key={label} href={href} onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined} className={LINK}>
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
