// app/api/jobs/approaching-maturity/route.ts
// Cron-triggered approaching-maturity flipper. Protected by JOB_SECRET.

import { NextResponse, type NextRequest } from "next/server";
import { runApproachingMaturityJob } from "@/lib/jobs/approaching-maturity";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const expected = process.env.JOB_SECRET;
  const provided = req.headers.get("x-job-secret");
  if (!expected || provided !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await runApproachingMaturityJob();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}