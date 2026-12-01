"use client";

import { ChartBar, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { BarSeriesOption, CustomSeriesOption } from "echarts/charts";
import type {
  AriaComponentOption,
  GridComponentOption,
  TooltipComponentOption,
} from "echarts/components";
import type { ComposeOption, ECharts } from "echarts/core";

export interface BenchmarkChartDatum {
  benchmarkSlug: string;
  benchmarkLabel: string;
  benchmarkVersionSlug: string;
  protocolSlug: string;
  protocolLabel: string;
  metricSlug: string;
  metricLabel: string;
  unit: string;
  higherIsBetter: boolean;
  metricValue: number;
  ciLower: number | null;
  ciUpper: number | null;
  sampleSize: number | null;
  evaluatedAt: string;
  sourceSlug: string;
}

export interface ModelBenchmarkChartProps {
  modelName: string;
  results: BenchmarkChartDatum[];
}

type ChartOption = ComposeOption<
  | BarSeriesOption
  | CustomSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | AriaComponentOption
>;

interface MetricGroup {
  key: string;
  metricSlug: string;
  metricLabel: string;
  unit: string;
  higherIsBetter: boolean;
  items: BenchmarkChartDatum[];
}

let echartsRegistered = false;

function formatNumber(value: number, unit: string): string {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: unit === "elo" ? 0 : 2,
  }).format(value);
}

function formatMetricReading(value: number, unit: string): string {
  const formatted = formatNumber(value, unit);
  if (unit === "%") return `${formatted}%`;
  if (unit === "elo") return `${formatted} Elo`;
  if (unit === "usd") return `$${formatted}`;
  return `${formatted} ${unit}`;
}

function truncateAxisLabel(label: string, maxLen = 26): string {
  if (label.length <= maxLen) return label;
  return `${label.slice(0, maxLen - 1)}…`;
}

export function ModelBenchmarkChart({ modelName, results }: ModelBenchmarkChartProps) {
  const groups = useMemo<MetricGroup[]>(() => {
    const map = new Map<string, MetricGroup>();
    for (const item of results) {
      const key = `${item.metricSlug}::${item.unit}`;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(key, {
          key,
          metricSlug: item.metricSlug,
          metricLabel: item.metricLabel,
          unit: item.unit,
          higherIsBetter: item.higherIsBetter,
          items: [item],
        });
      }
    }
    return Array.from(map.values());
  }, [results]);

  const [expanded, setExpanded] = useState(false);
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>(() => groups[0]?.key ?? "");
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const chartRegionId = useId();

  const activeGroup = useMemo(() => {
    return groups.find((g) => g.key === selectedGroupKey) ?? groups[0];
  }, [groups, selectedGroupKey]);

  useEffect(() => {
    if (!expanded || !activeGroup || !containerRef.current) {
      return;
    }

    let disposed = false;
    let instance: ECharts | null = null;
    let observer: ResizeObserver | null = null;
    const container = containerRef.current;

    const mountChart = async () => {
      setStatus("loading");
      try {
        const [echarts, charts, components, renderers] = await Promise.all([
          import("echarts/core"),
          import("echarts/charts"),
          import("echarts/components"),
          import("echarts/renderers"),
        ]);

        if (disposed) return;

        if (!echartsRegistered) {
          echarts.use([
            charts.BarChart,
            charts.CustomChart,
            components.GridComponent,
            components.TooltipComponent,
            components.AriaComponent,
            renderers.CanvasRenderer,
          ]);
          echartsRegistered = true;
        }

        instance = echarts.init(container, undefined, { renderer: "canvas" });

        const prefersReducedMotion =
          typeof window !== "undefined" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        const yLabels = activeGroup.items.map((item) =>
          truncateAxisLabel(`${item.benchmarkLabel}`),
        );
        const barValues = activeGroup.items.map((item) => item.metricValue);
        const ciEntries: Array<[number, number, number]> = [];

        activeGroup.items.forEach((item, index) => {
          if (item.ciLower !== null && item.ciUpper !== null) {
            ciEntries.push([index, item.ciLower, item.ciUpper]);
          }
        });

        const series: Array<BarSeriesOption | CustomSeriesOption> = [
          {
            name: activeGroup.metricLabel,
            type: "bar",
            barMaxWidth: 28,
            data: barValues,
            itemStyle: {
              color: "#a1a1aa",
              borderColor: "#52525b",
              borderWidth: 1,
              borderRadius: [0, 3, 3, 0],
            },
          },
        ];

        if (ciEntries.length > 0) {
          series.push({
            name: "95% Confidence Interval",
            type: "custom",
            z: 10,
            encode: {
              x: [1, 2],
              y: 0,
            },
            data: ciEntries,
            renderItem: (_params, api) => {
              const categoryIndex = Number(api.value(0));
              const lowVal = Number(api.value(1));
              const highVal = Number(api.value(2));
              const lowPoint = api.coord([lowVal, categoryIndex]);
              const highPoint = api.coord([highVal, categoryIndex]);
              const halfCap = 5;

              return {
                type: "group",
                children: [
                  {
                    type: "line",
                    shape: {
                      x1: lowPoint[0],
                      y1: lowPoint[1],
                      x2: highPoint[0],
                      y2: highPoint[1],
                    },
                    style: {
                      stroke: "#18181b",
                      lineWidth: 1.5,
                    },
                  },
                  {
                    type: "line",
                    shape: {
                      x1: lowPoint[0],
                      y1: lowPoint[1] - halfCap,
                      x2: lowPoint[0],
                      y2: lowPoint[1] + halfCap,
                    },
                    style: {
                      stroke: "#18181b",
                      lineWidth: 1.5,
                    },
                  },
                  {
                    type: "line",
                    shape: {
                      x1: highPoint[0],
                      y1: highPoint[1] - halfCap,
                      x2: highPoint[0],
                      y2: highPoint[1] + halfCap,
                    },
                    style: {
                      stroke: "#18181b",
                      lineWidth: 1.5,
                    },
                  },
                ],
              };
            },
          });
        }

        const option: ChartOption = {
          animation: !prefersReducedMotion,
          animationDuration: 200,
          aria: {
            enabled: true,
          },
          grid: {
            left: 12,
            right: 24,
            top: 16,
            bottom: 32,
            containLabel: true,
          },
          tooltip: {
            trigger: "axis",
            renderMode: "richText",
            axisPointer: {
              type: "shadow",
            },
            backgroundColor: "#18181b",
            borderColor: "#3f3f46",
            textStyle: {
              color: "#fafafa",
              fontSize: 12,
            },
            formatter: (params: unknown) => {
              const list = Array.isArray(params) ? params : [params];
              const barParam = list.find(
                (entry) => (entry as { seriesIndex?: number }).seriesIndex === 0,
              ) as { dataIndex?: number } | undefined;
              const idx =
                typeof barParam?.dataIndex === "number" ? barParam.dataIndex : -1;
              const item = idx >= 0 ? activeGroup.items[idx] : undefined;
              if (!item) return "";

              const lines = [
                `${item.benchmarkLabel} (${item.benchmarkVersionSlug})`,
                `${item.metricLabel}: ${formatMetricReading(item.metricValue, item.unit)}`,
              ];
              if (item.ciLower !== null && item.ciUpper !== null) {
                lines.push(
                  `95% CI: [${formatNumber(item.ciLower, item.unit)}, ${formatNumber(item.ciUpper, item.unit)}]`,
                );
              } else {
                lines.push("95% CI: Not reported");
              }
              if (item.sampleSize !== null) {
                lines.push(`Sample size: ${item.sampleSize.toLocaleString("en-US")}`);
              } else {
                lines.push("Sample size: Not reported");
              }
              lines.push(`Evaluated: ${item.evaluatedAt}`);
              return lines.join("\n");
            },
          },
          xAxis: {
            type: "value",
            name: activeGroup.unit,
            nameLocation: "end",
            splitLine: {
              lineStyle: {
                color: "#e4e4e7",
              },
            },
            axisLabel: {
              color: "#52525b",
              fontSize: 11,
            },
          },
          yAxis: {
            type: "category",
            data: yLabels,
            inverse: true,
            axisLine: {
              lineStyle: {
                color: "#e4e4e7",
              },
            },
            axisLabel: {
              color: "#171717",
              fontSize: 12,
            },
          },
          series,
        };

        instance.setOption(option);

        observer = new ResizeObserver(() => {
          instance?.resize();
        });
        observer.observe(container);
        setStatus("ready");
      } catch {
        if (!disposed) {
          setStatus("error");
        }
      }
    };

    void mountChart();

    return () => {
      disposed = true;
      observer?.disconnect();
      instance?.dispose();
    };
  }, [expanded, activeGroup]);

  if (groups.length === 0 || !activeGroup) {
    return null;
  }

  return (
    <div className="min-w-0 rounded-lg border border-border bg-background p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <ChartBar className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Score &amp; confidence-interval chart</span>
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Loaded on demand. Results are grouped by metric unit; confidence whiskers render only
            where reported.
          </p>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((prev) => !prev)}
          className="pressable hover-surface inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
        >
          <span>{expanded ? "Hide chart" : "Show score & CI chart"}</span>
          {expanded ? (
            <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
        </button>
      </div>

      {expanded && (
        <div id={panelId} className="mt-5 border-t border-border pt-4">
          {groups.length > 1 && (
            <div
              role="tablist"
              aria-label="Metric groups"
              className="mb-4 flex flex-wrap gap-2"
            >
              {groups.map((group) => {
                const isSelected = group.key === activeGroup.key;
                return (
                  <button
                    key={group.key}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={chartRegionId}
                    onClick={() => setSelectedGroupKey(group.key)}
                    className={`pressable min-h-11 rounded-md border px-3 py-1.5 text-xs font-medium ${
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "hover-surface border-border bg-background text-foreground"
                    }`}
                  >
                    {group.metricLabel} ({group.unit})
                  </button>
                );
              })}
            </div>
          )}

          <div id={chartRegionId} className="min-w-0">
            <p className="mb-2 text-xs text-muted-foreground">
              {modelName} — {activeGroup.metricLabel} ({activeGroup.unit},{" "}
              {activeGroup.higherIsBetter ? "higher is better" : "lower is better"})
            </p>

            {status === "error" ? (
              <p role="status" className="rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                Chart rendering is unavailable right now. Refer to the accessible summary table
                below.
              </p>
            ) : (
              <div
                ref={containerRef}
                role="img"
                aria-label={`${modelName} ${activeGroup.metricLabel} chart`}
                className="h-64 w-full min-w-0 rounded-md border border-border/70 bg-background"
              />
            )}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[460px] border-collapse text-left text-xs">
                <caption className="sr-only">
                  Plotted {activeGroup.metricLabel} values for {modelName}
                </caption>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Benchmark
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Score
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      95% CI
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Sample size
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {activeGroup.items.map((item) => (
                    <tr key={`${item.benchmarkVersionSlug}-${item.protocolSlug}-${item.evaluatedAt}`}>
                      <td className="wrap-anywhere py-2 pr-3 font-medium text-foreground">
                        {item.benchmarkLabel}
                      </td>
                      <td className="tabular-nums py-2 pr-3 whitespace-nowrap text-foreground">
                        {formatMetricReading(item.metricValue, item.unit)}
                      </td>
                      <td className="tabular-nums py-2 pr-3 whitespace-nowrap text-muted-foreground">
                        {item.ciLower !== null && item.ciUpper !== null
                          ? `[${formatNumber(item.ciLower, item.unit)}, ${formatNumber(item.ciUpper, item.unit)}]`
                          : "Not reported"}
                      </td>
                      <td className="tabular-nums py-2 whitespace-nowrap text-muted-foreground">
                        {item.sampleSize !== null
                          ? item.sampleSize.toLocaleString("en-US")
                          : "Not reported"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
