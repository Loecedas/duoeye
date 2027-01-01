import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { DuoColors } from '../../styles/duolingoColors';
import { DEFAULT_TIMEZONE, getBrowserTimeZone, getDateKeyInTimeZone } from '../../utils/timezone';

interface HeatmapChartProps {
  data: { date: string; xp: number; time?: number }[];
  forceViewMode?: ViewMode;
  closeTooltipOnScroll?: boolean;
  registrationYear?: number;
  initialYear?: number;
}

type ViewMode = 'quarter' | 'half' | 'year';
type TooltipAlignment = 'center' | 'left' | 'right';

interface TooltipInfo {
  date: string;
  xp: number;
  time?: number;
  x: number;
  y: number;
  showBelow: boolean;
  alignment: TooltipAlignment;
}

interface HeatmapDay {
  date: Date;
  dateStr: string;
  xp: number;
  time?: number;
}

const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function toLocalDateStr(date: Date, timeZone: string): string {
  return getDateKeyInTimeZone(date, timeZone);
}

function getHeatmapColor(xp: number, maxXp: number): string {
  if (xp < 0) return 'transparent';
  if (xp === 0) return '#EBEDF0';

  const intensity = Math.min(xp / maxXp, 1);
  if (intensity < 0.25) return '#9BE9A8';
  if (intensity < 0.5) return '#40C463';
  if (intensity < 0.75) return DuoColors.featherGreen;
  return '#216E39';
}

function getViewRangeLabel(viewMode: ViewMode, selectedYear: number, selectedQuarter: number, selectedHalf: number): string {
  if (viewMode === 'quarter') return `${selectedYear} Q${selectedQuarter}`;
  if (viewMode === 'half') return `${selectedYear} ${selectedHalf === 1 ? '上半年' : '下半年'}`;
  return `${selectedYear} 全年`;
}

interface RenderGridData {
  allDates: HeatmapDay[];
  weeks: HeatmapDay[][];
  monthLabels: { month: string; weekIndex: number }[];
  totalXp: number;
  totalTime: number;
  activeDays: number;
}

function buildGridDataForDateRange(
  startDate: Date,
  endDate: Date,
  targetWeeks: number,
  xpMap: Map<string, number>,
  timeMap: Map<string, number | undefined>,
  timeZone: string,
): RenderGridData {
  const dates: HeatmapDay[] = [];
  const cursor = new Date(startDate);

  while (cursor <= endDate) {
    const dateStr = toLocalDateStr(cursor, timeZone);
    dates.push({
      date: new Date(cursor),
      dateStr,
      xp: xpMap.get(dateStr) || 0,
      time: timeMap.get(dateStr),
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  const weeksData: HeatmapDay[][] = [];
  const firstWeekPadding = dates[0]?.date.getDay() || 0;
  let currentWeek: HeatmapDay[] = [];

  for (let i = 0; i < firstWeekPadding; i += 1) {
    currentWeek.push({ date: new Date(0), dateStr: '', xp: -1 });
  }

  for (const item of dates) {
    currentWeek.push(item);
    if (currentWeek.length === 7) {
      weeksData.push(currentWeek);
      currentWeek = [];
    }
  }

  if (currentWeek.length) {
    while (currentWeek.length < 7) {
      currentWeek.push({ date: new Date(0), dateStr: '', xp: -1 });
    }
    weeksData.push(currentWeek);
  }

  const labels: { month: string; weekIndex: number }[] = [];
  let previousMonth = -1;

  weeksData.forEach((week, weekIndex) => {
    const validDay = week.find((item) => item.xp >= 0 && item.date.getTime() > 0);
    if (!validDay) return;

    const month = validDay.date.getMonth();
    if (month === previousMonth) return;

    labels.push({ month: MONTHS[month], weekIndex });
    previousMonth = month;
  });

  while (weeksData.length < targetWeeks) {
    weeksData.push(Array.from({ length: 7 }, () => ({ date: new Date(0), dateStr: '', xp: -1 })));
  }

  const totalXp = dates.reduce((sum, item) => sum + Math.max(item.xp, 0), 0);
  const totalTime = dates.reduce((sum, item) => sum + Math.max(item.time ?? 0, 0), 0);
  const activeDays = dates.filter((item) => item.xp > 0).length;

  return {
    allDates: dates,
    weeks: weeksData,
    monthLabels: labels,
    totalXp,
    totalTime,
    activeDays,
  };
}

function HeatmapChart({
  data,
  forceViewMode,
  closeTooltipOnScroll = false,
  registrationYear,
  initialYear,
}: HeatmapChartProps) {
  const now = new Date();
  const [timeZone, setTimeZone] = useState(DEFAULT_TIMEZONE);
  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const [selectedYear, setSelectedYear] = useState(() => initialYear ?? now.getFullYear());
  const [selectedQuarter, setSelectedQuarter] = useState(Math.ceil((now.getMonth() + 1) / 3));
  const [selectedHalf, setSelectedHalf] = useState(now.getMonth() < 6 ? 1 : 2);
  const [viewMode, setViewMode] = useState<ViewMode>(forceViewMode || 'year');
  const [isYearPanelOpen, setIsYearPanelOpen] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);
  const [tooltipTransitionMs, setTooltipTransitionMs] = useState(180);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipFrameRef = useRef<number | null>(null);
  const yearPanelRef = useRef<HTMLDivElement>(null);
  const activeCellRef = useRef<HTMLElement | null>(null);
  const carouselRef = useRef<HTMLDivElement>(null);
  const isProgrammaticScrollRef = useRef(false);
  const scrollTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const browserTimeZone = getBrowserTimeZone();
    setTimeZone((current) => (current === browserTimeZone ? current : browserTimeZone));
  }, []);

  useEffect(() => {
    setTooltip(null);
  }, [selectedYear, selectedQuarter, selectedHalf, viewMode]);

  useEffect(() => {
    if (forceViewMode) return;

    let resizeTimer: number | null = null;

    function applyResponsiveMode(): void {
      const width = window.innerWidth;

      if (width < 640) {
        setViewMode('quarter');
        return;
      }

      if (width < 1200) {
        setViewMode('half');
        return;
      }

      setViewMode('year');
    }

    function handleResize(): void {
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(applyResponsiveMode, 150);
    }

    applyResponsiveMode();
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
      }
    };
  }, [forceViewMode]);

  useEffect(() => {
    if (!tooltip && !isYearPanelOpen) return;

    function handleClickOutside(event: MouseEvent | globalThis.MouseEvent): void {
      const target = event.target as HTMLElement | null;
      // close year panel
      if (isYearPanelOpen && yearPanelRef.current && !yearPanelRef.current.contains(target)) {
        setIsYearPanelOpen(false);
      }
      // close tooltip
      if (tooltip) {
        if (target?.closest('.heatmap-cell')) return;
        if (tooltipRef.current && !tooltipRef.current.contains(event.target as Node)) {
          setTooltip(null);
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [tooltip, isYearPanelOpen]);

  const { xpMap, timeMap, sortedYears } = useMemo(() => {
    const xpByDate = new Map<string, number>();
    const timeByDate = new Map<string, number | undefined>();
    const yearSet = new Set<number>();
    const currentYear = initialYear ?? new Date().getFullYear();

    for (const item of data) {
      if (!item.date) continue;

      xpByDate.set(item.date, item.xp || 0);
      timeByDate.set(item.date, item.time);

      const year = Number(item.date.slice(0, 4));
      if (!Number.isNaN(year) && year > 2010 && year <= currentYear) {
        yearSet.add(year);
      }
    }

    // Fill in all years from registrationYear to currentYear (inclusive)
    const minYear = registrationYear && registrationYear > 2010 && registrationYear <= currentYear
      ? registrationYear
      : yearSet.size > 0 ? Math.min(...yearSet) : currentYear;

    for (let y = minYear; y <= currentYear; y++) {
      yearSet.add(y);
    }

    const years = Array.from(yearSet).sort((a, b) => b - a);
    if (!years.length) years.push(currentYear);

    return { xpMap: xpByDate, timeMap: timeByDate, sortedYears: years };
  }, [data, registrationYear, initialYear]);

  const yearMaxXp = useMemo(() => {
    const start = new Date(selectedYear, 0, 1);
    const end = new Date(selectedYear, 12, 0);
    let max = 50;
    const cursor = new Date(start);
    while (cursor <= end) {
      const dStr = toLocalDateStr(cursor, timeZone);
      const xp = xpMap.get(dStr) || 0;
      if (xp > max) max = xp;
      cursor.setDate(cursor.getDate() + 1);
    }
    return max;
  }, [selectedYear, timeZone, xpMap]);

  const allQuarters = useMemo(() => {
    return [1, 2, 3, 4].map((q) => {
      const startMonth = (q - 1) * 3;
      const startDate = new Date(selectedYear, startMonth, 1);
      const endDate = new Date(selectedYear, startMonth + 3, 0);
      return {
        quarter: q,
        ...buildGridDataForDateRange(startDate, endDate, 14, xpMap, timeMap, timeZone),
      };
    });
  }, [selectedYear, xpMap, timeMap, timeZone]);

  const allHalves = useMemo(() => {
    return [1, 2].map((h) => {
      const startMonth = (h - 1) * 6;
      const startDate = new Date(selectedYear, startMonth, 1);
      const endDate = new Date(selectedYear, startMonth + 6, 0);
      return {
        half: h,
        ...buildGridDataForDateRange(startDate, endDate, 28, xpMap, timeMap, timeZone),
      };
    });
  }, [selectedYear, xpMap, timeMap, timeZone]);

  const yearGridData = useMemo(() => {
    if (viewMode !== 'year') return null;
    const startDate = new Date(selectedYear, 0, 1);
    const endDate = new Date(selectedYear, 12, 0);
    return buildGridDataForDateRange(startDate, endDate, 54, xpMap, timeMap, timeZone);
  }, [viewMode, selectedYear, xpMap, timeMap, timeZone]);

  const currentQuarterData = allQuarters[selectedQuarter - 1] || allQuarters[0];
  const currentHalfData = allHalves[selectedHalf - 1] || allHalves[0];
  const activeDisplayData =
    viewMode === 'quarter'
      ? currentQuarterData
      : viewMode === 'half'
        ? currentHalfData
        : (yearGridData || currentHalfData);

  const totalXp = activeDisplayData.totalXp;
  const totalTime = activeDisplayData.totalTime;
  const activeDays = activeDisplayData.activeDays;

  const allDates = useMemo(() => {
    if (viewMode === 'quarter') {
      return allQuarters.flatMap((q) => q.allDates);
    }
    if (viewMode === 'half') {
      return allHalves.flatMap((h) => h.allDates);
    }
    return yearGridData?.allDates || [];
  }, [viewMode, allQuarters, allHalves, yearGridData]);

  const minCellWidth = useMemo(() => (viewMode === 'quarter' ? 10 : 12), [viewMode]);
  const gridMinWidth = useMemo(() => {
    if (viewMode === 'quarter') {
      return 14 * 10 + 20;
    }
    if (viewMode === 'half') {
      return 28 * 12 + 20;
    }
    const weekCount = yearGridData?.weeks.length || 54;
    return Math.max(320, weekCount * 14 + 28);
  }, [yearGridData?.weeks.length, viewMode]);

  const quarterControls = viewMode === 'quarter' ? [1, 2, 3, 4] : [];
  const halfControls = viewMode === 'half' ? [1, 2] : [];

  const handleQuarterClick = useCallback((quarter: number) => {
    setTooltip(null);
    setSelectedQuarter(quarter);
    if (carouselRef.current) {
      isProgrammaticScrollRef.current = true;
      const container = carouselRef.current;
      const targetLeft = (quarter - 1) * container.clientWidth;
      container.scrollTo({
        left: targetLeft,
        behavior: 'smooth',
      });
      if (scrollTimeoutRef.current !== null) {
        window.clearTimeout(scrollTimeoutRef.current);
      }
      scrollTimeoutRef.current = window.setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 450);
    }
  }, []);

  const handleHalfClick = useCallback((half: number) => {
    setTooltip(null);
    setSelectedHalf(half);
    if (carouselRef.current) {
      isProgrammaticScrollRef.current = true;
      const container = carouselRef.current;
      const targetLeft = (half - 1) * container.clientWidth;
      container.scrollTo({
        left: targetLeft,
        behavior: 'smooth',
      });
      if (scrollTimeoutRef.current !== null) {
        window.clearTimeout(scrollTimeoutRef.current);
      }
      scrollTimeoutRef.current = window.setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 450);
    }
  }, []);

  const handleCarouselScroll = useCallback(() => {
    setTooltip(null);
    if (isProgrammaticScrollRef.current || !carouselRef.current) return;
    const container = carouselRef.current;
    const width = container.clientWidth;
    if (width <= 0) return;
    const scrollLeft = container.scrollLeft;
    const index = Math.round(scrollLeft / width);

    if (viewMode === 'quarter') {
      const newQuarter = Math.min(4, Math.max(1, index + 1));
      if (newQuarter !== selectedQuarter) {
        setSelectedQuarter(newQuarter);
      }
    } else if (viewMode === 'half') {
      const newHalf = Math.min(2, Math.max(1, index + 1));
      if (newHalf !== selectedHalf) {
        setSelectedHalf(newHalf);
      }
    }
  }, [selectedQuarter, selectedHalf, viewMode]);

  // Keep carousel aligned with selected quarter or half when year or viewMode changes
  useEffect(() => {
    if (!carouselRef.current) return;
    const container = carouselRef.current;
    if (viewMode === 'quarter') {
      const targetLeft = (selectedQuarter - 1) * container.clientWidth;
      if (Math.abs(container.scrollLeft - targetLeft) > 5) {
        container.scrollLeft = targetLeft;
      }
    } else if (viewMode === 'half') {
      const targetLeft = (selectedHalf - 1) * container.clientWidth;
      if (Math.abs(container.scrollLeft - targetLeft) > 5) {
        container.scrollLeft = targetLeft;
      }
    }
  }, [selectedYear, viewMode]);

  // Keep carousel position on resize
  useEffect(() => {
    function handleResizeScroll() {
      if (!carouselRef.current) return;
      const container = carouselRef.current;
      if (viewMode === 'quarter') {
        container.scrollLeft = (selectedQuarter - 1) * container.clientWidth;
      } else if (viewMode === 'half') {
        container.scrollLeft = (selectedHalf - 1) * container.clientWidth;
      }
    }
    window.addEventListener('resize', handleResizeScroll);
    return () => window.removeEventListener('resize', handleResizeScroll);
  }, [selectedQuarter, selectedHalf, viewMode]);

  const updateTooltipPosition = useCallback((dateStr: string, xp: number, time?: number, transitionMs = 180) => {
    let cell = activeCellRef.current;
    if (!cell || cell.getAttribute('data-heatmap-date') !== dateStr) {
      cell = document.querySelector(`[data-heatmap-date="${dateStr}"]`) as HTMLElement | null;
      activeCellRef.current = cell;
    }
    if (!cell) return;

    const rect = cell.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top < 120 ? rect.bottom + 10 : rect.top - 10;
    const showBelow = rect.top < 120;

    let alignment: TooltipAlignment = 'center';
    if (x < 110) alignment = 'left';
    if (x > window.innerWidth - 110) alignment = 'right';

    setTooltipTransitionMs(transitionMs);
    setTooltip({ date: dateStr, xp, time, x, y, showBelow, alignment });
  }, []);

  useEffect(() => {
    if (!tooltip) return;

    if (closeTooltipOnScroll) {
      function handleScrollClose(): void {
        setTooltip(null);
      }

      window.addEventListener('scroll', handleScrollClose, { capture: true, passive: true });
      return () => window.removeEventListener('scroll', handleScrollClose, true);
    }

    const currentTooltip = tooltip;

    function handleViewportChange(): void {
      if (tooltipFrameRef.current !== null) return;

      tooltipFrameRef.current = window.requestAnimationFrame(() => {
        tooltipFrameRef.current = null;
        updateTooltipPosition(currentTooltip.date, currentTooltip.xp, currentTooltip.time, 90);
      });
    }

    window.addEventListener('scroll', handleViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', handleViewportChange);

    return () => {
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
      if (tooltipFrameRef.current !== null) {
        window.cancelAnimationFrame(tooltipFrameRef.current);
      }
    };
  }, [closeTooltipOnScroll, tooltip, updateTooltipPosition]);

  function handleDayClick(day: HeatmapDay, event: MouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    if (day.xp < 0 || !day.dateStr) return;
    activeCellRef.current = event.currentTarget;
    updateTooltipPosition(day.dateStr, day.xp, day.time, 180);
  }

  function canNavigate(direction: -1 | 1): boolean {
    if (!tooltip) return false;

    const nextDate = new Date(`${tooltip.date}T12:00:00`);
    nextDate.setDate(nextDate.getDate() + direction);
    const nextDateStr = toLocalDateStr(nextDate, timeZone);

    return allDates.some((item) => item.dateStr === nextDateStr);
  }

  function navigateDay(direction: -1 | 1): void {
    if (!tooltip) return;

    const nextDate = new Date(`${tooltip.date}T12:00:00`);
    nextDate.setDate(nextDate.getDate() + direction);
    const nextDateStr = toLocalDateStr(nextDate, timeZone);
    const nextDay = allDates.find((item) => item.dateStr === nextDateStr);
    if (!nextDay) return;

    const cell = document.querySelector(`[data-heatmap-date="${nextDateStr}"]`) as HTMLElement | null;
    activeCellRef.current = cell;

    updateTooltipPosition(nextDateStr, nextDay.xp, nextDay.time, 180);
  }

  function getTooltipTransform(): string {
    if (!tooltip) return '';

    const xOffset = tooltip.alignment === 'left' ? '-20%' : tooltip.alignment === 'right' ? '-80%' : '-50%';
    const yOffset = tooltip.showBelow ? '0' : '-100%';
    return `translate(${xOffset}, ${yOffset})`;
  }

  return (
    <div className="w-full">
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-apple-dark1 dark:text-white">学习热力图</h2>
          <p className="mt-1 text-sm text-apple-gray6 dark:text-apple-dark6">按日期查看经验密度和学习频率</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quarter controls */}
          {quarterControls.length > 0 && (
            <div className="flex items-center gap-1">
              {quarterControls.map((quarter) => (
                <button
                  key={quarter}
                  onClick={() => handleQuarterClick(quarter)}
                  className={`overflow-hidden rounded-full border px-3 py-1.5 text-xs font-semibold [background-clip:padding-box] transition-[transform,box-shadow,color,background-color,border-color] duration-200 ${
                    quarter === selectedQuarter
                      ? 'border-transparent bg-[#111827] text-white shadow-[0_10px_24px_rgba(17,24,39,0.18)] hover:-translate-y-0.5 hover:shadow-[0_14px_28px_rgba(17,24,39,0.22)] dark:bg-white dark:text-apple-dark1 dark:hover:shadow-[0_14px_28px_rgba(0,0,0,0.24)]'
                      : 'border-black/5 bg-white/72 text-apple-gray6 hover:-translate-y-0.5 hover:shadow-[0_8px_18px_rgba(15,23,42,0.08)] hover:text-apple-dark1 dark:border-white/10 dark:bg-white/10 dark:text-apple-dark6 dark:hover:shadow-[0_8px_18px_rgba(0,0,0,0.22)] dark:hover:text-white'
                  }`}
                >
                  Q{quarter}
                </button>
              ))}
            </div>
          )}

          {/* Half-year controls */}
          {halfControls.length > 0 && (
            <div className="flex items-center gap-1">
              {halfControls.map((half) => (
                <button
                  key={half}
                  onClick={() => handleHalfClick(half)}
                  className={`inline-flex min-w-[64px] items-center justify-center whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold [background-clip:padding-box] transition-[transform,box-shadow,color,background-color,border-color] duration-200 ${
                    half === selectedHalf
                      ? 'border-transparent bg-[#111827] text-white shadow-[0_10px_24px_rgba(17,24,39,0.18)] hover:-translate-y-0.5 hover:shadow-[0_14px_28px_rgba(17,24,39,0.22)] dark:bg-white dark:text-apple-dark1 dark:hover:shadow-[0_14px_28px_rgba(0,0,0,0.24)]'
                      : 'border-black/5 bg-white/72 text-apple-gray6 hover:-translate-y-0.5 hover:shadow-[0_8px_18px_rgba(15,23,42,0.08)] hover:text-apple-dark1 dark:border-white/10 dark:bg-white/10 dark:text-apple-dark6 dark:hover:shadow-[0_8px_18px_rgba(0,0,0,0.22)] dark:hover:text-white'
                  }`}
                >
                  {half === 1 ? '上半年' : '下半年'}
                </button>
              ))}
            </div>
          )}

          {/* Year selector – collapsible vertical panel */}
          <div ref={yearPanelRef} className="relative">
            <button
              onClick={() => setIsYearPanelOpen((o) => !o)}
              className={`inline-flex w-[72px] items-center justify-between rounded-[12px] border px-3 py-2 text-xs font-semibold [background-clip:padding-box] transition-[transform,box-shadow,color,background-color,border-color] duration-200 ${
                isYearPanelOpen
                  ? 'border-transparent bg-[#111827] text-white shadow-[0_10px_24px_rgba(17,24,39,0.18)] dark:bg-white dark:text-apple-dark1'
                  : 'border-black/5 bg-white/72 text-apple-gray6 hover:-translate-y-0.5 hover:shadow-[0_8px_18px_rgba(15,23,42,0.08)] hover:text-apple-dark1 dark:border-white/10 dark:bg-white/10 dark:text-apple-dark6 dark:hover:shadow-[0_8px_18px_rgba(0,0,0,0.22)] dark:hover:text-white'
              }`}
            >
              <span>{selectedYear}</span>
              <svg
                className={`h-3 w-3 shrink-0 transition-transform duration-200 ${isYearPanelOpen ? 'rotate-180' : ''}`}
                fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {/* Vertical dropdown panel – same width as trigger */}
            <div
              className={`absolute right-0 top-[calc(100%+6px)] z-30 w-[72px] overflow-y-auto overflow-x-hidden rounded-[18px] border border-black/10 bg-white shadow-[0_16px_36px_rgba(15,23,42,0.15)] transition-[opacity,transform,max-height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] dark:border-white/10 dark:bg-[#2c2c2e] ${
                isYearPanelOpen ? 'max-h-[320px] opacity-100 translate-y-0' : 'pointer-events-none max-h-0 opacity-0 -translate-y-2'
              }`}
            >
              <div className="flex flex-col gap-0.5 p-1.5">
                {sortedYears.map((year) => (
                  <button
                    key={year}
                    onClick={() => { setSelectedYear(year); setIsYearPanelOpen(false); }}
                    className={`w-full rounded-[10px] px-2 py-2 text-center text-xs font-semibold transition-[background-color,color] duration-150 ${
                      year === selectedYear
                        ? 'bg-[#111827] text-white dark:bg-white dark:text-apple-dark1'
                        : 'text-apple-gray6 hover:bg-black/[0.05] hover:text-apple-dark1 dark:text-apple-dark6 dark:hover:bg-white/[0.08] dark:hover:text-white'
                    }`}
                  >
                    {year}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="pb-2">
        {viewMode === 'quarter' ? (
          /* Swipeable 4-quarter carousel for mobile / quarter view with damping physics */
          <div
            ref={carouselRef}
            onScroll={handleCarouselScroll}
            className="flex w-full overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar"
            style={{
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
              WebkitOverflowScrolling: 'touch',
              overscrollBehaviorX: 'contain',
              scrollSnapType: 'x mandatory',
              scrollBehavior: 'smooth',
            }}
          >
            {allQuarters.map((qData) => (
              <div
                key={`quarter-slide-${qData.quarter}`}
                className="w-full min-w-full shrink-0 snap-start snap-always px-0.5"
                style={{
                  scrollSnapAlign: 'start',
                  scrollSnapStop: 'always',
                }}
              >
                <div className="relative mb-2 ml-4 flex h-4 text-xs text-apple-gray6 dark:text-apple-dark6">
                  {qData.monthLabels.map((label) => (
                    <div
                      key={`${label.month}-${label.weekIndex}`}
                      className="absolute"
                      style={{ left: `${(label.weekIndex / qData.weeks.length) * 100}%` }}
                    >
                      {label.month}
                    </div>
                  ))}
                </div>

                <div
                  className="render-isolate screenshot-solid-panel screenshot-disable-blur relative grid overflow-hidden rounded-[24px] border border-white/70 bg-white/92 [background-clip:padding-box] shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] dark:border-transparent dark:[background-clip:border-box] dark:bg-[rgba(44,44,46,0.9)] dark:shadow-none gap-[1px] p-3 lg:gap-[2px]"
                  style={{
                    gridTemplateColumns: `16px repeat(${qData.weeks.length}, minmax(${minCellWidth}px, 1fr))`,
                  }}
                >
                  {WEEKDAYS.map((label, index) => (
                    <div
                      key={`weekday-${label}`}
                      className="flex items-center justify-center text-[10px] text-apple-gray6 dark:text-apple-dark6"
                      style={{ gridColumn: 1, gridRow: index + 1 }}
                    >
                      {index % 2 === 1 ? label : ''}
                    </div>
                  ))}

                  {qData.weeks.map((week, weekIndex) =>
                    week.map((day, dayIndex) => {
                      const isValidDay = day.xp >= 0 && day.dateStr;

                      return (
                        <div
                          key={`${weekIndex}-${dayIndex}-${day.dateStr || 'empty'}`}
                          data-heatmap-date={day.dateStr || undefined}
                          className={`heatmap-cell relative w-full rounded-[4px] transition-transform duration-150 ${
                            isValidDay ? 'cursor-pointer hover:z-[2] hover:scale-[1.08] hover:ring-2 hover:ring-[#58cc02]' : ''
                          } ${
                            tooltip?.date === day.dateStr ? 'z-[3] ring-2 ring-[#1cb0f6]' : ''
                          }`}
                          style={{
                            backgroundColor: getHeatmapColor(day.xp, yearMaxXp),
                            gridColumn: weekIndex + 2,
                            gridRow: dayIndex + 1,
                            paddingBottom: '100%',
                          }}
                          onClick={(event) => handleDayClick(day, event)}
                        />
                      );
                    }),
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : viewMode === 'half' ? (
          /* Swipeable 2-half-year carousel for 768px / 1024px with damping physics */
          <div
            ref={carouselRef}
            onScroll={handleCarouselScroll}
            className="flex w-full overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar"
            style={{
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
              WebkitOverflowScrolling: 'touch',
              overscrollBehaviorX: 'contain',
              scrollSnapType: 'x mandatory',
              scrollBehavior: 'smooth',
            }}
          >
            {allHalves.map((hData) => (
              <div
                key={`half-slide-${hData.half}`}
                className="w-full min-w-full shrink-0 snap-start snap-always px-0.5"
                style={{
                  scrollSnapAlign: 'start',
                  scrollSnapStop: 'always',
                }}
              >
                <div className="relative mb-2 ml-4 flex h-4 text-xs text-apple-gray6 dark:text-apple-dark6">
                  {hData.monthLabels.map((label) => (
                    <div
                      key={`${label.month}-${label.weekIndex}`}
                      className="absolute"
                      style={{ left: `${(label.weekIndex / hData.weeks.length) * 100}%` }}
                    >
                      {label.month}
                    </div>
                  ))}
                </div>

                <div
                  className="render-isolate screenshot-solid-panel screenshot-disable-blur relative grid overflow-hidden rounded-[24px] border border-white/70 bg-white/92 [background-clip:padding-box] shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] dark:border-transparent dark:[background-clip:border-box] dark:bg-[rgba(44,44,46,0.9)] dark:shadow-none gap-[1px] p-3 lg:gap-[2px]"
                  style={{
                    gridTemplateColumns: `16px repeat(${hData.weeks.length}, minmax(${minCellWidth}px, 1fr))`,
                  }}
                >
                  {WEEKDAYS.map((label, index) => (
                    <div
                      key={`weekday-${label}`}
                      className="flex items-center justify-center text-[10px] text-apple-gray6 dark:text-apple-dark6"
                      style={{ gridColumn: 1, gridRow: index + 1 }}
                    >
                      {index % 2 === 1 ? label : ''}
                    </div>
                  ))}

                  {hData.weeks.map((week, weekIndex) =>
                    week.map((day, dayIndex) => {
                      const isValidDay = day.xp >= 0 && day.dateStr;

                      return (
                        <div
                          key={`${weekIndex}-${dayIndex}-${day.dateStr || 'empty'}`}
                          data-heatmap-date={day.dateStr || undefined}
                          className={`heatmap-cell relative w-full rounded-[4px] transition-transform duration-150 ${
                            isValidDay ? 'cursor-pointer hover:z-[2] hover:scale-[1.08] hover:ring-2 hover:ring-[#58cc02]' : ''
                          } ${
                            tooltip?.date === day.dateStr ? 'z-[3] ring-2 ring-[#1cb0f6]' : ''
                          }`}
                          style={{
                            backgroundColor: getHeatmapColor(day.xp, yearMaxXp),
                            gridColumn: weekIndex + 2,
                            gridRow: dayIndex + 1,
                            paddingBottom: '100%',
                          }}
                          onClick={(event) => handleDayClick(day, event)}
                        />
                      );
                    }),
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Single grid for full-year view (> 1200) */
          <div className="relative overflow-x-auto">
            <div className="relative mb-2 ml-4 flex h-4 text-xs text-apple-gray6 dark:text-apple-dark6" style={{ minWidth: `${gridMinWidth}px` }}>
              {yearGridData?.monthLabels.map((label) => (
                <div
                  key={`${label.month}-${label.weekIndex}`}
                  className="absolute"
                  style={{ left: `${(label.weekIndex / (yearGridData?.weeks.length || 1)) * 100}%` }}
                >
                  {label.month}
                </div>
              ))}
            </div>

            <div
              className="render-isolate screenshot-solid-panel screenshot-disable-blur relative grid overflow-hidden rounded-[24px] border border-white/70 bg-white/92 [background-clip:padding-box] shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] dark:border-transparent dark:[background-clip:border-box] dark:bg-[rgba(44,44,46,0.9)] dark:shadow-none gap-[1px] p-3 lg:gap-[2px]"
              style={{
                gridTemplateColumns: `16px repeat(${yearGridData?.weeks.length || 54}, minmax(${minCellWidth}px, 1fr))`,
                minWidth: `${gridMinWidth}px`,
              }}
            >
              {WEEKDAYS.map((label, index) => (
                <div
                  key={`weekday-${label}`}
                  className="flex items-center justify-center text-[10px] text-apple-gray6 dark:text-apple-dark6"
                  style={{ gridColumn: 1, gridRow: index + 1 }}
                >
                  {index % 2 === 1 ? label : ''}
                </div>
              ))}

              {yearGridData?.weeks.map((week, weekIndex) =>
                week.map((day, dayIndex) => {
                  const isValidDay = day.xp >= 0 && day.dateStr;

                  return (
                    <div
                      key={`${weekIndex}-${dayIndex}-${day.dateStr || 'empty'}`}
                      data-heatmap-date={day.dateStr || undefined}
                      className={`heatmap-cell relative w-full rounded-[4px] transition-transform duration-150 ${
                        isValidDay ? 'cursor-pointer hover:z-[2] hover:scale-[1.08] hover:ring-2 hover:ring-[#58cc02]' : ''
                      } ${
                        tooltip?.date === day.dateStr ? 'z-[3] ring-2 ring-[#1cb0f6]' : ''
                      }`}
                      style={{
                        backgroundColor: getHeatmapColor(day.xp, yearMaxXp),
                        gridColumn: weekIndex + 2,
                        gridRow: dayIndex + 1,
                        paddingBottom: '100%',
                      }}
                      onClick={(event) => handleDayClick(day, event)}
                    />
                  );
                }),
              )}
            </div>
          </div>
        )}

        {tooltip && typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={tooltipRef}
              className={`fixed z-[9999] w-[190px] rounded-[22px] p-3 ${
                isDark
                  ? 'border border-white/10 bg-[linear-gradient(180deg,rgba(58,58,60,0.94),rgba(36,36,38,0.92))] text-white shadow-[0_24px_52px_rgba(0,0,0,0.34)]'
                  : 'border border-black/6 bg-[rgba(250,251,253,0.9)] text-apple-dark1 shadow-[0_18px_38px_rgba(15,23,42,0.12)]'
              }`}
              style={{
                left: `${tooltip.x}px`,
                top: `${tooltip.y}px`,
                transform: getTooltipTransform(),
                transition: `left ${tooltipTransitionMs}ms ease-out, top ${tooltipTransitionMs}ms ease-out, transform ${tooltipTransitionMs}ms ease-out`,
                willChange: 'left, top, transform',
              }}
            >
              <button
                onClick={() => setTooltip(null)}
                className={`absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full text-[10px] shadow-sm transition-colors ${
                  isDark
                    ? 'border border-white/10 bg-[rgba(72,72,74,0.98)] text-apple-dark6 hover:text-white'
                    : 'border border-black/6 bg-[rgba(255,255,255,0.9)] text-apple-gray6 hover:text-apple-dark1'
                }`}
              >
                ×
              </button>

              <div className="mb-2 flex items-center justify-between gap-1">
                <button
                  onClick={() => navigateDay(-1)}
                  disabled={!canNavigate(-1)}
                  className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                    isDark
                      ? 'bg-white/10 text-apple-dark6 hover:text-white'
                      : 'bg-[rgba(240,243,247,0.86)] text-apple-gray6 hover:text-apple-dark1'
                  }`}
                >
                  ←
                </button>

                <div className="flex-1 overflow-hidden px-1 text-center">
                  <div className="truncate text-xs font-bold leading-tight">{tooltip.date}</div>
                  <div className={`truncate text-[10px] leading-tight ${isDark ? 'text-apple-dark6' : 'text-apple-gray6'}`}>
                    {(() => {
                      const weekday = new Date(`${tooltip.date}T12:00:00`);
                      return Number.isNaN(weekday.getTime()) ? '未知' : weekday.toLocaleDateString('zh-CN', { weekday: 'long' });
                    })()}
                  </div>
                </div>

                <button
                  onClick={() => navigateDay(1)}
                  disabled={!canNavigate(1)}
                  className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                    isDark
                      ? 'bg-white/10 text-apple-dark6 hover:text-white'
                      : 'bg-[rgba(240,243,247,0.86)] text-apple-gray6 hover:text-apple-dark1'
                  }`}
                >
                  →
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className={`flex min-w-0 flex-col justify-center rounded-2xl px-1 py-2 text-center ${isDark ? 'bg-white/10' : 'bg-[rgba(241,244,248,0.82)]'}`}>
                  <div className="truncate text-base font-bold text-[#58cc02]">{tooltip.xp}</div>
                  <div className={`text-[10px] ${isDark ? 'text-apple-dark6' : 'text-apple-gray6'}`}>XP</div>
                </div>
                <div className={`flex min-w-0 flex-col justify-center rounded-2xl px-1 py-2 text-center ${isDark ? 'bg-white/10' : 'bg-[rgba(241,244,248,0.82)]'}`}>
                  <div className="truncate text-base font-bold text-[#1cb0f6]">{tooltip.time && tooltip.time > 0 ? tooltip.time : 0}</div>
                  <div className="text-[10px] text-apple-gray6 dark:text-apple-dark6">分钟</div>
                </div>
              </div>

              <div
                className={`absolute h-0 w-0 border-l-[6px] border-r-[6px] border-transparent ${
                  tooltip.showBelow
                    ? isDark
                      ? 'top-[-6px] border-b-[6px] border-b-[rgba(58,58,60,0.96)]'
                      : 'top-[-6px] border-b-[6px] border-b-[rgba(250,251,253,0.9)]'
                    : isDark
                      ? 'bottom-[-6px] border-t-[6px] border-t-[rgba(36,36,38,0.96)]'
                      : 'bottom-[-6px] border-t-[6px] border-t-[#f6f7fa]'
                }`}
                style={{
                  left: tooltip.alignment === 'left' ? '20%' : tooltip.alignment === 'right' ? '80%' : '50%',
                  transform: 'translateX(-50%)',
                }}
              />
            </div>,
            document.body,
          )}

        <div className="screenshot-solid-panel screenshot-disable-blur mt-4 flex flex-col gap-2 rounded-[24px] border border-white/70 bg-white/90 px-4 py-3 text-xs text-apple-gray6 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] sm:flex-row sm:items-center sm:justify-between sm:gap-0 dark:border-transparent dark:[background-clip:border-box] dark:bg-[rgba(44,44,46,0.88)] dark:shadow-none dark:text-apple-dark6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {getViewRangeLabel(viewMode, selectedYear, selectedQuarter, selectedHalf)}，学习{' '}
              <span className="font-bold" style={{ color: DuoColors.featherGreen }}>
                {activeDays}
              </span>{' '}
              天，获得{' '}
              <span className="font-bold" style={{ color: DuoColors.beeYellow }}>
                {totalXp.toLocaleString()}
              </span>{' '}
              XP
            </span>
            {totalTime > 0 && (
              <span>
                投入{' '}
                <span className="font-bold" style={{ color: '#1cb0f6' }}>
                  {totalTime.toLocaleString()}
                </span>{' '}
                分钟
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            <span>少</span>
            {['#EBEDF0', '#9BE9A8', '#40C463', DuoColors.featherGreen, '#216E39'].map((color) => (
              <div key={color} className="h-[10px] w-[10px] rounded-sm" style={{ backgroundColor: color }} />
            ))}
            <span>多</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(HeatmapChart);
