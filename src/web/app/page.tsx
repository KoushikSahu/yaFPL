import Link from "next/link";
import { BrandLogo } from "@/components/nav/BrandLogo";
import { LINKS } from "@/components/nav/links";
import { MobileNav } from "@/components/nav/MobileNav";
import { Slideshow } from "@/components/landing/slideshow";
import { DisclaimerFooter } from "@/components/DisclaimerFooter";
import "@/components/landing/landing.css";
import { getLanding } from "@/lib/api";
import type { Landing } from "@/lib/types";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

const LINK = "rounded-full px-[18px] py-2 text-[14px] font-semibold tracking-[0.02em] text-[rgba(17,17,17,0.7)] no-underline transition-[color,background] duration-200 hover:text-fg";
const ACTIVE = "border border-[rgba(255,255,255,0.7)] bg-[rgba(255,255,255,0.4)] text-fg shadow-[inset_0_2px_10px_rgba(255,255,255,0.5),0_2px_8px_rgba(31,38,135,0.08)]";
const ICON = "h-[22px] w-[22px] cursor-pointer fill-none stroke-[rgba(17,17,17,0.55)] [stroke-width:1.8] [stroke-linecap:round] [stroke-linejoin:round] transition-[stroke] duration-200 hover:stroke-fg";

function Featured({ landing }: { landing: Landing | null }) {
  const gwKnown = landing?.gw != null;
  const thumbs = [
    {
      value: landing ? compact.format(landing.managers) : "—",
      name: "Managers",
      meta: landing ? `Season ${landing.season}` : "—",
    },
    {
      value: landing?.avg != null ? String(landing.avg) : "—",
      name: gwKnown ? `Avg Points GW${landing?.gw}` : "Avg Points",
      meta: !landing ? "—" : gwKnown ? `Highest: ${landing.high}` : "Gameweek 1 not played yet",
    },
    {
      value: landing?.cap ? `${Math.round(landing.cap.own)}%` : "—",
      name: landing?.cap ? `${landing.cap.name} Ownership` : "Most Captained",
      meta: !landing ? "—" : gwKnown ? `Most captained GW${landing.gw}` : "Gameweek 1 not played yet",
    },
  ];

  return (
    <div className="hidden flex-col items-start gap-[18px] min-[900px]:flex">
      <div className="relative pb-2 text-[16px] font-semibold tracking-[0.02em] text-fg after:absolute after:bottom-0 after:left-0 after:h-[2px] after:w-full after:rounded-[1px] after:bg-[rgba(17,17,17,0.2)] after:content-['']">
        Featured
      </div>
      <div className="flex gap-4">
        {thumbs.map((t) => (
          <div key={t.name} className="landing-thumb w-[140px] rounded-[14px] transition-transform duration-200 hover:-translate-y-[4px]">
            <div className="flex h-[90px] w-full items-center justify-center font-display text-[24px] font-bold tracking-[-0.02em] text-[rgba(17,17,17,0.88)]">
              {t.value}
            </div>
            <div className="px-3 pt-3 pb-[14px]">
              <div className="mb-0.5 text-[14px] font-semibold text-[rgba(17,17,17,0.92)]">{t.name}</div>
              <div className="text-[12px] text-[rgba(17,17,17,0.6)]">{t.meta}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default async function LandingPage() {
  const landing = await getLanding().catch((err) => {
    console.error("getLanding failed:", err);
    return null;
  });

  return (
    <div className="fixed inset-0 z-[1] flex flex-col">
      <div className="absolute inset-0 bg-[url('/assets/yafpl-bg.webp')] bg-no-repeat shadow-[inset_0_0_80px_50px_#f5f3ef] [background-position:center] [background-size:auto] after:absolute after:inset-0 after:bg-[rgba(245,243,239,0.18)] after:content-['']" />

      <div className="relative z-[2] flex h-full flex-col px-[60px] pt-9 pb-5 max-[599px]:px-7 max-[599px]:pt-6 max-[599px]:pb-4">
        <nav className="relative z-[100] mb-auto flex items-center justify-between">
          <div className="inline-flex items-center gap-2.5 font-display text-[24px] font-bold tracking-[-0.01em] text-fg">
            <BrandLogo size={36} />
            <span>yaFPL</span>
          </div>
          <div className="landing-pill hidden items-center min-[860px]:flex">
            {LINKS.map(({ href, label }) => (
              <Link key={href} href={href} className={href === "/" ? `${LINK} ${ACTIVE}` : LINK}>
                {label}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-[22px]">
            <Link href="/players" aria-label="Search" className="flex">
              <svg viewBox="0 0 24 24" className={ICON}>
                <circle cx="11" cy="11" r="8" />
                <path d="M21 21l-4.35-4.35" />
              </svg>
            </Link>
            <MobileNav />
          </div>
        </nav>

        <Slideshow thumbs={<Featured landing={landing} />} />
        <DisclaimerFooter variant="landing" />
      </div>
    </div>
  );
}

export const dynamic = "force-dynamic";
