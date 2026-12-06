export type StudioTab = 'scenario' | 'audio' | 'export' | 'batch' | 'trainer';

interface TopBarProps {
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  onExportCloud: () => void;
  cloudBusy: boolean;
}

const NAV_ITEMS: Array<{ id: StudioTab; label: string }> = [
  { id: 'scenario', label: 'Сценарий' },
  { id: 'audio', label: 'Озвучка' },
  { id: 'export', label: 'Экспорт' },
  { id: 'batch', label: 'Пакет' },
  { id: 'trainer', label: 'Тренажёр' },
];

export function TopBar({ activeTab, onSelectTab, onExportCloud, cloudBusy }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm">
      <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('scenario')}
          className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600"
        >
          АлгебраСтудия
        </button>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav aria-label="Разделы студии" className="flex items-center gap-6 overflow-x-auto">
          <a href="?shorts" className="shrink-0 font-bold text-sky-600">TikTok · 13 задач</a>
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectTab(item.id)}
                className={`relative py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600 ${
                  active
                    ? 'text-slate-950 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[13px] h-0.5 bg-sky-600 dark:bg-sky-400"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary CTA */}
        <div className="shrink-0">
          <button
            type="button"
            disabled={cloudBusy}
            onClick={onExportCloud}
            className="px-4 py-2 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            {cloudBusy ? 'Сборка архива…' : 'Экспорт для облака'}
          </button>
        </div>
      </div>
    </header>
  );
}
