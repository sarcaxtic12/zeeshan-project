import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Landmark,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import { ALL_SYMBOLS, FUNDS, type Quote } from '@meridian/shared';
import { apiGet } from '../../lib/api';
import { formatCurrency, formatSignedPercent } from '../../lib/format';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  quotesBySymbol?: Record<string, Quote>;
}

interface SearchHit {
  id: string;
  kind: 'ticker' | 'fund' | 'politician';
  title: string;
  subtitle: string;
  badge: string;
  route: string;
  changePct?: number;
  priceUsd?: number;
}

interface BackendSearchResponse {
  tickers?: Array<{ symbol: string; name: string; sector?: string }>;
  funds?: Array<{ id: string; name: string; manager?: string }>;
  politicians?: Array<{
    name?: string;
    politician?: string;
    chamber?: string;
    party?: string;
  }>;
  results?: Array<{
    type?: string;
    id?: string;
    symbol?: string;
    name?: string;
    title?: string;
    subtitle?: string;
    route?: string;
  }>;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  quotesBySymbol = {},
}) => {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [remotePoliticians, setRemotePoliticians] = useState<SearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemotePoliticians([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await apiGet<BackendSearchResponse>(
          `/api/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal, skipCache: true },
        );
        const hits: SearchHit[] = [];
        if (Array.isArray(res?.politicians)) {
          for (const pol of res.politicians) {
            const name = pol.politician || pol.name;
            if (!name) continue;
            hits.push({
              id: `pol:${name}`,
              kind: 'politician',
              title: name,
              subtitle: [pol.chamber, pol.party].filter(Boolean).join(' · ') || 'Congressional STOCK Act',
              badge: 'CONGRESS',
              route: `/smart-money?tab=congress&politician=${encodeURIComponent(name)}`,
            });
          }
        }
        if (Array.isArray(res?.results)) {
          for (const item of res.results) {
            if (item.type === 'politician' || item.type === 'congress') {
              const name = item.title || item.name || '';
              if (!name) continue;
              hits.push({
                id: `pol:${name}`,
                kind: 'politician',
                title: name,
                subtitle: item.subtitle || 'Congressional STOCK Act',
                badge: 'CONGRESS',
                route:
                  item.route ||
                  `/smart-money?tab=congress&politician=${encodeURIComponent(name)}`,
              });
            }
          }
        }
        setRemotePoliticians(hits);
      } catch {
        setRemotePoliticians([]);
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query]);

  const localHits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();

    const tickerMatches = ALL_SYMBOLS.filter((item) => {
      if (!q) return true;
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.sector.toLowerCase().includes(q) ||
        item.aliases.some((a) => a.toLowerCase().includes(q))
      );
    })
      .sort((a, b) => {
        if (!q) return b.marketCapBillions - a.marketCapBillions;
        const aExact = a.symbol.toLowerCase() === q ? 0 : a.symbol.toLowerCase().startsWith(q) ? 1 : 2;
        const bExact = b.symbol.toLowerCase() === q ? 0 : b.symbol.toLowerCase().startsWith(q) ? 1 : 2;
        if (aExact !== bExact) return aExact - bExact;
        return b.marketCapBillions - a.marketCapBillions;
      })
      .slice(0, q ? 10 : 6)
      .map((item): SearchHit => {
        const quote = quotesBySymbol[item.symbol.toUpperCase()];
        return {
          id: `ticker:${item.symbol}`,
          kind: 'ticker',
          title: item.symbol,
          subtitle: `${item.name} · ${item.sector}`,
          badge: item.isBenchmark ? 'INDEX' : 'EQUITY',
          route: `/stock/${encodeURIComponent(item.symbol)}`,
          changePct: quote?.changePct,
          priceUsd: quote?.priceUsd ?? item.baselinePrice,
        };
      });

    const fundMatches = FUNDS.filter((f) => {
      if (!q) return false;
      return (
        f.name.toLowerCase().includes(q) ||
        f.manager.toLowerCase().includes(q) ||
        f.strategy.toLowerCase().includes(q)
      );
    })
      .slice(0, 5)
      .map((f): SearchHit => ({
        id: `fund:${f.id}`,
        kind: 'fund',
        title: f.name,
        subtitle: `${f.manager} · ${f.strategy}`,
        badge: '13F FUND',
        route: `/smart-money/funds/${encodeURIComponent(f.id)}`,
      }));

    if (!q) {
      return [
        ...tickerMatches,
        ...FUNDS.slice(0, 2).map((f): SearchHit => ({
          id: `fund:${f.id}`,
          kind: 'fund',
          title: f.name,
          subtitle: `${f.manager} · 13F Portfolio`,
          badge: '13F FUND',
          route: `/smart-money/funds/${encodeURIComponent(f.id)}`,
        })),
      ];
    }

    return [...tickerMatches, ...fundMatches, ...remotePoliticians];
  }, [query, quotesBySymbol, remotePoliticians]);

  useEffect(() => {
    setActiveIndex(0);
  }, [localHits.length, query]);

  if (!isOpen) return null;

  const selectHit = (hit: SearchHit) => {
    onClose();
    navigate(hit.route);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        localHits.length === 0 ? 0 : (prev + 1) % localHits.length,
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        localHits.length === 0
          ? 0
          : (prev - 1 + localHits.length) % localHits.length,
      );
      return;
    }
    if (e.key === 'Enter' && localHits[activeIndex]) {
      e.preventDefault();
      selectHit(localHits[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-[10vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Global market command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-strong bg-surface shadow-overlay"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-subtle px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Top 100 tickers, 13F funds, or politicians..."
            aria-label="Search tickers, funds, or politicians"
            className="h-9 flex-1 bg-transparent text-sm text-primary placeholder:text-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search palette"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-secondary hover:bg-hover hover:text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2" role="listbox">
          {localHits.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted">
              No matching tickers, 13F funds, or politicians for &ldquo;{query}
              &rdquo;.
            </div>
          ) : (
            localHits.map((hit, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={hit.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit)}
                  className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'bg-accent-soft text-primary'
                      : 'text-primary hover:bg-hover'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-subtle bg-elevated text-accent">
                      {hit.kind === 'ticker' ? (
                        <TrendingUp className="h-4 w-4" aria-hidden="true" />
                      ) : hit.kind === 'fund' ? (
                        <Building2 className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Landmark className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold">
                          {hit.title}
                        </span>
                        <span className="rounded border border-subtle bg-elevated px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted">
                          {hit.badge}
                        </span>
                      </div>
                      <div className="truncate text-xs text-secondary">
                        {hit.subtitle}
                      </div>
                    </div>
                  </div>

                  {hit.priceUsd !== undefined && (
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="text-xs font-semibold text-primary">
                        {formatCurrency(hit.priceUsd, 'USD')}
                      </div>
                      {hit.changePct !== undefined && (
                        <div
                          className={`text-[11px] font-medium ${
                            hit.changePct > 0
                              ? 'text-gain-text'
                              : hit.changePct < 0
                                ? 'text-loss-text'
                                : 'text-muted'
                          }`}
                        >
                          {formatSignedPercent(hit.changePct, {
                            withArrow: true,
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-subtle bg-elevated/50 px-4 py-2 text-[11px] text-muted">
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
          <span className="font-mono">Ctrl/Cmd + K</span>
        </div>
      </div>
    </div>
  );
};
