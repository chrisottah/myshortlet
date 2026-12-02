import { Navbar } from "@/components/marketing/navbar";
import { Footer } from "@/components/marketing/footer";
import { SubmitPropertyForm } from "@/components/marketing/submit-property-form";

export const metadata = { title: "Submit Your Property | MyShortlet" };

export default function SubmitPropertyPage() {
  return (
    <>
      <Navbar />
      <main className="bg-ivory-muted py-16">
        <div className="mx-auto max-w-2xl px-6">
          <h1 className="font-display text-3xl font-bold text-charcoal sm:text-4xl">
            Submit your property
          </h1>
          <p className="mt-3 text-charcoal/60">
            Own a property that suits short-let? Tell us about it and our team will
            reach out to discuss selling or leasing it to MyShortlet. No account
            needed.
          </p>
          <div className="mt-8">
            <SubmitPropertyForm />
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}