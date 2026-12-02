import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth/guards";
import { setInquiryStatus } from "@/lib/inquiries/admin-actions";
import { Button } from "@/components/ui/button";

export default async function AdminInquiriesPage() {
  await requireRole("admin");
  const inquiries = await prisma.propertyInquiry.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return (
    <div>
      <h1 className="font-display text-2xl font-semibold text-charcoal">Property inquiries</h1>
      <p className="mt-1 text-sm text-charcoal/60">
        People who want to sell or lease a property to MyShortlet.
      </p>

      {inquiries.length === 0 ? (
        <div className="mt-6 rounded-card border border-dashed border-charcoal/20 bg-white p-8 text-center text-sm text-charcoal/60">
          No inquiries yet.
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          {inquiries.map((q) => (
            <div key={q.id} className="rounded-card border border-charcoal/10 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-charcoal">
                    {q.name} <span className="text-charcoal/40">· wants to {q.offerType}</span>
                  </p>
                  <p className="text-sm text-charcoal/60">
                    {q.phone}
                    {q.email ? ` · ${q.email}` : ""}
                  </p>
                  <p className="mt-1 text-sm text-charcoal">{q.location}</p>
                  {q.message && <p className="mt-2 text-sm text-charcoal/70">{q.message}</p>}
                  <p className="mt-2 text-xs text-charcoal/40">
                    {q.createdAt.toLocaleString("en-NG")}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span className="rounded-full bg-emerald/10 px-2.5 py-0.5 text-xs font-medium capitalize text-emerald">
                    {q.status}
                  </span>
                  <div className="flex gap-2">
                    {q.status !== "contacted" && (
                      <form action={setInquiryStatus.bind(null, q.id, "contacted")}>
                        <Button type="submit" size="sm" variant="outline">Mark contacted</Button>
                      </form>
                    )}
                    {q.status !== "closed" && (
                      <form action={setInquiryStatus.bind(null, q.id, "closed")}>
                        <Button type="submit" size="sm" variant="outline">Close</Button>
                      </form>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}