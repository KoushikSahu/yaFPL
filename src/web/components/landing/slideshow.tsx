"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";

const SLIDES = [
  {
    text: "Open-source xP models with nothing hidden — inspect gameweek MAE, RMSE, bias, and predicted vs. actual points.",
    cta: "View Metrics",
    href: "/stats",
  },
  {
    text: "Compare every Premier League player with the yaFPL Meta rating — weighted expected points over the next five gameweeks.",
    cta: "Explore Players",
    href: "/players",
  },
  {
    text: "Player Stats, Points Prediction, and Smart Suggestions — all surfaced in one clean dashboard built for quick decisions.",
    cta: "See Features",
    href: "/my-team",
  },
];

const INTERVAL_MS = 4000;
const SWIPE_PX = 40;
const total = SLIDES.length;

export function Slideshow({ thumbs }: { thumbs: ReactNode }) {
  const [idx, setIdx] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const touchX = useRef(0);

  const next = () => setIdx((i) => (i + 1) % total);
  const prev = () => setIdx((i) => (i - 1 + total) % total);

  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setIdx((i) => (i + 1) % total), INTERVAL_MS);
    return () => clearInterval(id);
  }, [paused, idx]);

  return (
    <>
      <div className="flex flex-1 items-end justify-between gap-10 pb-2">
        <div
          className="flex flex-col items-start gap-5 max-[599px]:rounded-2xl max-[599px]:bg-[rgba(245,243,239,0.82)] max-[599px]:p-5 max-[599px]:backdrop-blur-[12px]"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
          }}
        >
          <h1 className="font-display text-[clamp(48px,6vw,80px)] leading-[1.05] font-bold tracking-[-0.02em] text-fg uppercase max-[599px]:text-[clamp(36px,10vw,52px)]">
            yaFPL
          </h1>
          <div className="flex items-start gap-8">
            <div className="relative flex flex-col items-center gap-12 pt-2 before:absolute before:top-2 before:bottom-2 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-[rgba(17,17,17,0.2)] before:content-[''] max-[599px]:hidden">
              {SLIDES.map((s, n) => (
                <button
                  key={s.cta}
                  type="button"
                  aria-label={`Slide ${n + 1}`}
                  aria-current={n === idx}
                  onClick={() => setIdx(n)}
                  className={`relative z-[1] h-3 w-3 cursor-pointer rounded-full border-[1.5px] bg-transparent transition-[background,border-color] duration-300 ${n === idx ? "border-fg bg-fg" : "border-[rgba(17,17,17,0.35)]"}`}
                />
              ))}
            </div>
            <div className="max-w-[520px]">
              <div
                className="relative"
                onTouchStart={(e) => {
                  touchX.current = e.changedTouches[0].clientX;
                }}
                onTouchEnd={(e) => {
                  const diff = touchX.current - e.changedTouches[0].clientX;
                  if (Math.abs(diff) <= SWIPE_PX) return;
                  if (diff > 0) next();
                  else prev();
                }}
              >
                {SLIDES.map((s, n) => {
                  const active = n === idx;
                  return (
                    <div
                      key={s.cta}
                      inert={!active}
                      className={`transition-[opacity,transform] duration-[400ms] ease-[ease] ${
                        active
                          ? "relative translate-y-0 opacity-100"
                          : "pointer-events-none absolute top-0 left-0 w-full translate-y-2 opacity-0"
                      }`}
                    >
                      <p className="mb-8 max-w-[48ch] text-[17px] leading-[1.6] text-[rgba(17,17,17,0.65)]">
                        {s.text}
                      </p>
                      <Link
                        href={s.href}
                        className="landing-btn inline-flex items-center gap-3 rounded-full border border-[rgba(255,255,255,0.85)] bg-transparent px-[26px] py-3 text-[15px] font-semibold tracking-[0.02em] text-fg transition-[border-color,background] duration-200"
                      >
                        {s.cta}
                        <svg viewBox="0 0 16 16" className="h-4 w-4 fill-none stroke-current [stroke-width:2]">
                          <path d="M6 4l4 4-4 4" />
                        </svg>
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {thumbs}
      </div>

      <div className="flex items-center justify-between pt-2">
        <div className="flex gap-3">
          <button
            type="button"
            aria-label="Previous"
            onClick={prev}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(17,17,17,0.15)] bg-transparent text-[rgba(17,17,17,0.55)] transition-[border-color,color,background] duration-200 hover:border-[rgba(17,17,17,0.4)] hover:bg-[rgba(17,17,17,0.04)] hover:text-fg"
          >
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-none stroke-current [stroke-width:2.5] [stroke-linecap:round] [stroke-linejoin:round]">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="Next"
            onClick={next}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[rgba(17,17,17,0.15)] bg-transparent text-[rgba(17,17,17,0.55)] transition-[border-color,color,background] duration-200 hover:border-[rgba(17,17,17,0.4)] hover:bg-[rgba(17,17,17,0.04)] hover:text-fg"
          >
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] fill-none stroke-current [stroke-width:2.5] [stroke-linecap:round] [stroke-linejoin:round]">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
        <div className="flex items-center gap-5">
          <a
            href="https://github.com/KoushikSahu/yafpl"
            aria-label="GitHub"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[rgba(17,17,17,0.45)] transition-colors duration-200 hover:text-fg"
          >
            <svg viewBox="0 0 24 24" className="h-[22px] w-[22px] fill-current">
              <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
            </svg>
          </a>
        </div>
      </div>
    </>
  );
}
