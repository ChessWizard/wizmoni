'use client';

import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import { cn } from '@/shared/lib/cn';

export function HelpTabs({ tabs }: { tabs: { title: string; content: ReactNode }[] }) {
  const [active, setActive] = useState(0);
  const id = useId();
  return (
    <div className="hc-tabs">
      <div className="hc-tab-list" role="tablist">
        {tabs.map((tab, index) => (
          <button
            key={`${tab.title}-${index}`}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            aria-selected={active === index}
            aria-controls={`${id}-panel-${index}`}
            className={cn('hc-tab', active === index && 'is-on')}
            onClick={() => setActive(index)}
          >
            {tab.title}
          </button>
        ))}
      </div>
      {tabs.map((tab, index) => (
        <div key={`${tab.title}-${index}`} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`} hidden={active !== index} className="hc-tab-panel">
          {tab.content}
        </div>
      ))}
    </div>
  );
}
