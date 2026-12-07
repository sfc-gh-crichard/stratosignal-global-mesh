import { useEffect, useRef } from 'react';
// Modular ECharts: only the chart types and components the tabs use (~60% smaller than `import * as echarts from 'echarts'`).
// Add the matching chart/component here before using a new series type or option block.
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { GraphicComponent, GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TitleComponent, TooltipComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([BarChart, LineChart, PieChart, ScatterChart, GraphicComponent, GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TitleComponent, TooltipComponent, LabelLayout, CanvasRenderer]);

let themed = false;
function registerTheme() {
  if (themed) return;
  themed = true;
  echarts.registerTheme('mesh', {
    color: ['#4cc9ff', '#9d7bff', '#23e5a0', '#ffb648', '#ff4d6a', '#ffd36b', '#1167e8', '#8fe3ff'],
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'Inter Variable, sans-serif', color: '#b9cdf0' },
    title: { textStyle: { color: '#e6efff' } },
    legend: { textStyle: { color: '#9fb4d8' }, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
    tooltip: {
      backgroundColor: 'rgba(10,18,38,0.94)',
      borderColor: 'rgba(120,170,255,0.25)',
      borderWidth: 1,
      textStyle: { color: '#eaf2ff', fontSize: 12 },
      extraCssText: 'backdrop-filter: blur(12px); border-radius: 10px; box-shadow: 0 12px 30px -10px rgba(0,0,0,.7);',
      axisPointer: { lineStyle: { color: 'rgba(76,201,255,0.5)' }, crossStyle: { color: 'rgba(76,201,255,0.5)' } },
    },
    categoryAxis: {
      axisLine: { lineStyle: { color: 'rgba(120,170,255,0.2)' } },
      axisTick: { show: false },
      axisLabel: { color: '#8ea3c8' },
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine: { show: false },
      axisLabel: { color: '#8ea3c8' },
      splitLine: { lineStyle: { color: 'rgba(120,170,255,0.08)' } },
    },
    timeAxis: {
      axisLine: { lineStyle: { color: 'rgba(120,170,255,0.2)' } },
      axisLabel: { color: '#8ea3c8' },
      splitLine: { show: false },
    },
  });
}

export type EChartsOption = echarts.EChartsCoreOption;

/** ECharts wrapper: themed, resizes with its container, forwards click events. */
export function EChart({
  option,
  className,
  style,
  onClick,
  notMerge = false,
}: {
  option: EChartsOption;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (p: echarts.ECElementEvent) => void;
  notMerge?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    registerTheme();
    if (!ref.current) return;
    const c = echarts.init(ref.current, 'mesh', { renderer: 'canvas' });
    chart.current = c;
    c.on('click', (p) => clickRef.current?.(p as echarts.ECElementEvent));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption({ useUTC: true, ...(option as object) }, { notMerge });
  }, [option, notMerge]);

  return <div ref={ref} className={className} style={{ width: '100%', height: '100%', ...style }} />;
}

export { echarts };
