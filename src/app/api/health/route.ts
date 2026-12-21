export function GET() {
  return Response.json({ status: "ok", service: `bench101-${process.env.BENCH_SERVICE || "web"}` }, {
    headers: { "Cache-Control": "no-store" },
  });
}
