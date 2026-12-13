import { useCallback, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

interface BrowserNavigationLike {
  canGoBack?: boolean;
}

/**
 * URL-synced `?story=<clusterId>` drawer controller (AC-10).
 * Single source of truth in URLSearchParams (zero duplicate useState),
 * using Navigation API / in-app history smart Back when closed.
 */
export function useStoryDrawer() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const openedInAppRef = useRef(false);

  const storyId = searchParams.get('story')?.trim() || null;

  const openStory = useCallback(
    (clusterId: string) => {
      const trimmed = clusterId.trim();
      if (!trimmed) return;
      openedInAppRef.current = true;
      const next = new URLSearchParams(searchParams);
      next.set('story', trimmed);
      setSearchParams(next, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const closeStory = useCallback(() => {
    if (!storyId) return;
    const navApi = (
      typeof window !== 'undefined'
        ? (window as Window & { navigation?: BrowserNavigationLike }).navigation
        : undefined
    );
    const canSmartBack =
      openedInAppRef.current &&
      (navApi?.canGoBack ?? location.key !== 'default');

    openedInAppRef.current = false;
    if (canSmartBack) {
      navigate(-1);
      return;
    }

    const next = new URLSearchParams(searchParams);
    next.delete('story');
    setSearchParams(next, { replace: true });
  }, [location.key, navigate, searchParams, setSearchParams, storyId]);

  return {
    storyId,
    isOpen: Boolean(storyId),
    openStory,
    closeStory,
  };
}
