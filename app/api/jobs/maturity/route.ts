// app/api/jobs/maturity/route.ts
// Cron-triggered maturity job. Protected by JOB_SECRET.
//   curl -H "x-job-secret: <secret>" https://host/api/jobs/maturity
// In local dev, run:
//   curl -H "x-job-secret: $JOB_SECRET" http://localhost:3000/api/jobs/maturity

import { NextResponse, type NextRequest } from "next/server";
import { runMaturityJob } from "@/lib/jobs/maturity";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const expected = process.env.JOB_SECRET;
  const provided = req.headers.get("x-job-secret");
  if (!expected || provided !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await runMaturityJob();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}