"use client";
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import Ready from "../ready";
const data = Array.from({ length: 200 }, (_, i) => ({ x: i, a: Math.sin(i / 10) * 50 + 50, b: Math.cos(i / 7) * 30 + 40 }));
export default function Chart() {
  return (
    <main>
      <h1>Chart</h1>
      <LineChart width={800} height={300} data={data}><CartesianGrid /><XAxis dataKey="x" /><YAxis /><Tooltip /><Line dataKey="a" dot={false} /><Line dataKey="b" dot={false} /></LineChart>
      <BarChart width={800} height={300} data={data.slice(0, 40)}><XAxis dataKey="x" /><YAxis /><Bar dataKey="b" /></BarChart>
      <Ready name="chart" />
    </main>
  );
}
