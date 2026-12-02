// app/page.tsx
import Link from "next/link";
import { Navbar } from "@/components/marketing/navbar";
import { Footer } from "@/components/marketing/footer";
import { Hero } from "@/components/marketing/hero";
import { OpportunityCard } from "@/components/marketing/opportunity-card";
import { Button } from "@/components/ui/button";
import { investmentService } from "@/lib/services/investment-service";
import { propertyService } from "@/lib/services/property-service";
import { TrendingUp, ShieldCheck, Wallet, ArrowRightLeft } from "lucide-react";
import { getPropertyCover } from "@/lib/property-images";

const HOW_IT_WORKS = [
  {
    icon: ShieldCheck,
    title: "We vet the property",
    description:
      "Every listing goes through a review of its location, financials, and demand before it's opened for investment.",
  },
  {
    icon: TrendingUp,
    title: "You choose an opportunity",
    description:
      "Browse vetted short-let opportunities and pick an amount and term that fits your goals.",
  },
  {
    icon: Wallet,
    title: "Your capital gets to work",
    description:
      "Your investment is tracked from day one, with returns building daily on your dashboard.",
  },
  {
    icon: ArrowRightLeft,
    title: "Receive returns at maturity",
    description:
      "At the end of the term, withdraw your capital plus returns, or reinvest.",
  },
];

export default async function Home() {
  const opportunities = await investmentService.getOpportunities();
  const featured = opportunities
    .filter((o) => o.badges.includes("featured") || o.badges.includes("popular"))
    .slice(0, 3);

  const propertyIds = Array.from(new Set(featured.map((o) => o.propertyId)));
  const properties = await Promise.all(propertyIds.map((id) => propertyService.getById(id)));
  const propertyById = new Map(properties.filter(Boolean).map((p) => [p!.id, p!]));

  return (
    <>
      <Navbar />

      <main>
        <Hero />

        <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-20">
          <h2 className="font-display text-3xl font-bold text-charcoal">How It Works</h2>
          <div className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS.map((step, i) => (
              <div key={step.title}>
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-soft text-emerald">
                  <step.icon className="h-5 w-5" />
                </div>
                <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-charcoal/40">
                  Step {i + 1}
                </p>
                <h3 className="mt-1 font-display text-lg font-semibold text-charcoal">
                  {step.title}
                </h3>
                <p className="mt-2 text-sm text-charcoal/60">{step.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-ivory-muted py-20">
          <div className="mx-auto max-w-7xl px-6">
            <div className="flex items-end justify-between">
              <h2 className="font-display text-3xl font-bold text-charcoal">
                Featured Opportunities
              </h2>
              <Link href="/opportunities" className="text-sm font-medium text-emerald hover:underline">
                View all →
              </Link>
            </div>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {featured.map((opp) => (
                <OpportunityCard
                  key={opp.id}
                  opportunity={opp}
                  coverImage={getPropertyCover(propertyById.get(opp.propertyId), opp.id)}
                />
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-6 py-16">
          <div className="flex flex-col items-start justify-between gap-6 rounded-card bg-charcoal px-8 py-8 sm:flex-row sm:items-center sm:px-12">
            <div>
              <h2 className="font-display text-xl font-bold text-ivory sm:text-2xl">
                Own a property that suits short-let?
              </h2>
              <p className="mt-1 text-sm text-ivory/70">
                Tell our team about it and we&apos;ll get back to you directly.
              </p>
            </div>
            <Link href="/submit-property">
              <Button size="lg" className="bg-champagne text-charcoal hover:bg-champagne/90">
                Submit Your Property →
              </Button>
            </Link>
          </div>
        </section>
      </main>

      <Footer />
    </>
  );
}