"use client";

import Link from "next/link";
import { motion, useMotionValue, useSpring } from "framer-motion";
import { Button } from "@/components/ui/button";
import { INVESTMENT_CONFIG, getTotalReturnRate } from "@/lib/config/investment";

/**
 * The orbiting cards. Everything shown comes from lib/config/investment.ts
 * (terms, return percentages, tier amounts), so editing the config updates
 * the hero. To change what a card shows, edit this mapping.
 */
const HERO_CARDS = INVESTMENT_CONFIG.availableTerms.map((term, i) => {
  const tier = INVESTMENT_CONFIG.tiers[i] ?? INVESTMENT_CONFIG.tiers[0];
  return {
    amount: `₦${tier.minInvestment.toLocaleString("en-NG")}`,
    percent: `${(getTotalReturnRate(term) * 100).toFixed(2)}%`,
    duration: `${term} ${term === 1 ? "month" : "months"}`,
  };
});

export function Hero() {
  const fromAmount = `₦${INVESTMENT_CONFIG.minInvestmentDefault.toLocaleString("en-NG")}`;

  // Mouse-driven tilt on top of the continuous orbit.
  const rx = useSpring(useMotionValue(-12), { stiffness: 60, damping: 15 });
  const ry = useSpring(useMotionValue(0), { stiffness: 60, damping: 15 });

  function onMove(e: React.MouseEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    ry.set(x * 24);
    rx.set(-12 - y * 14);
  }
  function onLeave() {
    ry.set(0);
    rx.set(-12);
  }

  const step = 360 / HERO_CARDS.length;

  return (
    <section className="relative overflow-hidden bg-charcoal">
      {/* Background glow + grid */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -right-40 top-1/2 h-175 w-175 -translate-y-1/2 rounded-full bg-champagne/15 blur-3xl" />
        <div className="absolute -left-40 -top-40 h-125 w-125 rounded-full bg-emerald/20 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #faf7f0 1px, transparent 1px), linear-gradient(to bottom, #faf7f0 1px, transparent 1px)",
            backgroundSize: "64px 64px",
          }}
        />
      </div>

      <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-6 py-20 lg:grid-cols-2 lg:py-28">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: "easeOut" }}
        >
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-champagne">
            Short-let property investment
          </p>
          <h1 className="mt-4 font-display text-4xl font-bold leading-tight text-ivory text-balance sm:text-5xl lg:text-6xl">
            Put your money to work in short-let properties.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-ivory/70">
            Choose a term from 1 to 12 months, invest from {fromAmount}, and
            watch your returns build day by day.
          </p>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link href="/opportunities">
              <Button size="lg" className="bg-champagne text-charcoal hover:bg-champagne/90">
                Invest in Shortlets
              </Button>
            </Link>
            <Link href="/how-it-works">
              <Button
                size="lg"
                variant="outline"
                className="border-ivory/30 bg-transparent text-ivory hover:bg-ivory/10 hover:text-ivory"
              >
                How It Works
              </Button>
            </Link>
          </div>
        </motion.div>

        {/* 3D orbit */}
        <motion.div
          className="orbit-scene relative mx-auto h-95 w-full max-w-130 lg:h-130"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.1, delay: 0.2, ease: "easeOut" }}
          onMouseMove={onMove}
          onMouseLeave={onLeave}
          aria-hidden="true"
        >
          <motion.div
            className="orbit-stage absolute inset-0"
            style={{ rotateX: rx, rotateY: ry }}
          >
            {/* Centre mark */}
            <div className="absolute left-1/2 top-1/2 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-champagne/50 bg-champagne/10 shadow-[0_0_80px_20px_rgba(201,168,106,0.35)] lg:h-32 lg:w-32">
              <span className="font-display text-4xl font-bold text-champagne lg:text-5xl">₦</span>
            </div>

            <div className="orbit-ring">
              {HERO_CARDS.map((card, i) => (
                <div
                  key={i}
                  className="orbit-slot"
                  style={{ ["--a" as string]: `${i * step}deg` }}
                >
                  <div className="orbit-card rounded-2xl border border-ivory/15 bg-ivory/8 p-4 shadow-2xl backdrop-blur-md lg:p-5">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-champagne">
                      Projected return
                    </p>
                    <p className="mt-2 font-display text-3xl font-bold text-ivory lg:text-4xl">
                      {card.percent}
                    </p>
                    <p className="mt-1 text-sm text-ivory/70">in {card.duration}</p>
                    <div className="mt-4 border-t border-ivory/10 pt-3">
                      <p className="text-[10px] uppercase tracking-wider text-ivory/50">From</p>
                      <p className="font-display text-lg font-semibold text-ivory">{card.amount}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}