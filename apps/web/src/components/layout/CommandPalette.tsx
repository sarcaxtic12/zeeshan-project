import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Globe,
  Search,
  Sparkles,
  TrendingUp,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ALL_SYMBOLS,
  ENTITY_GRAPH,
  FUNDS,
  MACRO_SYMBOLS,
  type Quote,
} from '@meridian/shared';
import { GlassBadge, GlassSheet } from '../glass';
import { uxMotion, uxRadius } from '../../design-system';
import { useTheme } from '../../hooks/useTheme';
import { useLiveQuotes } from '../../hooks/useLiveQuotes';
import { search as apiSearch, type SearchResponse } from '../../lib/api';
import { tryConvertUsdToCad } from '@meridian/shared';
import { formatCurrency, formatSignedPercent } from '../../lib/format';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  quotesBySymbol?: Record<string, Quote>;
}

interface SearchHit {
  id: string;
  kind: 'ticker' | 'macro' | 'fund' | 'executive' | 'topic';
  title: string;
  subtitle: string;
  badge: string;
  route: string;
  changePct?: number;
  priceUsd?: number;
}

/**
 * Floating flat 2D search palette (`Cmd/Ctrl+K`) rendered inside a `<GlassSheet />`.
 * Searches tickers (Top 12 + Top 100 + custom US/TSX), macro symbols (`^GSPC`, `^VIX`, etc.),
 * 13F institutional funds, C-suite executives (`"Jensen Huang"` -> jumps to `NVDA`!),
 * and custom watch topics. Zero politicians!
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  quotesBySymbol = {},
}) => {
  const navigate = useNavigate();
  const { primaryCurrency } = useTheme();
  const { fx } = useLiveQuotes();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteHits, setRemoteHits] = useState<SearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setRemoteHits([]);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteHits([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res: SearchResponse = await apiSearch(trimmed, {
          signal: controller.signal,
        });
        const hits: SearchHit[] = [];

        if (Array.isArray(res?.executives)) {
          for (const exec of res.executives) {
            const primaryTicker = exec.tickers?.[0] ?? 'NVDA';
            hits.push({
              id: `remote-exec:${exec.name}`,
              kind: 'executive',
              title: `${exec.name} → ${exec.tickers.join(', ')}`,
              subtitle: `${exec.role} · Executive Match`,
              badge: 'EXECUTIVE',
              route: `/stock/${encodeURIComponent(primaryTicker)}`,
            });
          }
        }

        if (Array.isArray(res?.topics)) {
          for (const topic of res.topics) {
            hits.push({
              id: `topic:${topic.id}`,
              kind: 'topic',
              title: topic.query,
              subtitle: `Watch Topic · Linked: ${topic.linkedTickers.join(', ') || 'Broad'}`,
              badge: 'WATCH TOPIC',
              route: '/watchlist',
            });
          }
        }

        if (Array.isArray(res?.tickers)) {
          for (const tk of res.tickers) {
            const quote = quotesBySymbol[tk.symbol.toUpperCase()];
            hits.push({
              id: `remote-ticker:${tk.symbol}`,
              kind: 'ticker',
              title: tk.symbol,
              subtitle: `${tk.name}${tk.sector ? ` · ${tk.sector}` : ''}`,
              badge: tk.symbol.endsWith('.TO') ? 'TSX' : 'EQUITY',
              route: `/stock/${encodeURIComponent(tk.symbol)}`,
              priceUsd:
                quote?.priceUsd && Number.isFinite(quote.priceUsd) && quote.priceUsd > 0
                  ? quote.priceUsd
                  : undefined,
              changePct: quote?.changePct,
            });
          }
        }

        setRemoteHits(hits);
      } catch {
        setRemoteHits([]);
      }
    }, 160);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isOpen, query]);

  const combinedHits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();

    // 1. C-suite Executive matches from ENTITY_GRAPH ("Jensen Huang" -> NVDA)
    const executiveMatches: SearchHit[] = q
      ? ENTITY_GRAPH.executives
          .filter(
            (exec) =>
              exec.name.toLowerCase().includes(q) ||
              exec.role.toLowerCase().includes(q) ||
              exec.aliases.some((a) => a.toLowerCase().includes(q)) ||
              exec.tickers.some((t) => t.toLowerCase() === q),
          )
          .slice(0, 5)
          .map((exec): SearchHit => {
            const primaryTicker = exec.tickers[0] ?? 'NVDA';
            const quote = quotesBySymbol[primaryTicker.toUpperCase()];
            return {
              id: `exec:${exec.name}`,
              kind: 'executive',
              title: `${exec.name} → ${exec.tickers.join(', ')}`,
              subtitle: `${exec.role} · Jumps to ${primaryTicker}`,
              badge: 'EXECUTIVE',
              route: `/stock/${encodeURIComponent(primaryTicker)}`,
              priceUsd: quote?.priceUsd,
              changePct: quote?.changePct,
            };
          })
      : [];

    // 2. Ticker matches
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
        const capA = a.marketCapBillions ?? -1;
        const capB = b.marketCapBillions ?? -1;
        if (!q) return capB - capA;
        const aExact =
          a.symbol.toLowerCase() === q
            ? 0
            : a.symbol.toLowerCase().startsWith(q)
              ? 1
              : 2;
        const bExact =
          b.symbol.toLowerCase() === q
            ? 0
            : b.symbol.toLowerCase().startsWith(q)
              ? 1
              : 2;
        if (aExact !== bExact) return aExact - bExact;
        return capB - capA;
      })
      .slice(0, q ? 8 : 6)
      .map((item): SearchHit => {
        const quote = quotesBySymbol[item.symbol.toUpperCase()];
        return {
          id: `ticker:${item.symbol}`,
          kind: 'ticker',
          title: item.symbol,
          subtitle: `${item.name} · ${item.sector}`,
          badge: item.isBenchmark ? 'INDEX' : item.isTop12 ? 'BELLWETHER' : 'EQUITY',
          route: `/stock/${encodeURIComponent(item.symbol)}`,
          changePct: quote?.changePct,
          priceUsd:
            quote?.priceUsd && Number.isFinite(quote.priceUsd) && quote.priceUsd > 0
              ? quote.priceUsd
              : undefined,
        };
      });

    // 3. Macro Symbols
    const macroMatches: SearchHit[] = q
      ? MACRO_SYMBOLS.filter(
          (m) =>
            m.symbol.toLowerCase().includes(q) ||
            m.label.toLowerCase().includes(q) ||
            m.shortLabel.toLowerCase().includes(q) ||
            m.description.toLowerCase().includes(q),
        )
          .slice(0, 4)
          .map((m): SearchHit => ({
            id: `macro:${m.symbol}`,
            kind: 'macro',
            title: `${m.shortLabel} (${m.symbol})`,
            subtitle: `${m.label} · ${m.description}`,
            badge: 'MACRO',
            route: '/',
          }))
      : [];

    // 4. 13F Funds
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
        route: `/funds/${encodeURIComponent(f.id)}`,
      }));

    if (!q) {
      return [
        ...tickerMatches,
        ...ENTITY_GRAPH.executives.slice(0, 2).map((exec): SearchHit => ({
          id: `exec:${exec.name}`,
          kind: 'executive',
          title: `${exec.name} → ${exec.tickers.join(', ')}`,
          subtitle: `${exec.role}`,
          badge: 'EXECUTIVE',
          route: `/stock/${encodeURIComponent(exec.tickers[0] ?? 'NVDA')}`,
        })),
        ...FUNDS.slice(0, 2).map((f): SearchHit => ({
          id: `fund:${f.id}`,
          kind: 'fund',
          title: f.name,
          subtitle: `${f.manager} · 13F Portfolio`,
          badge: '13F FUND',
          route: `/funds/${encodeURIComponent(f.id)}`,
        })),
      ];
    }

    // Deduplicate by kind + normalized key (preferring earlier local priced items over remote hits)
    const seen = new Set<string>();
    const list: SearchHit[] = [];
    for (const hit of [
      ...executiveMatches,
      ...tickerMatches,
      ...macroMatches,
      ...fundMatches,
      ...remoteHits,
    ]) {
      const normalizedTitle =
        hit.kind === 'executive'
          ? hit.title.split('→')[0].trim().toLowerCase()
          : hit.title.trim().toLowerCase();
      const key = `${hit.kind}:${normalizedTitle}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(hit);
      }
    }
    return list;
  }, [query, quotesBySymbol, remoteHits]);

  useEffect(() => {
    setActiveIndex(0);
  }, [combinedHits.length, query]);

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
        combinedHits.length === 0 ? 0 : (prev + 1) % combinedHits.length,
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        combinedHits.length === 0
          ? 0
          : (prev - 1 + combinedHits.length) % combinedHits.length,
      );
      return;
    }
    if (e.key === 'Enter' && combinedHits[activeIndex]) {
      e.preventDefault();
      selectHit(combinedHits[activeIndex]);
    }
  };

  return (
    <GlassSheet
      isOpen={isOpen}
      onClose={onClose}
      placement="center"
      size="md"
      showCloseButton={false}
      instantEnter
      ariaLabel="Global market command palette"
      footer={
        <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>↑↓ Move · Enter Open · Esc Close</span>
          <span className="font-mono">Ctrl/Cmd + K</span>
        </div>
      }
    >
      <div onKeyDown={handleKeyDown}>
        <div className="lg-reading-well mb-3 flex items-center gap-3 rounded-full px-4 py-2">
          <Search
            className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={true}
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={
              combinedHits[activeIndex]
                ? `palette-opt-${activeIndex}`
                : undefined
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stocks, CEOs, market indexes, or funds…"
            aria-label="Search tickers, executives, macro, or 13F funds"
            className="h-9 flex-1 bg-transparent text-base md:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search palette"
            className={`coarse-hit-target inline-flex h-8 w-8 items-center justify-center ${uxRadius('pill')} text-[var(--text-secondary)] pill-hover-surface hover:text-[var(--text-primary)] ${uxMotion('micro')}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          id="command-palette-listbox"
          className="max-h-[54vh] space-y-1 overflow-y-auto p-1"
          role="listbox"
        >
          {combinedHits.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">
              No matching companies, executives, indexes, or funds for
              &ldquo;{query}&rdquo;.
            </div>
          ) : (
            combinedHits.map((hit, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={hit.id}
                  id={`palette-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectHit(hit)}
                  className={`flex min-h-[48px] w-full items-center justify-between gap-3 ${uxRadius('nested')} px-3.5 py-2 text-start ${uxMotion('micro')} ${
                    selected
                      ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'text-[var(--text-primary)] pill-hover-surface'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="lg-surface lg-surface-subtle flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]">
                      {hit.kind === 'ticker' ? (
                        <TrendingUp className="h-4 w-4" aria-hidden="true" />
                      ) : hit.kind === 'fund' ? (
                        <Building2 className="h-4 w-4" aria-hidden="true" />
                      ) : hit.kind === 'executive' ? (
                        <UserCheck className="h-4 w-4" aria-hidden="true" />
                      ) : hit.kind === 'macro' ? (
                        <Globe className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold">
                          {hit.title}
                        </span>
                        <GlassBadge
                          size="xs"
                          tone={
                            hit.kind === 'executive'
                              ? 'accent'
                              : hit.kind === 'fund'
                                ? 'warn'
                                : 'neutral'
                          }
                        >
                          {hit.badge}
                        </GlassBadge>
                      </div>
                      <div className="truncate text-xs text-[var(--text-secondary)]">
                        {hit.subtitle}
                      </div>
                    </div>
                  </div>

                  {hit.priceUsd !== undefined && hit.priceUsd > 0 ? (
                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {formatCurrency(
                          primaryCurrency === 'CAD'
                            ? tryConvertUsdToCad(hit.priceUsd, fx.rate)
                            : hit.priceUsd,
                          primaryCurrency,
                        )}
                      </div>
                      {hit.changePct !== undefined && (
                        <div
                          className={`text-xs font-medium ${
                            hit.changePct > 0
                              ? 'text-[var(--gain-text)]'
                              : hit.changePct < 0
                                ? 'text-[var(--loss-text)]'
                                : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {formatSignedPercent(hit.changePct, {
                            withArrow: true,
                          })}
                        </div>
                      )}
                    </div>
                  ) : hit.kind === 'ticker' ? (
                    <span
                      className="shrink-0 font-mono text-xs tabular-nums text-[var(--text-muted)]"
                      aria-label="Live price unavailable"
                    >
                      —
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </GlassSheet>
  );
};
