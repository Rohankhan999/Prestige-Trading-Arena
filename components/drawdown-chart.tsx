"use client";

import { useEffect, useRef } from "react";
import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend, Filler } from "chart.js";

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend, Filler);

export type EquityPoint = { t: string; equity: number };

/**
 * Equity curve with the two drawdown floors drawn on top, so a participant can
 * see how close the equity line is to disqualification.
 */
export default function DrawdownChart({
  points, peak, dayStart, dailyLimit, maxLimit,
}: { points: EquityPoint[]; peak: number; dayStart: number; dailyLimit: number; maxLimit: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const labels = points.map(p => new Date(p.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    const maxFloor = peak * (1 - maxLimit / 100);
    const dailyFloor = dayStart * (1 - dailyLimit / 100);
    const flat = (v: number) => points.map(() => v);
    const data = {
      labels,
      datasets: [
        { label: "Equity", data: points.map(p => p.equity), borderColor: "#27c6b7", backgroundColor: "rgba(39,198,183,.14)", fill: true, tension: 0.25, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2 },
        { label: `Max DD floor (${maxLimit}%)`, data: flat(maxFloor), borderColor: "#ff6b6b", borderDash: [7, 5], pointRadius: 0, borderWidth: 1.5, fill: false },
        { label: `Daily DD floor (${dailyLimit}%)`, data: flat(dailyFloor), borderColor: "#f5b942", borderDash: [3, 4], pointRadius: 0, borderWidth: 1.5, fill: false },
        { label: "Peak equity", data: flat(peak), borderColor: "#7a8f8e", borderDash: [2, 5], pointRadius: 0, borderWidth: 1, fill: false },
      ],
    };
    if (chartRef.current) {
      chartRef.current.data = data;
      chartRef.current.update("none");
      return;
    }
    chartRef.current = new Chart(canvasRef.current, {
      type: "line",
      data,
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 700 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { labels: { color: "#9fb4b2", boxWidth: 14, font: { size: 11 } } },
          tooltip: { backgroundColor: "#162224", borderColor: "#263638", borderWidth: 1, titleColor: "#edf6f5", bodyColor: "#c5d6d4" },
        },
        scales: {
          x: { ticks: { color: "#6f8785", maxTicksLimit: 8, maxRotation: 0 }, grid: { color: "rgba(255,255,255,.04)" } },
          y: { ticks: { color: "#6f8785" }, grid: { color: "rgba(255,255,255,.06)" } },
        },
      },
    });
  }, [points, peak, dayStart, dailyLimit, maxLimit]);

  useEffect(() => () => { chartRef.current?.destroy(); chartRef.current = null; }, []);

  return <div style={{ height: 300, position: "relative" }}><canvas ref={canvasRef} aria-label="Equity and drawdown floors chart" role="img" /></div>;
}
