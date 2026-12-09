import { useLayoutEffect, useRef, useState } from 'react';
import type { Sheet } from '@anypreview/core';
import { ChartView } from '../../chart/ChartView';
import { useI18n } from '../../messages';

/** A chart sheet: one chart filling the view; search reads its title, axis titles and data labels (C0G). */
export function ChartSheetView({ sheet, zoom }: { sheet: Sheet; zoom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const { m } = useI18n();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: Math.max(200, el.clientWidth - 32), h: Math.max(160, el.clientHeight - 32) });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const chart = sheet.drawings.find((d) => d.kind === 'chart')?.chart;
  return (
    <div ref={ref} className="dp-xl__chartsheet">
      {chart ? (
        <div style={{ zoom }}>
          <ChartView chart={chart} width={size.w / zoom} height={size.h / zoom} label={sheet.name} />
        </div>
      ) : (
        <div className="dp-message">{m.noChart}</div>
      )}
    </div>
  );
}
