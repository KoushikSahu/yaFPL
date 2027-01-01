"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { BrandLogo } from "./BrandLogo";
import { MobileNav } from "./MobileNav";
import { LINKS } from "./links";
import "./nav.css";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2";
const NAV = `rounded-full border border-transparent px-[18px] py-2 text-sm font-semibold tracking-[0.02em] text-[rgba(17,17,17,0.7)] no-underline transition-colors duration-200 hover:text-fg aria-[current=page]:border-white/70 aria-[current=page]:bg-white/40 aria-[current=page]:text-[#111] aria-[current=page]:shadow-[inset_0_2px_10px_rgba(255,255,255,0.5),0_2px_8px_rgba(31,38,135,0.08)] ${FOCUS}`;

// Shared app header: logo, desktop pill nav, page actions (children), and the hamburger below 860px.
export function Header({ children, inert }: { children?: ReactNode; inert?: boolean }) {
  const path = usePathname();
  return (
    <header inert={inert} className="sticky top-0 z-40 flex-none border-b border-border bg-[rgba(245,243,239,0.88)] backdrop-blur-[12px]">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-5 px-8 py-3 max-[599px]:px-[18px]">
        <Link href="/" className={`inline-flex items-center gap-2 font-display text-[22px] font-bold tracking-[-0.01em] text-fg no-underline ${FOCUS}`}>
          <BrandLogo size={32} />
          <span>yaFPL</span>
        </Link>
        <nav aria-label="Primary" className="pc-glass-pill relative hidden items-center rounded-full border border-white/80 bg-white/15 p-1 shadow-[0_8px_32px_rgba(31,38,135,0.15),inset_0_4px_20px_rgba(255,255,255,0.25)] backdrop-blur-[2px] backdrop-saturate-[180%] min-[860px]:flex">
          {LINKS.map(({ href, label }) => (
            <Link key={label} href={href} aria-current={path === href ? "page" : undefined} className={NAV}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          {children}
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
