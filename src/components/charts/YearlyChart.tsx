import { memo, useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

interface YearlyChartProps {
  data: Array<{ date: string; xp: number; time?: number }>;
  isDark?: boolean;
}

interface YearData {
  year: string;
  xp: number;
}

function YearlyChart({ data, isDark: isDarkProp }: YearlyChartProps) {
  const yearlyData = useMemo<YearData[]>(() => {
    const yearMap = new Map<string, number>();

    data.forEach((item) => {
      const year = item.date.substring(0, 4);
      yearMap.set(year, (yearMap.get(year) || 0) + item.xp);
    });

    return Array.from(yearMap.entries())
      .map(([year, xp]) => ({ year, xp }))
      .sort((a, b) => a.year.localeCompare(b.year));
  }, [data]);

  const totalYearlyXp = useMemo(() => {
    return yearlyData.reduce((sum, item) => sum + item.xp, 0);
  }, [yearlyData]);

  const isDark = isDarkProp ?? (typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));

  if (yearlyData.length === 0) {
    return (
      <div className="flex h-full min-h-[220px] w-full items-center justify-center text-apple-gray6">
        暂无年度数据
      </div>
    );
  }

  return (
    <div className="chart-shell flex h-full min-h-0 w-full flex-col">
      <div className="min-h-[180px] flex-1">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 220 }}>
          <AreaChart data={yearlyData} margin={{ top: 14, right: 10, bottom: 5, left: 0 }}>
            <defs>
              <linearGradient id="yearXpGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#A572F7" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#A572F7" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke={isDark ? '#334155' : '#e5e5e5'}
            />
            <XAxis
              dataKey="year"
              axisLine={false}
              tickLine={false}
              tick={{ fill: isDark ? '#cbd5e1' : '#6b7280', fontSize: 10 }}
              dy={5}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tick={{ fill: isDark ? '#cbd5e1' : '#6b7280', fontSize: 10 }}
              width={40}
              domain={[0, 'auto']}
              tickFormatter={(value) => (value >= 1000 ? `${(value / 1000).toFixed(0)}k` : value)}
            />
            <Tooltip
              contentStyle={{
                borderRadius: '12px',
                border: isDark ? '1px solid rgba(71, 85, 105, 0.8)' : 'none',
                boxShadow: isDark ? '0 10px 24px rgba(0,0,0,0.45)' : '0 4px 12px rgba(0,0,0,0.1)',
                backgroundColor: isDark ? '#0f172a' : '#ffffff',
              }}
            />
            <Area
              type="monotone"
              dataKey="xp"
              stroke="#A572F7"
              strokeWidth={3}
              fill="url(#yearXpGradient)"
              dot={{ r: 4, fill: '#A572F7', strokeWidth: 2, stroke: '#fff' }}
              activeDot={{ r: 6 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {totalYearlyXp > 0 && (
        <div className="pt-1 text-center text-xs text-apple-gray6 dark:text-slate-400">
          累计获得 <span className="font-bold" style={{ color: '#A572F7' }}>{totalYearlyXp.toLocaleString()} XP</span>
        </div>
      )}
    </div>
  );
}

export default memo(YearlyChart);
