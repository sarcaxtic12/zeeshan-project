import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Briefcase,
  FolderPlus,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  AppPillButton,
  AppStatusBadge,
  FlatDataCard,
  SurfaceTile,
} from '../../design-system';

export interface StarterPack {
  id: string;
  name: string;
  description: string;
  symbols: readonly string[];
}

export const STARTER_PACKS: readonly StarterPack[] = [
  {
    id: 'canadian-core-etfs',
    name: 'Canadian Core ETFs',
    description: 'Broad TSX equity exposure and Canadian tech.',
    symbols: ['XEQT.TO', 'VFV.TO', 'SHOP.TO'],
  },
  {
    id: 'us-tech-leaders',
    name: 'US Tech Leaders',
    description: 'Mega-cap semiconductors, cloud, and consumer platforms.',
    symbols: ['NVDA', 'AAPL', 'MSFT', 'AMZN'],
  },
  {
    id: 'balanced-us-ca',
    name: 'Balanced US + CA',
    description: 'Core Canadian all-equity paired with US leaders and financials.',
    symbols: ['XEQT.TO', 'NVDA', 'AAPL', 'JPM'],
  },
];

export interface EmptyPortfolioStateProps {
  onActivateSamplePack: (packName: string, symbols: readonly string[]) => void;
  onSaveToWatchlist: (symbols: readonly string[]) => void | Promise<void>;
  onAddPosition?: () => void;
  savingPackId?: string | null;
}

export const EmptyPortfolioState: React.FC<EmptyPortfolioStateProps> = ({
  onActivateSamplePack,
  onSaveToWatchlist,
  onAddPosition,
  savingPackId = null,
}) => {
  const navigate = useNavigate();

  return (
    <FlatDataCard
      padding="lg"
      variant="elevated"
      data-testid="empty-portfolio-state"
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Briefcase
                className="h-4 w-4 text-[var(--accent)]"
                aria-hidden="true"
              />
              <AppStatusBadge size="xs" tone="accent">
                Quick Start
              </AppStatusBadge>
            </div>
            <h2 className="mt-2 text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              Track your stocks in CAD &amp; USD
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
              Preview live dual-currency prices with a starter pack, save symbols
              directly to your watchlist, or import an existing Meridian account
              backup.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {onAddPosition && (
              <AppPillButton
                size="sm"
                variant="primary"
                leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={onAddPosition}
              >
                Add Position
              </AppPillButton>
            )}
            <AppPillButton
              size="sm"
              variant="subtle"
              data-testid="import-account-json-cta"
              leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => navigate('/settings?section=account#import')}
            >
              Import Account JSON
            </AppPillButton>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {STARTER_PACKS.map((pack) => {
            const isSaving = savingPackId === pack.id;
            return (
              <SurfaceTile
                key={pack.id}
                tier="nested"
                padding="md"
                data-testid={`starter-pack-${pack.id}`}
                className="flex flex-col justify-between gap-4"
              >
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    {pack.name}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {pack.description}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {pack.symbols.map((sym) => (
                      <AppStatusBadge
                        key={sym}
                        size="xs"
                        tone="neutral"
                        className="font-mono"
                      >
                        {sym}
                      </AppStatusBadge>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <AppPillButton
                    size="xs"
                    variant="primary"
                    leftIcon={
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    }
                    onClick={() =>
                      onActivateSamplePack(pack.name, pack.symbols)
                    }
                  >
                    Preview Pack
                  </AppPillButton>
                  <AppPillButton
                    size="xs"
                    variant="subtle"
                    loading={isSaving}
                    leftIcon={
                      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    }
                    onClick={() => void onSaveToWatchlist(pack.symbols)}
                  >
                    Save to Watchlist
                  </AppPillButton>
                </div>
              </SurfaceTile>
            );
          })}
        </div>
      </div>
    </FlatDataCard>
  );
};

EmptyPortfolioState.displayName = 'EmptyPortfolioState';
